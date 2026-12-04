import * as THREE from 'three';
import {
  CarryContacts,
  GameSettings,
  HeroMotionState,
  SharedPhysicsProp,
  SurfaceType,
} from '../types';
import { GAMEPLAY_CONFIG, type FlightSpeedLevel } from '../config/gameplayConfig';
import { KeybindManager } from '../config/keybinds';
import { CollisionWorld, type SweepContact, type WaterSupport } from '../world/collision';
import { getBodyImmersion, getWaterRiseSpeed, getWaterDepth } from '../world/hydrology';
import { terrainDamage } from '../world/terrainDamage';
import type { WorldPickups } from '../world/worldPickups';
import { DestructibleSystem } from '../world/destructibles';
import {
  PLANET_RADIUS,
  UP_Y,
  getCentralStartWorldPos,
  getPlanetElevation,
  getUpAt,
  parallelTransportForward,
} from '../world/planet';
import { HeroCharacter } from '../character/heroRig';
import { OpticBlastEffect } from '../character/opticBlast';
import { OpticBurns } from '../world/opticBurns';
import { OPTIC_RANGE_M, OpticTrace } from '../world/opticTrace';
import { VfxManager } from '../character/vfx';
import { CameraRig } from './cameraRig';
import { AimAssist, LASER_ASSIST_REACH } from './aimAssist';
import { VehicleSystem, UnifiedVehicle } from './vehicles';
import { EnemySystem, EnemyUnit, type ColossusPart } from './enemies';
import { NpcSystem, NpcAgent } from './npcSystem';
import { GamepadSnapshot } from './gamepad';
import { SoundEngine } from '../audio/soundEngine';

const AIR_CATCH_POSE_DURATION_SEC = 0.28;

export type HeldItem =
  | { kind: 'vehicle'; ref: UnifiedVehicle }
  | { kind: 'prop'; ref: SharedPhysicsProp }
  | { kind: 'enemy'; ref: EnemyUnit }
  | { kind: 'civilian'; ref: NpcAgent }
  | { kind: 'caught_bolt'; mesh: THREE.Mesh; pos: THREE.Vector3 };

export interface PlayerCallbacks {
  onOpticNatureHit?: (id: string, force: number, direction: THREE.Vector3) => boolean;
  onDowned?: () => void;
  onLaserSolid?: (colliderId: string, point: THREE.Vector3) => boolean;
  nearbyStone?: (position: THREE.Vector3, reach: number) => {id: string; distance: number} | null;
  onLiftStone?: (id: string) => SharedPhysicsProp | null;
  onHighSpeedCollision?: () => void;
  onImpactLanding?: (pos: THREE.Vector3, surface: SurfaceType, descentSpeed: number) => void;
  onHardLanding?: (pos: THREE.Vector3, surface: SurfaceType, descentSpeed: number) => void;
  onKineticFlightContact?: (contact: SweepContact, velocity: THREE.Vector3) => boolean;
}

export class PlayerController {
  public lockedPart: ColossusPart = 'body';
  public readonly position = new THREE.Vector3();
  public readonly prevPosition = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();
  public readonly heroUp = new THREE.Vector3(0, 0, 1);
  public readonly heroForward = new THREE.Vector3(0, 1, 0);
  public readonly heroQuat = new THREE.Quaternion();
  public readonly prevHeroQuat = new THREE.Quaternion();

  public motionState: HeroMotionState = 'reposo';
  public isFlying = false;
  public isSwimming = false;
  public speedLevel: FlightSpeedLevel = GAMEPLAY_CONFIG.flight.defaultLevel;
  public isGrounded = true;
  public currentSurface: SurfaceType = 'concrete';
  public isBoosting = false;
  public isBraking = false;
  public isAiming = false;
  public isShielding = false;
  public heldItem: HeldItem | null = null;
  public isChargingThrow = false;
  public throwCharge = 0;
  public isChargingJump = false;
  public jumpCharge = 0;
  public grabPrompt: string | null = null;
  public catchPrompt: string | null = null;
  public pushPrompt: string | null = null;
  public heroHp = 100;
  public readonly heroMaxHp = 100;
  public comboCount = 0;
  public isInCombat = false;
  public lockedTarget: EnemyUnit | null = null;
  public laserActive = false;
  public laserHeat = 0;
  public laserOverheated = false;
  private laserTick = 0;
  private gamepadLaserHeld = false;
  private gamepadJumpHeld = false;
  private gamepadThrowCharging = false;
  private mouseAimHeld = false;
  private lockOccludedTime = 0;
  private readonly opticBlast: OpticBlastEffect;
  public readonly opticBurns: OpticBurns;
  private readonly opticTrace: OpticTrace;
  private readonly aimAssist: AimAssist;
  private readonly opticAim = new THREE.Vector3();
  private readonly opticToTarget = new THREE.Vector3();
  private opticSurface: SurfaceType | null = null;
  private opticCollider: string | null = null;
  private readonly burnContact = (id: string, point: THREE.Vector3, normal: THREE.Vector3) => {
    this.opticToTarget.copy(normal).negate();
    if (this.callbacks.onOpticNatureHit?.(id,21,this.opticToTarget)) return true;
    if (id === 'terrain') return false;
    return this.destructibles.applyImpactDamage({source:'player',pos:point,dir:this.opticToTarget,radius:.5,
      force:24,speed:18,attackId:`burn_${++this.attackCounter}`},id)>0;
  };
  private readonly laserOrigin = new THREE.Vector3();
  private readonly laserDirection = new THREE.Vector3();
  private laserContact = false;
  private laserElapsed = 0;
  private readonly attackDirection = new THREE.Vector3();
  private readonly laserEnd = new THREE.Vector3();

  private readonly scene: THREE.Scene;
  private readonly hero: HeroCharacter;
  private readonly collision: CollisionWorld;
  private readonly cameraRig: CameraRig;
  private readonly vfx: VfxManager;
  private readonly vehicles: VehicleSystem;
  private readonly destructibles: DestructibleSystem;
  private readonly enemies: EnemySystem;
  private readonly npcs: NpcSystem;
  private readonly sound: SoundEngine;
  private readonly keybinds: KeybindManager;
  private readonly callbacks: PlayerCallbacks;

  private readonly trajectoryLine: THREE.Line;
  private readonly keys = new Set<string>();
  private physicsAccum = 0;
  private takeoffTimer = 0;
  private airCatchPoseTimer = 0;
  private landingTimer = 0;
  private landingIntensity: 'soft' | 'fast' | 'impact' = 'soft';
  private isImpactDiving = false;
  private impactRecoveryTimer = 0;
  private impactRecoveryTotal = GAMEPLAY_CONFIG.impactSlam.recoverySec;
  private fallPeakR = PLANET_RADIUS + 6;
  private throwReleaseTimer = 0;
  private strideCycles = 0;
  private previousStrideCycles = 0;
  private trailTimer = 0;
  private collisionCooldown = 0;
  private blockedFlightCollider: string | null = null;
  private blockedStrikeTime = 0;
  private readonly breachFragments = new Set<string>();
  private breachFragmentTimer = 0;
  private vehicleBumpCooldown = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private jumpHoldTimer = 0;
  private groundSupportColliderId: string | null = null;
  private boostRamp = 0;
  private flightBrakePoseSec = 0;
  private flightBank = 0;
  private readonly previousVelocity = new THREE.Vector3();
  private readonly prevForwardSnap = new THREE.Vector3(0, 1, 0);
  private turnRate = 0;
  private groundSlope = 0;
  private flightInputHoldTime = 0;
  private lastHorizSpeed = 0;
  private accelForward = 0;

  private hitReactTimer = 0;
  private hitReactDuration = 0.28;
  private readonly hitReactDir = new THREE.Vector3();

  private combatState: 'none' | 'light' | 'charged' | 'dodge' | 'rush' = 'none';
  private dodgeSide = 0;
  private dodgeForward = 0;
  private combatTimer = 0;
  private combatDuration = 0.25;
  private combatHitApplied = false;
  private bufferedStrike:'light'|'charged'|null=null;
  private comboStep = 0;
  private comboResetTimer = 0;
  private dodgeIframes = 0;
  private meleeHoldTimer = 0;
  private isHoldingLeftMouse = false;
  private lastCombatTime = -99;
  private attackCounter = 0;

