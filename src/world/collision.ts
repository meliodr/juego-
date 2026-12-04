import * as THREE from 'three';
import { AABBCollider, OBBCollider, RegionId, SurfaceType } from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { terrainDamage } from './terrainDamage';
import {
  PLANET_RADIUS,
  SEA_LEVEL,
  getPlanetElevation,
  getPlanetSurface,
  getUpAt,
} from './planet';

export interface SweepHit {
  position: THREE.Vector3;
  normal: THREE.Vector3;
  hit: boolean;
  hitSolid: boolean;
  hitGround: boolean;
  surface: SurfaceType;
  impactSpeed: number;
  hitColliderId: string | null;
  hitTag: OBBCollider['tag'] | null;
  firstSolid: SweepContact | null;
}

export interface SweepContact {
  colliderId: string | null;
  tag: OBBCollider['tag'] | null;
  normal: THREE.Vector3;
  point: THREE.Vector3;
  position: THREE.Vector3;
  fraction: number;
}

export interface OrientedBodySweep {
  position: THREE.Vector3;
  normal: THREE.Vector3;
  hitGround: boolean;
  hitSolid: boolean;
  hitColliderId: string | null;
  hitTag: OBBCollider['tag'] | null;
  rotated: boolean;
}

const IDENTITY_QUAT = new THREE.Quaternion();
export type WaterSupport = 'surface' | 'seabed';

export class CollisionWorld {
  private colliders = new Map<string, OBBCollider>();
  private cellKeys = new Map<string, string[]>();
  private cellSize = 64;
  private grid = new Map<string, Set<OBBCollider>>();

  // Reusable scratch buffers to eliminate per-substep allocations
  private readonly _querySeen = new Set<OBBCollider>();
  private readonly _sweepNearby: OBBCollider[] = [];
  private readonly _supNearby: OBBCollider[] = [];
  private readonly _camNearby: OBBCollider[] = [];
  private readonly _bodyNearby: OBBCollider[] = [];
  private readonly _bodyLocalCenter = new THREE.Vector3();
  private readonly _bodyLocalDelta = new THREE.Vector3();
  private readonly _bodyNormal = new THREE.Vector3();
  private readonly _bodyEntryNormal = new THREE.Vector3();
  private readonly _bodyEscapeNormal = new THREE.Vector3();
  private readonly _bodyStaticHalf = new THREE.Vector3();
  private readonly _bodyAxis = new THREE.Vector3();
  private readonly _bodyLocalRot = new THREE.Quaternion();
  private readonly _bodyLocalAxes = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private readonly _stepDelta = new THREE.Vector3();
  private readonly _stepStart = new THREE.Vector3();
  private readonly _stepStartLocal = new THREE.Vector3();
  private readonly _stepInitialDelta = new THREE.Vector3();
  private readonly _curUp = new THREE.Vector3();
  private readonly _relPos = new THREE.Vector3();
  private readonly _localPos = new THREE.Vector3();
  private readonly _localDelta = new THREE.Vector3();
  private readonly _localNorm = new THREE.Vector3();
  private readonly _worldNorm = new THREE.Vector3();
  private readonly _rayOrigin = new THREE.Vector3();
  private readonly _rayTarget = new THREE.Vector3();
  private readonly _rayDir = new THREE.Vector3();
  private readonly _locRayOrig = new THREE.Vector3();
  private readonly _locRayDir = new THREE.Vector3();
  private readonly _samplePt = new THREE.Vector3();
  private readonly _sampleDir = new THREE.Vector3();
  private readonly _carryIgnore = new Set<string>();
  private readonly _carryFeetOrig = new THREE.Vector3();
  private readonly _carryDelta = new THREE.Vector3();
  private readonly _supLocal = new THREE.Vector3();
  private readonly _supUp = new THREE.Vector3();
  private readonly _roadIntersection = new THREE.Vector3();
  private readonly _roadNormal = new THREE.Vector3();
  private readonly _roadEdge = new THREE.Vector3();
  private readonly _roadBarycentric = new THREE.Vector3();

  public clear(): void {
    this.colliders.clear();
    this.cellKeys.clear();
    this.grid.clear();
  }

  public addOBB(box: OBBCollider): void {
    if (this.colliders.has(box.id)) {
      this.removeBoxById(box.id);
    }
    this.colliders.set(box.id, box);
    this.indexBox(box);
  }

  public updateOBB(box: OBBCollider): void {
    const existing = this.colliders.get(box.id);
    if (!existing) {
      this.addOBB(box);
      return;
    }
    const oldKeys = this.cellKeys.get(box.id);
    const r = box.boundRadius;
    const newMinCX = Math.floor((box.worldCenter.x - r) / this.cellSize);
    const newMaxCX = Math.floor((box.worldCenter.x + r) / this.cellSize);
    const newMinCY = Math.floor((box.worldCenter.y - r) / this.cellSize);
    const newMaxCY = Math.floor((box.worldCenter.y + r) / this.cellSize);
    const newMinCZ = Math.floor((box.worldCenter.z - r) / this.cellSize);
    const newMaxCZ = Math.floor((box.worldCenter.z + r) / this.cellSize);
    const expectedCount =
      (newMaxCX - newMinCX + 1) * (newMaxCY - newMinCY + 1) * (newMaxCZ - newMinCZ + 1);

    existing.origin.copy(box.origin);
    existing.quat.copy(box.quat);
    existing.invQuat.copy(box.invQuat);
    existing.minX = box.minX;
    existing.maxX = box.maxX;
    existing.minY = box.minY;
    existing.maxY = box.maxY;
    existing.minZ = box.minZ;
    existing.maxZ = box.maxZ;
    existing.worldCenter.copy(box.worldCenter);
    existing.boundRadius = box.boundRadius;
    existing.surface = box.surface;
    existing.isSolid = box.isSolid;
    existing.isClimbableRoof = box.isClimbableRoof;
    existing.tag = box.tag;
    existing.regionId = box.regionId;
    existing.roadTop = box.roadTop;
    existing.roadThickness = box.roadThickness;

    if (oldKeys && oldKeys.length === expectedCount) {
      let same = true;
      let idx = 0;
      for (let cx = newMinCX; cx <= newMaxCX && same; cx++) {
        for (let cy = newMinCY; cy <= newMaxCY && same; cy++) {
          for (let cz = newMinCZ; cz <= newMaxCZ; cz++) {
            if (oldKeys[idx++] !== `${cx},${cy},${cz}`) {
              same = false;
              break;
            }
          }
        }
      }
      if (same) return;
    }

    this.unindexBox(existing);
    this.indexBox(existing);
  }

