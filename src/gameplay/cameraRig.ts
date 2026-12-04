import * as THREE from 'three';
import { CollisionWorld } from '../world/collision';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { GameSettings } from '../types';
import { getWaterDepth, getWaterSurfaceRadius } from '../world/hydrology';
import { getUpAt, parallelTransportForward, PLANET_RADIUS } from '../world/planet';

export interface CameraRigInput {
  lockTarget?: THREE.Vector3 | null;
  heroPos: THREE.Vector3;
  heroVel: THREE.Vector3;
  isFlying: boolean;
  isSwimming?:boolean;
  flightZone: 'flotacion' | 'urbano' | 'viaje';
  isAiming: boolean;
  isInCombat: boolean;
  isHoldingProp: boolean;
  heldHalfHeight: number;
  carriedColossusHeight?: number;
  heldColliderId?: string | null;
  speedNorm: number; // 0..1
  fovBoost: number;
  flightAccelerationCue: number; // -1 al frenar, +1 al impulsar
  settings: GameSettings;
}

export class CameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly camUp = new THREE.Vector3(0, 0, 1);
  public readonly camForward = new THREE.Vector3(0, 1, 0); // tangent North (-Z in Central)
  public readonly camRight = new THREE.Vector3(1, 0, 0);
  public pitch = -0.14;
  private minPitch=-1.22;
  public lastCollDist = GAMEPLAY_CONFIG.camera.runDist;
  public lastDesiredDist = GAMEPLAY_CONFIG.camera.runDist;
  public isObstructed = false;
  public lensStrength = 0;
  public closeView = false;
  private carryFramingHeight = 0;

  private currentLookAt = new THREE.Vector3();
  private currentPos = new THREE.Vector3();
  private readonly previousHeroPos = new THREE.Vector3();
  private initialized = false;
  private smoothDesiredDist = GAMEPLAY_CONFIG.camera.runDist;
  private smoothCollDist = GAMEPLAY_CONFIG.camera.runDist;
  private smoothFov = GAMEPLAY_CONFIG.camera.baseFovDeg;
  private smoothRoll = 0;
  private boomSide = 0;
  private smoothLead = new THREE.Vector3();
  private prevForwardSnap = new THREE.Vector3(0, 1, 0);
  private smoothCamYawRate = 0;
  private shakeIntensity = 0;
  private shakeTime = 0;

  // Scratch vectors (zero per-frame allocations)
  private readonly _newUp = new THREE.Vector3();
  private readonly _lookDir = new THREE.Vector3();
  private readonly _camFrameUp = new THREE.Vector3();
  private readonly _pivot = new THREE.Vector3();
  private readonly _lookTarget = new THREE.Vector3();
  private readonly _idealPos = new THREE.Vector3();
  private readonly _safePos = new THREE.Vector3();
  private readonly _cameraCandidate = new THREE.Vector3();
  private readonly _offset = new THREE.Vector3();
  private readonly _desiredLead = new THREE.Vector3();
  private readonly _shakeOffset = new THREE.Vector3();
  private readonly _crossTmp = new THREE.Vector3();
  private readonly _flightTransport = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
  }

  /** Resets camera cleanly behind `heroPos` looking toward tangent `fwdVec` */
  public resetBehind(heroPos: THREE.Vector3, fwdVec: THREE.Vector3): void {
    this.carryFramingHeight = 0;
    const camCfg = GAMEPLAY_CONFIG.camera;
    getUpAt(heroPos, this.camUp);
    this.camForward.copy(fwdVec);
    this.camForward.addScaledVector(this.camUp, -this.camForward.dot(this.camUp));
    if (this.camForward.lengthSq() < 1e-5) {
      this.camForward.set(Math.abs(this.camUp.y) < 0.9 ? 0 : 1, Math.abs(this.camUp.y) < 0.9 ? 1 : 0, 0);
      this.camForward.addScaledVector(this.camUp, -this.camForward.dot(this.camUp));
    }
    this.camForward.normalize();
    this.camRight.crossVectors(this.camForward, this.camUp).normalize();
    this.prevForwardSnap.copy(this.camForward);

    this.boomSide = 0;
    this.closeView = false;
    this.lensStrength = 0;
    this.pitch = -0.14;
    this.smoothCamYawRate = 0;
    this.smoothDesiredDist = camCfg.runDist;
    this.smoothCollDist = camCfg.runDist;
    this.lastCollDist = camCfg.runDist;
    this.lastDesiredDist = camCfg.runDist;
    this.isObstructed = false;
    this.smoothFov = camCfg.baseFovDeg;
    this.camera.fov = this.smoothFov;
    this.camera.updateProjectionMatrix();
    this.smoothRoll = 0;
    this.smoothLead.set(0, 0, 0);
    this.shakeIntensity = 0;

    this._pivot.copy(heroPos).addScaledVector(this.camUp, 1.58);
    this.previousHeroPos.copy(heroPos);
    this.currentLookAt.copy(this._pivot);
    this.computeOffsetInto(this.smoothCollDist, this._offset);
    this.currentPos.copy(this._pivot).add(this._offset);

    this.camera.up.copy(this.camUp);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLookAt);
    this.camera.updateMatrixWorld(true);
    this.initialized = true;
  }

  public rotateByMouse(dx: number, dy: number, settings: GameSettings): void {
    const sens = 0.0022 * settings.mouseSensitivity;
    this.camForward.applyAxisAngle(this.camUp, -dx * sens);
    this.camForward.addScaledVector(this.camUp, -this.camForward.dot(this.camUp)).normalize();
    this.camRight.crossVectors(this.camForward, this.camUp).normalize();
    const signY = settings.invertY ? -1 : 1;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens * signY, this.minPitch, 1.12);
  }

  public addShake(amount: number, settings: GameSettings): void {
    const mult = settings.reduceCameraShake ? 0.1 : 0.42;
    this.shakeIntensity = Math.min(0.6, Math.max(this.shakeIntensity, amount * mult));
  }

  /** Follow a fraction of the visible target's movement without centering a stationary target. */
  public followTargetMotion(previous: THREE.Vector3, current: THREE.Vector3, dt: number): void {
    if (previous.distanceToSquared(current) < 1e-8) return;
    const a=this._offset.subVectors(previous,this.camera.position).normalize();
    const b=this._lookDir.subVectors(current,this.camera.position).normalize();
    const pitchDelta=Math.asin(THREE.MathUtils.clamp(b.dot(this.camUp),-1,1))
      - Math.asin(THREE.MathUtils.clamp(a.dot(this.camUp),-1,1));
    a.projectOnPlane(this.camUp).normalize();b.projectOnPlane(this.camUp).normalize();
    const yawDelta=Math.atan2(this._camFrameUp.crossVectors(a,b).dot(this.camUp),a.dot(b));
    const step=THREE.MathUtils.degToRad(12)*dt;
    this.camForward.applyAxisAngle(this.camUp,THREE.MathUtils.clamp(yawDelta*.42,-step,step));
    this.camRight.crossVectors(this.camForward,this.camUp).normalize();
    this.pitch=THREE.MathUtils.clamp(this.pitch+THREE.MathUtils.clamp(pitchDelta*.42,-step,step),this.minPitch,1.12);
  }

  public getFlatForward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.camForward);
  }

  public getFlatRight(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.camRight);
  }

  public getUp(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.camUp);
  }

  public getLookDirection(out = new THREE.Vector3()): THREE.Vector3 {
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    return out
      .copy(this.camForward)
      .multiplyScalar(cosP)
      .addScaledVector(this.camUp, sinP)
      .normalize();
  }

  private computeOffsetInto(dist: number, out: THREE.Vector3): THREE.Vector3 {
    this.getLookDirection(this._lookDir);
    return out
      .copy(this._lookDir)
      .multiplyScalar(-dist)
      .addScaledVector(this.camUp, 0.48)
      .addScaledVector(this.camRight, this.boomSide);
  }

  public update(dt: number, input: CameraRigInput, collision: CollisionWorld): void {
    const c = GAMEPLAY_CONFIG.camera;
    const {
      heroPos,
      heroVel,
      isFlying,
      flightZone,
      isAiming,
      isInCombat,
      isHoldingProp,
      heldHalfHeight,
      speedNorm,
      fovBoost,
      flightAccelerationCue,
      settings,
    } = input;

    const altitude=heroPos.length()-PLANET_RADIUS;
    const orbitalHeight=THREE.MathUtils.smoothstep(altitude,520,1250);
    this.minPitch=-1.22-.34*orbitalHeight;
    this.pitch=Math.max(this.minPitch,this.pitch);

    // 0. Parallel-transport camera heading onto local spherical surface normal (zero polar singularity!)
    getUpAt(heroPos, this._newUp);
    parallelTransportForward(this.camUp, this._newUp, this.camForward);
    parallelTransportForward(this.camUp, this._newUp, this.prevForwardSnap);
    this.camUp.copy(this._newUp);
    this.camRight.crossVectors(this.camForward, this.camUp).normalize();
    this.camForward.crossVectors(this.camUp, this.camRight).normalize();

    const onFoot = !isFlying && !isAiming && !isHoldingProp && !isInCombat && !input.lockTarget;
    const streetOffset = onFoot ? c.groundShoulderX : 0;
    const freeFlight = isFlying && !isHoldingProp && !isAiming && !input.lockTarget;
    const nadir=freeFlight?orbitalHeight*THREE.MathUtils.smoothstep(-Math.sin(this.pitch),.83,.995):0;
    const cruising = freeFlight ? THREE.MathUtils.smoothstep(heroVel.length(), 6, 42) : 0;
    const boomTarget = input.lockTarget ? 1.65 : isAiming ? c.aimShoulderX : freeFlight ? .50 + 1.65 * cruising : streetOffset;
    this.boomSide = THREE.MathUtils.lerp(this.boomSide, boomTarget, 1 - Math.exp(-8 * dt));
    if (input.lockTarget) {
      const toTarget = this._lookDir.subVectors(input.lockTarget, heroPos).addScaledVector(this.camUp,-1.5);
      const vertical = toTarget.dot(this.camUp);
      const tangent = toTarget.addScaledVector(this.camUp, -vertical);
      const distance = tangent.length();
      if (distance > 0.05) {
        this.camForward.lerp(tangent.multiplyScalar(1 / distance), 1 - Math.exp(-9 * dt)).normalize();
        this.camRight.crossVectors(this.camForward, this.camUp).normalize();
        this.pitch = THREE.MathUtils.lerp(this.pitch, Math.atan2(vertical, distance) - 0.08, 1 - Math.exp(-7 * dt));
      }
    }
    const flightFraming = isFlying && !isAiming && !input.lockTarget;
    const motionFraming = flightFraming && !settings.reduceCameraShake && settings.speedEffects;
    const speed = heroVel.length();
    const barrel = .11 * THREE.MathUtils.smoothstep(speed, 60, 155)
      + .16 * THREE.MathUtils.smoothstep(speed, 155, 450);
    this.lensStrength = motionFraming
      ? THREE.MathUtils.lerp(this.lensStrength, barrel, 1 - Math.exp(-7 * dt)) : 0;
    const accelerationCue = motionFraming ? flightAccelerationCue : 0;
    const bankStrength = THREE.MathUtils.smoothstep(speedNorm, 0.035, 0.33);

    this._crossTmp.crossVectors(this.prevForwardSnap, this.camForward);
    const turnAngle = Math.atan2(this._crossTmp.dot(this.camUp), this.prevForwardSnap.dot(this.camForward));
    this.prevForwardSnap.copy(this.camForward);
    this.smoothCamYawRate = THREE.MathUtils.lerp(this.smoothCamYawRate,
      turnAngle / Math.max(0.004, dt), 1 - Math.exp(-10 * dt));

    // 1. Situational distance
    let targetDist: number;
    if (isAiming) {
      targetDist = c.aimDist;
    } else if (isFlying) {
      targetDist =
        flightZone === 'viaje'
          ? THREE.MathUtils.lerp(c.urbanFlightDist, c.travelFlightDist, speedNorm)
          : c.urbanFlightDist + speedNorm * 0.9;
      if (freeFlight) targetDist = THREE.MathUtils.lerp(4.9, 5.4, cruising);
      targetDist += accelerationCue * (accelerationCue > 0 ? .42 : .55);
    } else if (isInCombat) {
      targetDist = c.combatDist;
    } else if (speedNorm < 0.25) {
      targetDist = THREE.MathUtils.lerp(c.walkDist, c.runDist, speedNorm / 0.25);
    } else {
      targetDist = THREE.MathUtils.lerp(c.runDist, c.sprintDist, (speedNorm - 0.25) / 0.75);
    }
    if (input.lockTarget) targetDist = Math.max(c.combatDist, Math.min(12, 6 + heroPos.distanceTo(input.lockTarget) * 0.12));
    if (isHoldingProp) {
      targetDist += c.carryDistBonus + Math.min(0.6, heldHalfHeight * 0.4);
      targetDist += (input.carriedColossusHeight ?? 0) * .92;
    }

    const distAlpha = 1 - Math.exp(-6.5 * dt);
    this.smoothDesiredDist = THREE.MathUtils.lerp(this.smoothDesiredDist, targetDist, distAlpha);
    this.lastDesiredDist = this.smoothDesiredDist;

    // 2. FOV expansion gated by settings.speedEffects
    const globeFraming=11*nadir*THREE.MathUtils.smoothstep(altitude,1450,2080);
    const baseFov = onFoot ? c.groundFovDeg : c.baseFovDeg+globeFraming;
    const targetFov = isAiming
      ? c.aimFovDeg
      : settings.speedEffects
        ? THREE.MathUtils.clamp(baseFov + (isFlying ? fovBoost + accelerationCue * 1.8 : speedNorm * 5.0),
          baseFov, c.maxFovDeg)
        : baseFov;
    const fovAlpha = 1 - Math.exp(-6.0 * dt);
    this.smoothFov = THREE.MathUtils.lerp(this.smoothFov, targetFov, fovAlpha);
    if (Math.abs(this.camera.fov - this.smoothFov) > 0.05) {
      this.camera.fov = this.smoothFov;
      this.camera.updateProjectionMatrix();
    }

    // 3. Velocity/aim lead
    this.getLookDirection(this._lookDir);
    this._camFrameUp.crossVectors(this.camRight, this._lookDir).normalize();

    const horizLatVel = heroVel.dot(this.camRight);
    const turnLead = motionFraming ? THREE.MathUtils.clamp(-this.smoothCamYawRate * 0.18, -0.35, 0.35) * bankStrength : 0;
    const velLeadLat = flightFraming ? THREE.MathUtils.clamp(horizLatVel * 0.016, -0.85, 0.85) : 0;
    const velLeadUp = flightFraming ? THREE.MathUtils.clamp(heroVel.dot(this.camUp) * 0.024, -0.65, 0.65) : 0;
    const shoulderOffset = isAiming ? c.aimShoulderX : isHoldingProp ? c.carryShoulderX
      : freeFlight ? .48 + .20 * cruising : streetOffset;
    this._desiredLead.copy(this.camRight).multiplyScalar(shoulderOffset + velLeadLat + turnLead).addScaledVector(this.camUp, velLeadUp);
    this.smoothLead.lerp(this._desiredLead, 1 - Math.exp(-7.2 * dt));

    // 4. Radial pivot & 5-ray bundle anti-clipping
    this.carryFramingHeight = THREE.MathUtils.lerp(this.carryFramingHeight,
      (input.carriedColossusHeight ?? 0) * .44, 1 - Math.exp(-6.5 * dt));
    const carryLift = (isHoldingProp ? c.carryPivotYBonus : 0) + this.carryFramingHeight;
    const basePivotH = (input.isSwimming ? 1.12 : isFlying ? 1.48 : 1.58) + carryLift;
    this._pivot.copy(heroPos).addScaledVector(this.camUp, basePivotH);

    this.computeOffsetInto(this.smoothDesiredDist, this._offset);
    this._offset.addScaledVector(this.camUp, .85 * cruising);
    this._idealPos.copy(this._pivot).add(this._offset);
    if(input.isSwimming) {
      const feetDepth=getWaterDepth(heroPos);
      const sea=getWaterSurfaceRadius(this._idealPos);
      // Keep the lens above a surface stroke. During a dive the boom follows the
      // shoulders underwater before sweeping for walls, so quays and roofs still stop it.
      const idealHeight=this._idealPos.length()-sea;
      const surfaceShot=Math.max(.94,idealHeight);
      const diveShot=Math.min(-.64,idealHeight);
      const height=THREE.MathUtils.lerp(surfaceShot,diveShot,THREE.MathUtils.smoothstep(feetDepth,1.65,2.5));
      this._idealPos.addScaledVector(this.camUp,height-idealHeight);
    }

    const safeT = collision.raycastCamera(
      this._pivot,
      this._idealPos,
      c.nearPaddingM,
      this.camRight,
      this._camFrameUp,
      c.feelerHalfW,
      c.feelerHalfH,
      c.minSafeDistM,
      input.heldColliderId
    );
    const safeDist = this.smoothDesiredDist * safeT;
    this.isObstructed = safeT < 0.96;

    if (safeDist < this.smoothCollDist) {
      const pullIn = 1 - Math.exp(-c.pullInRate * dt);
      this.smoothCollDist = Math.min(safeDist + 0.03, THREE.MathUtils.lerp(this.smoothCollDist, safeDist, pullIn));
    } else if (safeDist > this.smoothCollDist + c.cornerHysteresisM) {
      const pullOut = 1 - Math.exp(-c.pullOutRate * dt);
      this.smoothCollDist = THREE.MathUtils.lerp(this.smoothCollDist, safeDist, pullOut);
    }
    this.lastCollDist = this.smoothCollDist;

    const space = THREE.MathUtils.smoothstep(this.smoothCollDist,.7,2.6);
    this._lookTarget.copy(this._pivot).addScaledVector(this.smoothLead,space)
      .addScaledVector(this._lookDir, (1-space)*3.2);
    this.lensStrength *= space;
    this._safePos.lerpVectors(this._pivot, this._idealPos, Math.min(safeT, this.smoothCollDist / this.smoothDesiredDist));
    if(nadir>0) {
      // Looking straight down in orbit should keep the globe centred and north steady around the viewing axis.
      this._cameraCandidate.copy(this._safePos).addScaledVector(this._lookDir,5);
      this._lookTarget.lerp(this._cameraCandidate,nadir);
    }
    if (isAiming && !input.lockTarget)
      this._lookTarget.copy(this._safePos).addScaledVector(this._lookDir,4);

    if (!this.initialized) {
      this.currentPos.copy(this._safePos);
      this.currentLookAt.copy(this._lookTarget);
      this.initialized = true;
    } else {
      // Keep a short chase lag during cruise without pulling the hero out of the frame.
      if (flightFraming) {
        const follow = freeFlight ? .92 * cruising : .75 * THREE.MathUtils.smoothstep(speedNorm, .15, .85);
        this._flightTransport.subVectors(heroPos, this.previousHeroPos).multiplyScalar(follow);
        this.currentPos.add(this._flightTransport);
        this.currentLookAt.add(this._flightTransport);
      }
      const posRate = this.isObstructed ? 36 : isFlying ? 24 : 18;
      const posAlpha = 1 - Math.exp(-posRate * dt);
      const targetAlpha = 1 - Math.exp(-22 * dt);
      this.currentPos.lerp(this._safePos, posAlpha);
      this.currentLookAt.lerp(this._lookTarget, targetAlpha);
    }
    this.previousHeroPos.copy(heroPos);

    // 5. Shake
    this.shakeTime += dt * 42;
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 2.6);
    this._shakeOffset.set(0, 0, 0);
    if (this.shakeIntensity > 0.004) {
      const mag = this.shakeIntensity * (settings.reduceCameraShake ? 0.12 : 0.42);
      this._shakeOffset
        .copy(this.camRight)
        .multiplyScalar(Math.sin(this.shakeTime * 1.1) * mag)
        .addScaledVector(this.camUp, Math.cos(this.shakeTime * 1.4) * mag);
    }

    this.camera.up.copy(this.camUp).lerp(this._camFrameUp,nadir).normalize();
    // Smoothing and shake can move the camera off the tested arm, especially on fast corners.
    this._cameraCandidate.copy(this.currentPos).add(this._shakeOffset);
    const finalSafeT = collision.raycastCamera(
      this._pivot, this._cameraCandidate, c.nearPaddingM, this.camRight, this._camFrameUp,
      c.feelerHalfW, c.feelerHalfH, c.minSafeDistM, input.heldColliderId
    );
    this.camera.position.lerpVectors(this._pivot, this._cameraCandidate, finalSafeT);
    const headDistance = this.camera.position.distanceTo(this._pivot);
    this.closeView = headDistance < (this.closeView ? .83 : .60);
    // Switch to looking along the player's input before the boom reaches their head.
    if (headDistance < 1.2) {
      this._lookTarget.copy(this.camera.position).addScaledVector(this._lookDir,3);
      this.currentLookAt.lerp(this._lookTarget,1-THREE.MathUtils.smoothstep(headDistance,.35,1.2));
    }
    const near = headDistance < 1.8 ? .055 : .25;
    if (this.camera.near !== near) { this.camera.near=near; this.camera.updateProjectionMatrix(); }
    this.camera.lookAt(this.currentLookAt);

    // 6. Horizon roll from local angular change around camUp
    const lateralBank = THREE.MathUtils.clamp(horizLatVel / 34, -1, 1) * 0.054;
    const targetRoll = motionFraming
      ? THREE.MathUtils.clamp((-this.smoothCamYawRate * 0.028 + lateralBank) * bankStrength, -0.073, 0.073)
      : 0;
    this.smoothRoll = THREE.MathUtils.lerp(this.smoothRoll, targetRoll, 1 - Math.exp(-(motionFraming ? 7 : 17) * dt));
    if (Math.abs(this.smoothRoll) > 0.0004) {
      this.camera.rotateZ(this.smoothRoll);
    }
    this.camera.updateMatrixWorld(true);
  }

  public getDebugSnapshot() {
    return {
      pos: this.camera.position.toArray(),
      quaternion:this.camera.quaternion.toArray(),
      lookAt: this.currentLookAt.toArray(),
      up: this.camUp.toArray(),
      forward: this.camForward.toArray(),
      fov: +this.camera.fov.toFixed(2),
      lensStrength: +this.lensStrength.toFixed(4),
      bankDeg: +THREE.MathUtils.radToDeg(this.smoothRoll).toFixed(2),
      collDist: +this.lastCollDist.toFixed(3),
      desiredDist: +this.lastDesiredDist.toFixed(3),
      clippedWall: this.isObstructed, closeView: this.closeView, near: this.camera.near,
    };
  }
}