  // Scratch vectors (zero GC allocations)
  private readonly _camFwdFlat = new THREE.Vector3();
  private readonly _camRightFlat = new THREE.Vector3();
  private readonly _camLook3D = new THREE.Vector3();
  private readonly _wishDir = new THREE.Vector3();
  private readonly _velTan = new THREE.Vector3();
  private readonly groundVelocity = new THREE.Vector3();
  private readonly _surfVel = new THREE.Vector3();
  private readonly _delta = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _renderPos = new THREE.Vector3();
  private readonly _renderUp = new THREE.Vector3();
  private readonly _renderFwd = new THREE.Vector3();
  private readonly _renderRight = new THREE.Vector3();
  private readonly _desiredCarry = new THREE.Vector3();
  private readonly _releasePos = new THREE.Vector3();
  private readonly _carryPreviousPosition = new THREE.Vector3();
  private readonly _carryRotation = new THREE.Quaternion();
  private readonly _carryPreviousRotation = new THREE.Quaternion();
  private readonly _carryTargetRotation = new THREE.Quaternion();
  private readonly liftStepRotation = new THREE.Quaternion();
  private readonly liftLocalUp = new THREE.Vector3();
  private readonly _carryUp = new THREE.Vector3();
  private readonly _carryHalf = new THREE.Vector3();
  private readonly _carryIgnore = new Set<string>();
  private readonly carryContactOffset = new THREE.Vector3();
  private readonly presentedGrip: CarryContacts = [new THREE.Vector3(), new THREE.Vector3()];
  private hasPresentedGrip = false;
  private readonly _centerScratch = new THREE.Vector3();
  private readonly _crossTmp = new THREE.Vector3();
  private readonly _aheadPt = new THREE.Vector3();
  private readonly _prevUp = new THREE.Vector3();
  private readonly _invQuat = new THREE.Quaternion();
  private readonly _heroRight = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    hero: HeroCharacter,
    collision: CollisionWorld,
    cameraRig: CameraRig,
    vfx: VfxManager,
    vehicles: VehicleSystem,
    destructibles: DestructibleSystem,
    enemies: EnemySystem,
    npcs: NpcSystem,
    sound: SoundEngine,
    keybinds: KeybindManager,
    callbacks: PlayerCallbacks = {},
    private readonly worldPickups?: WorldPickups
  ) {
    this.scene = scene;
    this.hero = hero;
    this.collision = collision;
    this.cameraRig = cameraRig;
    this.vfx = vfx;
    this.vehicles = vehicles;
    this.destructibles = destructibles;
    this.enemies = enemies;
    this.npcs = npcs;
    this.sound = sound;
    this.keybinds = keybinds;
    this.callbacks = callbacks;

    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 20; i++) pts.push(new THREE.Vector3());
    const trajGeo = new THREE.BufferGeometry().setFromPoints(pts);
    this.trajectoryLine = new THREE.Line(
      trajGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78 })
    );
    this.trajectoryLine.visible = false;
    this.scene.add(this.trajectoryLine);
    this.opticBlast = new OpticBlastEffect(scene);
    this.opticBurns = new OpticBurns(scene,collision);
    this.opticTrace = new OpticTrace(collision);
    this.aimAssist = new AimAssist(enemies,collision);
  }

  private computeHeroQuat(up: THREE.Vector3, fwd: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    this._fwd.copy(fwd).addScaledVector(up, -fwd.dot(up));
    if (this._fwd.lengthSq() < 1e-5) {
      this._fwd.set(Math.abs(up.y) < 0.9 ? 0 : 1, Math.abs(up.y) < 0.9 ? 1 : 0, 0).cross(up);
    }
    this._fwd.normalize();
    this._right.crossVectors(up, this._fwd).normalize();
    this._fwd.crossVectors(this._right, up).normalize();
    this._mat4.makeBasis(this._right, up, this._fwd);
    return out.setFromRotationMatrix(this._mat4);
  }

  private turnOnGround(toward: THREE.Vector3, rate: number, dt: number): void {
    const target = parallelTransportForward(this.heroUp, this.heroUp, this._fwd.copy(toward));
    const sin = this._crossTmp.crossVectors(this.heroForward, target).dot(this.heroUp);
    const angle = Math.atan2(sin, this.heroForward.dot(target));
    const maxStep = rate * dt * 0.58;
    const step = THREE.MathUtils.clamp(angle * (1 - Math.exp(-rate * dt)), -maxStep, maxStep);
    this.heroForward.applyAxisAngle(this.heroUp, step);
  }

  public spawnAt(pos: THREE.Vector3, fwdOrYaw: THREE.Vector3 | number = Math.PI, flying = false, keepHeld = false): void {
    if (!keepHeld) {
      this.releaseHeldItem(false);
    }
    this.position.copy(pos);
    this.prevPosition.copy(pos);
    this.velocity.set(0, 0, 0);
    this.groundVelocity.set(0, 0, 0);
    this.strideCycles = 0;
    this.previousStrideCycles = 0;
    getUpAt(pos, this.heroUp);

    if (typeof fwdOrYaw === 'number') {
      // Legacy local yaw around heroUp (Math.PI -> local north +Y on equatorial Central)
      const north = new THREE.Vector3(0, 1, 0);
      parallelTransportForward(new THREE.Vector3(0, 0, 1), this.heroUp, north);
      north.applyAxisAngle(this.heroUp, fwdOrYaw - Math.PI);
      this.heroForward.copy(north).normalize();
    } else {
      this.heroForward.copy(fwdOrYaw).addScaledVector(this.heroUp, -fwdOrYaw.dot(this.heroUp));
      if (this.heroForward.lengthSq() < 1e-5) {
        parallelTransportForward(UP_Y, this.heroUp, this.heroForward.set(0, 0, -1));
      } else {
        this.heroForward.normalize();
      }
    }

    this.prevForwardSnap.copy(this.heroForward);
    this.computeHeroQuat(this.heroUp, this.heroForward, this.heroQuat);
    this.prevHeroQuat.copy(this.heroQuat);

    this.clearInputs();
    this.lockedTarget = null;
    this.laserActive = false;
    this.isFlying = flying;
    this.isSwimming = false;
    this.blockedStrikeTime = 0;
    this.blockedFlightCollider = null;
    this.collisionCooldown = 0;
    this.isGrounded = !flying;
    this.groundSupportColliderId = null;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.jumpHoldTimer = 0;
    this.takeoffTimer = 0;
    this.airCatchPoseTimer = 0;
    this.landingTimer = 0;
    this.boostRamp = 0;
    this.turnRate = 0;
    this.flightBank = 0;
    this.lastHorizSpeed = 0;
    this.accelForward = 0;
    this.breachFragments.clear();
    this.breachFragmentTimer = 0;
    this.isImpactDiving = false;
    this.impactRecoveryTimer = 0;
    this.hitReactTimer = 0;
    this.fallPeakR = pos.length();
    this.combatState = 'none';
    this.dodgeSide = 0;
    this.dodgeForward = 0;
    this.isChargingThrow = false;
    this.throwCharge = 0;
    this.isChargingJump = false;
    this.jumpCharge = 0;
    this.isShielding = false;
    this.heroHp = this.heroMaxHp;
    this.motionState = flying ? 'vuelo_estacionario' : 'reposo';

    this.hero.root.position.copy(this.position);
    this.hero.root.quaternion.copy(this.heroQuat);
    this.cameraRig.resetBehind(this.position, this.heroForward);
  }

  public clearInputs(): void {
    this.keys.clear();
    this.aimAssist.releaseLaser();
    this.aimAssist.meleeTarget = null;
    this.aimAssist.meleeObject = null;
    this.bufferedStrike=null;
    this.laserActive = false;
    this.gamepadLaserHeld = false;
    this.gamepadJumpHeld = false;this.gamepadThrowCharging=false;
    this.opticBlast.hide();
    this.sound.setOpticBlast(false);
    this.mouseAimHeld = false;
    this.isChargingThrow = false;
    this.throwCharge = 0;
    this.isChargingJump = false;
    this.jumpCharge = 0;
    this.jumpHoldTimer = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.isBraking = false;
    this.isBoosting = false;
    this.flightBrakePoseSec = 0;
    this.isAiming = false;
    this.isShielding = false;
    this.isHoldingLeftMouse = false;
    this.meleeHoldTimer = 0;
    this.trajectoryLine.visible = false;
  }

  public isDodging(): boolean {
    return this.dodgeIframes > 0;
  }

  public getFlightZone(): 'flotacion' | 'urbano' | 'viaje' {
    if (!this.isFlying) return 'urbano';
    const spd = this.velocity.length();
    if (this.speedLevel === 1 || (spd < 4.5 && this.boostRamp < 0.15)) return 'flotacion';
    if (this.speedLevel >= 3 || this.boostRamp > 0.32 || spd > 52) return 'viaje';
    return 'urbano';
  }

  public getFlightModeLabel(): 'Flotación' | 'Vuelo urbano' | 'Viaje rápido' {
    const z = this.getFlightZone();
    if (z === 'flotacion') return 'Flotación';
    if (z === 'viaje') return 'Viaje rápido';
    return 'Vuelo urbano';
  }

  private get normalLandingDuration(): number {
    return this.landingIntensity === 'fast'
      ? GAMEPLAY_CONFIG.transitions.fastLandingDurationSec
      : GAMEPLAY_CONFIG.transitions.softLandingDurationSec;
  }

  private triggerHitReaction(worldDir: THREE.Vector3, duration = 0.28): void {
    this.hitReactTimer = duration;
    this.hitReactDuration = duration;
    this.hitReactDir.copy(worldDir).addScaledVector(this.heroUp, -worldDir.dot(this.heroUp));
    if (this.hitReactDir.lengthSq() > 1e-4) this.hitReactDir.normalize();
    else this.hitReactDir.copy(this.heroForward).negate();
  }

  public handleShieldIntercept(boltPos: THREE.Vector3, damage: number): boolean {
    if (!this.isShielding || !this.heldItem) return false;
    if ((this.heldItem.kind==='prop'||this.heldItem.kind==='vehicle') && this.heldItem.ref.hp<=0) {
      this.releaseHeldItem(false);return false;
    }
    if (this.heldItem.kind === 'vehicle') {
      this.vehicles.applyDamage(this.heldItem.ref, damage * 0.4, `shld_${Math.floor(performance.now() / 100)}`);
    } else if (this.heldItem.kind === 'prop') {
      this.heldItem.ref.hp = Math.max(0, this.heldItem.ref.hp - damage * 0.4);
    }
    if ((this.heldItem?.kind==='prop'||this.heldItem?.kind==='vehicle') && this.heldItem.ref.hp<=0) this.releaseHeldItem(false);
    this.sound.playHardCollision();
    this.vfx.emitDustBurst(boltPos, 6, 0x38bdf8);
    return true;
  }

  public receiveEnemyDamage(amount: number, knockDir: THREE.Vector3, settings: GameSettings): void {
    if (this.dodgeIframes > 0 || settings.creativeMode) return;
    if (this.isShielding && this.heldItem && (!(this.heldItem.kind==='prop'||this.heldItem.kind==='vehicle') || this.heldItem.ref.hp>0)) {
      this.handleShieldIntercept(this.position.clone().addScaledVector(this.heroUp, 1.2), amount);
      return;
    }
    const damage = Math.max(1, Math.round(amount * .45));
    this.heroHp = Math.max(0, this.heroHp - damage);
    this.velocity.addScaledVector(knockDir, Math.min(3.6, 1.1 + .23 * damage));
    this.triggerHitReaction(knockDir, 0.17);
    this.lastCombatTime = performance.now() / 1000;
    this.sound.playHardCollision();
    this.cameraRig.addShake(0.13, settings);
    if (this.heroHp <= 0) {
      this.callbacks.onDowned?.();
      this.heroHp = this.heroMaxHp;
      this.velocity.copy(this.heroUp).multiplyScalar(6);
      this.vfx.spawnShockwave(this.position, 4.5, 0x34d6b5, true, 0.4);
    }
  }

  public onMouseDown(button: number): void {
    if (button === 2) {
      if (this.isChargingThrow) {
        this.isChargingThrow = false;
        this.throwCharge = 0;
        this.trajectoryLine.visible = false;
        return;
      }
      if (this.isChargingJump) {
        this.isChargingJump = false;
        this.jumpCharge = 0;
        this.jumpHoldTimer = 0;
        return;
      }
      this.mouseAimHeld = true;
      this.isAiming = true;
      return;
    }
    if (button === 0) {
      if (this.keybinds.isActionDown('sprintBoost', this.keys)) {
        this.triggerRush();
        return;
      }
      this.triggerLightStrike();
      this.isHoldingLeftMouse = false;
      this.meleeHoldTimer = 0;
    }
  }

  public onMouseUp(button: number): void {
    if (button === 2) {
      this.mouseAimHeld = false;
      this.isAiming = false;
      return;
    }
    if (button === 0 && this.isHoldingLeftMouse) {
      this.isHoldingLeftMouse = false;
      if (this.meleeHoldTimer >= 0.34) {
        this.triggerChargedStrike();
      } else {
        this.triggerLightStrike();
      }
      this.meleeHoldTimer = 0;
    }
  }

  private canCancelImpactRecovery(): boolean {
    if (this.impactRecoveryTimer <= 0) return true;
    return this.impactRecoveryTimer <= this.impactRecoveryTotal * (1 - GAMEPLAY_CONFIG.transitions.impactCancelFrac);
  }

  public onKeyDown(code: string, settings: GameSettings): void {
    const wasDown = this.keys.has(code);
    this.keys.add(code);
    if (wasDown) return;

    if (this.keybinds.isActionCode('lockTarget', code)) { this.selectTarget(false); return; }
    if (this.keybinds.isActionCode('cycleTarget', code)) { this.selectTarget(true); return; }
    if (this.keybinds.isActionCode('toggleFlight', code)) {
      this.isImpactDiving = false;
      if (this.isFlying) this.impactRecoveryTimer = 0;
      if (this.impactRecoveryTimer > 0) {
        if (!this.canCancelImpactRecovery()) return;
        this.impactRecoveryTimer = 0;
      }
      if (!this.isFlying) {
        this.startTakeoff();
      } else {
        this.isFlying = false;
        this.takeoffTimer = 0;
        this.isBraking = false;
        this.boostRamp = 0;
        this.fallPeakR = this.position.length();
      }
      return;
    }

    if (this.keybinds.isActionCode('speedUp', code)) {
      if (this.speedLevel < GAMEPLAY_CONFIG.flight.levels.length) {
        this.speedLevel = GAMEPLAY_CONFIG.flight.levels[this.speedLevel].level;
        this.sound.playSpeedShift(this.speedLevel);
      }
      return;
    }
    if (this.keybinds.isActionCode('speedDown', code)) {
      if (this.speedLevel > 1) {
        this.speedLevel = GAMEPLAY_CONFIG.flight.levels[this.speedLevel - 2].level;
        this.sound.playSpeedShift(this.speedLevel);
      }
      return;
    }

    if (
      this.isChargingJump &&
      (this.keybinds.isActionCode('airBrake', code) || this.keybinds.isActionCode('descend', code))
    ) {
      this.isChargingJump = false;
      this.jumpCharge = 0;
      this.jumpHoldTimer = 0;
      return;
    }

    if (this.keybinds.isActionCode('jumpAscend', code) && !this.isFlying) {
      if (this.isSwimming) return;
      if (!this.canCancelImpactRecovery() || this.combatState !== 'none' || this.isChargingThrow) return;
      this.impactRecoveryTimer = 0;
      if (this.isGrounded) {
        this.isChargingJump = true;
        this.jumpHoldTimer = 0;
        this.jumpCharge = 0;
      } else if (this.coyoteTimer > 0) {
        this.executeJump(0);
      } else {
        this.jumpBufferTimer = GAMEPLAY_CONFIG.ground.jumpBufferSec;
      }
      return;
    }

    if (this.isChargingJump) return;
    if (this.keybinds.isActionCode('grabCatch', code)) {
      if (this.heldItem) {
        this.releaseHeldItem(false);
      } else if (!this.tryCatchIncomingBolt()) {
        this.tryGrabNearest();
      }
      return;
    }

    if (this.keybinds.isActionCode('pushProp', code) && !this.heldItem) {
      this.tryPushNearest();
      return;
    }

    if (this.keybinds.isActionCode('throwCharge', code) && this.heldItem) {
      if (this.heldItem.kind === 'civilian') return;
      this.isChargingThrow = true;
      this.throwCharge = 0.08;
      return;
    }

    if (this.keybinds.isActionCode('lightAttack', code)) {
      this.triggerLightStrike();
      return;
    }
    if (this.keybinds.isActionCode('chargedAttack', code)) {
      this.triggerChargedStrike();
      return;
    }
    if (this.keybinds.isActionCode('rush', code)) {
      this.triggerRush();
      return;
    }
    if (this.keybinds.isActionCode('dodge', code)) {
      this.triggerDodge();
      return;
    }

    if (this.keybinds.isActionCode('impactSlam', code) && !this.isGrounded && !this.isImpactDiving) {
      if (!this.canCancelImpactRecovery()) return;
      const sup = this.locomotionSupport(this.position, 0.2);
      if (this.position.length() - sup.radius >= GAMEPLAY_CONFIG.impactSlam.minHeightToTrigger) {
        this.takeoffTimer = 0;
        this.boostRamp = 0;
        this.impactRecoveryTimer = 0;
        this.isImpactDiving = true;
        this.fallPeakR = Math.max(this.fallPeakR, this.position.length());
        const vRad = this.velocity.dot(this.heroUp);
        this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -vRad).multiplyScalar(0.35);
        this.velocity.copy(this._velTan).addScaledVector(this.heroUp, -GAMEPLAY_CONFIG.impactSlam.diveSpeed);
        this.motionState = 'aterrizaje_impacto';
        this.sound.playTakeoff(0.95);
        this.cameraRig.addShake(0.2, settings);
      }
    }
  }

  public onKeyUp(code: string): void {
    this.keys.delete(code);

    if (this.keybinds.isActionCode('jumpAscend', code) && this.isChargingJump) {
      this.isChargingJump = false;
      if (!this.isFlying && (this.isGrounded || this.coyoteTimer > 0)) {
        this.executeJump(this.jumpCharge);
      }
      this.jumpCharge = 0;
      this.jumpHoldTimer = 0;
    }

    if (this.keybinds.isActionCode('throwCharge', code) && this.isChargingThrow) {
      this.isChargingThrow = false;
      this.trajectoryLine.visible = false;
      if (this.heldItem) {
        this.releaseHeldItem(true, this.throwCharge < 0.25 ? 0.12 : this.throwCharge);
      }
      this.throwCharge = 0;
    }
  }

  private executeJump(chargeRatio: number): void {
    const g = GAMEPLAY_CONFIG.ground;
    const jumpVel = THREE.MathUtils.lerp(g.baseJumpVel, g.superJumpMaxVel, Math.pow(chargeRatio, 0.9));
    const vRad = this.velocity.dot(this.heroUp);
    this.velocity.addScaledVector(this.heroUp, jumpVel - vRad);
    this.isGrounded = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.groundSupportColliderId = null;
    this.fallPeakR = this.position.length();
    this.motionState = 'salto';
    this.sound.playTakeoff(0.55 + chargeRatio * 0.45);
    this.vfx.spawnShockwave(
      this.position,
      1.8 + chargeRatio * 2.4,
      this.hero.heroId === 'H02' ? 0x20e39b : 0xdfe5ec,
      true,
      0.32
    );
  }

  private startTakeoff(): void {
    const wasGrounded = this.isGrounded;
    this.isSwimming = false;
    this.isFlying = true;
    this.isGrounded = false;
    this.groundSupportColliderId = null;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.isChargingJump = false;
    this.jumpCharge = 0;
    this.jumpHoldTimer = 0;
    this.impactRecoveryTimer = 0;
    this.landingTimer = 0;
    this.boostRamp = 0;
    this.airCatchPoseTimer = wasGrounded ? 0 : AIR_CATCH_POSE_DURATION_SEC;

    const vRad = this.velocity.dot(this.heroUp);
    if (wasGrounded) {
      this.takeoffTimer = GAMEPLAY_CONFIG.flight.takeoffDuration;
      if (vRad < GAMEPLAY_CONFIG.flight.takeoffUpVel) {
        this.velocity.addScaledVector(this.heroUp, GAMEPLAY_CONFIG.flight.takeoffUpVel - vRad);
      }
      this.motionState = 'despegue';
      this.vfx.emitTakeoff(this.position, this.hero.heroId);
      this.sound.playTakeoff(1.0);
    } else {
      this.takeoffTimer = 0;
      // The flight controller arrests a fall over several steps, retaining entry momentum.
      const tanSpeed = this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -this.velocity.dot(this.heroUp)).length();
      this.motionState = tanSpeed > 3.5 ? 'vuelo_desplazamiento' : 'vuelo_estacionario';
      this.sound.playTakeoff(0.7);
    }
  }

  private getAttackDirectionAndLunge(lungeSpeed: number): THREE.Vector3 {
    const origin = this.position.clone().addScaledVector(this.heroUp, 1.15);
    const fwd = this.isFlying || this.isAiming ? this.cameraRig.getLookDirection() : this.cameraRig.getFlatForward();
    this.aimAssist.melee(origin,fwd,this.lockedTarget);
    const tan = fwd.clone().addScaledVector(this.heroUp, -fwd.dot(this.heroUp));
    if (tan.lengthSq() > 1e-4) this.heroForward.copy(tan).normalize();
    this.velocity.addScaledVector(fwd, lungeSpeed * (this.aimAssist.meleeTarget ? .85 : .55));
    this.attackDirection.copy(fwd);
    return fwd;
  }

  private targetCenter(e: EnemyUnit): THREE.Vector3 {
    if (e.colossus) return this.enemies.colossusAimPoint(e, e === this.lockedTarget ? this.lockedPart : 'body');
    return e.position.clone().addScaledVector(e.up, e.kind === 'robot_heavy' ? 1.25 : 0.65);
  }

  public selectTarget(cycle = false): void {
    if (cycle && this.lockedTarget?.colossus && this.lockedTarget.alive) {
      const arms = this.lockedTarget.colossus.arms;
      const parts: ColossusPart[] = ['body'];
      if (arms.leftArm.attached) parts.push('leftArm');
      if (arms.rightArm.attached) parts.push('rightArm');
      this.lockedPart = parts[(parts.indexOf(this.lockedPart) + 1) % parts.length];
      return;
    }
    this.lockedPart = 'body';
    if (this.lockedTarget && !cycle) { this.lockedTarget = null; return; }
    const origin = this.position.clone().addScaledVector(this.heroUp, 1.5);
    const view = this.cameraRig.getLookDirection();
    const candidates = this.enemies.enemies.filter(e => {
      if (!e.alive || e.isHeld) return false;
      const end = this.targetCenter(e), to = end.clone().sub(origin), d = to.length();
      return d < 110 && d > 0.1 && (cycle || to.normalize().dot(view) > 0.15) &&
        this.collision.raycastSolid(origin, end, ['npc']).distance >= d - 0.4;
    }).sort((a,b) => {
      const score = (e: EnemyUnit) => {
        const v = this.targetCenter(e).sub(origin); return (1-v.clone().normalize().dot(view))*40 + v.length()*0.15;
      };
      return score(a)-score(b);
    });
    const index = candidates.indexOf(this.lockedTarget!);
    this.lockedTarget = candidates.length ? candidates[cycle ? (index + 1) % candidates.length : 0] : null;
    this.lockOccludedTime = 0;
  }

  private updateTarget(dt: number): void {
    const e = this.lockedTarget;
    if (!e) return;
    if (e.colossus && this.lockedPart !== 'body' && !e.colossus.arms[this.lockedPart].attached) this.lockedPart = 'body';
    if (!e.alive || e.isHeld || e.position.distanceTo(this.position) > 145) { this.lockedTarget = null; return; }
    const origin = this.position.clone().addScaledVector(this.heroUp, 1.5), end = this.targetCenter(e);
    const blocked = this.collision.raycastSolid(origin, end, ['npc']).distance < origin.distanceTo(end) - 0.5;
    this.lockOccludedTime = blocked ? this.lockOccludedTime + dt : 0;
    if (this.lockOccludedTime > 1.1) this.lockedTarget = null;
  }

  private updateLaser(dt: number): void {
    this.opticBurns.update(dt,this.burnContact);
    if (this.laserOverheated && this.laserHeat < 0.25) this.laserOverheated = false;
    this.laserActive = (this.keybinds.isActionDown('laser', this.keys) || this.gamepadLaserHeld) && !this.laserOverheated && !this.heldItem &&
      !this.isChargingJump && !this.isImpactDiving && this.impactRecoveryTimer <= 0 && this.combatState === 'none';
    this.laserHeat = THREE.MathUtils.clamp(this.laserHeat + dt * (this.laserActive ? 0.22 : -0.3), 0, 1);
    if (this.laserHeat >= 1) { this.laserOverheated = true; this.laserActive = false; }
    this.sound.setOpticBlast(this.laserActive, Math.min(1,this.laserElapsed / 0.3));
    if (!this.laserActive) {
      this.laserTick = this.laserElapsed = 0;
      this.opticBlast.hide();
      const preview = this.isAiming && !this.lockedTarget && !this.heldItem && !this.laserOverheated
        && !this.isChargingJump && !this.isImpactDiving && this.combatState === 'none';
      if (!preview) { this.aimAssist.releaseLaser();return; }
    } else this.laserElapsed += dt;
    // Pose-local eye socket, transformed by authoritative fixed-step root.
    // Render interpolation must never move the physics emitter.
    this.hero.root.updateMatrixWorld(true);
    const socket = this.hero.root.worldToLocal(this.hero.getEyeWorldPosition(0));
    const start = this.laserOrigin.copy(socket).applyQuaternion(this.heroQuat).add(this.position);
    const camera = this.cameraRig.camera;
    const aimPoint = this.opticAim;
    if (this.lockedTarget) {
      this.aimAssist.releaseLaser();
      aimPoint.copy(this.targetCenter(this.lockedTarget));
    }
    else {
      const cameraDir = camera.getWorldDirection(this.opticToTarget);
      const cameraHit = this.opticTrace.cast(camera.position,cameraDir,true,
        this.laserActive ? OPTIC_RANGE_M : LASER_ASSIST_REACH + camera.position.distanceTo(start));
      const sight = this.enemies.raycastColossus(camera.position,cameraDir,cameraHit.distance);
      aimPoint.copy(sight?.point ?? cameraHit.point);
      if (sight) this.aimAssist.releaseLaser();
      else this.aimAssist.laser(this.cameraRig,start,cameraDir,aimPoint,dt);
    }
    if (!this.laserActive) return;
    const dir = this.laserDirection.subVectors(aimPoint, start).normalize();
    // Turn before emitting; firing backward through the head is never valid.
    const tangent = dir.clone().addScaledVector(this.heroUp,-dir.dot(this.heroUp));
    if (tangent.lengthSq() > 0.01 && tangent.normalize().dot(this.heroForward) < 0.25) {
      this.laserActive = false; this.laserTick = 0; this.opticBlast.hide(); this.sound.setOpticBlast(false); return;
    }
    const hit = this.opticTrace.cast(start,dir);
    const colossusHit = this.enemies.raycastColossus(start, dir, hit.distance);
    let nearest: EnemyUnit | null = null, distance = hit.distance;
    for (const e of this.enemies.enemies) {
      if (!e.alive || e.isHeld || e.colossus) continue;
      const to = this.targetCenter(e).sub(start), along = to.dot(dir);
      const radius = e.radius + 0.2;
      const missSq = to.lengthSq() - along * along;
      if (along <= 0 || missSq > radius * radius) continue;
      const entry = Math.max(0, along - Math.sqrt(radius * radius - missSq));
      if (entry < distance) { nearest = e; distance = entry; }
    }
    const hitGiant = colossusHit && colossusHit.distance < distance;
    this.laserEnd.copy(start).addScaledVector(dir, hitGiant ? colossusHit.distance : distance);
    this.laserContact = !!hitGiant || nearest !== null || hit.id !== null;
    this.opticCollider = hitGiant ? colossusHit.enemy.id : (nearest?.id ?? hit.id);
    this.opticSurface = hitGiant || nearest ? null : hit.surface;
    this.laserTick -= dt;
    if (this.laserTick > 0) return;
    this.laserTick += 0.1;
    const attackId = `optic_${++this.attackCounter}`;
    if (hitGiant) this.enemies.hitColossusLaser(colossusHit, attackId);
    else if (nearest) this.enemies.applyDamage(nearest, 7, dir.clone().multiplyScalar(4.5), attackId, { isHeavy: true, hitFromDir: dir });
    else if (hit.id) {
      const heat=this.opticBurns.touch(hit) ?? 0;
      if(hit.tag==='building' && hit.id.startsWith('nature_') && heat>=.99) this.callbacks.onOpticNatureHit?.(hit.id,48,dir);
      if (hit.id !== 'ocean' && hit.id !== 'terrain') {
        const cutting = this.callbacks.onLaserSolid?.(hit.id,hit.point);
        // Heat a combustible surface before it fails; pressure still drives rigid objects.
        if (!cutting && hit.surface !== 'wood')
          this.destructibles.applyImpactDamage({source:'player',pos:hit.point,dir,radius:.85,force:30,speed:35,attackId},hit.id);
        this.destructibles.applyPushToProp(hit.id, dir, 2.5);
        if (hit.tag === 'vehicle') {
          const vehicle=this.vehicles.vehicles.find(v=>v.colliderId===hit.id);
          if(vehicle)this.vehicles.applyDamage(vehicle,7,attackId,this.opticToTarget.copy(dir).multiplyScalar(2.5));
        }
        if (hit.tag === 'npc') this.npcs.applyImpulseAt(hit.point,this.opticToTarget.copy(dir).multiplyScalar(3),1.1);
      }
    }
    if (this.laserContact && this.opticSurface !== 'water') {
      const tint = this.opticSurface === 'metal' ? 0xffcc71 : this.opticSurface === 'wood' ? 0xaf7651 : 0xbfaaa0;
      this.vfx.emitDustBurst(this.laserEnd,2,tint);
    }
  }

  private updateLaserPresentation(): void {
    if (!this.laserActive) { this.opticBlast.hide(); return; }
    this.hero.root.updateMatrixWorld(true);
    const start = this.hero.getEyeWorldPosition(0);
    // Same endpoint as damage; only the root interpolation shifts the emitter.
    this.opticBlast.update(start, this.laserEnd, this.laserContact, Math.min(1, this.laserElapsed / 0.3), this.laserElapsed,this.opticSurface);
  }

  public get trackingAim(): boolean { return this.aimAssist.laserTarget !== null; }

  public getOpticStateForQa() {
    return { origin: this.laserOrigin.toArray(), end: this.laserEnd.toArray(), contact: this.laserContact,
      assistedTarget: this.aimAssist.laserTarget?.id ?? null, correctionDeg: this.aimAssist.laserCorrection,
      meleeTarget: this.aimAssist.meleeTarget?.id ?? null, meleeObject: this.aimAssist.meleeObject, meleeCorrectionDeg: this.aimAssist.meleeCorrection,
      range:OPTIC_RANGE_M, collider:this.opticCollider, surface:this.opticSurface, burns:this.opticBurns.snapshot(),
      visualOrigin: this.opticBlast.muzzlePosition.toArray(), visualEnd: this.opticBlast.endPosition.toArray() };
  }

  private triggerLightStrike(): void {
    if((this.combatState==='light'||this.combatState==='charged') && this.combatDuration-this.combatTimer<=GAMEPLAY_CONFIG.combat.strikeBufferSec && !this.heldItem) {
      this.bufferedStrike='light';return;
    }
    if (this.heldItem || this.combatState !== 'none' || this.isImpactDiving || this.isChargingJump || this.isChargingThrow || this.impactRecoveryTimer > 0 || this.laserActive) return;
    this.throwReleaseTimer = 0;
    this.combatState = 'light';
    this.combatTimer = 0;
    this.combatDuration = 0.24;
    this.combatHitApplied = false;
    this.comboStep = (this.comboStep % 3) + 1;
    this.comboResetTimer = 1.25;
    this.sound.playPunch(false);
    this.getAttackDirectionAndLunge(10.5);
  }

  private triggerChargedStrike(): void {
    if((this.combatState==='light'||this.combatState==='charged') && this.combatDuration-this.combatTimer<=GAMEPLAY_CONFIG.combat.strikeBufferSec && !this.heldItem) {
      this.bufferedStrike='charged';return;
    }
    if (this.heldItem || this.combatState !== 'none' || this.isImpactDiving || this.isChargingJump || this.isChargingThrow || this.impactRecoveryTimer > 0 || this.laserActive) return;
    this.throwReleaseTimer = 0;
    this.combatState = 'charged';
    this.combatTimer = 0;
    this.combatDuration = 0.42;
    this.combatHitApplied = false;
    this.getAttackDirectionAndLunge(13.0);
  }

  private triggerDodge(gp?: GamepadSnapshot): void {
    if (this.combatState === 'dodge' || this.isImpactDiving || this.impactRecoveryTimer > 0) return;
    this.bufferedStrike=null;
    this.isChargingJump = false; this.jumpCharge = 0; this.jumpHoldTimer = 0;
    this.isChargingThrow = false; this.throwCharge = 0; this.isHoldingLeftMouse = false;
    this.combatState = 'dodge';
    this.combatTimer = 0;
    this.combatDuration = 0.28;
    this.dodgeIframes = GAMEPLAY_CONFIG.combat.dodgeIframesSec;
    const { moveF, moveR } = this.getMoveAxes(gp);
    const dir = new THREE.Vector3();
    dir.addScaledVector(this.cameraRig.getFlatForward(this._camFwdFlat), moveF);
    dir.addScaledVector(this.cameraRig.getFlatRight(this._camRightFlat), moveR);
    if (dir.lengthSq() < 0.05) dir.copy(this.cameraRig.getFlatRight(this._camRightFlat));
    dir.normalize();
    this.dodgeSide = dir.dot(this._heroRight.crossVectors(this.heroUp, this.heroForward).normalize());
    this.dodgeForward = dir.dot(this.heroForward);
    const vRad = this.velocity.dot(this.heroUp);
    this.velocity.copy(dir).multiplyScalar(GAMEPLAY_CONFIG.combat.dodgeSpeed).addScaledVector(this.heroUp, vRad);
    this.sound.playDodge();
  }

  private triggerRush(): void {
    if (this.heldItem || this.combatState !== 'none' || this.isImpactDiving || this.isChargingJump || this.isChargingThrow || this.impactRecoveryTimer > 0 || this.laserActive) return;
    this.combatState = 'rush';
    this.combatTimer = 0;
    this.combatDuration = 0.38;
    this.combatHitApplied = false;
    const fwd = this.isFlying ? this.cameraRig.getLookDirection(new THREE.Vector3()) : this.cameraRig.getFlatForward(new THREE.Vector3());
    const tan = fwd.clone().addScaledVector(this.heroUp, -fwd.dot(this.heroUp));
    if (tan.lengthSq() > 1e-4) this.heroForward.copy(tan).normalize();
    this.attackDirection.copy(fwd);
    const along = this.velocity.dot(fwd);
    const impulse = this.isFlying ? 48 : 34;
    this.velocity.addScaledVector(fwd, Math.max(impulse - along, impulse * .32));
    this.sound.playTakeoff(0.8);
    this.vfx.spawnShockwave(this.position.clone().addScaledVector(this.heroUp, 1), 2.8, this.hero.heroId === 'H02' ? 0x20e39b : 0xe4edf5, false, 0.28);
  }

  private punchLooseObject(id: string | null, origin: THREE.Vector3, strike: THREE.Vector3,
    radius: number, forward: THREE.Vector3, impulse: number): boolean {
    const body=id && this.collision.getBoxById(id);
    if (!body || (body.tag!=='crate' && body.tag!=='prop' && body.tag!=='debris')) return false;
    const contact=strike.clone().sub(body.origin).applyQuaternion(body.invQuat);
    contact.set(THREE.MathUtils.clamp(contact.x,body.minX,body.maxX),
      THREE.MathUtils.clamp(contact.y,body.minY,body.maxY),THREE.MathUtils.clamp(contact.z,body.minZ,body.maxZ));
    contact.applyQuaternion(body.quat).add(body.origin);
    if(contact.distanceToSquared(strike)>radius*radius) return false;
    const line=this.collision.raycastSolid(origin,contact);
    if(line.colliderId && line.colliderId!==id && origin.distanceTo(contact)-line.distance>.025) return false;
    return this.destructibles.applyPushToProp(body.id,forward,impulse);
  }

  private resolveCombatHit(kind: 'light' | 'charged' | 'rush'): void {
    const atkId = `hero_atk_${++this.attackCounter}`;
    const fwd = this.attackDirection.clone().normalize();
    const origin = this.position.clone().addScaledVector(this.heroUp,1.15);
    const strikeCenter = origin.clone().addScaledVector(fwd,1.9);

    const cfg = GAMEPLAY_CONFIG.combat;
    const finisher=kind==='light'&&this.comboStep===3;
    const damageScale=finisher?GAMEPLAY_CONFIG.combat.comboFinisherDamageScale:1;
    const knockScale=finisher?GAMEPLAY_CONFIG.combat.comboFinisherKnockScale:1;
    const damage = kind === 'light' ? cfg.lightDamage : kind === 'rush' ? cfg.rushDamage : cfg.chargedDamage;
    const knock = kind === 'light' ? cfg.lightKnock : kind === 'rush' ? cfg.rushKnock : cfg.chargedKnock;
    const force = kind === 'light' ? 8 : kind === 'rush' ? 28 : 40;
    const radius = kind === 'light' ? 2.4 : 3.2;

    this.npcs.applyImpulseAt(strikeCenter, fwd.clone().multiplyScalar(kind === 'light' ? 6 : 15).addScaledVector(this.heroUp, 3), radius);
    const eHits = this.enemies.applyAreaStrike(strikeCenter, fwd, radius, damage*damageScale, knock*knockScale, atkId, kind !== 'light'||finisher, true);
    const dHits = this.destructibles.applyImpactDamage({
      source: 'player',
      pos: strikeCenter,
      dir: fwd,
      radius: radius * 0.95,
      force,
      speed: knock,
      attackId: atkId,
    });

    for (const v of this.vehicles.vehicles) {
      if (v.mode === 'held') continue;
      if (v.position.distanceTo(strikeCenter) < radius + v.radius) {
        const push = fwd.clone().multiplyScalar(kind === 'light' ? 7 : 22).addScaledVector(this.heroUp, kind === 'light' ? 1 : 5.5);
        this.vehicles.applyDamage(v, kind === 'light' ? 8 : 26, atkId, push);
      }
    }

    const pushed = kind !== 'rush' && this.punchLooseObject(this.aimAssist.meleeObject,origin,strikeCenter,radius,fwd,force);
    if (eHits > 0 || dHits > 0 || pushed) {
      this.comboCount += eHits;
      this.lastCombatTime = performance.now() / 1000;
      this.npcs.notifyThreat(strikeCenter, 26);
      this.vfx.spawnShockwave(strikeCenter, kind === 'light' ? (finisher?2.9:2.0) : 3.6, this.hero.heroId === 'H02' ? 0x20e39b : 0xf4f0e8, false, 0.25);
      if (kind !== 'light'||finisher) {
        this.sound.playPunch(true);
        this.vfx.emitDustBurst(strikeCenter, 10);
      }
    } else if (kind === 'charged') {
      this.sound.playPunch(true);
    }
  }

  private tryCatchIncomingBolt(): boolean {
    const heroCenter = this._centerScratch.copy(this.position).addScaledVector(this.heroUp, 1.1);
    const bolt = this.enemies.findNearestCatchableBolt(heroCenter, GAMEPLAY_CONFIG.superStrength.catchReach);
    if (!bolt) return false;
    this.enemies.catchBolt(bolt);
    const orbMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.36, 12, 12),
      new THREE.MeshBasicMaterial({ color: this.hero.heroId === 'H02' ? 0x20e39b : 0xfbbf24 })
    );
    this.scene.add(orbMesh);
    this.heldItem = { kind: 'caught_bolt', mesh: orbMesh, pos: bolt.pos.clone() };
    this.initializeCarryPose();
    this.sound.playGrab();
    this.vfx.spawnShockwave(heroCenter, 2.2, 0x38bdf8, false, 0.25);
    return true;
  }

  private tryPushNearest(): void {
    const fwd = this.cameraRig.getFlatForward(this._camFwdFlat);
    const pushPos = this._centerScratch.copy(this.position).addScaledVector(this.heroUp, 1.0).addScaledVector(fwd, 1.8);
    const maxR = GAMEPLAY_CONFIG.superStrength.pushReach;
    const cols = this.collision.queryNear(pushPos.x, pushPos.y, pushPos.z, maxR + 4);

    let bestCol: (typeof cols)[number] | null = null;
    let bestDist = maxR;
    const localP = new THREE.Vector3();
    for (const c of cols) {
      if (!c.isSolid) continue;
      if (c.tag !== 'vehicle' && c.tag !== 'crate' && c.tag !== 'debris') continue;
      localP.subVectors(pushPos, c.origin).applyQuaternion(c.invQuat);
      const cx = THREE.MathUtils.clamp(localP.x, c.minX, c.maxX);
      const cy = THREE.MathUtils.clamp(localP.y, c.minY, c.maxY);
      const cz = THREE.MathUtils.clamp(localP.z, c.minZ, c.maxZ);
      const d = Math.hypot(localP.x - cx, localP.y - cy, localP.z - cz);
      if (d < bestDist) {
        bestDist = d;
        bestCol = c;
      }
    }

    const opponent = this.enemies.findNearestGrabbableEnemy(pushPos, bestDist, true);
    if (opponent) {
      const impulse = fwd.clone().multiplyScalar(GAMEPLAY_CONFIG.superStrength.pushImpulse)
        .addScaledVector(this.heroUp, opponent.enemy.colossus ? 7 : 4);
      opponent.enemy.throwAttackId = `hero_push_${++this.attackCounter}`;
      this.enemies.onReleasedEnemy(opponent.enemy, impulse, true);
      this.sound.playPunch(false);
      this.vfx.spawnShockwave(pushPos, opponent.enemy.colossus ? 4 : 2, 0xe2e8f0, false, .25);
      return;
    }
    if (!bestCol) return;
    if (bestCol.tag === 'vehicle') {
      if (this.vehicles.applyPushFromHero(bestCol.id, fwd, GAMEPLAY_CONFIG.superStrength.pushImpulse)) {
        this.sound.playPunch(false);
        this.vfx.spawnShockwave(pushPos, 2.0, 0xe2e8f0, false, 0.25);
      }
    } else if (this.destructibles.applyPushToProp(bestCol.id, fwd, GAMEPLAY_CONFIG.superStrength.pushImpulse)) {
      this.sound.playPunch(false);
      this.vfx.spawnShockwave(pushPos, 2.0, 0xe2e8f0, false, 0.25);
    }
  }

  private findNearestGrabbable(requireClearPath=false): { label: string; kind: string; ref: unknown; dist: number } | null {
    const heroCenter = this._centerScratch.copy(this.position).addScaledVector(this.heroUp, 1.0);
    let best: { label: string; kind: string; ref: unknown; dist: number } | null = null;
    let bestD = GAMEPLAY_CONFIG.superStrength.grabReach;

    for (const c of this.npcs.agents) {
      if (c.state !== 'need_help') continue;
      const d = c.position.distanceTo(this.position);
      if (d < bestD) {
        bestD = d;
        best = { label: c.name, kind: 'civilian', ref: c, dist: d };
      }
    }
    if (best) return best;

    const grabEnemy = this.enemies.findNearestGrabbableEnemy(heroCenter, bestD, requireClearPath);
    if (grabEnemy) {
      bestD = grabEnemy.distance;
      best = { label: `Levantar ${grabEnemy.enemy.name}`, kind: 'enemy', ref: grabEnemy.enemy, dist: bestD };
    }

    for (const v of this.vehicles.vehicles) {
      if (v.mode === 'held') continue;
      const d = v.position.distanceTo(heroCenter);
      if (d < bestD) {
        bestD = d;
        best = { label: `${v.label} (${v.mass.toFixed(1)}t)`, kind: 'vehicle', ref: v, dist: d };
      }
    }

    for (const sp of this.destructibles.sharedProps) {
      if (sp.isHeld || sp.broken || sp.worldSourceId || (sp.breakage && !this.collision.getBoxById(sp.colliderId))) continue;
      const d = sp.position.distanceTo(heroCenter);
      if (d < bestD) {
        bestD = d;
        best = { label: `${sp.label} (${sp.mass.toFixed(1)}t)`, kind: 'prop', ref: sp, dist: d };
      }
    }

    if(this.worldPickups) {
      const scenery=this.worldPickups.nearest(heroCenter,bestD,requireClearPath);
      return scenery ? {label:scenery.label,kind:scenery.prop?'prop':'worldPickup',ref:scenery.prop??scenery.id,dist:scenery.dist} : best;
    }

    const stone = this.callbacks.nearbyStone?.(heroCenter, bestD);
    return stone && stone.distance<bestD ? { label: 'Levantar roca', kind: 'stone', ref: stone.id, dist: stone.distance } : best;
  }

  private tryGrabNearest(): void {
    const found = this.findNearestGrabbable(true);
    if (!found) return;

    if (found.kind === 'vehicle') {
      const v = found.ref as UnifiedVehicle;
      this.heldItem = { kind: 'vehicle', ref: v };
      this.vehicles.onGrabbed(v);
    } else if (found.kind === 'prop' || found.kind === 'stone') {
      const p = found.kind === 'stone' ? this.callbacks.onLiftStone?.(found.ref as string) : found.ref as SharedPhysicsProp;
      if (!p) return;
      this.heldItem = { kind: 'prop', ref: p };
      p.isHeld = true;
      p.asleep = false;
      p.wasThrown = false;
      p.throwAttackId = undefined;
      this.destructibles.updatePropCollider(p);
    } else if (found.kind === 'worldPickup') {
      const prop=this.worldPickups?.take(found.ref as string);
      if(!prop) return;
      this.holdWorldPickup(prop);
      if(prop.kind==='tree_log') this.sound.playTreeFall();
    } else if (found.kind === 'enemy') {
      const e = found.ref as EnemyUnit;
      this.enemies.onGrabbedEnemy(e);
      if (this.lockedTarget === e) this.lockedTarget = null;
      this.heldItem = { kind: 'enemy', ref: e };
    } else if (found.kind === 'civilian') {
      const civ = found.ref as NpcAgent;
      civ.state = 'carried';
      this.heldItem = { kind: 'civilian', ref: civ };
      this.collision.removeBoxById(`npc_${civ.id}`);
    }
    this.initializeCarryPose();
    this.sound.playGrab();
  }

  public holdWorldPickup(prop: SharedPhysicsProp) {
    prop.isHeld=true;prop.asleep=false;prop.wasThrown=false;prop.throwAttackId=undefined;
    this.heldItem={kind:'prop',ref:prop};
    this.destructibles.updatePropCollider(prop);
    this.initializeCarryPose();
  }

  private initializeCarryPose(): void {
    const item = this.heldItem;
    if (!item) return;
    const mesh = item.kind === 'caught_bolt' ? item.mesh : item.ref.mesh;
    this._carryPreviousPosition.copy(item.kind === 'caught_bolt' ? item.pos : item.ref.position);
    this._carryRotation.copy(mesh.quaternion);
    this._carryPreviousRotation.copy(this._carryRotation);
  }

  /** The reference origin is at the feet of people and grounded robots. */
  private getCarryBody(item: HeldItem): { origin: THREE.Vector3; originOffsetY: number; colliderId?: string } {
    if (item.kind === 'caught_bolt') {
      this._carryHalf.setScalar(0.36);
      return { origin: item.pos, originOffsetY: 0 };
    }
    if (item.kind === 'civilian') {
      this._carryHalf.set(0.29, 0.83, 0.29);
      return { origin: item.ref.position, originOffsetY: 0.83, colliderId: `npc_${item.ref.id}` };
    }
    if (item.kind === 'enemy') {
      const half = item.ref.height / 2;
      this._carryHalf.set(item.ref.radius, half, item.ref.radius);
      return { origin: item.ref.position, originOffsetY: item.ref.colossus || item.ref.kind === 'robot_heavy' ? half : half - 0.5 };
    }
    if (item.kind === 'vehicle') {
      const v = item.ref;
      this._carryHalf.set(v.halfWidth, v.halfHeight, v.halfLength);
    } else {
      const p = item.ref;
      const horizontal = p.kind === 'tree_log' ? 0.65 : p.radius;
      if(p.collisionHalfExtents) this._carryHalf.copy(p.collisionHalfExtents);
      else this._carryHalf.set(p.radius, p.halfHeight, horizontal);
    }
    return { origin: item.ref.position, originOffsetY: 0, colliderId: item.ref.colliderId };
  }

  private sweepCarryPose(item: HeldItem, destination: THREE.Vector3, targetRotation: THREE.Quaternion) {
    const { origin, originOffsetY, colliderId } = this.getCarryBody(item);
    if (item.kind==='prop' && item.ref.worldSourceId && this._carryRotation.angleTo(targetRotation)>.09) {
      // Lift the trunk clear of the soil while tipping it. A full quarter-turn at the base
      // would put a conservative rotation envelope underground and prevent that turn forever.
      targetRotation=this.liftStepRotation.copy(this._carryRotation).rotateTowards(targetRotation,.09);
      const support=this.collision.getSupportBelow(destination,this.heroUp,.18,0,colliderId,undefined,this.waterSupport());
      const inverse=targetRotation.clone().invert();
      const local=this.liftLocalUp.copy(this.heroUp).applyQuaternion(inverse);
      const height=Math.abs(local.x)*this._carryHalf.x+Math.abs(local.y)*this._carryHalf.y+Math.abs(local.z)*this._carryHalf.z;
      const required=support.radius+height+this._carryHalf.length()*.32+.06;
      if(destination.length()<required)destination.setLength(required);
    }
    const currentUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this._carryRotation);
    const targetUp = this._carryUp.set(0, 1, 0).applyQuaternion(targetRotation);
    const center = origin.clone().addScaledVector(currentUp, originOffsetY);
    const delta = destination.clone().addScaledVector(targetUp, originOffsetY).sub(center);
    this._carryIgnore.clear();
    if (colliderId) this._carryIgnore.add(colliderId);
    const result = this.collision.sweepOrientedBody(center, delta, this._carryHalf,
      this._carryRotation, targetRotation, this._carryIgnore, false, this.waterSupport());
    if (result.rotated) this._carryRotation.copy(targetRotation);
    origin.copy(result.position).addScaledVector(result.rotated ? targetUp : currentUp, -originOffsetY);
    return { origin, hitSolid: result.hitSolid };
  }

  private getCarryContacts(item: HeldItem): CarryContacts | undefined {
    if (item.kind === 'enemy' && item.ref.colossus) return item.ref.colossus.soleGrip;
    if (this.isShielding || this.hero.heroId === 'H02') return undefined;
    return item.kind === 'vehicle' || item.kind === 'prop' ? item.ref.carryContacts : undefined;
  }

  public getHeldGripForQa() {
    if (!this.heldItem || !this.hasPresentedGrip) return null;
    return {
      wrists: this.hero.getGrippingPalms().map(point => point.toArray()),
      contacts: this.presentedGrip.map(point => point.toArray()),
    };
  }

  private updateCarriedBody(): void {
    const item = this.heldItem;
    if (!item) return;
    const origin = item.kind === 'caught_bolt' ? item.pos : item.ref.position;
    this._carryPreviousPosition.copy(origin);
    this._carryPreviousRotation.copy(this._carryRotation);
    this._carryTargetRotation.copy(this.heroQuat);
    let forward: number;
    let height: number;
    if (item.kind === 'civilian') {
      forward = 0.58;
      height = 1.05;
    } else if (item.kind === 'enemy') {
      forward = 0.9;
      height = 2.2;
    } else if (item.kind === 'caught_bolt') {
      forward = 0.8;
      height = 1.5;
    } else {
      forward = this.isShielding ? 1.45 : this.isFlying ? 1.12 : 0.92;
      height = this.isShielding ? 1.15 : (this.isFlying ? 2.3 : 2.22) + item.ref.halfHeight * 0.55;
      if (!this.isShielding && item.kind === 'vehicle') {
        this._carryTargetRotation.multiply(new THREE.Quaternion().setFromAxisAngle(UP_Y, Math.PI / 2));
      }
    }
    this._desiredCarry.copy(this.position).addScaledVector(this.heroForward, forward).addScaledVector(this.heroUp, height);
    const contacts = this.getCarryContacts(item);
    if (contacts) {
      // Place the actual grip surface over the hero before sweeping the rigid body.
      this.carryContactOffset.copy(contacts[0]).lerp(contacts[1], 0.5).applyQuaternion(this._carryTargetRotation);
      this._desiredCarry.copy(this.position).addScaledVector(this.heroUp, 2.10)
        .addScaledVector(this.heroForward, this.isFlying ? 0.27 : 0.23).sub(this.carryContactOffset);
    }
    const result = this.sweepCarryPose(item, this._desiredCarry, this._carryTargetRotation);
    if (result.hitSolid && item.kind !== 'caught_bolt' && result.origin.distanceToSquared(this._desiredCarry) > 0.18 ** 2) {
      const bodyDisplacement = result.origin.clone().sub(this._desiredCarry);
      // A ceiling or corner should stop the pair. Avoid teleporting the hero
      // if the object starts far away just after the grab.
      if (this._carryPreviousPosition.distanceToSquared(this.position) < 4.5 ** 2) {
        const phys = GAMEPLAY_CONFIG.physics;
        const correction = this.collision.sweepMove(this.position, bodyDisplacement.clampLength(0, 0.55),
          phys.heroRadius, phys.heroHeight, undefined, false, this.waterSupport());
        this.position.copy(correction.position);
        getUpAt(this.position, this.heroUp);
        this.velocity.multiplyScalar(0.35);
      }
    }
    if (item.kind !== 'caught_bolt' && item.kind !== 'civilian') item.ref.velocity.copy(this.velocity);
    if (item.kind === 'vehicle' || item.kind === 'civilian' || item.kind === 'enemy') {
      item.ref.up.set(0, 1, 0).applyQuaternion(this._carryRotation);
      item.ref.forward.set(0, 0, 1).applyQuaternion(this._carryRotation);
    }
  }

  private getThrowMass(): number {
    if (!this.heldItem) return 1;
    if (this.heldItem.kind === 'vehicle') return this.heldItem.ref.mass;
    if (this.heldItem.kind === 'prop') return this.heldItem.ref.mass;
    if (this.heldItem.kind === 'enemy') return this.heldItem.ref.colossus ? 9 : 1.3;
    return 0.6;
  }

  private computeThrowVelocity(charge: number): THREE.Vector3 {
    const aimDir = this.cameraRig.getLookDirection(new THREE.Vector3());
    aimDir.addScaledVector(this.heroUp, 0.14).normalize();
    const cfg = GAMEPLAY_CONFIG.superStrength;
    const massScale = 1 / (0.65 + this.carryEffort(this.getThrowMass()) * 0.25);
    const speed = Math.min(
      GAMEPLAY_CONFIG.physics.maxPropSpeed,
      THREE.MathUtils.lerp(cfg.quickThrowSpeed, cfg.chargedThrowMaxSpeed, Math.pow(charge, 0.85)) * massScale
    );
    // A locked throw uses the shallow ballistic arc. Gravity, sweeping and every
    // intervening obstacle still decide whether the projectile actually lands.
    if (this.lockedTarget?.colossus && this.heldItem?.kind === 'prop') {
      const delta = this.targetCenter(this.lockedTarget).sub(this.heldItem.ref.position);
      const rise = delta.dot(this.heroUp);
      delta.addScaledVector(this.heroUp, -rise);
      const span = delta.length(), gravity = GAMEPLAY_CONFIG.physics.gravity, v2 = speed * speed;
      const discriminant = v2 * v2 - gravity * (gravity * span * span + 2 * rise * v2);
      if (span > .1 && discriminant >= 0) {
        const slope = (v2 - Math.sqrt(discriminant)) / (gravity * span);
        aimDir.copy(delta).multiplyScalar(1 / span).addScaledVector(this.heroUp, slope).normalize();
      }
    }
    return aimDir.multiplyScalar(speed).addScaledVector(this.velocity, 0.28);
  }

  public releaseHeldItem(throwIt: boolean, charge = 0): void {
    if (!this.heldItem) return;
    const item = this.heldItem;
    if (item.kind === 'vehicle' || item.kind === 'prop' || item.kind === 'enemy') item.ref.throwAttackId = throwIt ? `hero_throw_${++this.attackCounter}` : undefined;
    const outVel = throwIt ? this.computeThrowVelocity(charge) : this.velocity.clone().multiplyScalar(0.55);
    this.heldItem = null;
    this.isChargingThrow=false;this.throwCharge=0;this.gamepadThrowCharging=false;
    this.isShielding = false;
    this.trajectoryLine.visible = false;
    this.hero.spectralHandGroup.visible = false;

    if (item.kind === 'civilian') {
      const civ = item.ref;
      getUpAt(civ.position, civ.up);
      // Find a reachable support along the actual descent. Never snap through
      // a roof or sideways into a wall when the carry is cancelled.
      const release = this.collision.sweepMove(civ.position,
        civ.up.clone().multiplyScalar(-2.5), 0.29, 1.66, undefined, false);
      civ.position.copy(release.position);
      civ.mesh.position.copy(civ.position);
      civ.state = 'need_help';
      if (!release.hitGround) this.npcs.applyImpulseAt(
        civ.position.clone().addScaledVector(civ.up, 0.85), civ.up.clone().multiplyScalar(-1), 0.25);
      this.sound.playGrab();
      return;
    }

    if (item.kind === 'caught_bolt') {
      this.scene.remove(item.mesh);
      item.mesh.geometry.dispose();
      if (throwIt) {
        const vel = this.computeThrowVelocity(Math.max(0.6, charge));
        const pos = item.pos.clone();
        const dir = vel.clone().normalize();
        const contact = this.collision.raycastSolid(pos, pos.clone().addScaledVector(dir, 12));
        const hitPos = contact.point;
        const atkId = `caught_ret_${++this.attackCounter}`;
        this.enemies.checkProjectileHit(hitPos, vel, 0.45, atkId, 1.6, pos);
        this.destructibles.applyImpactDamage({
          source: 'player',
          pos: hitPos,
          dir: vel.clone().normalize(),
          radius: 3.0,
          force: 32,
          speed: 45,
          attackId: atkId,
        });
        this.vfx.spawnShockwave(hitPos, 3.6, 0x38bdf8, false, 0.35);
        this.sound.playThrow(0.9);
      }
      return;
    }

    if (item.kind === 'vehicle' || item.kind === 'prop') {
      const obj = item.ref;
      this._releasePos
        .copy(this.position)
        .addScaledVector(this.heroForward, obj.radius + 0.75)
        .addScaledVector(this.heroUp, obj.halfHeight + 0.15);
      this.sweepCarryPose(item, this._releasePos, this._carryRotation);
      obj.mesh.position.copy(obj.position);
      obj.mesh.quaternion.copy(this._carryRotation);
    }

    if (item.kind === 'vehicle') {
      this.vehicles.onReleased(item.ref, outVel, throwIt);
    } else if (item.kind === 'prop') {
      const p = item.ref;
      p.isHeld = false;
      p.isShielded = false;
      p.asleep = false;
      p.wasThrown = throwIt;
      p.velocity.copy(outVel);
      if (p.worldSourceId && !throwIt) p.angVel.set(0,0,0);
      else p.angVel.set((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4);
      this.destructibles.updatePropCollider(p);
    } else if (item.kind === 'enemy') {
      this.enemies.onReleasedEnemy(item.ref, outVel, throwIt);
    }

    if (throwIt) {
      this.throwReleaseTimer = 0.36;
      this.sound.playThrow(charge);
      if (this.hero.heroId === 'H02') {
        this.vfx.spawnShockwave(this.position.clone().addScaledVector(this.heroUp, 1.5), 2.8, 0x20e39b, false, 0.3);
      }
    } else {
      this.sound.playGrab();
    }
  }

  public getAltitudeAboveGround(): number {
    const sup = this.locomotionSupport(this.position, 0.3);
    return Math.max(0, this.position.length() - sup.radius);
  }

  private waterSupport(): WaterSupport {
    return 'seabed';
  }

  private locomotionSupport(position: THREE.Vector3, step: number) {
    return this.collision.getSupportBelow(position, this.heroUp, GAMEPLAY_CONFIG.physics.heroRadius, step,
      undefined, undefined, this.waterSupport());
  }

  private excavateLandingFloor(colliderId: string | null, speed: number): void {
    if (!colliderId && terrainDamage.openCrater(this.position, speed)) {
      const support = this.collision.getSupportBelow(this.position, this.heroUp);
      this.position.copy(support.point);
    }
  }

  public getDisplaySpeedMps(): number {
    const actual = this.velocity.length();
    if (!this.isFlying) return actual;
    const cfg = GAMEPLAY_CONFIG.flight.levels[this.speedLevel - 1];
    return actual * (cfg.nominalMps / cfg.actualMps);
  }

  public getHeldLabel(): string | null {
    if (!this.heldItem) return null;
    if (this.heldItem.kind === 'caught_bolt') return 'Proyectil interceptado';
    return 'name' in this.heldItem.ref ? this.heldItem.ref.name : this.heldItem.ref.label;
  }

  private carryEffort(mass: number): number {
    // Super strength limits the handling penalty of exceptionally large scenery.
    return this.heldItem?.kind==='prop' && this.heldItem.ref.worldSourceId && mass>1 ? Math.sqrt(mass) : mass;
  }

  public getHeldMass(): number | null {
    if (!this.heldItem) return null;
    if (this.heldItem.kind === 'vehicle' || this.heldItem.kind === 'prop') return this.heldItem.ref.mass;
    return null;
  }

  public getHeldFragilePct(): number | null {
    if (this.heldItem?.kind === 'prop' && this.heldItem.ref.fragileIntegrity !== undefined) {
      return this.heldItem.ref.fragileIntegrity;
    }
    return null;
  }

  public getHeldCivilian(): NpcAgent | null {
    return this.heldItem?.kind === 'civilian' ? this.heldItem.ref : null;
  }

  private getMoveAxes(gp?: GamepadSnapshot): { moveF: number; moveR: number } {
    let moveF =
      (this.keybinds.isActionDown('moveForward', this.keys) ? 1 : 0) -
      (this.keybinds.isActionDown('moveBack', this.keys) ? 1 : 0);
    let moveR =
      (this.keybinds.isActionDown('moveRight', this.keys) ? 1 : 0) -
      (this.keybinds.isActionDown('moveLeft', this.keys) ? 1 : 0);
    if (gp?.connected) {
      if (Math.abs(gp.moveY) > 0.14) moveF = gp.moveY;
      if (Math.abs(gp.moveX) > 0.14) moveR = gp.moveX;
    }
    return { moveF, moveR };
  }

  public processGamepadFrame(settings: GameSettings, gp: GamepadSnapshot, renderDt = 1 / 60): void {
    this.gamepadLaserHeld = gp.connected && gp.laserHeld;
    this.isAiming = this.mouseAimHeld || (gp.connected && gp.aimHeld);
    if (!gp.connected) {
      if (this.gamepadThrowCharging) { this.isChargingThrow=false; this.throwCharge=0; this.trajectoryLine.visible=false; }
      if (this.gamepadJumpHeld) { this.keys.delete(this.keybinds.bindings.jumpAscend); this.isChargingJump=false; this.jumpCharge=0; this.jumpHoldTimer=0; }
      this.gamepadThrowCharging=false;this.gamepadJumpHeld=false;return;
    }
    if (Math.abs(gp.lookX) > 0.01 || Math.abs(gp.lookY) > 0.01) {
      const frameScale = Math.min(0.1, Math.max(0, renderDt)) * 60;
      this.cameraRig.rotateByMouse(gp.lookX * 14 * frameScale, gp.lookY * 11 * frameScale, settings);
    }
    if (gp.lockPressed) this.selectTarget(false);
    if (gp.cyclePressed) this.selectTarget(true);
    if (gp.toggleFlightPressed) { this.onKeyDown(this.keybinds.bindings.toggleFlight, settings); this.onKeyUp(this.keybinds.bindings.toggleFlight); }
    if (gp.speedUpPressed) { this.onKeyDown(this.keybinds.bindings.speedUp, settings); this.onKeyUp(this.keybinds.bindings.speedUp); }
    if (gp.speedDownPressed) { this.onKeyDown(this.keybinds.bindings.speedDown, settings); this.onKeyUp(this.keybinds.bindings.speedDown); }
    if (gp.ascendHeld && !this.gamepadJumpHeld && !this.isFlying) this.onKeyDown(this.keybinds.bindings.jumpAscend,settings);
    if (!gp.ascendHeld && this.gamepadJumpHeld) this.onKeyUp(this.keybinds.bindings.jumpAscend);
    this.gamepadJumpHeld=gp.ascendHeld;
    if (gp.grabPressed) { this.onKeyDown(this.keybinds.bindings.grabCatch, settings); this.onKeyUp(this.keybinds.bindings.grabCatch); }
    if (gp.chargedAttackPressed) this.triggerChargedStrike();
    else if (gp.lightAttackPressed) this.triggerLightStrike();
    if (gp.dodgePressed) this.triggerDodge(gp);
    if (gp.rushPressed) this.triggerRush();
    if (gp.impactSlamPressed) { this.onKeyDown(this.keybinds.bindings.impactSlam, settings); this.onKeyUp(this.keybinds.bindings.impactSlam); }
    if (gp.throwHeld && this.heldItem && this.heldItem.kind !== 'civilian') {
      this.isChargingThrow = true;
      this.gamepadThrowCharging = true;
    }
    if (gp.throwReleased && this.isChargingThrow) {
      this.gamepadThrowCharging = false;
      this.isChargingThrow = false;
      this.releaseHeldItem(true, this.throwCharge);
      this.throwCharge = 0;
    }
  }

  private updateTrajectoryPreview(originPos: THREE.Vector3, up: THREE.Vector3): void {
    if (!this.heldItem || this.heldItem.kind === 'civilian' || (!this.isChargingThrow && !this.isAiming)) {
      this.trajectoryLine.visible = false;
      return;
    }
    this.trajectoryLine.visible = true;
    const start = this.heldItem.kind === 'caught_bolt' ? this.heldItem.pos : originPos;
    const v0 = this.computeThrowVelocity(this.isChargingThrow ? Math.max(0.15, this.throwCharge) : 0.75);
    const attr = this.trajectoryLine.geometry.attributes.position as THREE.BufferAttribute;
    const g = GAMEPLAY_CONFIG.physics.gravity;
    for (let i = 0; i < 20; i++) {
      const t = i * 0.08;
      const gTerm = 0.5 * g * t * t;
      attr.setXYZ(
        i,
        start.x + v0.x * t - up.x * gTerm,
        start.y + v0.y * t - up.y * gTerm,
        start.z + v0.z * t - up.z * gTerm
      );
    }
    attr.needsUpdate = true;
  }

  public updatePresentation(renderDt: number, alpha: number, elapsed: number, settings: GameSettings): void {
    const a = THREE.MathUtils.clamp(alpha, 0, 1);
    this._renderPos.lerpVectors(this.prevPosition, this.position, a);
    this.hero.root.position.copy(this._renderPos);
    this.hero.root.quaternion.slerpQuaternions(this.prevHeroQuat, this.heroQuat, a);

    getUpAt(this._renderPos, this._renderUp);
    this._renderFwd.set(0, 0, 1).applyQuaternion(this.hero.root.quaternion).normalize();
    this._renderRight.crossVectors(this._renderUp, this._renderFwd).normalize();

    // Render poses read the two last fixed-step poses. In particular this
    // never changes a carried person's authoritative position before release.
    const held = this.heldItem;
    this.hasPresentedGrip = false;
    if (held) {
      const mesh = held.kind === 'caught_bolt' ? held.mesh : held.ref.mesh;
      const position = held.kind === 'caught_bolt' ? held.pos : held.ref.position;
      mesh.position.lerpVectors(this._carryPreviousPosition, position, a);
      mesh.quaternion.slerpQuaternions(this._carryPreviousRotation, this._carryRotation, a);
      const contacts = this.getCarryContacts(held);
      if (contacts) {
        this.presentedGrip[0].copy(contacts[0]).applyQuaternion(mesh.quaternion).add(mesh.position);
        this.presentedGrip[1].copy(contacts[1]).applyQuaternion(mesh.quaternion).add(mesh.position);
        this.hasPresentedGrip = true;
      }
      this.hero.spectralHandGroup.visible = this.hero.heroId === 'H02'
        && (held.kind === 'vehicle' || held.kind === 'prop');
      if (this.hero.spectralHandGroup.visible && (held.kind === 'vehicle' || held.kind === 'prop')) {
        this._invQuat.copy(this.hero.root.quaternion).invert();
        this.hero.spectralHandGroup.position.subVectors(mesh.position, this._renderPos)
          .addScaledVector(this._renderUp, -held.ref.halfHeight * 0.65).applyQuaternion(this._invQuat);
      }
      this.updateTrajectoryPreview(mesh.position, this._renderUp);
    } else {
      this.hero.spectralHandGroup.visible = false;
      this.trajectoryLine.visible = false;
    }

    const vRad = this.velocity.dot(this._renderUp);
    this._velTan.copy(this.velocity).addScaledVector(this._renderUp, -vRad);
    const horizSpeed = this._velTan.length();
    const hasGroundStride = this.isGrounded && (this.motionState === 'caminar' || this.motionState === 'correr'
      || this.motionState === 'sprint' || this.motionState === 'reposo');
    const poseVelocity = hasGroundStride ? this.groundVelocity : this._velTan;
    const poseSpeed = hasGroundStride ? poseVelocity.length() : horizSpeed;
    const velocityScale = Math.max(poseSpeed, hasGroundStride ? 0.85 : 8);

    const cfg = GAMEPLAY_CONFIG.flight.levels[this.speedLevel - 1];
    const hitLocalX = this.hitReactDir.dot(this._renderRight);
    const hitLocalZ = this.hitReactDir.dot(this._renderFwd);

    this.hero.updateAnimation(renderDt, {
      state: this.motionState,
      isFlying: this.isFlying,
      isGrounded: this.isGrounded,
      speedActual: this.velocity.length(),
      horizontalSpeed: poseSpeed,
      strideCycles: THREE.MathUtils.lerp(this.previousStrideCycles, this.strideCycles, a),
      verticalSpeed: vRad,
      flightBoost: this.boostRamp,
      localLateral: poseVelocity.dot(this._renderRight) / velocityScale,
      localForward: poseVelocity.dot(this._renderFwd) / velocityScale,
      turnRate: this.turnRate,
      flightBank: this.flightBank,
      brakeCompression: this.flightBrakePoseSec / GAMEPLAY_CONFIG.flight.brakePoseHoldSec,
      takeoffT: 1 - this.takeoffTimer / GAMEPLAY_CONFIG.flight.takeoffDuration,
      airCatchT: this.isFlying ? 1 - this.airCatchPoseTimer / AIR_CATCH_POSE_DURATION_SEC : 1,
      landingT: this.motionState === 'aterrizaje_impacto'
        ? this.impactRecoveryTimer / this.impactRecoveryTotal
        : this.landingTimer / this.normalLandingDuration,
      landingIntensity: this.landingIntensity,
      combatT: this.combatState !== 'none' ? this.combatTimer / this.combatDuration : 0,
      dodgeSide: this.dodgeSide,
      dodgeForward: this.dodgeForward,
      comboStep: this.comboStep,
      groundSlope: this.groundSlope,
      isImpactDiving: this.isImpactDiving,
      isHoldingProp: this.heldItem !== null,
      isShielding: this.isShielding,
      opticActive: this.laserActive,
      throwCharge: this.throwCharge,
      throwReleaseT: this.throwReleaseTimer / 0.36,
      hitReactT: this.hitReactTimer > 0 ? this.hitReactTimer / this.hitReactDuration : 0,
      hitReactLocalX: hitLocalX,
      hitReactLocalZ: hitLocalZ,
      accelForward: this.accelForward,
      elapsed,
    });

    if (this.hasPresentedGrip) this.hero.poseGripping(this.presentedGrip);
    if (this.laserActive) this.hero.aimHeadAt(this.laserEnd);
    this.updateLaserPresentation();
    const spdNorm = this.isFlying
      ? THREE.MathUtils.clamp(this.velocity.length() / 145, 0, 1)
      : THREE.MathUtils.clamp(horizSpeed / GAMEPLAY_CONFIG.ground.sprintSpeed, 0, 1);
    const flightFov = cfg.fovBoost * THREE.MathUtils.smoothstep(horizSpeed, 4, cfg.actualMps);
    const boostFov = this.boostRamp * 6.5 * THREE.MathUtils.smoothstep(horizSpeed, cfg.actualMps * 0.6, cfg.actualMps + 34);
    const flightAccelerationCue = this.isBraking
      ? -this.flightBrakePoseSec / GAMEPLAY_CONFIG.flight.brakePoseHoldSec
      : this.isBoosting ? Math.max(0, this.accelForward) * THREE.MathUtils.smoothstep(horizSpeed, 10, 60) : 0;

    let heldHalfHeight = 0;
    if (this.heldItem && (this.heldItem.kind === 'vehicle' || this.heldItem.kind === 'prop')) {
      heldHalfHeight = this.heldItem.ref.halfHeight;
    }

    this.cameraRig.update(
      renderDt,
      {
        lockTarget: this.lockedTarget ? this.targetCenter(this.lockedTarget) : null,
        heroPos: this._renderPos,
        isSwimming: this.isSwimming,
        heroVel: this.velocity,
        isFlying: this.isFlying,
        flightZone: this.getFlightZone(),
        isAiming: this.isAiming || this.laserActive,
        isInCombat: this.isInCombat,
        isHoldingProp: this.heldItem !== null,
        heldHalfHeight,
        carriedColossusHeight: held?.kind === 'enemy' && held.ref.colossus ? held.ref.height : 0,
        heldColliderId: held?.kind === 'vehicle' || held?.kind === 'prop' ? held.ref.colliderId : held?.kind === 'civilian' ? `npc_${held.ref.id}` : null,
        speedNorm: spdNorm,
        fovBoost: flightFov + boostFov,
        flightAccelerationCue,
        settings,
      },
      this.collision
    );
  }

  public stepFixed(dt: number, settings: GameSettings, gp: GamepadSnapshot): void {
    this.previousStrideCycles = this.strideCycles;
    this.previousVelocity.copy(this.velocity);
    this.prevPosition.copy(this.position);
    this.prevHeroQuat.copy(this.heroQuat);
    this._prevUp.copy(this.heroUp);

    getUpAt(this.position, this.heroUp);
    parallelTransportForward(this._prevUp, this.heroUp, this.heroForward);
    if (this._prevUp.dot(this.heroUp) < 0.9999999) {
      this._invQuat.setFromUnitVectors(this._prevUp, this.heroUp);
      this.velocity.applyQuaternion(this._invQuat);
    }

    const phys = GAMEPLAY_CONFIG.physics;
    const groundCfg = GAMEPLAY_CONFIG.ground;
    const flightCfg = GAMEPLAY_CONFIG.flight;
    const transCfg = GAMEPLAY_CONFIG.transitions;

    this.blockedStrikeTime = Math.max(0,this.blockedStrikeTime-dt);
    if (this.collisionCooldown > 0) this.collisionCooldown = Math.max(0, this.collisionCooldown - dt);
    if (this.breachFragmentTimer > 0) {
      this.breachFragmentTimer -= dt;
      if (this.breachFragmentTimer <= 0) this.breachFragments.clear();
    }
    if (this.vehicleBumpCooldown > 0) this.vehicleBumpCooldown = Math.max(0, this.vehicleBumpCooldown - dt);
    if (this.throwReleaseTimer > 0) this.throwReleaseTimer = Math.max(0, this.throwReleaseTimer - dt);
    if (this.dodgeIframes > 0) this.dodgeIframes = Math.max(0, this.dodgeIframes - dt);
    if (this.hitReactTimer > 0) this.hitReactTimer = Math.max(0, this.hitReactTimer - dt);
    if (this.jumpBufferTimer > 0) this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) {
        this.comboStep = 0;
        this.comboCount = 0;
      }
    }

    this.updateTarget(dt);
    this.isAiming = this.mouseAimHeld || (gp.connected && gp.aimHeld) || this.keybinds.isActionDown('laser',this.keys) || this.gamepadLaserHeld;
    const nowSec = performance.now() / 1000;
    const nearEnemy = this.enemies.findNearestTarget(this.position, 44);
    this.isInCombat = nearEnemy !== null || nowSec - this.lastCombatTime < 5.0;
    if (!this.isInCombat && this.heroHp < this.heroMaxHp) {
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 5.5 * dt);
    }

    if (this.isHoldingLeftMouse) this.meleeHoldTimer += dt;
    if (this.isChargingJump) {
      this.jumpHoldTimer += dt;
      if (this.jumpHoldTimer > groundCfg.superJumpHoldDelaySec) {
        const elapsedCharge = this.jumpHoldTimer - groundCfg.superJumpHoldDelaySec;
        this.jumpCharge = Math.min(1, elapsedCharge / groundCfg.superJumpChargeSec);
      } else {
        this.jumpCharge = 0;
      }
    }
    if (this.isChargingThrow && this.heldItem) {
      this.throwCharge = Math.min(1, this.throwCharge + dt / GAMEPLAY_CONFIG.superStrength.throwChargeSec);
    }

    this.isShielding =
      this.heldItem !== null &&
      this.heldItem.kind !== 'civilian' &&
      this.keybinds.isActionDown('shieldHold', this.keys);

    if (this.combatState !== 'none') {
      this.combatTimer += dt;
      const tNorm = this.combatTimer / this.combatDuration;
      if (!this.combatHitApplied) {
        if (this.combatState === 'light' && tNorm >= GAMEPLAY_CONFIG.combat.lightContactT) {
          this.combatHitApplied = true;
          this.resolveCombatHit('light');
        } else if (this.combatState === 'charged' && tNorm >= GAMEPLAY_CONFIG.combat.chargedContactT) {
          this.combatHitApplied = true;
          this.resolveCombatHit('charged');
        } else if (this.combatState === 'rush' && tNorm >= 0.25) {
          this.combatHitApplied = true;
          this.resolveCombatHit('rush');
        }
      }
      if (this.combatTimer >= this.combatDuration) {
        this.combatState = 'none';
        const buffered=this.bufferedStrike;this.bufferedStrike=null;
        if(buffered==='light')this.triggerLightStrike();else if(buffered==='charged')this.triggerChargedStrike();
      }
    }

    const { moveF, moveR } = this.getMoveAxes(gp);
    const camFwdFlat = this.cameraRig.getFlatForward(this._camFwdFlat);
    const camRightFlat = this.cameraRig.getFlatRight(this._camRightFlat);
    const camLook3D = this.cameraRig.getLookDirection(this._camLook3D);
    const hasMoveAxis = Math.abs(moveF) > 0.01 || Math.abs(moveR) > 0.01;
    const swimDepth = this.isFlying || this.isImpactDiving ? 0 : getWaterDepth(this.position);

    if (this.impactRecoveryTimer > 0 && this.canCancelImpactRecovery() && (hasMoveAxis || this.isFlying)) {
      this.impactRecoveryTimer = 0;
    }

    if (this.impactRecoveryTimer > 0) {
      this.impactRecoveryTimer = Math.max(0, this.impactRecoveryTimer - dt);
      this.velocity.multiplyScalar(Math.exp(-14 * dt));
      this.motionState = 'aterrizaje_impacto';
    } else if (this.isImpactDiving) {
      const vRad = this.velocity.dot(this.heroUp);
      this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -vRad).multiplyScalar(Math.exp(-3.5 * dt));
      const immersion = getBodyImmersion(this.position);
      const airDive = Math.min(vRad - 85 * dt, -GAMEPLAY_CONFIG.impactSlam.diveSpeed - 8);
      const newRad = THREE.MathUtils.lerp(airDive, THREE.MathUtils.lerp(vRad, -24, 1 - Math.exp(-7 * dt)), immersion);
      this.velocity.copy(this._velTan).addScaledVector(this.heroUp, newRad);

      this._delta.copy(this.velocity).multiplyScalar(dt);
      const hit = this.collision.sweepMove(this.position, this._delta, phys.heroRadius, phys.heroHeight, undefined, true, 'seabed');
      if (hit.hitTag === 'npc' && hit.hitColliderId) this.npcs.hitCollider(hit.hitColliderId,this.velocity);
      this.position.copy(hit.position);
      getUpAt(this.position, this.heroUp);
      const groundR = this.locomotionSupport(this.position, 0.12).radius;

      if (!hit.hitGround && !hit.hitSolid && getWaterDepth(this.prevPosition) <= 0.15 && getWaterDepth(this.position) > 0.15) {
        this.isImpactDiving = false;
        this.isFlying = true;
        this.isGrounded = false;
        this.velocity.multiplyScalar(0.58);
      } else if (hit.hitGround || this.position.length() <= groundR + 0.12) {
        const descentSpeed = Math.max(0, -this.velocity.dot(this.heroUp));
        this.isImpactDiving = false;
        this.isGrounded = !this.isFlying;
        this.currentSurface = hit.surface;
        this.velocity.set(0, 0, 0);

        const dropHeight = Math.max(4, this.fallPeakR - this.position.length());
        const hRatio = THREE.MathUtils.clamp(dropHeight / GAMEPLAY_CONFIG.impactSlam.heightForMaxPower, 0, 1);
        this.impactRecoveryTotal = THREE.MathUtils.lerp(transCfg.impactRecoveryMinSec, transCfg.impactRecoveryMaxSec, hRatio);
        this.impactRecoveryTimer = this.isFlying ? 0 : this.impactRecoveryTotal;
        this.landingIntensity = 'impact';

        const radius = THREE.MathUtils.lerp(GAMEPLAY_CONFIG.impactSlam.baseRadius, GAMEPLAY_CONFIG.impactSlam.maxRadius, hRatio);
        const maxForce = Math.min(settings.maxImpactForce, GAMEPLAY_CONFIG.impactSlam.maxForce);
        const force = THREE.MathUtils.lerp(GAMEPLAY_CONFIG.impactSlam.baseForce, maxForce, hRatio);

        const slamId = `slam_${++this.attackCounter}`;
        this.vfx.emitImpactLanding(this.position, hit.surface, this.hero.heroId);
        this.vehicles.applyShockwave(this.position, radius, force * 0.55, slamId);
        this.destructibles.applyImpactDamage({
          source: 'player',
          pos: this.position,
          dir: this.heroUp.clone().negate(),
          radius,
          force,
          speed: force * 1.1,
          attackId: slamId,
        });
        this.enemies.applyAreaStrike(this.position, this.heroUp.clone(), radius, Math.round(force * 0.95), 22, slamId, true);
        this.npcs.notifyThreat(this.position, Math.min(34, radius * 3));
        this.sound.playImpactSlam(hit.surface === 'water');
        this.cameraRig.addShake(0.32 + hRatio * 0.32, settings);
        this.callbacks.onImpactLanding?.(this.position.clone(), hit.surface, descentSpeed);
        this.excavateLandingFloor(hit.hitColliderId, descentSpeed);
        if (this.isFlying) this.position.addScaledVector(this.heroUp, 0.32);
      }
      this.motionState = this.isImpactDiving || !this.isFlying ? 'aterrizaje_impacto' : 'vuelo_desplazamiento';
    } else if (this.isFlying) {
      if (this.takeoffTimer > 0) this.takeoffTimer = Math.max(0, this.takeoffTimer - dt);
      if (this.airCatchPoseTimer > 0) this.airCatchPoseTimer = Math.max(0, this.airCatchPoseTimer - dt);

      const cfg = flightCfg.levels[this.speedLevel - 1];
      this.isBraking = this.keybinds.isActionDown('airBrake', this.keys) || gp.brakeHeld;
      this.isBoosting = !this.isBraking && !this.isAiming && (this.keybinds.isActionDown('sprintBoost', this.keys) || gp.sprintHeld);
      this.flightBrakePoseSec = this.isBraking
        ? Math.max(0, this.flightBrakePoseSec - dt,
          flightCfg.brakePoseHoldSec * THREE.MathUtils.smoothstep(this.velocity.length(), 4, 24))
        : 0;

      const ascend =
        (this.keybinds.isActionDown('jumpAscend', this.keys) || gp.ascendHeld ? 1 : 0) -
        (this.keybinds.isActionDown('descend', this.keys) || gp.descendHeld ? 1 : 0);

      // Shift alone thrusts along the view. Explicit movement still permits strafing.
      const thrustForward = this.isBoosting && !hasMoveAxis && ascend === 0 ? 1 : moveF;
      const hasDirectionalInput = hasMoveAxis || ascend !== 0 || thrustForward !== 0;
      this.flightInputHoldTime = hasDirectionalInput ? Math.min(1, this.flightInputHoldTime + dt) : 0;

      if (this.isBoosting && hasDirectionalInput) {
        this.boostRamp = Math.min(1, this.boostRamp + dt / flightCfg.boostRampSec);
      } else {
        this.boostRamp = Math.max(0, this.boostRamp - dt * 1.8);
      }

      const massDamp = 1 / (0.85 + this.carryEffort(this.getHeldMass() ?? 0.5) * 0.14);
      const boostTarget = Math.max(cfg.actualMps * 1.24, flightCfg.boostMaxTravelSpeed);
      const cruiseMax = THREE.MathUtils.lerp(cfg.actualMps, boostTarget, this.boostRamp);
      const immersion = getBodyImmersion(this.position);
      const maxSpd = cruiseMax * (this.heldItem ? Math.min(1, massDamp) : 1) * (1 - 0.42 * immersion);

      if (this.isBraking) {
        this.velocity.multiplyScalar(Math.exp(-(flightCfg.brakeDrag + 3 * immersion) * dt));
        if (this.velocity.lengthSq() < 0.04) this.velocity.set(0, 0, 0);
      } else if (this.combatState !== 'rush' && this.combatState !== 'dodge') {
        this._wishDir.set(0, 0, 0);
        this._wishDir.addScaledVector(camFwdFlat, thrustForward);
        this._wishDir.addScaledVector(camRightFlat, moveR);
        // Project onto heroUp tangent plane cleanly
        this._wishDir.addScaledVector(this.heroUp, -this._wishDir.dot(this.heroUp));
        const rawHorizMag = this._wishDir.length();
        const analogMag = Math.min(1, rawHorizMag);
        if (rawHorizMag > 0.001) this._wishDir.multiplyScalar(1 / rawHorizMag);

        const tapEase = THREE.MathUtils.lerp(
          flightCfg.minTapFactor,
          1,
          THREE.MathUtils.smoothstep(this.flightInputHoldTime, 0, flightCfg.tapRampDuration)
        );
        const speedFactor = (this.isAiming ? 0.52 : tapEase) * analogMag;

        const targetTanX = this._wishDir.x * maxSpd * speedFactor;
        const targetTanY = this._wishDir.y * maxSpd * speedFactor;
        const targetTanZ = this._wishDir.z * maxSpd * speedFactor;

        const verticalBoost = this.speedLevel >= 3 ? 1 : THREE.MathUtils.smoothstep(this.boostRamp, 0.15, 0.55);
        const vertSpdMax = THREE.MathUtils.lerp(flightCfg.verticalSpeedNormal, flightCfg.verticalSpeedFast, verticalBoost)
          * (1 - 0.28 * immersion);
        const pitchDead = 0.2;
        const pitchAlongUp = camLook3D.dot(this.heroUp);
        const effectivePitch =
          Math.abs(pitchAlongUp) <= pitchDead
            ? 0
            : pitchAlongUp - Math.sign(pitchAlongUp) * pitchDead;
        const forwardWeight = this._wishDir.dot(camFwdFlat);
        const lookClimb = !this.isAiming ? effectivePitch * forwardWeight * maxSpd * speedFactor * 0.95 : 0;
        const verticalInput = ascend * vertSpdMax * (this.isAiming ? 0.6 : tapEase);
        let targetRad = ascend !== 0
          ? verticalInput
          : THREE.MathUtils.clamp(lookClimb, -vertSpdMax * 1.35, vertSpdMax * 1.35);
        if (this.takeoffTimer > 0 && ascend >= 0 && targetRad < flightCfg.takeoffUpVel * 0.55) {
          targetRad = flightCfg.takeoffUpVel * 0.72;
        }
        if(targetRad>0) {
          const room=PLANET_RADIUS+phys.maxFlightAltitude-this.position.length();
          targetRad*=THREE.MathUtils.clamp(room/65,0,1);
        }

        const vRad = this.velocity.dot(this.heroUp);
        this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -vRad);

        const baseRate = (cfg.accel / Math.max(14, cfg.actualMps)) * 3.4;
        const curDot = this._velTan.dot(this._wishDir);
        const tangentSpeed = this._velTan.length();
        const turnAngleWeight = THREE.MathUtils.smoothstep(1 - curDot / Math.max(1, tangentSpeed), 0.16, 0.85);
        const urbanSteering = THREE.MathUtils.smoothstep(tangentSpeed, 4, 16)
          * (1 - THREE.MathUtils.smoothstep(tangentSpeed, flightCfg.levels[1].actualMps, flightCfg.levels[2].actualMps));
        const turnRateMult = this.isAiming ? 1 : 1 + flightCfg.urbanTurnBoost * urbanSteering * turnAngleWeight;
        const travel = this.isAiming || this.heldItem ? 0 : THREE.MathUtils.smoothstep(tangentSpeed, 18, 60);
        const horizRate =
          rawHorizMag > 0.01
            ? curDot < -1.5
              ? baseRate * flightCfg.reverseBoostMult
              : baseRate * turnRateMult
            : THREE.MathUtils.lerp(flightCfg.hoverStopRate, 1.2, travel);
        const vertRate = ascend !== 0 || Math.abs(lookClimb) > 0.5 ? Math.max(8.5, baseRate) : flightCfg.hoverStopRate;

        // Water retains coasting momentum and slows the response to an active change of heading.
        const wetHorizRate = rawHorizMag > 0.01 ? horizRate * 0.56 : 1.18;
        const wetVertRate = ascend !== 0 || Math.abs(lookClimb) > 0.5 ? vertRate * 0.65 : 1.45;
        const hAlpha = 1 - Math.exp(-THREE.MathUtils.lerp(horizRate, wetHorizRate, immersion) * dt);
        const vAlpha = 1 - Math.exp(-THREE.MathUtils.lerp(vertRate, wetVertRate, immersion) * dt);
        // Fast turns redirect the existing tangent velocity along an arc. Hover,
        // aiming, carrying and deliberate reversals retain precise strafing.
        if (travel > 0 && analogMag > .01 && curDot > -.92 * tangentSpeed) {
          const side = this._right.crossVectors(this.heroUp, this._velTan).dot(this._wishDir);
          const angle = Math.atan2(side, curDot);
          const arcLimit = THREE.MathUtils.lerp(8.0, 1.85, travel) * dt;
          const arc = THREE.MathUtils.clamp(angle, -arcLimit, arcLimit);
          const nextSpeed = THREE.MathUtils.lerp(tangentSpeed, maxSpd * speedFactor, hAlpha);
          this._velTan.applyAxisAngle(this.heroUp, arc).multiplyScalar(nextSpeed / tangentSpeed);
        } else {
          this._velTan.x = THREE.MathUtils.lerp(this._velTan.x, targetTanX, hAlpha);
          this._velTan.y = THREE.MathUtils.lerp(this._velTan.y, targetTanY, hAlpha);
          this._velTan.z = THREE.MathUtils.lerp(this._velTan.z, targetTanZ, hAlpha);
        }
        const nextRad = THREE.MathUtils.lerp(vRad, targetRad, vAlpha);

        this.velocity.copy(this._velTan).addScaledVector(this.heroUp, nextRad);
        if (!hasDirectionalInput && this.velocity.lengthSq() < 0.03) {
          this.velocity.set(0, 0, 0);
        }
      }

      if (immersion > 0) {
        const drag = 0.40 + 0.012 * this.velocity.length();
        this.velocity.multiplyScalar(Math.exp(-immersion * drag * dt));
      }
      this.fallPeakR = Math.max(this.fallPeakR, this.position.length());
      this._delta.copy(this.velocity).multiplyScalar(dt);
      const residual = this._delta.clone();
      let hit = this.collision.sweepMove(this.position, residual, phys.heroRadius, phys.heroHeight, this.breachFragments, false, 'seabed');
      if (hit.hitGround && !hit.hitSolid && !hit.hitColliderId && terrainDamage.tryBore(this.position, residual, this.velocity)) {
        this.vfx.recordFrictionContact(this.velocity.length());
        this.vfx.emitDustBurst(hit.position, 10);
        this.sound.playHardCollision();
        this.cameraRig.addShake(0.24, settings);
        hit = this.collision.sweepMove(this.position, residual, phys.heroRadius, phys.heroHeight, this.breachFragments, false, 'seabed');
      }
      let attackId: string | undefined;
      let pierced = false;
      let struckFace = false;
      for (let pass = 0; pass < 5; pass++) {
        const contact = hit.firstSolid;
        if (!contact?.colliderId) break;
        const normalSpeed = -this.velocity.dot(contact.normal);
        const clearedObject = normalSpeed > 0 && this.callbacks.onKineticFlightContact?.(contact, this.velocity);
        if (clearedObject) {
          this.breachFragments.add(contact.colliderId);
        } else {
          if (normalSpeed <= 42 || (contact.tag !== 'wall' && contact.tag !== 'building' && contact.tag !== 'column')) break;
          if (this.blockedStrikeTime > 0 && this.blockedFlightCollider === contact.colliderId) break;
          struckFace = true;
          attackId ??= `pierce_${++this.attackCounter}`;
          const broken = this.destructibles.applyImpactDamage({
            source: 'player', pos: contact.point, dir: this.velocity.clone().normalize(), radius: 0.75, perforate: true,
            force: Math.min(240, normalSpeed * 2.8), speed: normalSpeed, attackId,
          }, contact.colliderId, this.breachFragments);
          if (!broken || this.collision.getBoxById(contact.colliderId)) {
            this.blockedFlightCollider = contact.colliderId;
            this.blockedStrikeTime = 0.30;
            break;
          }
          pierced = true;
        }
        // Other bodies can still hit debris while the hero clears this contact.
        this.breachFragmentTimer = 0.18;
        const retainedSpeed = clearedObject ? 0.86 : 0.94;
        this.velocity.multiplyScalar(retainedSpeed);
        residual.multiplyScalar((1 - contact.fraction) * retainedSpeed);
        hit = this.collision.sweepMove(contact.position, residual, phys.heroRadius, phys.heroHeight, this.breachFragments, false, 'seabed');
      }
      if (pierced) {
        this.vfx.emitDustBurst(hit.position, 8);
      }
      if (hit.hitTag === 'npc' && hit.hitColliderId) this.npcs.hitCollider(hit.hitColliderId,this.velocity);
      this.position.copy(hit.position);
      getUpAt(this.position, this.heroUp);

      const vRadPost = this.velocity.dot(this.heroUp);

      if (hit.hitSolid) {
        const intoWall = this.velocity.dot(hit.normal);
        const impactSpd = -intoWall;
        if (impactSpd > 0) {
          if (impactSpd > flightCfg.hardImpactMinSpeed && this.collisionCooldown <= 0) {
            const impactId = `flyhit_${++this.attackCounter}`;
            if (!struckFace && !(this.blockedStrikeTime > 0 && this.blockedFlightCollider === hit.hitColliderId)) this.destructibles.applyImpactDamage({
              source: 'player',
              perforate: true,
              pos: hit.firstSolid?.point ?? this.position.clone().addScaledVector(this.heroUp, 1),
              dir: this.velocity.clone().normalize(),
              radius: 2.0,
              force: Math.min(48, impactSpd * 0.6),
              speed: impactSpd,
              attackId: impactId,
            }, hit.hitTag === 'wall' || hit.hitTag === 'building' || hit.hitTag === 'column' ? hit.hitColliderId ?? undefined : undefined);
            if (hit.hitTag === 'vehicle' && hit.hitColliderId) {
              this.vehicles.applyPushFromHero(hit.hitColliderId, this.velocity.clone().normalize(), Math.min(18, impactSpd * 0.35));
            }
            this.triggerHitReaction(hit.normal, 0.32);
            this.velocity.addScaledVector(hit.normal, impactSpd * 1.35);
            this.velocity.multiplyScalar(0.38);
            this.cameraRig.addShake(Math.min(0.45, impactSpd / 130), settings);
            this.sound.playHardCollision();
            this.vfx.emitDustBurst(this.position.clone().addScaledVector(this.heroUp, 1), 10);
            this.collisionCooldown = 0.65;
            this.callbacks.onHighSpeedCollision?.();
          } else if (impactSpd > flightCfg.grazeSpeedMax) {
            this.velocity.addScaledVector(hit.normal, impactSpd * 1.08);
            this.velocity.multiplyScalar(0.84);
          } else {
            this.velocity.addScaledVector(hit.normal, impactSpd);
          }
        }
      } else if (hit.hitGround) {
        // Skim along the support plane. Only the flight toggle returns control to gravity.
        this.currentSurface = hit.surface;
        this.velocity.addScaledVector(this.heroUp, -Math.min(vRadPost, 0));
        const impactSpeed = -vRadPost;
        if (impactSpeed >= transCfg.softLandingMaxVy && this.collisionCooldown <= 0 && getWaterDepth(this.position) < .15) {
          this.vfx.emitDustBurst(this.position, 5);
          this.callbacks.onHardLanding?.(this.position, hit.surface, impactSpeed);
          this.excavateLandingFloor(hit.hitColliderId, impactSpeed);
          this.collisionCooldown = .45;
        }
      }

      this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -this.velocity.dot(this.heroUp));
      const horizSpeed = this._velTan.length();
      const targetFwd =
        this.isAiming || this.isShielding
          ? camFwdFlat
          : horizSpeed > 1.8
            ? this._velTan.clone().multiplyScalar(1 / horizSpeed)
            : camFwdFlat;
      const yawRate = horizSpeed > 25 ? 10 : 14;
      if (this.combatState !== 'dodge') this.heroForward.lerp(targetFwd, 1 - Math.exp(-yawRate * dt));
      parallelTransportForward(this.heroUp, this.heroUp, this.heroForward);

      if (this.combatState === 'light') this.motionState = 'golpe_ligero';
      else if (this.combatState === 'charged') this.motionState = 'golpe_cargado';
      else if (this.combatState === 'dodge') this.motionState = 'esquiva';
      else if (this.combatState === 'rush') this.motionState = 'embestida';
      else if (this.isShielding) this.motionState = 'escudo';
      else if (!this.isFlying) this.motionState = 'aterrizaje_normal';
      else if (this.takeoffTimer > 0) this.motionState = 'despegue';
      else if (this.flightBrakePoseSec > 0) this.motionState = 'frenado';
      else if (this.velocity.length() > 3.0) this.motionState = 'vuelo_desplazamiento';
      else this.motionState = 'vuelo_estacionario';

      this.trailTimer += dt;
      const spdNorm = THREE.MathUtils.clamp(this.velocity.length() / 160, 0, 1);
      if (settings.speedEffects && immersion < 0.3 && this.trailTimer >= 0.035) {
        this.trailTimer = 0;
        this.vfx.emitFlightTrail(this.position.clone().addScaledVector(this.heroUp, 1.0), this.velocity, this.hero.heroId, spdNorm);
      }
    } else if (swimDepth > (this.isSwimming ? .18 : .70)
      && this.locomotionSupport(this.position, .18).radius < this.position.length() + swimDepth - .75) {
      this.isSwimming = true;
      this.isGrounded = false;
      this.groundSupportColliderId = null;
      this.isChargingJump = false;
      this.jumpBufferTimer = this.coyoteTimer = 0;
      this.boostRamp = 0;
      this.currentSurface = 'water';
      this.isBraking = this.keybinds.isActionDown('airBrake', this.keys) || gp.brakeHeld;
      this.isBoosting = hasMoveAxis && !this.isBraking && (this.keybinds.isActionDown('sprintBoost', this.keys) || gp.sprintHeld);
      const ascend = Number(this.keybinds.isActionDown('jumpAscend', this.keys) || gp.ascendHeld)
        - Number(this.keybinds.isActionDown('descend', this.keys) || gp.descendHeld);
      const depth = swimDepth;
      const radial = this.velocity.dot(this.heroUp);
      this._wishDir.copy(camFwdFlat).multiplyScalar(moveF).addScaledVector(camRightFlat, moveR).clampLength(0,1);
      this._velTan.copy(this.velocity).addScaledVector(this.heroUp,-radial);
      const speed = this.isBraking ? 0 : this.isBoosting ? 8 : 3.3;
      this._velTan.lerp(this._wishDir.multiplyScalar(speed), 1 - Math.exp(-(this.isBraking ? 8 : 2.0) * dt));
      // Passive buoyancy returns the shoulders to the surface; drag absorbs fall energy on entry.
      const lift=1-THREE.MathUtils.smoothstep(depth,1.45,2.15);
      const waveRise=lift>0 ? getWaterRiseSpeed(this.position,this._velTan)*lift : 0;
      const buoyancy=waveRise+THREE.MathUtils.clamp((depth-1.06)*2.5,-2.2,1.25);
      const vertical = (ascend > 0 ? 3.2 * THREE.MathUtils.smoothstep(depth, .96, 1.8) : ascend * 3.0) + buoyancy;
      this.velocity.copy(this._velTan).addScaledVector(this.heroUp,THREE.MathUtils.lerp(radial,vertical,1 - Math.exp(-3.1 * dt)));
      const hit = this.collision.sweepMove(this.position,this._delta.copy(this.velocity).multiplyScalar(dt),
        phys.heroRadius,phys.heroHeight,undefined,true,'seabed');
      this.position.copy(hit.position);
      if (hit.hitSolid || hit.hitGround) this.velocity.addScaledVector(hit.normal, -Math.min(0,this.velocity.dot(hit.normal)));
      getUpAt(this.position,this.heroUp);
      if (hasMoveAxis && this._velTan.lengthSq() > .1) this.turnOnGround(this._velTan, 6, dt);
      this.strideCycles += dt * (.38 + .12 * this._velTan.length());
      this.motionState = this.combatState === 'light' ? 'golpe_ligero' : this.combatState === 'charged' ? 'golpe_cargado' : 'natacion';
    } else {
      // ============ SPHERICAL GROUND MOVEMENT ============
      this.isSwimming = false;
      this.isBraking = false;
      this.boostRamp = 0;
      const isSlowWalk = this.keybinds.isActionDown('walkSlow', this.keys);
      const backpedaling = this.isGrounded && moveF < -0.14;
      const isSprint = !isSlowWalk && !backpedaling && !this.isAiming
        && (this.keybinds.isActionDown('sprintBoost', this.keys) || gp.sprintHeld);
      this.isBoosting = isSprint && hasMoveAxis;

      const massSlowdown = this.heldItem ? 1 / (0.85 + this.carryEffort(this.getHeldMass() ?? 0.4) * 0.16) : 1;
      const maxGroundSpd = (isSlowWalk || backpedaling ? groundCfg.walkSpeed : isSprint ? groundCfg.sprintSpeed : groundCfg.runSpeed)
        * Math.min(1, massSlowdown);

      this._wishDir.set(0, 0, 0);
      this._wishDir.addScaledVector(camFwdFlat, moveF);
      this._wishDir.addScaledVector(camRightFlat, moveR);
      this._wishDir.addScaledVector(this.heroUp, -this._wishDir.dot(this.heroUp));
      if (this.isChargingJump && this.isGrounded) {
        this._wishDir.set(0, 0, 0);
        this.velocity.set(0, 0, 0);
        this.isBoosting = false;
      }
      const rawWishLen = this._wishDir.length();
      const analogMag = Math.min(1, rawWishLen);
      const hasInput = rawWishLen > 0.01;
      if (hasInput) this._wishDir.multiplyScalar(1 / rawWishLen);

      let vRad = this.velocity.dot(this.heroUp);
      this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -vRad);

      if (this.combatState === 'none') {
        const curDot = this._velTan.dot(this._wishDir);
        const rate = !this.isGrounded
          ? (hasInput ? groundCfg.airControlRate : .08)
          : !hasInput
            ? groundCfg.groundBrakeRate
            : curDot < -0.25
              ? groundCfg.groundReverseRate
              : groundCfg.groundAccelRate;
        const alpha = 1 - Math.exp(-rate * dt);
        const tX = hasInput ? this._wishDir.x * maxGroundSpd * analogMag : 0;
        const tY = hasInput ? this._wishDir.y * maxGroundSpd * analogMag : 0;
        const tZ = hasInput ? this._wishDir.z * maxGroundSpd * analogMag : 0;
        const change = this._delta.set(tX,tY,tZ).sub(this._velTan).multiplyScalar(alpha);
        if (!this.isGrounded && hasInput) change.clampLength(0, 13 * dt);
        this._velTan.add(change);
        if (!hasInput && this._velTan.lengthSq() < 0.01) {
          this._velTan.set(0, 0, 0);
        }
      }

      vRad -= groundCfg.fallGravity * dt;
      if (vRad < -phys.maxFallSpeed) vRad = -phys.maxFallSpeed;
      this.velocity.copy(this._velTan).addScaledVector(this.heroUp, vRad);

      const prevGrounded = this.isGrounded;
      this._delta.copy(this.velocity);
      this._surfVel.set(0, 0, 0);
      if (prevGrounded && this.groundSupportColliderId && this.vehicles.getSurfaceVelocityByColliderId(this.groundSupportColliderId, this._surfVel)) {
        this._delta.add(this._surfVel);
      }
      this._delta.multiplyScalar(dt);

      const hit = this.collision.sweepMove(this.position, this._delta, phys.heroRadius, phys.heroHeight, undefined, true, this.waterSupport());
      this.position.copy(hit.position);
      getUpAt(this.position, this.heroUp);
      if (!prevGrounded && !hit.hitSolid && !hit.hitGround)
        this.velocity.applyQuaternion(this._invQuat.setFromUnitVectors(this._prevUp,this.heroUp));

      if (hit.hitSolid && hit.hitTag === 'vehicle' && hit.hitColliderId) {
        const spd = this._velTan.length();
        if (spd > groundCfg.carBumpPushMinSpeed && this.vehicleBumpCooldown <= 0) {
          this.vehicles.applyPushFromHero(hit.hitColliderId, this._velTan.clone().normalize(), spd * 0.45);
          this.vehicleBumpCooldown = groundCfg.carBumpCooldownSec;
        }
      }
      if (hit.firstSolid && hit.hitTag !== 'npc') {
        // The sweep stops the capsule at the surface. Keep only velocity along or away from it.
        const inwardSpeed = Math.min(0, this.velocity.dot(hit.firstSolid.normal));
        this.velocity.addScaledVector(hit.firstSolid.normal, -inwardSpeed);
      }

      const sup = this.locomotionSupport(this.position, phys.stepAllowance);
      const r = this.position.length();
      const postRadVel = this.velocity.dot(this.heroUp);
      const snapAllowance = prevGrounded ? phys.groundSnapDist : 0.16;

      if (postRadVel <= 0.1 && r <= sup.radius + snapAllowance) {
        if (!prevGrounded) {
          const impactVy = Math.abs(postRadVel);
          if (impactVy >= transCfg.softLandingMaxVy) {
            this.landingIntensity = 'fast';
            this.landingTimer = transCfg.fastLandingDurationSec;
            this.sound.playFootstep(sup.surface, 1.3);
            this.vfx.emitDustBurst(this.position, 6);
          } else if (impactVy > 3.2) {
            this.landingIntensity = 'soft';
            this.landingTimer = transCfg.softLandingDurationSec;
            this.sound.playFootstep(sup.surface, 0.85);
          }
        }
        this.position.copy(this.heroUp).multiplyScalar(sup.radius);
        if (!prevGrounded && postRadVel <= -transCfg.softLandingMaxVy) {
          this.callbacks.onHardLanding?.(this.position, sup.surface, -postRadVel);
          this.excavateLandingFloor(sup.colliderId, -postRadVel);
        }
        this.velocity.addScaledVector(this.heroUp, -postRadVel);
        this.isGrounded = true;
        this.coyoteTimer = groundCfg.coyoteTimeSec;
        this.groundSupportColliderId = sup.colliderId;
        this.fallPeakR = sup.radius;
        this.currentSurface = sup.surface;

        this._aheadPt.copy(this.position).addScaledVector(this.heroForward, 0.9);
        const supAhead = this.locomotionSupport(this._aheadPt, 0.9);
        this.groundSlope = Math.atan2(supAhead.radius - sup.radius, 0.9);

        if (this.jumpBufferTimer > 0 && this.impactRecoveryTimer <= 0) {
          this.jumpBufferTimer = 0;
          this.executeJump(0);
        }
      } else {
        this.isGrounded = false;
        this.groundSupportColliderId = null;
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
        this.fallPeakR = Math.max(this.fallPeakR, this.position.length());
        this.groundSlope = 0;
      }

      this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -this.velocity.dot(this.heroUp));
      const horizSpeed = this._velTan.length();
      // Animate the distance the hero actually covered, excluding movement of the supporting vehicle.
      this.groundVelocity.subVectors(this.position, this.prevPosition).multiplyScalar(1 / dt).sub(this._surfVel);
      this.groundVelocity.addScaledVector(this.heroUp, -this.groundVelocity.dot(this.heroUp));
      const groundSpeed = this.groundVelocity.length();
      const turnRateGround = THREE.MathUtils.lerp(
        groundCfg.turnRateSlow,
        groundCfg.turnRateFast,
        THREE.MathUtils.clamp(horizSpeed / groundCfg.sprintSpeed, 0, 1)
      );
      parallelTransportForward(this._prevUp, this.heroUp, this.heroForward);
      const lockedFacing = this.lockedTarget && (this.isInCombat || this.isAiming);
      if (!lockedFacing && this.combatState !== 'dodge') {
        if (this.isAiming || this.isShielding) {
          this.turnOnGround(camFwdFlat, groundCfg.turnRateSlow, dt);
        } else if (hasInput && horizSpeed > 0.3 && this.combatState === 'none') {
          this.turnOnGround(backpedaling ? camFwdFlat : this._wishDir, turnRateGround, dt);
        }
      }

      if (this.landingTimer > 0) this.landingTimer = Math.max(0, this.landingTimer - dt);

      const finalRadVel = this.velocity.dot(this.heroUp);
      const showLandingPose = this.landingTimer > 0
        && (horizSpeed < 3.0 || this.landingTimer > this.normalLandingDuration * 0.5);
      if (this.combatState === 'light') this.motionState = 'golpe_ligero';
      else if (this.combatState === 'charged') this.motionState = 'golpe_cargado';
      else if (this.combatState === 'dodge') this.motionState = 'esquiva';
      else if (this.combatState === 'rush') this.motionState = 'embestida';
      else if (this.isShielding) this.motionState = 'escudo';
      else if (this.isChargingJump && this.jumpHoldTimer > groundCfg.superJumpHoldDelaySec) this.motionState = 'supersalto_carga';
      else if (!this.isGrounded) this.motionState = finalRadVel > 1.5 ? 'salto' : 'caida';
      else if (showLandingPose) this.motionState = 'aterrizaje_normal';
      else if (groundSpeed < 0.35) this.motionState = 'reposo';
      else if (isSlowWalk || backpedaling || groundSpeed < 2.8) this.motionState = 'caminar';
      else if (isSprint && groundSpeed > 13.0) this.motionState = 'sprint';
      else this.motionState = 'correr';

      if (this.isGrounded && groundSpeed > 0.12 && this.combatState === 'none') {
        // Two contacts per stride. Use real displacement so a wall or moving roof cannot trigger footsteps.
        const strideM = 0.99 + 0.38 * groundSpeed;
        this.strideCycles += groundSpeed * dt / strideM;
        const footContact = Math.floor(this.strideCycles * 2 + 0.5);
        if (footContact !== Math.floor(this.previousStrideCycles * 2 + 0.5) && groundSpeed > 0.45) {
          this.sound.playFootstep(this.currentSurface, isSprint ? 1.15 : this.motionState === 'caminar' ? 0.55 : 0.85);
        }
      }
    }

    this.npcs.resolveHeroContacts(this.position, this.velocity, this.heroUp, phys.heroRadius, phys.heroHeight);
    // The open basins extend well below sea level. Only recover if actually below their bed.
    const radialDistance = this.position.length();
    if (!Number.isFinite(radialDistance) || (radialDistance < PLANET_RADIUS - 30
      && radialDistance < PLANET_RADIUS + getPlanetElevation(this.heroUp) - 3
      && !terrainDamage.tunnelSection(this.position,this.heroUp,.2))) {
      this.spawnAt(getCentralStartWorldPos(), Math.PI, false);
      return;
    }

    if (this.lockedTarget && (this.isInCombat || this.isAiming)) {
      const toward = this._right.subVectors(this.lockedTarget.position, this.position);
      toward.addScaledVector(this.heroUp, -toward.dot(this.heroUp));
      if (toward.lengthSq() > 0.01) {
        if (this.isGrounded && !this.isFlying) this.turnOnGround(toward, groundCfg.turnRateSlow, dt);
        else this.heroForward.lerp(toward.normalize(), 1 - Math.exp(-16 * dt)).normalize();
      }
    }
    // Keep hero quaternion synced cleanly with local tangent basis
    this.computeHeroQuat(this.heroUp, this.heroForward, this.heroQuat);
    this.updateCarriedBody();
    this.updateLaser(dt);

    // Track angular rate & acceleration for procedural animation lean
    parallelTransportForward(this._prevUp, this.heroUp, this.prevForwardSnap);
    this._crossTmp.crossVectors(this.prevForwardSnap, this.heroForward);
    const sinAng = this._crossTmp.dot(this.heroUp);
    this.prevForwardSnap.copy(this.heroForward);
    this.turnRate = THREE.MathUtils.lerp(this.turnRate, sinAng / Math.max(0.008, dt), 1 - Math.exp(-10 * dt));

    this._velTan.copy(this.velocity).addScaledVector(this.heroUp, -this.velocity.dot(this.heroUp));
    const curHoriz = this._velTan.length();
    this._right.crossVectors(this.heroUp, this.heroForward).normalize();
    const lateralAcceleration = this._delta.subVectors(this.velocity, this.previousVelocity).dot(this._right) / dt;
    const bankTarget = this.isFlying ? THREE.MathUtils.clamp(Math.atan2(lateralAcceleration, 35), -.98, .98)
      * THREE.MathUtils.smoothstep(curHoriz, 5, 24) : 0;
    this.flightBank = THREE.MathUtils.lerp(this.flightBank, bankTarget, 1 - Math.exp(-7.5 * dt));
    const instantAccel = (curHoriz - this.lastHorizSpeed) / Math.max(0.008, dt);
    this.lastHorizSpeed = curHoriz;
    this.accelForward = THREE.MathUtils.lerp(this.accelForward, THREE.MathUtils.clamp(instantAccel / 32, -1, 1), 1 - Math.exp(-9 * dt));

    if (this.heldItem) {
      this.grabPrompt = null;
      this.catchPrompt = null;
      this.pushPrompt = null;
    } else {
      const heroCenter = this._centerScratch.copy(this.position).addScaledVector(this.heroUp, 1.1);
      const catchBolt = this.enemies.findNearestCatchableBolt(heroCenter, GAMEPLAY_CONFIG.superStrength.catchReach);
      this.catchPrompt = catchBolt ? `[${this.keybinds.formatCode(this.keybinds.bindings.grabCatch)}] ¡Atrapar proyectil!` : null;

      const near = this.findNearestGrabbable();
      const grabKey = this.keybinds.formatCode(this.keybinds.bindings.grabCatch);
      const pushKey = this.keybinds.formatCode(this.keybinds.bindings.pushProp);
      this.grabPrompt = near ? `[${grabKey}] ${near.label}` : null;
      this.pushPrompt = near && (near.kind === 'vehicle' || near.kind === 'prop' || near.kind === 'enemy') ? `[${pushKey}] Empujar` : null;
    }
  }
}
