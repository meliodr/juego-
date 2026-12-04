import * as THREE from 'three';
import { CityId } from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { CollisionWorld } from '../world/collision';
import { DestructibleSystem } from '../world/destructibles';
import {
  PLANET_RADIUS,
  SEA_LEVEL,
  getPlanetElevation,
  getUpAt,
  parallelTransportForward,
} from '../world/planet';
import { VfxManager } from '../character/vfx';
import { animateColossus, classifyPart, createColossus, disposeColossus, dropArm, isColossusKind,
  updateColossusDebris } from './colossus';
import type { ColossusKind, ColossusPart, ColossusRig } from './colossus';
import type { KaijuSpecies } from '../graphics/colossusForms';
export { isColossusKind };
export type { ColossusPart };

export type EnemyKind = 'robot_heavy' | 'rival_flyer' | 'support_unit' | ColossusKind;

export type EnemyCombatState = 'patrol' | 'pursue' | 'telegraph' | 'attack' | 'exposed' | 'stagger' | 'recover' | 'held';

export interface EnemyUnit {
  colossus?: ColossusRig;
  id: string;
  cityId: CityId;
  activityId: string | null;
  kind: EnemyKind;
  name: string;
  mesh: THREE.Group;
  coreMat: THREE.MeshStandardMaterial;
  armorPlates: THREE.Object3D[];
  weaponMesh: THREE.Object3D | null;
  weaponHp: number;
  weaponDisarmed: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  hp: number;
  maxHp: number;
  radius: number;
  height: number;
  alive: boolean;
  isHeld: boolean;
  wasThrown: boolean;
  throwAttackId?: string;
  state: EnemyCombatState;
  stateTimer: number;
  attackCooldown: number;
  evadeCooldown: number;
  hitFlashTimer: number;
  homePos: THREE.Vector3;
  appliedAttacks: Set<string>;
}

export interface EnemyBolt {
  sourceId?: string;
  id: string;
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  sourceKind: EnemyKind;
  caught: boolean;
}

export interface ColossusHit {
  enemy: EnemyUnit;
  part: ColossusPart;
  distance: number;
  point: THREE.Vector3;
}

export function enemyAimPoint(e: EnemyUnit): THREE.Vector3 {
  return e.colossus ? e.colossus.core.getWorldPosition(new THREE.Vector3())
    : e.position.clone().addScaledVector(e.up, e.kind === 'robot_heavy' ? 1.25 : .65);
}

export class EnemySystem {
  public readonly enemies: EnemyUnit[] = [];
  public readonly bolts: EnemyBolt[] = [];
  private readonly group = new THREE.Group();
  private readonly repairBeam: THREE.Line;
  private readonly collision: CollisionWorld;
  private readonly destructibles: DestructibleSystem;
  private readonly vfx: VfxManager;
  private boltSeq = 0;

  private onEnemyDefeated?: (e: EnemyUnit) => void;
  private onPlayerDamaged?: (amount: number, knockDir: THREE.Vector3) => void;
  private onShieldBlocked?: (boltPos: THREE.Vector3, damage: number) => boolean;
  private onFacilityHit?: (pos: THREE.Vector3, damage: number) => void;
  private onSound?: (kind: 'hit' | 'laser' | 'explode' | 'disarm') => void;

  private sharedCharcoal = new THREE.MeshStandardMaterial({ color: 0x262b32, roughness: 0.45, metalness: 0.65 });
  private sharedCeramic = new THREE.MeshStandardMaterial({ color: 0xa2a7ad, roughness: 0.36, metalness: 0.32 });