  /** Helper creating an oriented collider in an arbitrary world center + quaternion + half extents */
  public static makeOrientedBox(opts: {
    id: string;
    center: THREE.Vector3;
    quat: THREE.Quaternion;
    hx: number;
    hy: number;
    hz: number;
    surface: SurfaceType;
    isSolid: boolean;
    isClimbableRoof?: boolean;
    tag?: OBBCollider['tag'];
    regionId?: RegionId;
    roadTop?: OBBCollider['roadTop'];
    roadThickness?: number;
  }): OBBCollider {
    const q = opts.quat.clone();
    return {
      id: opts.id,
      origin: opts.center.clone(),
      quat: q,
      invQuat: q.clone().invert(),
      minX: -opts.hx,
      maxX: opts.hx,
      minY: -opts.hy,
      maxY: opts.hy,
      minZ: -opts.hz,
      maxZ: opts.hz,
      worldCenter: opts.center.clone(),
      boundRadius: Math.hypot(opts.hx, opts.hy, opts.hz),
      surface: opts.surface,
      isSolid: opts.isSolid,
      isClimbableRoof: opts.isClimbableRoof,
      tag: opts.tag,
      regionId: opts.regionId,
      roadTop: opts.roadTop,
      roadThickness: opts.roadThickness,
    };
  }

  /** Legacy axis-aligned helper mapped cleanly to OBBCollider */
  public addBox(box: AABBCollider): void {
    this.addOBB(this.aabbToObb(box));
  }

  public updateBox(box: AABBCollider): void {
    this.updateOBB(this.aabbToObb(box));
  }

  private aabbToObb(box: AABBCollider): OBBCollider {
    const cx = (box.minX + box.maxX) * 0.5;
    const cy = (box.minY + box.maxY) * 0.5;
    const cz = (box.minZ + box.maxZ) * 0.5;
    const hx = (box.maxX - box.minX) * 0.5;
    const hy = (box.maxY - box.minY) * 0.5;
    const hz = (box.maxZ - box.minZ) * 0.5;
    return {
      id: box.id,
      origin: new THREE.Vector3(cx, cy, cz),
      quat: IDENTITY_QUAT.clone(),
      invQuat: IDENTITY_QUAT.clone(),
      minX: -hx,
      maxX: hx,
      minY: -hy,
      maxY: hy,
      minZ: -hz,
      maxZ: hz,
      worldCenter: new THREE.Vector3(cx, cy, cz),
      boundRadius: Math.hypot(hx, hy, hz),
      surface: box.surface,
      isSolid: box.isSolid,
      isClimbableRoof: box.isClimbableRoof,
      tag: box.tag,
    };
  }

  public getBoxById(id: string): OBBCollider | undefined {
    return this.colliders.get(id);
  }

  public getColliderCount(): number {
    return this.colliders.size;
  }

  public removeBoxById(id: string): void {
    const existing = this.colliders.get(id);
    if (!existing) return;
    this.unindexBox(existing);
    this.colliders.delete(id);
  }

  private indexBox(box: OBBCollider): void {
    const r = box.boundRadius;
    const minCX = Math.floor((box.worldCenter.x - r) / this.cellSize);
    const maxCX = Math.floor((box.worldCenter.x + r) / this.cellSize);
    const minCY = Math.floor((box.worldCenter.y - r) / this.cellSize);
    const maxCY = Math.floor((box.worldCenter.y + r) / this.cellSize);
    const minCZ = Math.floor((box.worldCenter.z - r) / this.cellSize);
    const maxCZ = Math.floor((box.worldCenter.z + r) / this.cellSize);
    const keys: string[] = [];
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cy = minCY; cy <= maxCY; cy++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = `${cx},${cy},${cz}`;
          keys.push(key);
          let set = this.grid.get(key);
          if (!set) {
            set = new Set();
            this.grid.set(key, set);
          }
          set.add(box);
        }
      }
    }
    this.cellKeys.set(box.id, keys);
  }

  private unindexBox(box: OBBCollider): void {
    const keys = this.cellKeys.get(box.id);
    if (keys) {
      for (const k of keys) {
        this.grid.get(k)?.delete(box);
      }
      this.cellKeys.delete(box.id);
    }
  }

  public queryNearInto3D(x: number, y: number, z: number, radius: number, out: OBBCollider[]): void {
    out.length = 0;
    const minCX = Math.floor((x - radius) / this.cellSize);
    const maxCX = Math.floor((x + radius) / this.cellSize);
    const minCY = Math.floor((y - radius) / this.cellSize);
    const maxCY = Math.floor((y + radius) / this.cellSize);
    const minCZ = Math.floor((z - radius) / this.cellSize);
    const maxCZ = Math.floor((z + radius) / this.cellSize);
    // A single cell contains each collider only once, in insertion order.
    if (minCX === maxCX && minCY === maxCY && minCZ === maxCZ) {
      const cell = this.grid.get(`${minCX},${minCY},${minCZ}`);
      if (cell) for (const collider of cell) out.push(collider);
      return;
    }
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cy = minCY; cy <= maxCY; cy++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const set = this.grid.get(`${cx},${cy},${cz}`);
          if (!set) continue;
          for (const c of set) {
            if (!this._querySeen.has(c)) {
              this._querySeen.add(c);
              out.push(c);
            }
          }
        }
      }
    }
    this._querySeen.clear();
  }

  public queryNear(x: number, y: number, z: number, radius = 8): OBBCollider[] {
    const out: OBBCollider[] = [];
    this.queryNearInto3D(x, y, z, radius, out);
    return out;
  }

  /** Exact radius of a ribbon quad along the supplied radial direction. */
  private roadRadius(box: OBBCollider, up: THREE.Vector3): number | undefined {
    if (!box.roadTop) return undefined;
    const [a, b, c, d] = box.roadTop;
    return this.radialTriangle(a, b, c, up) ?? this.radialTriangle(b, d, c, up);
  }

  private radialTriangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, up: THREE.Vector3): number | undefined {
    this._roadNormal.subVectors(b, a).cross(this._roadEdge.subVectors(c, a));
    const denom = this._roadNormal.dot(up);
    if (Math.abs(denom) < 1e-8) return undefined;
    const radius = this._roadNormal.dot(a) / denom;
    if (radius <= 0) return undefined;
    this._roadIntersection.copy(up).multiplyScalar(radius);
    const weights = THREE.Triangle.getBarycoord(this._roadIntersection, a, b, c, this._roadBarycentric);
    // Preserve shared edges when a Float32 render vertex is converted back to a unit radial.
    return weights && Math.min(weights.x, weights.y, weights.z) >= -0.00015 ? radius : undefined;
  }

  /**
   * Highest radial walkable floor (spherical planet terrain, rooftop, vehicle roof, bridge, stairs)
   * directly beneath world `feetPos` along planet normal `upDir`.
   */
  public getSupportBelow(
    feetPos: THREE.Vector3,
    upDir?: THREE.Vector3,
    radius = GAMEPLAY_CONFIG.physics.heroRadius,
    stepAllowance = GAMEPLAY_CONFIG.physics.stepAllowance,
    ignoreId?: string | null,
    supportTags?: ReadonlySet<OBBCollider['tag']>,
    water: WaterSupport = 'surface'
  ): { radius: number; point: THREE.Vector3; surface: SurfaceType; colliderId: string | null } {
    const up = upDir ?? getUpAt(feetPos, this._curUp);
    const feetR = feetPos.length();
    const rawElev = getPlanetElevation(up);
    let bestR = PLANET_RADIUS + (water === 'seabed' ? rawElev : Math.max(SEA_LEVEL - 0.15, rawElev));
    const chamber = terrainDamage.tunnelSection(feetPos, up, 0.08, radius * 0.35);
    if (chamber && feetR <= chamber.ceiling + 0.02) bestR = Math.min(bestR, chamber.floor);
    let bestSurface: SurfaceType = getPlanetSurface(up, rawElev);
    if (water === 'seabed' && rawElev < SEA_LEVEL) bestSurface = 'sand';
    let bestId: string | null = null;

    this.queryNearInto3D(feetPos.x, feetPos.y, feetPos.z, radius + 5.0 + stepAllowance, this._supNearby);
    for (let i = 0; i < this._supNearby.length; i++) {
      const b = this._supNearby[i];
      if (!b.isSolid || b.id === ignoreId || (supportTags && !supportTags.has(b.tag))) continue;

      if (b.roadTop) {
        const roadR = this.roadRadius(b, up);
        if (roadR !== undefined && roadR <= feetR + stepAllowance && roadR > bestR) {
          bestR = roadR;
          bestSurface = b.surface;
          bestId = b.id;
        }
        continue;
      }

      this._relPos.subVectors(feetPos, b.origin);
      if (this._relPos.lengthSq() > (b.boundRadius + radius + stepAllowance + 2) ** 2) continue;

      this._supLocal.copy(this._relPos).applyQuaternion(b.invQuat);
      this._supUp.copy(up).applyQuaternion(b.invQuat);
      if (this._supUp.y < 0.61) continue;
      // Intersect the radial line with the top plane, rather than projecting
      // along the box's own up axis. This matters on sloped bridge approaches.
      const alongUp = (b.maxY - this._supLocal.y) / this._supUp.y;
      this._supLocal.addScaledVector(this._supUp, alongUp);
      if (
        this._supLocal.x + radius > b.minX &&
        this._supLocal.x - radius < b.maxX &&
        this._supLocal.z + radius > b.minZ &&
        this._supLocal.z - radius < b.maxZ
      ) {
        const topR = feetR + alongUp;
        if (topR <= feetR + stepAllowance && topR > bestR) {
          bestR = topR;
          bestSurface = b.surface;
          bestId = b.id;
        }
      }
    }

    return {
      radius: bestR,
      point: up.clone().multiplyScalar(bestR),
      surface: bestSurface,
      colliderId: bestId,
    };
  }

  /**
   * Continuous spherical capsule sweep against continuous globe terrain and oriented OBB colliders.
   * No flat edges or artificial walls anywhere on the planet!
   */
  public sweepMove(
    startPos: THREE.Vector3,
    delta: THREE.Vector3,
    radius: number,
    height: number,
    ignoreIds?: ReadonlySet<string>,
    allowStep = true,
    water: WaterSupport = 'surface'
  ): SweepHit {
    const dist = delta.length();
    const maxStep = Math.min(GAMEPLAY_CONFIG.physics.maxSweepStep, Math.max(0.24, radius * 0.72));
    const steps = Math.max(1, Math.min(64, Math.ceil(dist / maxStep)));
    this._stepDelta.copy(delta).divideScalar(steps);

    const pos = startPos.clone();
    const hitNormal = new THREE.Vector3();
    let hitAny = false;
    let hitSolid = false;
    let hitGround = false;
    let hitSurface: SurfaceType = 'concrete';
    let hitColliderId: string | null = null;
    let hitTag: OBBCollider['tag'] | null = null;
    let firstSolid: SweepContact | null = null;
    const stepAllowance = GAMEPLAY_CONFIG.physics.stepAllowance;
    const ceilR = PLANET_RADIUS + GAMEPLAY_CONFIG.physics.maxFlightAltitude;

    for (let s = 0; s < steps; s++) {
      this._stepStart.copy(pos);
      this._stepInitialDelta.copy(this._stepDelta);
      pos.add(this._stepDelta);

      getUpAt(pos, this._curUp);
      const r = pos.length();
      if (r > ceilR) {
        pos.copy(this._curUp).multiplyScalar(ceilR);
        hitAny = true;
        hitSolid = true;
        hitNormal.copy(this._curUp).negate();
        firstSolid ??= { colliderId: null, tag: null, normal: hitNormal.clone(), point: pos.clone(), position: pos.clone(), fraction: s / steps };
      }

      const rawElev = getPlanetElevation(this._curUp);
      let groundR = PLANET_RADIUS + (water === 'seabed' ? rawElev : Math.max(SEA_LEVEL + 0.05, rawElev));
      if (r < groundR + height) {
        // Enter through the open side of the hill. Crossing a ceiling from above still hits the hilltop.
        const clearance = terrainDamage.tunnelSection(pos, this._curUp, maxStep + 0.05, radius * 0.35);
        if (clearance && this._stepStart.length() <= clearance.ceiling + 0.03) {
          groundR = Math.min(groundR, clearance.floor);
          const roof = clearance.ceiling;
          if (roof < PLANET_RADIUS + rawElev && r + height > roof) {
            pos.copy(this._curUp).multiplyScalar(Math.max(groundR, roof - height));
            hitAny = hitSolid = true;
            hitNormal.copy(this._curUp).negate();
            const rise = this._stepDelta.dot(this._curUp);
            if (rise > 0) this._stepDelta.addScaledVector(this._curUp, -rise);
            firstSolid ??= { colliderId: null, tag: null, normal: hitNormal.clone(), point: pos.clone(),
              position: pos.clone(), fraction: s / steps };
          }
        } else if (r < groundR - 0.1 && terrainDamage.tunnelSection(this._stepStart, getUpAt(this._stepStart, this._sampleDir), 0.05, radius * 0.35)) {
          // The next radial column misses the tunnel at its side. Block the lateral step inside the passage.
          pos.copy(this._stepStart);
          hitNormal.copy(this._stepDelta).normalize().negate();
          hitAny = hitSolid = true;
          firstSolid ??= { colliderId: null, tag: null, normal: hitNormal.clone(), point: pos.clone(),
            position: pos.clone(), fraction: s / steps };
          this._stepDelta.set(0, 0, 0);
          continue;
        }
      }
      if (r < groundR) {
        pos.copy(this._curUp).multiplyScalar(groundR);
        hitAny = true;
        hitGround = true;
        hitNormal.copy(this._curUp);
        hitSurface = water === 'seabed' && rawElev < SEA_LEVEL ? 'sand' : getPlanetSurface(this._curUp, rawElev);
        const radStep = this._stepDelta.dot(this._curUp);
        if (radStep < 0) {
          this._stepDelta.addScaledVector(this._curUp, -radStep);
        }
      }

      this.queryNearInto3D(pos.x, pos.y, pos.z, radius + 6.0, this._sweepNearby);
      for (let i = 0; i < this._sweepNearby.length; i++) {
        const b = this._sweepNearby[i];
        if (!b.isSolid) continue;
        if (ignoreIds && ignoreIds.has(b.id)) continue;

        if (b.roadTop) {
          getUpAt(pos, this._curUp);
          const top = this.roadRadius(b, this._curUp);
          if (top === undefined) continue;
          const feetR = pos.length(), previousFeetR = this._stepStart.length();
          const bottom = top - (b.roadThickness ?? 0.34);
          if (feetR < top && feetR + height > bottom) {
            const approachingFromAbove = previousFeetR >= top - (allowStep ? stepAllowance : 0.035);
            if (approachingFromAbove) {
              pos.copy(this._curUp).multiplyScalar(top);
              hitAny = true;
              hitGround = true;
              hitSurface = b.surface;
              hitNormal.copy(this._curUp);
              hitColliderId = b.id;
              hitTag = b.tag ?? null;
              const down = this._stepDelta.dot(this._curUp);
              if (down < 0) this._stepDelta.addScaledVector(this._curUp, -down);
            } else if (previousFeetR + height <= bottom + 0.035) {
              pos.copy(this._curUp).multiplyScalar(bottom - height);
              this._worldNorm.copy(this._curUp).negate();
              hitAny = hitSolid = true;
              firstSolid ??= { colliderId: b.id, tag: b.tag ?? null, normal: this._worldNorm.clone(),
                point: this._curUp.clone().multiplyScalar(bottom), position: pos.clone(), fraction: s / steps };
              const rise = this._stepDelta.dot(this._curUp);
              if (rise > 0) this._stepDelta.addScaledVector(this._curUp, -rise);
            } else if (previousFeetR + height > bottom) {
              // Entering the side of a bridge well below its deck is a blocker.
              pos.copy(this._stepStart);
              this._worldNorm.copy(this._stepDelta).addScaledVector(this._curUp, -this._stepDelta.dot(this._curUp)).normalize().negate();
              if (this._worldNorm.lengthSq() < 1e-6) this._worldNorm.copy(this._curUp).negate();
              hitAny = hitSolid = true;
              firstSolid ??= { colliderId: b.id, tag: b.tag ?? null, normal: this._worldNorm.clone(),
                point: pos.clone(), position: pos.clone(), fraction: s / steps };
              this._stepDelta.addScaledVector(this._worldNorm, Math.max(0, -this._stepDelta.dot(this._worldNorm)));
            }
          }
          continue;
        }

        this._relPos.subVectors(pos, b.origin);
        const quickRange = b.boundRadius + radius + height + 1.0;
        if (this._relPos.lengthSq() > quickRange * quickRange) continue;

        this._localPos.copy(this._relPos).applyQuaternion(b.invQuat);
        if (this._localPos.y + height <= b.minY || this._localPos.y >= b.maxY) continue;

        const minX = b.minX - radius;
        const maxX = b.maxX + radius;
        const minZ = b.minZ - radius;
        const maxZ = b.maxZ + radius;
        if (
          this._localPos.x <= minX ||
          this._localPos.x >= maxX ||
          this._localPos.z <= minZ ||
          this._localPos.z >= maxZ
        ) {
          continue;
        }

        this._localDelta.copy(this._stepDelta).applyQuaternion(b.invQuat);

        const penLeft = this._localPos.x - minX;
        const penRight = maxX - this._localPos.x;
        const penBack = this._localPos.z - minZ;
        const penFront = maxZ - this._localPos.z;
        const penTop = b.maxY - this._localPos.y;
        const penBottom = this._localPos.y + height - b.minY;

        if (
          allowStep &&
          penTop <= stepAllowance &&
          this._localDelta.y <= 0.12 &&
          (b.tag === 'road' || b.isClimbableRoof || penTop <= 0.36)
        ) {
          this._localPos.y = b.maxY;
          pos.copy(this._localPos).applyQuaternion(b.quat).add(b.origin);
          hitAny = true;
          hitGround = true;
          this._localNorm.set(0, 1, 0);
          hitNormal.copy(this._localNorm).applyQuaternion(b.quat).normalize();
          hitSurface = b.surface;
          hitColliderId = b.id;
          hitTag = b.tag ?? null;
          if (this._localDelta.y < 0) {
            this._localDelta.y = 0;
            this._stepDelta.copy(this._localDelta).applyQuaternion(b.quat);
          }
          continue;
        }

        const minPen = Math.min(penLeft, penRight, penBack, penFront, penTop, penBottom);
        hitAny = true;
        hitSurface = b.surface;
        hitColliderId = b.id;
        hitTag = b.tag ?? null;

        if (minPen === penTop) {
          this._localPos.y = b.maxY;
          hitGround = true;
          this._localNorm.set(0, 1, 0);
          if (this._localDelta.y < 0) this._localDelta.y = 0;
        } else if (minPen === penBottom) {
          this._localPos.y = b.minY - height;
          hitSolid = true;
          this._localNorm.set(0, -1, 0);
          if (this._localDelta.y > 0) this._localDelta.y = 0;
        } else if (minPen === penLeft) {
          this._localPos.x = minX;
          hitSolid = true;
          this._localNorm.set(-1, 0, 0);
          if (this._localDelta.x > 0) this._localDelta.x = 0;
        } else if (minPen === penRight) {
          this._localPos.x = maxX;
          hitSolid = true;
          this._localNorm.set(1, 0, 0);
          if (this._localDelta.x < 0) this._localDelta.x = 0;
        } else if (minPen === penBack) {
          this._localPos.z = minZ;
          hitSolid = true;
          this._localNorm.set(0, 0, -1);
          if (this._localDelta.z > 0) this._localDelta.z = 0;
        } else {
          this._localPos.z = maxZ;
          hitSolid = true;
          this._localNorm.set(0, 0, 1);
          if (this._localDelta.z < 0) this._localDelta.z = 0;
        }

        pos.copy(this._localPos).applyQuaternion(b.quat).add(b.origin);
        this._worldNorm.copy(this._localNorm).applyQuaternion(b.quat).normalize();
        hitNormal.copy(this._worldNorm);
        if (minPen !== penTop) {
          // Recover the entry fraction on this blocking face. Ground/support from a later
          // collider can update the final pose but must not overwrite this event.
          this._stepStartLocal.subVectors(this._stepStart, b.origin).applyQuaternion(b.invQuat);
          const localTravel = this._stepInitialDelta.dot(this._worldNorm);
          const toFace = this._localPos.dot(this._localNorm) - this._stepStartLocal.dot(this._localNorm);
          const t = localTravel < -1e-7 ? THREE.MathUtils.clamp(toFace / localTravel, 0, 1) : 0;
          const fraction = (s + t) / steps;
          if (!firstSolid || fraction < firstSolid.fraction) {
            const feetContact = this._stepStart.clone().addScaledVector(this._stepInitialDelta, t);
            const point = feetContact.clone().addScaledVector(this._curUp, height * 0.5)
              .sub(b.origin).applyQuaternion(b.invQuat);
            point.set(THREE.MathUtils.clamp(point.x, b.minX, b.maxX),
              THREE.MathUtils.clamp(point.y, b.minY, b.maxY), THREE.MathUtils.clamp(point.z, b.minZ, b.maxZ));
            point.applyQuaternion(b.quat).add(b.origin);
            firstSolid = { colliderId: b.id, tag: b.tag ?? null, normal: this._worldNorm.clone(), point, position: feetContact, fraction };
          }
        }
        this._stepDelta.copy(this._localDelta).applyQuaternion(b.quat);
      }
    }

    if (hitNormal.lengthSq() < 0.001) {
      getUpAt(pos, hitNormal);
    }

    return {
      position: pos,
      normal: firstSolid?.normal ?? hitNormal.normalize(),
      hit: hitAny,
      hitSolid,
      hitGround,
      surface: hitSurface,
      impactSpeed: dist,
      hitColliderId: firstSolid ? firstSolid.colliderId : hitColliderId,
      hitTag: firstSolid ? firstSolid.tag : hitTag,
      firstSolid,
    };
  }

  /**
   * Sweeps the carried object volume radially along `heroUp` from hero feet toward `desiredCenter`
   * so lifted vehicles/props collide cleanly against facades and ground at any spot on the planet.
   */
  public sweepCarriedVolume(
    heroPos: THREE.Vector3,
    heroUp: THREE.Vector3,
    desiredCenter: THREE.Vector3,
    radius: number,
    halfHeight: number,
    ignoreId: string
  ): THREE.Vector3 {
    const startUpOff = Math.max(0.12, desiredCenter.clone().sub(heroPos).dot(heroUp) - halfHeight);
    this._carryFeetOrig.copy(heroPos).addScaledVector(heroUp, startUpOff);
    const feetTarget = desiredCenter.clone().addScaledVector(heroUp, -halfHeight);
    this._carryDelta.subVectors(feetTarget, this._carryFeetOrig);
    this._carryIgnore.clear();
    this._carryIgnore.add(ignoreId);
    const res = this.sweepMove(this._carryFeetOrig, this._carryDelta, radius * 0.78, halfHeight * 2, this._carryIgnore);
    return res.position.addScaledVector(heroUp, halfHeight);
  }

  /**
   * Continuous translation of a rectangular body against world OBBs. Before
   * accepting a yaw update, also sweep a conservative envelope of the rotation.
   */
  public sweepOrientedBody(
    center: THREE.Vector3,
    delta: THREE.Vector3,
    half: THREE.Vector3,
    rotation: THREE.Quaternion,
    targetRotation: THREE.Quaternion,
    ignoreIds?: ReadonlySet<string>,
    followingRoad = false,
    water: WaterSupport = 'surface',
  ): OrientedBodySweep {
    const angle = rotation.angleTo(targetRotation);
    // Spell out the volume tested throughout the rotation. Half extents grow
    // by the maximum arc swept by a corner. Yaw cannot change their height.
    const angularMargin = Math.min(half.length() * angle, half.length() * 2);
    const oldUp = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
    const newUp = new THREE.Vector3(0, 1, 0).applyQuaternion(targetRotation);
    const pitchRollMargin = Math.min(half.length() * oldUp.angleTo(newUp), angularMargin);
    let hit = this.sweepBoxTranslation(center, delta, half, rotation, ignoreIds, followingRoad, water);
    let rotated = true;
    if (angle > 1e-4) {
      const envelope = half.clone().add(new THREE.Vector3(angularMargin, pitchRollMargin, angularMargin));
      const angularHit = this.sweepBoxTranslation(center, delta, envelope, rotation, ignoreIds, followingRoad, water);
      rotated = !angularHit.hitSolid && (!angularHit.hitGround || Math.abs(oldUp.dot(angularHit.normal)) > 0.95);
      if (rotated && angularHit.position.distanceToSquared(hit.position) > 1e-8) hit = angularHit;
    }
    return { ...hit, rotated };
  }

  private sweepBoxTranslation(
    center: THREE.Vector3,
    delta: THREE.Vector3,
    half: THREE.Vector3,
    rotation: THREE.Quaternion,
    ignoreIds: ReadonlySet<string> | undefined,
    followingRoad: boolean,
    water: WaterSupport,
    slideOnGround = true,
  ): Omit<OrientedBodySweep, 'rotated'> {
    const travel = delta.length();
    const mid = center.clone().addScaledVector(delta, 0.5);
    const bodyRadius = half.length();
    this.queryNearInto3D(mid.x, mid.y, mid.z, bodyRadius + travel * 0.5 + 0.02, this._bodyNearby);
    let fraction = 1;
    let collider: OBBCollider | undefined;
    let separation = 0;
    const normal = new THREE.Vector3();

    for (const box of this._bodyNearby) {
      if (!box.isSolid || ignoreIds?.has(box.id) || (followingRoad && box.roadTop)) continue;
      const maxDistance = box.boundRadius + bodyRadius + travel * 0.5;
      if (box.worldCenter.distanceToSquared(mid) > maxDistance * maxDistance) continue;
      const contact = this.traceOrientedBox(center, delta, half, rotation, box);
      if (!contact || contact.fraction >= fraction) continue;
      fraction = contact.fraction;
      separation = contact.separation;
      normal.copy(this._bodyNormal).applyQuaternion(box.quat);
      collider = box;
    }

    const position = center.clone().addScaledVector(delta, fraction);
    const radial = getUpAt(position, new THREE.Vector3());
    const bodyDown = half.x * Math.abs(radial.dot(this._bodyAxis.set(1, 0, 0).applyQuaternion(rotation)))
      + half.y * Math.abs(radial.dot(this._bodyAxis.set(0, 1, 0).applyQuaternion(rotation)))
      + half.z * Math.abs(radial.dot(this._bodyAxis.set(0, 0, 1).applyQuaternion(rotation)));
    const elevation = getPlanetElevation(radial);
    const terrain = PLANET_RADIUS + (water === 'seabed' ? elevation : Math.max(SEA_LEVEL + 0.05, elevation));
    const cavity = terrainDamage.tunnelSection(position, radial, 0.03);
    const ground = Math.min(terrain, cavity?.floor ?? terrain) + bodyDown;
    const onTerrain = position.length() < ground;
    if (onTerrain) position.copy(radial).multiplyScalar(ground);
    if (collider && separation > 0) position.addScaledVector(normal, separation);
    const hitGround = onTerrain || !!collider && normal.dot(radial) > 0.61;
    const hitSolid = !!collider && normal.dot(radial) <= 0.61;
    if (slideOnGround && collider && !hitSolid && fraction < 1) {
      const remainder = delta.clone().multiplyScalar(1 - fraction);
      remainder.addScaledVector(normal, -Math.min(0, remainder.dot(normal)));
      if (remainder.lengthSq() > 1e-8) {
        // Spend the rest of this step moving along the deck, still checking walls.
        const slide = this.sweepBoxTranslation(position, remainder, half, rotation, ignoreIds, followingRoad, water, false);
        if (slide.hitSolid) return { ...slide, hitGround: true };
        position.copy(slide.position);
      }
    }
    if (!collider) normal.copy(radial);
    return { position, normal, hitGround, hitSolid, hitColliderId: collider?.id ?? null, hitTag: collider?.tag ?? null };
  }

  private traceOrientedBox(
    center: THREE.Vector3,
    delta: THREE.Vector3,
    half: THREE.Vector3,
    rotation: THREE.Quaternion,
    box: OBBCollider,
  ): { fraction: number; separation: number } | null {
    const moving = this._bodyLocalCenter.subVectors(center, box.origin).applyQuaternion(box.invQuat);
    moving.x -= (box.minX + box.maxX) * 0.5;
    moving.y -= (box.minY + box.maxY) * 0.5;
    moving.z -= (box.minZ + box.maxZ) * 0.5;
    const motion = this._bodyLocalDelta.copy(delta).applyQuaternion(box.invQuat);
    const fixed = this._bodyStaticHalf.set(
      (box.maxX - box.minX) * 0.5, (box.maxY - box.minY) * 0.5, (box.maxZ - box.minZ) * 0.5,
    );
    this._bodyLocalRot.multiplyQuaternions(box.invQuat, rotation);
    const [right, up, forward] = this._bodyLocalAxes;
    right.set(1, 0, 0).applyQuaternion(this._bodyLocalRot);
    up.set(0, 1, 0).applyQuaternion(this._bodyLocalRot);
    forward.set(0, 0, 1).applyQuaternion(this._bodyLocalRot);

    let enter = -Infinity;
    let exit = Infinity;
    let minDepth = Infinity;
    const testAxis = (axis: THREE.Vector3): boolean => {
      const lengthSq = axis.lengthSq();
      if (lengthSq < 1e-9) return true;
      axis.multiplyScalar(1 / Math.sqrt(lengthSq));
      const radius = Math.abs(axis.x) * fixed.x + Math.abs(axis.y) * fixed.y + Math.abs(axis.z) * fixed.z
        + Math.abs(axis.dot(right)) * half.x + Math.abs(axis.dot(up)) * half.y + Math.abs(axis.dot(forward)) * half.z;
      const start = axis.dot(moving), speed = axis.dot(motion);
      // A tiny contact tolerance allows sliding along an already touched plane.
      const boundary = radius - 0.001;
      const depth = boundary - Math.abs(start);
      if (depth < minDepth) {
        minDepth = depth;
        this._bodyEscapeNormal.copy(axis).multiplyScalar(start < 0 ? -1 : 1);
      }
      if (Math.abs(speed) < 1e-8) return depth > 0;
      const t1 = (-boundary - start) / speed;
      const t2 = (boundary - start) / speed;
      const near = Math.min(t1, t2);
      if (near > enter) {
        enter = near;
        this._bodyEntryNormal.copy(axis).multiplyScalar(speed > 0 ? -1 : 1);
      }
      exit = Math.min(exit, Math.max(t1, t2));
      return enter <= exit && exit >= 0 && enter <= 1;
    };

    // Separating axis theorem for two OBBs: each face normal and all edge crosses.
    for (let axis = 0; axis < 3; axis++) {
      if (!testAxis(this._bodyAxis.set(0, 0, 0).setComponent(axis, 1))) return null;
      if (!testAxis(this._bodyAxis.copy(this._bodyLocalAxes[axis]))) return null;
      for (const movingAxis of this._bodyLocalAxes) {
        this._bodyAxis.set(0, 0, 0).setComponent(axis, 1).cross(movingAxis);
        if (!testAxis(this._bodyAxis)) return null;
      }
    }

    if (enter < 0) {
      if (minDepth <= 0 || this._bodyEscapeNormal.dot(motion) > 0.001) return null;
      this._bodyNormal.copy(this._bodyEscapeNormal);
      return { fraction: 0, separation: minDepth + 0.002 };
    }
    this._bodyNormal.copy(this._bodyEntryNormal);
    return { fraction: Math.max(0, enter - 0.002 / Math.max(0.002, delta.length())), separation: 0 };
  }

  /** Exact segment/OBB query shared by targeting, melee and laser. */
  public raycastSolid(origin: THREE.Vector3, target: THREE.Vector3, ignoreTags: string[] = [], ignoreIds: string[] = []): { point: THREE.Vector3; distance: number; colliderId: string | null; tag: string | null } {
    const delta = target.clone().sub(origin);
    const length = delta.length();
    let distance = length, colliderId: string | null = null, tag: string | null = null;
    const localOrigin = new THREE.Vector3(), localDir = new THREE.Vector3(), point = new THREE.Vector3();
    const box = new THREE.Box3(), ray = new THREE.Ray();
    const mid = origin.clone().add(target).multiplyScalar(0.5);
    for (const c of this.queryNear(mid.x, mid.y, mid.z, length * 0.5 + 2)) {
      if (!c.isSolid || ignoreTags.includes(c.tag ?? '') || ignoreIds.includes(c.id)) continue;
      localOrigin.subVectors(origin, c.origin).applyQuaternion(c.invQuat);
      localDir.copy(delta).normalize().applyQuaternion(c.invQuat);
      box.min.set(c.minX, c.minY, c.minZ); box.max.set(c.maxX, c.maxY, c.maxZ);
      ray.set(localOrigin, localDir);
      if (ray.intersectBox(box, point)) {
        const d = point.distanceTo(localOrigin);
        if (d < distance) { distance = d; colliderId = c.id; tag = c.tag ?? null; }
      }
    }
    // Terrain also occludes; ignore starting contact to allow ground-level aim.
    for (let i = 1; i <= 40; i++) {
      const d = length * i / 40;
      if (d > distance) break;
      point.copy(origin).addScaledVector(delta, i / 40);
      const up = getUpAt(point);
      if (point.length() < PLANET_RADIUS + getPlanetElevation(up) && !terrainDamage.tunnelSection(point, up, 0)) {
        distance = d; colliderId = 'terrain'; tag = 'road'; break;
      }
    }
    return { point: delta.normalize().multiplyScalar(distance).add(origin), distance, colliderId, tag };
  }

  private traceSingleCameraRay(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    padding: number,
    ignoredId?: string | null
  ): number {
    this._rayDir.subVectors(target, origin);
    const rayLengthSq = this._rayDir.lengthSq();
    if (rayLengthSq < 0.0001) return 1.0;
    const inverseRayLengthSq = 1 / rayLengthSq;
    const paddingRadius = Math.sqrt(3) * padding;

    let bestT = 1.0;
    const terrainSamples = 10;
    for (let i = 1; i <= terrainSamples; i++) {
      const t = i / terrainSamples;
      this._samplePt.copy(origin).addScaledVector(this._rayDir, t);
      getUpAt(this._samplePt, this._sampleDir);
      const minR = PLANET_RADIUS + getPlanetElevation(this._sampleDir) + 0.55;
      if (this._samplePt.length() < minR && !terrainDamage.tunnelSection(this._samplePt, this._sampleDir, 0, padding)) {
        bestT = Math.min(bestT, Math.max(0.002, t - 0.08));
        break;
      }
    }

    for (let i = 0; i < this._camNearby.length; i++) {
      const b = this._camNearby[i];
      if (!b.isSolid || b.id === ignoredId) continue;

      const dx = b.worldCenter.x - origin.x, dy = b.worldCenter.y - origin.y, dz = b.worldCenter.z - origin.z;
      const projected = (dx * this._rayDir.x + dy * this._rayDir.y + dz * this._rayDir.z) * inverseRayLengthSq;
      const closestT = THREE.MathUtils.clamp(projected, 0, bestT);
      this._samplePt.copy(this._rayDir).multiplyScalar(closestT).add(origin);
      const expandedRadius = b.boundRadius + paddingRadius;
      if (this._samplePt.distanceToSquared(b.worldCenter) > expandedRadius * expandedRadius) continue;

      this._locRayOrig.subVectors(origin, b.origin).applyQuaternion(b.invQuat);
      this._locRayDir.copy(this._rayDir).applyQuaternion(b.invQuat);

      const invX = Math.abs(this._locRayDir.x) > 1e-6 ? 1 / this._locRayDir.x : 1e9;
      const invY = Math.abs(this._locRayDir.y) > 1e-6 ? 1 / this._locRayDir.y : 1e9;
      const invZ = Math.abs(this._locRayDir.z) > 1e-6 ? 1 / this._locRayDir.z : 1e9;

      const tx1 = (b.minX - padding - this._locRayOrig.x) * invX;
      const tx2 = (b.maxX + padding - this._locRayOrig.x) * invX;
      let tmin = Math.min(tx1, tx2);
      let tmax = Math.max(tx1, tx2);

      const ty1 = (b.minY - padding - this._locRayOrig.y) * invY;
      const ty2 = (b.maxY + padding - this._locRayOrig.y) * invY;
      tmin = Math.max(tmin, Math.min(ty1, ty2));
      tmax = Math.min(tmax, Math.max(ty1, ty2));

      const tz1 = (b.minZ - padding - this._locRayOrig.z) * invZ;
      const tz2 = (b.maxZ + padding - this._locRayOrig.z) * invZ;
      tmin = Math.max(tmin, Math.min(tz1, tz2));
      tmax = Math.min(tmax, Math.max(tz1, tz2));

      if (tmin < 0 && tmax > 0) {
        // A shoulder probe can start in the clearance margin. Only permit motion out through the nearest face.
        const p=this._locRayOrig, v=this._locRayDir;
        const dx=Math.min(p.x-b.minX,b.maxX-p.x), dy=Math.min(p.y-b.minY,b.maxY-p.y), dz=Math.min(p.z-b.minZ,b.maxZ-p.z);
        const escape=dx<=dy && dx<=dz ? (p.x<(b.minX+b.maxX)*.5?-v.x:v.x)
          : dy<=dz ? (p.y<(b.minY+b.maxY)*.5?-v.y:v.y) : (p.z<(b.minZ+b.maxZ)*.5?-v.z:v.z);
        if (escape < -.0001) bestT=0;
      } else if (tmax >= Math.max(0, tmin) && tmin >= 0 && tmin < bestT) {
        // The near plane needs clearance even when this pulls closer than the desired pivot distance.
        bestT = Math.max(0.002, tmin - 0.03);
      }
    }
    return bestT;
  }

  /**
   * 5-ray bundle camera anti-clipping trace in 3D oriented OBB & spherical terrain space.
   */
  public raycastCamera(
    origin: THREE.Vector3,
    target: THREE.Vector3,
    padding = GAMEPLAY_CONFIG.camera.nearPaddingM,
    camRight?: THREE.Vector3,
    camUp?: THREE.Vector3,
    feelerHalfW = GAMEPLAY_CONFIG.camera.feelerHalfW,
    feelerHalfH = GAMEPLAY_CONFIG.camera.feelerHalfH,
    _minSafeDistM = GAMEPLAY_CONFIG.camera.minSafeDistM,
    ignoredId?: string | null
  ): number {
    const dist = origin.distanceTo(target);
    if (dist < 0.05) return 1.0;

    const midX = (origin.x + target.x) * 0.5;
    const midY = (origin.y + target.y) * 0.5;
    const midZ = (origin.z + target.z) * 0.5;
    this.queryNearInto3D(midX, midY, midZ, dist * 0.65 + 8, this._camNearby);

    let minT = this.traceSingleCameraRay(origin, target, padding, ignoredId);
    if (camRight && camUp) {
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          this._rayOrigin
            .copy(origin)
            .addScaledVector(camRight, sx * feelerHalfW * 0.5)
            .addScaledVector(camUp, sy * feelerHalfH * 0.5);
          this._rayTarget
            .copy(target)
            .addScaledVector(camRight, sx * feelerHalfW)
            .addScaledVector(camUp, sy * feelerHalfH);
          const cornerT = this.traceSingleCameraRay(this._rayOrigin, this._rayTarget, padding * 0.72, ignoredId);
          if (cornerT < minT) minT = cornerT;
        }
      }
    }
    return minT;
  }
}