  // Scratch vectors
  private readonly _up = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _basisMat = new THREE.Matrix4();
  private readonly _delta = new THREE.Vector3();
  private readonly _feet = new THREE.Vector3();
  private readonly _tanVel = new THREE.Vector3();
  private readonly _locPt = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    collision: CollisionWorld,
    destructibles: DestructibleSystem,
    vfx: VfxManager,
    callbacks: {
      onEnemyDefeated?: (e: EnemyUnit) => void;
      onPlayerDamaged?: (amount: number, knockDir: THREE.Vector3) => void;
      onShieldBlocked?: (boltPos: THREE.Vector3, damage: number) => boolean;
      onFacilityHit?: (pos: THREE.Vector3, damage: number) => void;
      onSound?: (kind: 'hit' | 'laser' | 'explode' | 'disarm') => void;
    } = {}
  ) {
    this.collision = collision;
    this.destructibles = destructibles;
    this.vfx = vfx;
    this.onEnemyDefeated = callbacks.onEnemyDefeated;
    this.onPlayerDamaged = callbacks.onPlayerDamaged;
    this.onShieldBlocked = callbacks.onShieldBlocked;
    this.onFacilityHit = callbacks.onFacilityHit;
    this.onSound = callbacks.onSound;

    const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]);
    this.repairBeam = new THREE.Line(
      beamGeo,
      new THREE.LineBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.85 })
    );
    this.repairBeam.visible = false;
    this.group.add(this.repairBeam);

    scene.add(this.group);
  }

  private orientMesh(mesh: THREE.Object3D, up: THREE.Vector3, forward: THREE.Vector3): void {
    this._fwd.copy(forward).addScaledVector(up, -forward.dot(up));
    if (this._fwd.lengthSq() < 1e-5) {
      this._fwd.set(Math.abs(up.y) < 0.9 ? 0 : 1, Math.abs(up.y) < 0.9 ? 1 : 0, 0).cross(up);
    }
    this._fwd.normalize();
    this._right.crossVectors(up, this._fwd).normalize();
    this._fwd.crossVectors(this._right, up).normalize();
    this._basisMat.makeBasis(this._right, up, this._fwd);
    mesh.quaternion.setFromRotationMatrix(this._basisMat);
  }

  public spawnEnemy(
    id: string,
    cityId: CityId,
    kind: EnemyKind,
    pos: THREE.Vector3,
    activityId: string | null = null,
    species?: KaijuSpecies,
  ): EnemyUnit {
    const grp = new THREE.Group();
    const coreMat = new THREE.MeshStandardMaterial({
      color: kind === 'support_unit' ? 0x22c55e : 0xf59e0b,
      emissive: kind === 'support_unit' ? 0x16a34a : 0xd97706,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    const armorPlates: THREE.Object3D[] = [];
    let weaponMesh: THREE.Object3D | null = null;

    const colossus = isColossusKind(kind) ? createColossus(kind, grp, coreMat, species) : undefined;
    if (colossus) {
      coreMat.color.setHex(kind === 'kaiju' ? 0x94ffe0 : 0xffca86);
      coreMat.emissive.setHex(colossus.idleEmissive);
    } else if (kind === 'robot_heavy') {
      const legs = new THREE.Mesh(new THREE.BoxGeometry(0.88, 1.0, 0.52), this.sharedCharcoal);
      legs.position.y = 0.5;
      legs.castShadow = true;

      const torso = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.0, 0.7), this.sharedCharcoal);
      torso.position.y = 1.48;
      torso.castShadow = true;

      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.25, 0), coreMat);
      core.position.set(0, 1.5, 0.36);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.34, 0.44), this.sharedCeramic);
      head.position.set(0, 2.18, 0.04);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.46), coreMat);
      visor.position.set(0, 2.18, 0.06);

      const chestShield = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.58, 0.2), this.sharedCeramic);
      chestShield.position.set(0, 1.62, 0.42);
      const lPauldron = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.38, 0.52), this.sharedCeramic);
      lPauldron.position.set(-0.74, 1.8, 0);
      armorPlates.push(chestShield, lPauldron);

      const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.85, 0.28), this.sharedCharcoal);
      lArm.position.set(-0.74, 1.28, 0.14);

      const cannonGrp = new THREE.Group();
      cannonGrp.position.set(0.78, 1.48, 0.22);
      const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 1.15), this.sharedCharcoal);
      barrel.position.z = 0.3;
      const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.45, 8), coreMat);
      muzzle.rotation.x = Math.PI / 2;
      muzzle.position.z = 0.92;
      cannonGrp.add(barrel, muzzle);
      weaponMesh = cannonGrp;

      grp.add(legs, torso, core, head, visor, chestShield, lPauldron, lArm, cannonGrp);
    } else if (kind === 'rival_flyer') {
      const hull = new THREE.Mesh(new THREE.OctahedronGeometry(0.7, 0), this.sharedCharcoal);
      hull.scale.set(1.25, 0.65, 1.45);
      hull.castShadow = true;

      const core = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), coreMat);
      core.position.set(0, 0, 0.52);

      const lWing = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.55), this.sharedCeramic);
      lWing.position.set(-0.94, 0.08, -0.1);
      lWing.rotation.z = 0.18;
      const rWing = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.55), this.sharedCeramic);
      rWing.position.set(0.94, 0.08, -0.1);
      rWing.rotation.z = -0.18;
      armorPlates.push(lWing, rWing);

      grp.add(hull, core, lWing, rWing);
    } else {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.14, 8, 20), this.sharedCeramic);
      ring.rotation.x = Math.PI / 2;
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), coreMat);
      const fin1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.68, 0.2), this.sharedCharcoal);
      fin1.position.set(0, -0.2, 0);
      grp.add(ring, core, fin1);
    }

    const up = getUpAt(pos);
    const forward = new THREE.Vector3(0, 1, 0);
    parallelTransportForward(new THREE.Vector3(0, 0, 1), up, forward);
    grp.position.copy(pos);
    this.orientMesh(grp, up, forward);
    this.group.add(grp);

    const maxHp = kind === 'kaiju' ? 460 : kind === 'siege_mech' ? 372
      : kind === 'robot_heavy' ? 115 : kind === 'rival_flyer' ? 70 : 52;
    const unit: EnemyUnit = {
      id,
      cityId,
      activityId,
      kind,
      colossus,
      name: kind === 'kaiju' ? 'Kaiju de Central' : kind === 'siege_mech' ? 'Robot de asedio' :
        kind === 'robot_heavy' ? 'Robot Pesado' : kind === 'rival_flyer' ? 'Rival Volador' : 'Unidad de Apoyo',
      mesh: grp,
      coreMat,
      armorPlates,
      weaponMesh,
      weaponHp: kind === 'robot_heavy' ? 30 : 0,
      weaponDisarmed: false,
      position: pos.clone(),
      velocity: new THREE.Vector3(),
      up,
      forward,
      hp: maxHp,
      maxHp,
      radius: kind === 'kaiju' ? 4.8 : kind === 'siege_mech' ? 2.7 : kind === 'robot_heavy' ? 0.8 : 0.82,
      height: kind === 'kaiju' ? 36.6 : kind === 'siege_mech' ? 19.5 : kind === 'robot_heavy' ? 2.35 : 1.15,
      alive: true,
      isHeld: false,
      wasThrown: false,
      state: 'patrol',
      stateTimer: 0,
      attackCooldown: colossus ? 6 : 1.4,
      evadeCooldown: 0,
      hitFlashTimer: 0,
      homePos: pos.clone(),
      appliedAttacks: new Set(),
    };
    this.enemies.push(unit);
    return unit;
  }

  private disposeEnemy(e: EnemyUnit): void {
    if (e.colossus) {
      disposeColossus(e.colossus);
      e.mesh.removeFromParent();
      e.coreMat.dispose();
      e.alive = false;
      for (let i = this.bolts.length - 1; i >= 0; i--) if (this.bolts[i].sourceId === e.id) this.removeBolt(i);
      return;
    }
    const geometry = new Set<THREE.BufferGeometry>();
    const visit = (o: THREE.Object3D) => { if (o instanceof THREE.Mesh) geometry.add(o.geometry); };
    e.mesh.traverse(visit);
    e.armorPlates.forEach(p => p.traverse(visit));
    e.weaponMesh?.traverse(visit);
    geometry.forEach(g => g.dispose());
    e.coreMat.dispose(); // Armor materials are shared by all enemies.
    e.alive=false;
    this.group.remove(e.mesh);
  }

  public removeByActivity(activityId: string): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      if (this.enemies[i].activityId === activityId) {
        this.disposeEnemy(this.enemies[i]);
        this.enemies.splice(i, 1);
      }
    }
  }

  public clearCityOrAll(cityId?: CityId): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      if (!cityId || this.enemies[i].cityId === cityId) {
        this.disposeEnemy(this.enemies[i]);
        this.enemies.splice(i, 1);
      }
    }
    if (!cityId) {
      for (let i = this.bolts.length - 1; i >= 0; i--) this.removeBolt(i);
      this.repairBeam.visible = false;
    }
  }

  public findNearestTarget(pos: THREE.Vector3, maxDist: number): EnemyUnit | null {
    let best: EnemyUnit | null = null;
    let bestD = maxDist;
    for (const e of this.enemies) {
      if (!e.alive || e.isHeld) continue;
      const center = e.colossus ? enemyAimPoint(e) : e.position.clone().addScaledVector(e.up, e.kind === 'robot_heavy' ? 1.1 : 0);
      const d = center.distanceTo(pos);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  public findNearestGrabbableEnemy(pos: THREE.Vector3, maxDist: number, checkWalls = false) {
    let best: { enemy: EnemyUnit; distance: number } | null = null;
    let bestD = maxDist;
    for (const e of this.enemies) {
      if (!e.alive || e.isHeld || e.position.distanceToSquared(pos) > (bestD + e.height + e.radius) ** 2) continue;
      const axis = this._locPt.copy(e.position).addScaledVector(e.up,
        THREE.MathUtils.clamp(this._delta.subVectors(pos,e.position).dot(e.up), 0, e.height));
      const d = Math.max(0, axis.distanceTo(pos) - e.radius);
      if (d < bestD) {
        if (checkWalls && d > .05 && this.collision.raycastSolid(pos, axis, ['npc']).distance < d - .05) continue;
        bestD = d;
        best = { enemy: e, distance: d };
      }
    }
    return best;
  }

  public findNearestCatchableBolt(pos: THREE.Vector3, maxDist: number): EnemyBolt | null {
    let best: EnemyBolt | null = null;
    let bestD = maxDist;
    for (const b of this.bolts) {
      if (b.caught) continue;
      const d = b.pos.distanceTo(pos);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  public catchBolt(bolt: EnemyBolt): void {
    bolt.caught = true;
    const idx = this.bolts.indexOf(bolt);
    if (idx >= 0) this.removeBolt(idx);
  }

  private removeBolt(index: number): void {
    const [b] = this.bolts.splice(index, 1);
    b.mesh.removeFromParent();
    b.mesh.geometry.dispose();
    const materials = Array.isArray(b.mesh.material) ? b.mesh.material : [b.mesh.material];
    materials.forEach(m => m.dispose());
  }

  public disarmRobot(e: EnemyUnit, dir: THREE.Vector3): boolean {
    if (e.kind !== 'robot_heavy' || e.weaponDisarmed) return false;
    e.weaponDisarmed = true;
    e.weaponHp = 0;
    if (e.weaponMesh) {
      e.weaponMesh.visible = false;
    }
    const dropPos = e.position.clone().addScaledVector(e.up, 1.5);
    this.destructibles.spawnRobotWeaponPart(e.cityId, dropPos, dir);
    this.vfx.spawnShockwave(dropPos, 3.0, 0xf59e0b, false, 0.35);
    this.onSound?.('disarm');
    return true;
  }

  public colossusAimPoint(e: EnemyUnit, part: ColossusPart): THREE.Vector3 {
    if (!e.colossus || part === 'body' || !e.colossus.arms[part].attached) return enemyAimPoint(e);
    return e.colossus.arms[part].target.getWorldPosition(new THREE.Vector3());
  }

  public raycastColossus(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, ignoreEnemyId?: string): ColossusHit | null {
    const ray = new THREE.Raycaster(origin, dir, 0, maxDist);
    let result: ColossusHit | null = null;
    for (const enemy of this.enemies) {
      const rig = enemy.colossus;
      if (!enemy.alive || enemy.isHeld || enemy.id === ignoreEnemyId || !rig || enemy.position.distanceToSquared(origin) > (maxDist + enemy.height) ** 2) continue;
      enemy.mesh.updateWorldMatrix(true, true);
      const hit = ray.intersectObject(rig.skeleton, true).find(h => {
        const p = classifyPart(h.object, rig.skeleton);
        return p === 'body' || rig.arms[p].attached;
      });
      if (hit && (!result || hit.distance < result.distance)) {
        result = {enemy, part: classifyPart(hit.object, rig.skeleton), distance:hit.distance, point:hit.point};
        ray.far = hit.distance;
      }
    }
    return result;
  }

  public hitColossusLaser(hit: ColossusHit, attackId: string): boolean {
    const { enemy, part, point } = hit, rig = enemy.colossus;
    if (!enemy.alive || !rig || enemy.appliedAttacks.has(attackId)) return false;
    if (part !== 'body') {
      const limb = rig.arms[part];
      if (!limb.attached) return false;
      limb.hp = Math.max(0, limb.hp - 7);
      if (limb.hp === 0) {
        dropArm(rig, part, this.group, enemy.up, enemy.forward);
        this.vfx.spawnShockwave(point, 4.8, 0xffbc72, false, .38);
        this.onSound?.('disarm');
        enemy.state = 'exposed';
        enemy.stateTimer = 1.15;
      }
    }
    this.vfx.emitDustBurst(point, 3, rig.kind === 'kaiju' ? 0x85c8b3 : 0xefaa63);
    return this.applyDamage(enemy, part === 'body' ? 7 : 3, new THREE.Vector3(), attackId);
  }

  public restoreColossusHealth(e: EnemyUnit, hp: number, leftHp: number, rightHp: number): void {
    const rig = e.colossus;
    if (!rig) return;
    rig.fragments.forEach(f => f.pivot.removeFromParent());
    rig.fragments.length = 0;
    for (const side of ['leftArm', 'rightArm'] as const) {
      const limb = rig.arms[side];
      limb.mount.add(limb.joint);
      limb.joint.position.copy(limb.rest);
      limb.joint.rotation.set(0, 0, 0);
      limb.joint.scale.setScalar(1);
      limb.hp = THREE.MathUtils.clamp(side === 'leftArm' ? leftHp : rightHp, 0, limb.maxHp);
      limb.joint.visible = limb.attached = limb.hp > 0;
    }
    e.hp = THREE.MathUtils.clamp(hp, 0, e.maxHp);
    e.mesh.visible = e.alive = e.hp > 0;
    e.appliedAttacks.clear();
    e.velocity.set(0, 0, 0);
    e.state = 'patrol';
    e.attackCooldown = 6;
    e.stateTimer = 0;
    rig.deathTime = e.alive ? 0 : 8;
    rig.skeleton.rotation.set(0, 0, 0);
    rig.skeleton.position.set(0, 0, 0);
  }

  public applyDamage(
    e: EnemyUnit,
    damage: number,
    knockback: THREE.Vector3,
    attackId: string,
    opts?: { isHeavy?: boolean; isThrownObject?: boolean; hitFromDir?: THREE.Vector3; directHeroStrike?: boolean }
  ): boolean {
    if (!e.alive) return false;
    if (e.appliedAttacks.has(attackId)) return false;
    e.appliedAttacks.add(attackId);
    if (e.appliedAttacks.size > 32) e.appliedAttacks.delete(e.appliedAttacks.values().next().value!);

    if (e.colossus) {
      const rig = e.colossus;
      if (opts?.isThrownObject) {
        rig.rockHits++;
        rig.lastImpactId = attackId;
        e.velocity.addScaledVector(knockback, .09);
        e.state = 'exposed';
        e.stateTimer = .8;
      }
      e.hp = opts?.directHeroStrike ? 0 : Math.max(0, e.hp - damage);
      e.hitFlashTimer = .14;
      if (e.hp === 0) {
        e.alive = false;
        rig.deathTime = 0;
        e.velocity.set(0,0,0);
        this.vfx.spawnShockwave(enemyAimPoint(e), e.height * .45, 0xeab06e, false, .85);
        this.onSound?.('explode');
        this.onEnemyDefeated?.(e);
      } else this.onSound?.('hit');
      return true;
    }

    if (
      e.kind === 'rival_flyer' &&
      !opts?.directHeroStrike &&
      !opts?.isThrownObject &&
      !opts?.isHeavy &&
      e.state !== 'exposed' &&
      e.evadeCooldown <= 0
    ) {
      e.evadeCooldown = 3.2;
      const side = new THREE.Vector3().crossVectors(e.up, e.forward).addScaledVector(e.up, 0.25).normalize();
      e.velocity.addScaledVector(side, 18);
      this.vfx.spawnShockwave(e.position, 1.8, 0x38bdf8, false, 0.2);
      return false;
    }

    let finalDmg = damage;
    if (
      e.kind === 'robot_heavy' &&
      e.state !== 'exposed' &&
      !opts?.isThrownObject &&
      !opts?.isHeavy &&
      opts?.hitFromDir
    ) {
      const facingAttack = e.forward.dot(opts.hitFromDir) < -0.2;
      if (facingAttack) {
        finalDmg *= 1 - GAMEPLAY_CONFIG.combat.armorFrontReduction;
      }
    }

    if (opts?.isThrownObject && e.state === 'telegraph') {
      e.state = 'exposed';
      e.stateTimer = GAMEPLAY_CONFIG.combat.exposedDurationSec;
      finalDmg *= 1.35;
    }

    if (e.kind === 'robot_heavy' && !e.weaponDisarmed && (opts?.isThrownObject || opts?.isHeavy || e.state === 'exposed')) {
      e.weaponHp -= finalDmg * 0.9;
      if (e.weaponHp <= 0) {
        this.disarmRobot(e, knockback.clone().normalize());
      }
    }

    e.hp = opts?.directHeroStrike ? 0 : Math.max(0, e.hp - finalDmg);
    e.hitFlashTimer = 0.16;
    e.velocity.add(knockback);

    if (e.hp <= e.maxHp * 0.5) {
      for (const pl of e.armorPlates) {
        if (pl.visible) {
          pl.visible = false;
          this.vfx.emitDustBurst(e.position.clone().addScaledVector(e.up, 1.3), 8, 0x9aa2ab);
        }
      }
    }

    if (e.hp <= 0) {
      e.alive = false;
      e.isHeld = false;
      e.mesh.visible = false;
      this.vfx.spawnShockwave(e.position, 4.5, 0xf59e0b, e.kind === 'robot_heavy', 0.45);
      this.vfx.emitDustBurst(e.position.clone().addScaledVector(e.up, 1.0), 20, 0xf59e0b);
      this.onSound?.('explode');
      this.onEnemyDefeated?.(e);
      return true;
    }

    if (e.state !== 'exposed' && e.state !== 'recover') {
      e.state = 'stagger';
      e.stateTimer = 0.34;
    }
    this.onSound?.('hit');
    return true;
  }

  public applyAreaStrike(
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    radius: number,
    damage: number,
    knockSpeed: number,
    attackId: string,
    isHeavy = false,
    directHeroStrike = false
  ): number {
    let hits = 0;
    for (const e of this.enemies) {
      if (!e.alive || e.isHeld) continue;
      if (e.colossus) {
        const start = pos.clone().addScaledVector(dir, -1.9);
        const contact = this.raycastColossus(start, dir, radius + 2.0);
        if (contact?.enemy === e && this.collision.raycastSolid(start, contact.point, ['npc']).distance >= contact.distance - .25
          && this.applyDamage(e, damage, dir.clone().multiplyScalar(knockSpeed), attackId, {isHeavy, directHeroStrike})) hits++;
        continue;
      }
      const eCenter = e.position.clone().addScaledVector(e.up, e.kind === 'robot_heavy' ? 1.1 : 0);
      const d = eCenter.distanceTo(pos);
      const origin = pos.clone().addScaledVector(dir, -1.9);
      const to = eCenter.clone().sub(origin);
      if (d <= radius + e.radius && to.clone().normalize().dot(dir) > 0.2 &&
          this.collision.raycastSolid(origin, eCenter, ['npc']).distance >= to.length() - 0.35) {
        const pushDir = dir.lengthSq() > 0.01 ? dir.clone().normalize() : eCenter.sub(pos).normalize();
        const kb = pushDir.clone().multiplyScalar(knockSpeed);
        if (e.kind === 'robot_heavy') {
          const radUp = kb.dot(e.up);
          if (radUp < 4.2) kb.addScaledVector(e.up, 4.2 - radUp);
        }
        if (this.applyDamage(e, damage, kb, attackId, { isHeavy, hitFromDir: pushDir, directHeroStrike })) hits++;
      }
    }
    return hits;
  }

  public checkProjectileHit(pos: THREE.Vector3, vel: THREE.Vector3, radius: number, attackId: string, mass = 1.2, from?: THREE.Vector3, selfColliderId?: string, sourceEnemyId?: string): boolean {
    const spd = vel.length();
    if (spd < 7) return false;
    const segment = from ? new THREE.Line3(from,pos) : null;
    const ordered = this.enemies.filter(e=>e.id!==sourceEnemyId && e.alive && !e.isHeld && !e.appliedAttacks.has(attackId));
    if (segment) ordered.sort((a,b)=>segment.closestPointToPointParameter(a.position,true)-segment.closestPointToPointParameter(b.position,true));
    for (const e of ordered) {
      if (e.appliedAttacks.has(attackId)) continue;
      if (e.colossus) {
        const dir = vel.clone().normalize(), start = from ?? pos.clone().addScaledVector(dir, -.35);
        if (start.distanceToSquared(e.position) > (e.height * 1.4 + start.distanceTo(pos) + radius) ** 2) continue;
        // Sweep the centre and rim of the thrown volume. Each ray hits the actual animated model.
        const side = new THREE.Vector3().crossVectors(dir, e.up);
        if (side.lengthSq() < .001) side.crossVectors(dir, e.forward);
        side.normalize();
        const across = new THREE.Vector3().crossVectors(dir, side).normalize();
        const offsets = [new THREE.Vector3()];
        for (let n = 0; n < 8; n++) {
          const angle = n * Math.PI / 4;
          offsets.push(side.clone().multiplyScalar(Math.cos(angle) * radius * .9).addScaledVector(across, Math.sin(angle) * radius * .9));
        }
        let first: ColossusHit | null = null;
        for (const offset of offsets) {
          const origin = start.clone().add(offset);
          const contact = this.raycastColossus(origin, dir, first?.distance ?? start.distanceTo(pos) + radius, sourceEnemyId);
          if (contact?.enemy !== e) continue;
          if (this.collision.raycastSolid(origin,contact.point,['npc'],selfColliderId ? [selfColliderId] : []).distance < contact.distance - .06) continue;
          first = contact;
        }
        if (first && this.applyDamage(e, Math.min(96, spd * (.95 + mass * .45)), dir.clone().multiplyScalar(22),
          attackId, {isHeavy:true, isThrownObject:true, hitFromDir:dir})) {
          this.vfx.emitDustBurst(first.point, 10, 0xc4ae88);
          this.vfx.spawnShockwave(first.point, Math.min(7,2.4 + radius), 0xeabc7d, false, .28);
          return true;
        }
        continue;
      }
      const eCenter = e.position.clone().addScaledVector(e.up, e.kind === 'robot_heavy' ? 1.1 : 0.8);
      const nearest = from ? new THREE.Line3(from,pos).closestPointToPoint(eCenter,true,new THREE.Vector3()) : pos;
      if (eCenter.distanceTo(nearest) <= radius + e.radius + 0.35) {
        // World geometry must occlude the projectile volume as well as the laser.
        if (this.collision.raycastSolid(nearest,eCenter,['npc'],selfColliderId?[selfColliderId]:[]).distance < nearest.distanceTo(eCenter)-0.05) continue;
        const dir = vel.clone().normalize();
        const dmg = Math.min(82, spd * (0.95 + mass * 0.45));
        const applied = this.applyDamage(e, dmg, dir.clone().multiplyScalar(Math.min(34, spd * 0.65)), attackId, {
          isHeavy: true,
          isThrownObject: true,
          hitFromDir: dir,
        });
        if (applied) return true;
      }
    }
    return false;
  }

  public onGrabbedEnemy(e: EnemyUnit): void {
    e.isHeld = true;
    e.wasThrown = false;
    e.throwAttackId=undefined;
    e.state = 'held';
    e.velocity.set(0, 0, 0);
  }

  public onReleasedEnemy(e: EnemyUnit, vel: THREE.Vector3, thrown: boolean): void {
    e.isHeld = false;
    e.wasThrown = thrown;
    e.throwAttackId=thrown?(e.throwAttackId??`enemy_throw_${e.id}_${performance.now()}`):undefined;
    e.state = thrown || e.colossus ? 'stagger' : 'recover';
    e.stateTimer = thrown ? 1.1 : 0.45;
    e.velocity.copy(vel);
  }

  public getStateLabel(e: EnemyUnit): string {
    if (e.colossus) {
      if (!e.alive) return 'Derrotado';
      if (e.isHeld) return 'Levantado';
      if (e.state === 'stagger') return e.wasThrown ? 'Lanzado' : 'Desequilibrado';
      if (e.state === 'telegraph') return e.colossus.lastAttack === 'stomp' ? 'Prepara un pisotón' : 'Cargando pulso';
      if (e.state === 'exposed') return 'Vulnerable';
      if (!e.colossus.arms.leftArm.attached && !e.colossus.arms.rightArm.attached) return 'Sin brazos';
      return 'En combate';
    }
    if (e.state === 'exposed') return '¡EXPUESTO!';
    if (e.state === 'telegraph') return '¡ATACA!';
    if (e.kind === 'support_unit') return 'Reparando aliado';
    return e.weaponDisarmed ? 'Desarmado' : 'Activo';
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerDodging: boolean,
    defendTargetPos?: THREE.Vector3 | null
  ): void {
    this.repairBeam.visible = false;

    for (const e of this.enemies) {
      if (e.colossus) {
        this.updateColossus(e, e.colossus, dt, playerPos, playerDodging);
        continue;
      }
      if (!e.alive || e.isHeld) continue;

      const distToPlayer = e.position.distanceTo(playerPos);
      if (distToPlayer > 280) continue;

      if (e.hitFlashTimer > 0) e.hitFlashTimer -= dt;
      if (e.attackCooldown > 0) e.attackCooldown -= dt;
      if (e.evadeCooldown > 0) e.evadeCooldown -= dt;

      if (e.hitFlashTimer > 0) e.coreMat.emissive.setHex(0xffffff);
      else if (e.state === 'exposed') e.coreMat.emissive.setHex(0x22d3ee);
      else if (e.state === 'telegraph') e.coreMat.emissive.setHex(0xef4444);
      else e.coreMat.emissive.setHex(e.kind === 'support_unit' ? 0x22c55e : 0xd97706);

      getUpAt(e.position, e.up);
      const toHero = new THREE.Vector3().subVectors(playerPos, e.position);
      const toHeroTan = toHero.clone().addScaledVector(e.up, -toHero.dot(e.up));
      const flatDist = toHeroTan.length();
      if (flatDist > 0.05) {
        e.forward.copy(toHeroTan).multiplyScalar(1 / flatDist);
      }
      this.orientMesh(e.mesh, e.up, e.forward);

      if (e.wasThrown) {
        e.state='stagger';e.stateTimer=0.3;
      } else if (e.state === 'stagger' || e.state === 'exposed' || e.state === 'recover') {
        e.stateTimer -= dt;
        if (e.stateTimer <= 0) {
          e.state = 'pursue';
          e.wasThrown = false;
        }
      } else if (e.state === 'telegraph') {
        e.stateTimer -= dt;
        const pulse = 1 + Math.sin(elapsed * 28) * 0.09;
        e.mesh.scale.setScalar(pulse);
        if (e.stateTimer <= 0) {
          e.mesh.scale.setScalar(1);
          this.executeEnemyAttack(e, playerPos, playerDodging, defendTargetPos);
          if (e.kind === 'robot_heavy') {
            e.state = 'exposed';
            e.stateTimer = GAMEPLAY_CONFIG.combat.exposedDurationSec;
          } else {
            e.state = 'recover';
            e.stateTimer = 0.65;
          }
          e.attackCooldown = e.kind === 'robot_heavy' ? 2.4 : 2.1;
        }
      } else {
        if (distToPlayer < 95 || defendTargetPos) {
          e.state = 'pursue';
        } else if (distToPlayer > 135) {
          e.state = 'patrol';
        }

        if (e.state === 'pursue') {
          if (e.kind === 'robot_heavy') {
            if (flatDist > 3.4) {
              const vRad = e.velocity.dot(e.up);
              this._tanVel.copy(e.velocity).addScaledVector(e.up, -vRad);
              this._tanVel.lerp(e.forward.clone().multiplyScalar(7.2), Math.min(1, dt * 6));
              e.velocity.copy(this._tanVel).addScaledVector(e.up, vRad);
            } else if (e.attackCooldown <= 0) {
              e.state = 'telegraph';
              e.stateTimer = 0.62;
            }
            if (!e.weaponDisarmed && distToPlayer > 9 && distToPlayer < 52 && e.attackCooldown <= 0) {
              e.state = 'telegraph';
              e.stateTimer = 0.62;
            }
          } else if (e.kind === 'rival_flyer') {
            this._right.crossVectors(e.up, e.forward).normalize();
            const desiredPos = playerPos
              .clone()
              .addScaledVector(this._right, Math.cos(elapsed * 1.1) * 12)
              .addScaledVector(e.forward, -Math.sin(elapsed * 1.1) * 12)
              .addScaledVector(e.up, 4.5);
            const moveVec = desiredPos.sub(e.position);
            if (moveVec.length() > 1.5) moveVec.normalize().multiplyScalar(16.5);
            e.velocity.lerp(moveVec, Math.min(1, dt * 4.8));
            if (distToPlayer < 56 && e.attackCooldown <= 0) {
              e.state = 'telegraph';
              e.stateTimer = 0.52;
            }
          } else {
            const injuredAlly = this.enemies.find(
              (other) => other !== e && other.alive && other.hp < other.maxHp && other.position.distanceTo(e.position) < 42
            );
            const anchor = injuredAlly ? injuredAlly.position : playerPos;
            this._right.crossVectors(e.up, e.forward).normalize();
            const desiredPos = anchor
              .clone()
              .addScaledVector(this._right, Math.sin(elapsed * 0.8) * 9)
              .addScaledVector(e.forward, -Math.cos(elapsed * 0.8) * 9)
              .addScaledVector(e.up, 4.8);
            const moveVec = desiredPos.sub(e.position);
            if (moveVec.length() > 1.5) moveVec.normalize().multiplyScalar(12);
            e.velocity.lerp(moveVec, Math.min(1, dt * 4));

            if (injuredAlly) {
              injuredAlly.hp = Math.min(injuredAlly.maxHp, injuredAlly.hp + 7.5 * dt);
              this.repairBeam.visible = true;
              const attr = this.repairBeam.geometry.attributes.position as THREE.BufferAttribute;
              attr.setXYZ(0, e.position.x, e.position.y, e.position.z);
              const allyTop = injuredAlly.position.clone().addScaledVector(injuredAlly.up, 1.2);
              attr.setXYZ(1, allyTop.x, allyTop.y, allyTop.z);
              attr.needsUpdate = true;
            }
          }
        } else {
          this._right.crossVectors(e.up, e.forward).normalize();
          const targetP = e.homePos
            .clone()
            .addScaledVector(this._right, Math.sin(elapsed * 0.5) * 4)
            .addScaledVector(e.forward, Math.cos(elapsed * 0.5) * 4)
            .addScaledVector(e.up, e.kind === 'robot_heavy' ? 0 : Math.sin(elapsed * 2) * 1.2);
          const dir = targetP.sub(e.position);
          if (dir.length() > 0.6) dir.normalize().multiplyScalar(3.5);
          e.velocity.lerp(dir, Math.min(1, dt * 3));
        }
      }

      if (e.kind === 'robot_heavy' || e.wasThrown) {
        e.velocity.addScaledVector(e.up, -24 * dt);
      }
      const incomingVelocity=e.velocity.clone(),projectileFrom=e.position.clone();
      const prevSpeed = e.velocity.length();
      this._delta.copy(e.velocity).multiplyScalar(dt);
      this._feet.copy(e.position);
      if (e.kind !== 'robot_heavy') this._feet.addScaledVector(e.up, -0.5);

      const hit = this.collision.sweepMove(this._feet, this._delta, e.radius, e.height);
      getUpAt(hit.position, e.up);
      e.position.copy(hit.position);
      if (e.kind !== 'robot_heavy') e.position.addScaledVector(e.up, 0.5);

      if (e.wasThrown && e.throwAttackId && this.checkProjectileHit(e.position,incomingVelocity,e.radius,e.throwAttackId,2,projectileFrom,undefined,e.id)) {
        e.velocity.multiplyScalar(0.45);e.wasThrown=false;e.state='recover';e.stateTimer=0.8;
      }
      if (hit.hitGround && (e.kind === 'robot_heavy' || e.wasThrown)) {
        const vRad = e.velocity.dot(e.up);
        this._tanVel.copy(e.velocity).addScaledVector(e.up, -vRad);
        if (e.state === 'stagger' || e.state === 'exposed' || e.state === 'recover') {
          const damp = this._tanVel.lengthSq() > 196 ? dt * 1.6 : dt * 5;
          this._tanVel.multiplyScalar(Math.max(0, 1 - damp));
        }
        e.velocity.copy(this._tanVel).addScaledVector(e.up, Math.max(0, vRad));
      }

      if (hit.hitGround && e.wasThrown && e.velocity.length()<6) {e.wasThrown=false;e.throwAttackId=undefined;e.state='recover';e.stateTimer=0.5;}

      if (hit.hitSolid && prevSpeed > 11 && (e.state === 'stagger' || e.state === 'exposed' || e.state === 'recover' || e.wasThrown)) {
        const atkId = e.throwAttackId??`enemy_slam_${e.id}_${Math.floor(elapsed * 6)}`;
        const broken = this.destructibles.applyImpactDamage({
          source: e.wasThrown ? 'player' : 'enemy',
          pos: e.position.clone().addScaledVector(e.up, 1.0),
          dir: e.velocity.clone().normalize(),
          radius: 2.6,
          force: prevSpeed * 2.1,
          speed: prevSpeed,
          attackId: atkId,
        });
        if (broken > 0) {
          this.applyDamage(e, 26, new THREE.Vector3(), atkId, { isHeavy: true });
        }
        e.velocity.reflect(hit.normal).multiplyScalar(0.35);
      }

      const floorR = PLANET_RADIUS + Math.max(getPlanetElevation(e.up), SEA_LEVEL);
      if (e.position.length() < floorR) {
        e.position.copy(e.up).multiplyScalar(floorR);
        const vr = e.velocity.dot(e.up);
        if (vr < 0) e.velocity.addScaledVector(e.up, -vr);
      }
      e.mesh.position.copy(e.position);
    }

    // Update enemy energy bolts against spherical OBBs & terrain
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      if (b.caught) continue;
      b.age += dt;
      if (b.age >= b.life) {
        this.removeBolt(i);
        continue;
      }
      const from=b.pos.clone(),next=from.clone().addScaledVector(b.vel,dt),length=from.distanceTo(next);
      const dir=b.vel.clone().normalize();
      const wall=this.collision.raycastSolid(from,next,[]);
      const sphereEntry=(center:THREE.Vector3,radius:number):number=>{
        const to=center.clone().sub(from),along=to.dot(dir),miss=to.lengthSq()-along*along;
        if(miss>radius*radius)return Infinity;
        const half=Math.sqrt(Math.max(0,radius*radius-miss));
        if(along+half<0)return Infinity;
        const entry=Math.max(0,along-half);
        return entry<=length?entry:Infinity;
      };
      getUpAt(playerPos,this._up);
      const heroCenter=playerPos.clone().addScaledVector(this._up,1);
      const shield=sphereEntry(heroCenter,1.8),hero=sphereEntry(heroCenter,1.15);
      const facility=defendTargetPos?sphereEntry(defendTargetPos,3.4):Infinity;
      let consumed=false;
      if(shield<=wall.distance && shield<=length) {
        const contact=from.clone().addScaledVector(dir,shield);
        consumed=this.onShieldBlocked?.(contact,10)??false;
        if(consumed)b.pos.copy(contact);
      }
      if(!consumed && !playerDodging && hero<=wall.distance && hero<=length) {
        b.pos.copy(from).addScaledVector(dir,hero);this.onPlayerDamaged?.(9,dir);consumed=true;
      }
      if(!consumed && facility<=wall.distance && facility<=length) {
        b.pos.copy(from).addScaledVector(dir,facility);this.onFacilityHit?.(b.pos,11);consumed=true;
      }
      if(consumed){
        this.vfx.emitDustBurst(b.pos,6,0xf59e0b);this.removeBolt(i);continue;
      }
      b.pos.copy(wall.colliderId?wall.point:next);b.mesh.position.copy(b.pos);
      if (wall.colliderId) {
        this.destructibles.applyImpactDamage({
          source: 'enemy',
          pos: b.pos,
          dir: b.vel.clone().normalize(),
          radius: 1.8,
          force: 12,
          speed: 35,
          attackId: `ebolt_${b.id}`,
        });
        this.vfx.emitDustBurst(b.pos, 5, 0xf59e0b);
        this.removeBolt(i);
      }
    }
  }

  private updateColossus(e: EnemyUnit, rig: ColossusRig, dt: number, player: THREE.Vector3, dodging: boolean): void {
    updateColossusDebris(rig, dt, this.collision);
    if (!e.alive) {
      if (rig.deathTime >= 8) return;
      const before = rig.deathTime;
      e.velocity.addScaledVector(e.up,-GAMEPLAY_CONFIG.physics.gravity * dt);
      const impact = this.collision.sweepMove(e.position,this._delta.copy(e.velocity).multiplyScalar(dt),e.radius,e.height);
      e.position.copy(impact.position);
      getUpAt(e.position,e.up);
      if (impact.hitGround || impact.hitSolid) e.velocity.set(0,0,0);
      e.mesh.position.copy(e.position);
      rig.deathTime += dt;
      const fall = THREE.MathUtils.smootherstep(rig.deathTime, .16, 2.1);
      rig.skeleton.rotation.z = fall * (e.kind === 'kaiju' ? -1.43 : 1.46);
      rig.skeleton.rotation.x = fall * .16;
      rig.skeleton.position.y = fall * e.radius * .8;
      rig.core.getWorldPosition(this._delta);
      if (before < 1.65 && rig.deathTime >= 1.65) {
        this.vfx.emitDustBurst(this._delta, 25, 0xbba17d);
        this.vfx.spawnShockwave(e.position, e.height * .8, 0xd9ad78, true, .88);
      }
      if (rig.deathTime >= 8) {
        e.mesh.visible = false;
        rig.fragments.forEach(f => f.pivot.removeFromParent());
        rig.fragments.length = 0;
      }
      return;
    }
    if (e.isHeld) {
      animateColossus(rig, dt, 0, 0, 0, 0, true);
      return;
    }
    if (e.state === 'stagger') {
      const from = this._feet.copy(e.position);
      e.velocity.addScaledVector(e.up, -GAMEPLAY_CONFIG.physics.gravity * dt);
      const speed = e.velocity.length();
      const hit = this.collision.sweepMove(e.position, this._delta.copy(e.velocity).multiplyScalar(dt), e.radius, e.height);
      e.position.copy(hit.position);
      getUpAt(e.position,e.up);
      if (e.wasThrown && e.throwAttackId) {
        this.checkProjectileHit(e.position,e.velocity,e.radius,e.throwAttackId,12,from,undefined,e.id);
        if (hit.firstSolid && speed > 10) this.destructibles.applyImpactDamage({
          source: 'player', pos: hit.firstSolid.point, dir: e.velocity.clone().normalize(),
          radius: e.radius, speed, force: speed * 2.4, attackId: e.throwAttackId
        }, hit.firstSolid.colliderId ?? undefined);
      }
      if (hit.hitSolid || hit.hitGround) {
        const inward = e.velocity.dot(hit.normal);
        if (inward < 0) e.velocity.addScaledVector(hit.normal, -inward);
      }
      if (hit.hitGround) {
        e.velocity.multiplyScalar(Math.exp(-3.4 * dt));
        if (e.wasThrown && speed > 8) {
          this.vfx.emitDustBurst(e.position, 22);
          this.vfx.spawnShockwave(e.position, e.radius * 2.7, 0xbba182, true, .45);
        }
        e.wasThrown = false;
        if (e.velocity.lengthSq() < 1) {
          e.state = 'recover';
          e.stateTimer = .85;
          e.throwAttackId = undefined;
        }
      }
      e.mesh.position.copy(e.position);
      this.orientMesh(e.mesh,e.up,e.forward);
      animateColossus(rig,dt,0,0);
      return;
    }
    const dist = e.position.distanceTo(player);
    if (dist > 230) return;
    const beast = rig.kind === 'kaiju';
    const dir = player.clone().sub(e.position).projectOnPlane(e.up);
    const groundDistance = dir.length();
    let gazeYaw=0;
    if (groundDistance > .2) {
      dir.normalize();
      const signedAngle = Math.atan2(new THREE.Vector3().crossVectors(e.forward, dir).dot(e.up), e.forward.dot(dir));
      const turn = dt * (e.state === 'telegraph' ? .76 : 1.65);
      const bodyTurn=THREE.MathUtils.clamp(signedAngle,-turn,turn);
      gazeYaw=signedAngle-bodyTurn;
      e.forward.applyAxisAngle(e.up,bodyTurn).projectOnPlane(e.up).normalize();
      this.orientMesh(e.mesh, e.up, e.forward);
    }
    e.attackCooldown = Math.max(0, e.attackCooldown - dt);
    e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);
    e.stateTimer = Math.max(0, e.stateTimer - dt);
    const feetDelta = player.clone().sub(e.position).dot(e.up);
    const stompRange = beast ? 22 : 15;
    const canStomp = groundDistance < stompRange && Math.abs(feetDelta) < (beast ? 15 : 10);
    const canFire = beast || rig.arms.rightArm.attached || rig.arms.leftArm.attached;
    const windTime = beast ? 1.42 : 1.08;
    if (e.state === 'telegraph' && e.stateTimer === 0) {
      rig.attackCount++;
      if (rig.lastAttack === 'stomp') {
        this.vfx.spawnShockwave(e.position, stompRange, beast ? 0x6be8c1 : 0xffaa52, true, .8);
        this.vfx.emitDustBurst(e.position, 20, 0xb5a27c);
        if (canStomp && !dodging && !this.onShieldBlocked?.(player, 15)
          && this.collision.raycastSolid(enemyAimPoint(e), player.clone().addScaledVector(e.up,1), ['npc']).colliderId === null) {
          this.onPlayerDamaged?.(beast ? 16 : 13, player.clone().sub(e.position).addScaledVector(e.up, 4).normalize());
        }
        this.onSound?.('hit');
      } else if (canFire) {
        const source = rig.head ? rig.head.breath.getWorldPosition(new THREE.Vector3())
          : this.colossusAimPoint(e, rig.arms.rightArm.attached ? 'rightArm' : 'leftArm').addScaledVector(e.forward, 3.4);
        const velocity = player.clone().addScaledVector(getUpAt(player), 1.05).sub(source).normalize().multiplyScalar(beast ? 30 : 39);
        const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(beast ? 1.0 : .66, 1),
          new THREE.MeshBasicMaterial({color:beast ? 0x6dffcf : 0xffa13f}));
        mesh.position.copy(source);
        this.group.add(mesh);
        this.bolts.push({id:`bolt_${++this.boltSeq}`, sourceId:e.id, mesh, pos:source, vel:velocity, age:0, life:5.5, sourceKind:e.kind, caught:false});
        this.vfx.spawnShockwave(source, beast ? 4 : 2.8, beast ? 0x74e8c3 : 0xffb05e, false, .32);
        this.onSound?.('laser');
      }
      e.state = 'recover';
      e.stateTimer = .9;
      e.attackCooldown = canFire && !beast && (!rig.arms.rightArm.attached || !rig.arms.leftArm.attached) ? 5.6 : beast ? 4.6 : 3.7;
    } else if (e.state !== 'telegraph' && e.stateTimer === 0) {
      e.state = 'pursue';
      if (e.attackCooldown === 0 && (canStomp || (canFire && dist < 142))) {
        rig.lastAttack = canStomp ? 'stomp' : 'pulse';
        e.state = 'telegraph';
        e.stateTimer = windTime;
      }
    }
    const advance = e.state === 'pursue' && groundDistance > (canFire ? (beast ? 23 : 34) : stompRange * .75)
      && (e.position.distanceTo(e.homePos) < 115 || dir.dot(e.homePos.clone().sub(e.position)) > 0);
    const movement = advance ? (beast ? 3.8 : 2.6) : 0;
    e.velocity.lerp(dir.multiplyScalar(movement), Math.min(1, dt * 4));
    const delta = e.velocity.clone().multiplyScalar(dt).addScaledVector(e.up, -3 * dt);
    const hit = this.collision.sweepMove(e.position, delta, e.radius, e.height);
    const groundSpeed=beast&&dt>0 ? Math.max(0,this._delta.copy(hit.position).sub(e.position).dot(e.forward)/dt) : movement;
    e.position.copy(hit.position);
    getUpAt(e.position, e.up);
    e.mesh.position.copy(e.position);
    e.coreMat.emissive.setHex(e.hitFlashTimer > 0 ? 0xffffff : e.state === 'telegraph' ? 0xff483c : rig.idleEmissive);
    e.coreMat.emissiveIntensity = e.state === 'telegraph' ? 1.6 + 2.3 * (1 - e.stateTimer / windTime) : 1.35;
    const gazePitch=beast ? Math.atan2(e.height*.77-feetDelta,Math.max(1,groundDistance))*.66 : 0;
    animateColossus(rig, dt, groundSpeed, e.state === 'telegraph' ? 1 - e.stateTimer / windTime : 0,gazeYaw,gazePitch);
  }

  private executeEnemyAttack(
    e: EnemyUnit,
    playerPos: THREE.Vector3,
    playerDodging: boolean,
    defendTargetPos?: THREE.Vector3 | null
  ): void {
    const dist = e.position.distanceTo(playerPos);
    if (e.kind === 'robot_heavy' && (dist <= 4.6 || e.weaponDisarmed)) {
      if (dist <= 5.2) {
        this.vfx.spawnShockwave(e.position, 4.4, 0xf59e0b, true, 0.35);
        this.destructibles.applyImpactDamage({
          source: 'enemy',
          pos: e.position,
          dir: e.forward.clone(),
          radius: 4.0,
          force: 16,
          speed: 20,
          attackId: `eslam_${e.id}_${Math.floor(performance.now() / 150)}`,
        });
        if (!playerDodging && !this.onShieldBlocked?.(playerPos.clone().addScaledVector(e.up, 1), 12)) {
          const knock = playerPos.clone().sub(e.position).addScaledVector(e.up, 1.5).normalize();
          this.onPlayerDamaged?.(12, knock);
        }
        this.onSound?.('hit');
      }
      return;
    }

    if (e.kind === 'robot_heavy' && e.weaponDisarmed) return;
    if (e.kind === 'support_unit') return;

    const origin = e.position.clone().addScaledVector(e.up, e.kind === 'robot_heavy' ? 1.5 : 0);
    getUpAt(playerPos, this._up);
    const aimPoint =
      defendTargetPos && Math.random() < 0.45
        ? defendTargetPos.clone().addScaledVector(getUpAt(defendTargetPos), 1.5)
        : playerPos.clone().addScaledVector(this._up, 1.0);
    const vel = aimPoint.sub(origin).normalize().multiplyScalar(26);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
    );
    mesh.position.copy(origin);
    this.group.add(mesh);
    this.bolts.push({
      id: `bolt_${++this.boltSeq}`,
      mesh,
      pos: origin,
      vel,
      age: 0,
      life: 3.2,
      sourceKind: e.kind,
      caught: false,
    });
    this.onSound?.('laser');
  }
}
