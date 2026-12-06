import { TrafficBodywork } from '../graphics/trafficBodywork';
import * as THREE from 'three';
import { disposeOwnedHierarchy } from '../graphics/dispose';
import { vehicleBodies, type VehicleVariant } from '../graphics/trafficFleet';
import { CarryContacts, CityId, OBBCollider, RegionId, VehicleDamageState } from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { CollisionWorld } from '../world/collision';
import {
  PLANET_RADIUS,
  SEA_LEVEL,
  TangentFrame,
  UP_Y,
  getPlanetElevation,
  getUpAt,
  parallelTransportForward,
  placeOnSphere,
} from '../world/planet';
import { DestructibleSystem } from '../world/destructibles';
import { attachDistrictVehicleVisual, detachVehicleVisual } from '../world/yardDistrictVehicleVisual';
import { VfxManager } from '../character/vfx';

export type VehicleMode = 'traffic' | 'stopped' | 'held' | 'physics' | 'disabled';
const ROAD_SUPPORT = new Set<OBBCollider['tag']>(['road']);

export interface RoadNode {
  id: string;
  cityId: CityId;
  regionId: RegionId;
  pos: THREE.Vector3;
  up: THREE.Vector3;
  nextIds: string[];
  intersectionGroup?: string;
  parking?: boolean;
}

export interface UnifiedVehicle {
  id: string;
  label: string;
  cityId: CityId;
  regionId: RegionId;
  variant: VehicleVariant;
  mesh: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  onDisabled?: (vehicle: UnifiedVehicle) => void;
  baseColor: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  angVel: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  radius: number;
  halfWidth: number;
  halfHeight: number;
  halfLength: number;
  carryContacts: CarryContacts;
  mass: number;
  hp: number;
  maxHp: number;
  damageState: VehicleDamageState;
  mode: VehicleMode;
  wasThrown: boolean;
  throwAttackId?: string;
  asleep: boolean;
  colliderId: string;
  permanent: boolean;

  // RoadGraph autopilot + Driver NPC link
  currentNodeId: string | null;
  targetNodeId: string | null;
  pathQueue: string[];
  driverNpcId: string | null;
  driverDestRoadId: string | null;
  onDriverArrive?: (v: UnifiedVehicle) => void;
  cruiseSpeed: number;
  currentTrafficSpeed: number;
  stuckTimer: number;

  homePos: THREE.Vector3;
  homeUp: THREE.Vector3;
  homeForward: THREE.Vector3;
  homeMode: VehicleMode;
  homeNodeId: string | null;
  smokeTimer: number;
  frameVelocityTangent: THREE.Vector3;
  appliedAttacks: Set<string>;
}

export class VehicleSystem {
  public readonly vehicles: UnifiedVehicle[] = [];
  public readonly roadNodes = new Map<string, RoadNode>();
  public onProjectileSweep?: (from: THREE.Vector3, to: THREE.Vector3, velocity: THREE.Vector3, radius: number, attackId: string, mass: number, colliderId: string) => boolean;
  public onNpcHit?: (id:string,velocity:THREE.Vector3)=>void;
  public onDriverEvacuate?: (veh: UnifiedVehicle, driverNpcId: string) => void;

  private readonly group = new THREE.Group();
  private readonly collision: CollisionWorld;
  private readonly vfx: VfxManager;
  private readonly destructibles: DestructibleSystem;
  private onImpactCallback?: (pos: THREE.Vector3, dir: THREE.Vector3, speed: number, veh: UnifiedVehicle) => void;

  private readonly trafficSources = new Map<string, Promise<THREE.Group>>();
  private readonly trafficModels = new WeakMap<UnifiedVehicle, ReturnType<typeof attachDistrictVehicleVisual> | null>();

  private readonly bodywork = new TrafficBodywork();
  private readonly wheelMotion = new WeakMap<UnifiedVehicle, (travel: number) => void>();
  private sharedWheelMat: THREE.MeshStandardMaterial;
  private sharedGlassMat: THREE.MeshStandardMaterial;
  private sharedHeadMat: THREE.MeshStandardMaterial;
  private sharedTailMat: THREE.MeshStandardMaterial;

  // Scratch temporaries
  private readonly _toTarget = new THREE.Vector3();
  private readonly _toHero = new THREE.Vector3();
  private readonly _toOther = new THREE.Vector3();
  private readonly _aheadPos = new THREE.Vector3();
  private readonly _delta = new THREE.Vector3();
  private readonly _bodyHalf = new THREE.Vector3();
  private readonly _bodyRotation = new THREE.Quaternion();
  private readonly _targetForward = new THREE.Vector3();
  private readonly _feetStart = new THREE.Vector3();
  private readonly _vDir = new THREE.Vector3();
  private readonly _push = new THREE.Vector3();
  private readonly _smokePos = new THREE.Vector3();
  private readonly _impactPos = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _upAfter = new THREE.Vector3();
  private readonly _tan = new THREE.Vector3();
  private readonly _locPt = new THREE.Vector3();
  private readonly _nearCols: OBBCollider[] = [];
  private readonly _ignoreSet = new Set<string>();
  private readonly _intersectionClaims = new Map<string, string>(); // intersectionGroup -> vehicleId

  constructor(
    scene: THREE.Scene,
    collision: CollisionWorld,
    vfx: VfxManager,
    destructibles: DestructibleSystem,
    onImpact?: (pos: THREE.Vector3, dir: THREE.Vector3, speed: number, veh: UnifiedVehicle) => void
  ) {
    this.collision = collision;
    this.vfx = vfx;
    this.destructibles = destructibles;
    this.onImpactCallback = onImpact;

    this.sharedWheelMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.9 });
    this.sharedGlassMat = new THREE.MeshStandardMaterial({ color: 0x203547, roughness: 0.16, metalness: 0.55 });
    this.sharedHeadMat = new THREE.MeshStandardMaterial({ color: 0xfff5db, emissive: 0x80724d });
    this.sharedTailMat = new THREE.MeshStandardMaterial({ color: 0xb5322e, emissive: 0x451210 });

    scene.add(this.group);
  }

  public addRoadNodeOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    cityId: CityId,
    id: string,
    lx: number,
    lyOffset: number,
    lz: number,
    intersectionGroup?: string
  ): RoadNode {
    const pos = new THREE.Vector3();
    placeOnSphere(frame, lx, lyOffset, lz, pos);
    const up = getUpAt(pos);
    const node: RoadNode = { id, cityId, regionId, pos, up, nextIds: [], intersectionGroup };
    this.roadNodes.set(id, node);
    return node;
  }

  public addWorldRoadNode(
    id: string,
    cityId: CityId,
    regionId: RegionId,
    worldPos: THREE.Vector3,
    intersectionGroup?: string
  ): RoadNode {
    const up = getUpAt(worldPos);
    const node: RoadNode = { id, cityId, regionId, pos: worldPos.clone(), up, nextIds: [], intersectionGroup };
    this.roadNodes.set(id, node);
    return node;
  }

  public connectRoad(fromId: string, toId: string, bidirectional = false): void {
    const a = this.roadNodes.get(fromId);
    const b = this.roadNodes.get(toId);
    if (!a || !b) return;
    if (!a.nextIds.includes(toId)) a.nextIds.push(toId);
    if (bidirectional && !b.nextIds.includes(fromId)) b.nextIds.push(fromId);
  }

  public findRoadPath(startId: string, goalId: string): string[] {
    if (startId === goalId) return [startId];
    const queue: string[] = [startId];
    const cameFrom = new Map<string, string | null>([[startId, null]]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const node = this.roadNodes.get(cur);
      if (!node) continue;
      for (const nxt of node.nextIds) {
        if (cameFrom.has(nxt)) continue;
        cameFrom.set(nxt, cur);
        if (nxt === goalId) {
          const path: string[] = [];
          let step: string | null = nxt;
          while (step) {
            path.push(step);
            step = cameFrom.get(step) ?? null;
          }
          path.reverse();
          return path;
        }
        queue.push(nxt);
      }
    }
    return [];
  }

  private bodyOrientation(up: THREE.Vector3, forward: THREE.Vector3, out: THREE.Quaternion): void {
    this._fwd.copy(forward).addScaledVector(up, -forward.dot(up));
    if (this._fwd.lengthSq() < 1e-5) {
      this._fwd.set(Math.abs(up.y) < 0.9 ? 0 : 1, Math.abs(up.y) < 0.9 ? 1 : 0, 0).cross(up);
    }
    this._fwd.normalize();
    this._right.crossVectors(up, this._fwd).normalize();
    this._fwd.crossVectors(this._right, up).normalize();
    this._mat4.makeBasis(this._right, up, this._fwd);
    out.setFromRotationMatrix(this._mat4);
  }

  private orientVehicleMesh(v: UnifiedVehicle): void {
    this.bodyOrientation(v.up, v.forward, v.mesh.quaternion);
    v.forward.copy(this._fwd);
  }

  public spawnVehicleOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    opts: {
      id: string;
      label: string;
      cityId: CityId;
      variant: UnifiedVehicle['variant'];
      lx: number;
      lyOffset: number;
      lz: number;
      localYaw: number;
      colorHex: number;
      mode: VehicleMode;
      startNodeId?: string;
      cruiseSpeed?: number;
      mass?: number;
      permanent?: boolean;
    }
  ): UnifiedVehicle {
    const worldPos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    placeOnSphere(frame, opts.lx, opts.lyOffset, opts.lz, worldPos, quat, opts.localYaw);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize();
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize();
    return this.spawnVehicleWorld({
      id: opts.id,
      label: opts.label,
      cityId: opts.cityId,
      regionId,
      variant: opts.variant,
      pos: worldPos,
      up,
      forward,
      colorHex: opts.colorHex,
      mode: opts.mode,
      startNodeId: opts.startNodeId,
      cruiseSpeed: opts.cruiseSpeed,
      mass: opts.mass,
      permanent: opts.permanent,
    });
  }

  public spawnVehicleWorld(opts: {
    id: string;
    label: string;
    cityId: CityId;
    regionId?: RegionId;
    variant: UnifiedVehicle['variant'];
    pos: THREE.Vector3;
    up?: THREE.Vector3;
    forward?: THREE.Vector3;
    colorHex: number;
    mode: VehicleMode;
    startNodeId?: string;
    cruiseSpeed?: number;
    mass?: number;
    permanent?: boolean;
    dimensions?: { width: number; height: number; length: number };
    health?: number;
    onDisabled?: (vehicle: UnifiedVehicle) => void;
  }): UnifiedVehicle {
    const bodyMat = new THREE.MeshStandardMaterial({
      color: opts.colorHex,
      roughness: 0.34,
      metalness: 0.45,
    });

    const isTruck = opts.variant === 'truck' || opts.variant === 'bus';
    const bodyLen = isTruck ? 5.6 : opts.variant === 'van' || opts.variant === 'pickup' ? 4.4 : 4.0;
    const bodyW = isTruck ? 2.15 : 1.88;
    const bodyH = isTruck ? 1.1 : 0.72;
    const cabH = isTruck ? 1.05 : opts.variant === 'suv' ? 0.68 : 0.54;
    const {root: g, updateWheels} = this.bodywork.build(opts.variant, bodyW, bodyLen,
      .72 - bodyH / 2, cabH, {
        paint: bodyMat, glass: this.sharedGlassMat, rubber: this.sharedWheelMat,
        head: this.sharedHeadMat, tail: this.sharedTailMat,
      });

    const cityBody = opts.permanent !== false && (opts.regionId ?? opts.cityId) !== 'zona_pruebas'
      ? vehicleBodies[opts.variant] : undefined;
    const dimensions = opts.dimensions ?? cityBody;
    const defaultMass =
      opts.mass ??
      cityBody?.mass ??
      (isTruck ? 3.1 : opts.variant === 'van' ? 2.1 : opts.variant === 'pickup' ? 1.8 : opts.variant === 'suv' ? 1.6 : 1.2);
    const halfHeight = (dimensions?.height ?? Math.max(1.08 + cabH + 0.04, isTruck ? 2.30 : 0)) * 0.5;
    const halfWidth = dimensions ? dimensions.width * 0.5 : bodyW * 0.5 + 0.14;
    const halfLength = dimensions ? dimensions.length * 0.5 : bodyLen * 0.5 + 0.06;
    const health = opts.health ?? (isTruck ? 105 : 65);
    if (dimensions) {
      const bounds = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
      g.scale.set(dimensions.width / bounds.x, dimensions.height / bounds.y, dimensions.length / bounds.z);
    }

    const underbodyY = (0.72 - bodyH * 0.5) * g.scale.y - halfHeight;
    const up = (opts.up ?? getUpAt(opts.pos)).clone().normalize();
    const forward = opts.forward ? opts.forward.clone() : new THREE.Vector3(0, 1, 0);
    // Both public spawn paths supply a heading in world space. Project it onto the local road.
    parallelTransportForward(up, up, forward);

    const centerPos = opts.pos.clone().addScaledVector(up, halfHeight);
    const wrapper = new THREE.Group();
    g.position.y = -halfHeight;
    wrapper.add(g);
    wrapper.position.copy(centerPos);
    this.group.add(wrapper);

    const node = opts.startNodeId ? this.roadNodes.get(opts.startNodeId) : undefined;
    const firstNext = node && node.nextIds.length > 0 ? node.nextIds[0] : null;

    const veh: UnifiedVehicle = {
      id: opts.id,
      label: opts.label,
      cityId: opts.cityId,
      regionId: opts.regionId ?? (opts.cityId as RegionId),
      variant: opts.variant,
      mesh: wrapper,
      bodyMat,
      baseColor: opts.colorHex,
      position: centerPos.clone(),
      velocity: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      up: up.clone(),
      forward: forward.clone(),
      radius: dimensions ? Math.max(halfLength, halfWidth) : isTruck ? 2.0 : 1.65,
      halfWidth,
      halfHeight,
      // The inner chassis is higher than the wheels and the collider's bottom.
      carryContacts: [new THREE.Vector3(0.34, underbodyY, -0.32), new THREE.Vector3(0.34, underbodyY, 0.32)],
      halfLength,
      mass: defaultMass,
      hp: health,
      maxHp: health,
      onDisabled: opts.onDisabled,
      damageState: 'intact',
      mode: opts.mode,
      wasThrown: false,
      asleep: opts.mode === 'stopped',
      colliderId: `col_${opts.id}`,
      permanent: opts.permanent ?? true,
      currentNodeId: opts.startNodeId ?? null,
      targetNodeId: firstNext,
      pathQueue: [],
      driverNpcId: null,
      driverDestRoadId: null,
      cruiseSpeed: opts.cruiseSpeed ?? 12.5,
      currentTrafficSpeed: opts.cruiseSpeed ?? 12.5,
      stuckTimer: 0,
      homePos: centerPos.clone(),
      homeUp: up.clone(),
      homeForward: forward.clone(),
      homeMode: opts.mode,
      homeNodeId: opts.startNodeId ?? null,
      smokeTimer: 0,
      frameVelocityTangent: new THREE.Vector3(),
      appliedAttacks: new Set(),
    };

    this.wheelMotion.set(veh, updateWheels);
    this.orientVehicleMesh(veh);
    this.vehicles.push(veh);
    this.syncCollider(veh);
    return veh;
  }

  private loadTrafficVisual(vehicle: UnifiedVehicle): void {
    // Transient mission actors and the test yard keep their own presentation and disposal paths.
    const name = vehicleBodies[vehicle.variant].model;
    if (!vehicle.permanent || vehicle.regionId === 'zona_pruebas' || vehicle.id === 'cen_driver_van' ||
        !name || this.trafficModels.has(vehicle)) return;
    this.trafficModels.set(vehicle, null);
    let source = this.trafficSources.get(name);
    if (!source) {
      source = import('three/addons/loaders/GLTFLoader.js')
        .then(({ GLTFLoader }) => new GLTFLoader().loadAsync(`./map-yard/IB_Traffic_${name}.glb`))
        .then(asset => asset.scene);
      this.trafficSources.set(name, source);
    }
    void source.then(model => {
      if (!this.vehicles.includes(vehicle)) return;
      this.trafficModels.set(vehicle, attachDistrictVehicleVisual(vehicle, model, true));
    }).catch(() => { /* The physical vehicle keeps its built-in mesh. */ });
  }

  public getVisualsForQa() {
    return this.vehicles.filter(vehicle => vehicle.mesh.visible).map(vehicle => {
      vehicle.mesh.updateWorldMatrix(true, true);
      const inverse = vehicle.mesh.matrixWorld.clone().invert();
      const bounds = new THREE.Box3(), transform = new THREE.Matrix4(), vertex = new THREE.Vector3();
      for (const child of vehicle.mesh.children) child.traverseVisible(mesh => {
        if (!(mesh instanceof THREE.Mesh)) return;
        transform.multiplyMatrices(inverse, mesh.matrixWorld);
        const positions = mesh.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
          bounds.expandByPoint(vertex.fromBufferAttribute(positions, i).applyMatrix4(transform));
        }
      });
      return { id: vehicle.id, city: vehicle.cityId, label: vehicle.label, variant: vehicle.variant,
        loadedModel: vehicle.mesh.children.find(child => child.name === 'district-model-' + vehicle.id)?.name ?? null,
        footprint: [vehicle.halfWidth * 2, vehicle.halfHeight * 2, vehicle.halfLength * 2],
        visibleSize: bounds.getSize(new THREE.Vector3()).toArray() };
    });
  }

  public removeVehicleById(id: string): void {
    const idx = this.vehicles.findIndex((v) => v.id === id);
    if (idx < 0) return;
    const [v] = this.vehicles.splice(idx, 1);
    this.collision.removeBoxById(v.colliderId);
    this.group.remove(v.mesh);
    detachVehicleVisual(v);
    disposeOwnedHierarchy(v.mesh,this.bodywork.geometry,new Set([this.bodywork.alloy,this.sharedWheelMat,this.sharedGlassMat,this.sharedHeadMat,this.sharedTailMat]));
  }

  public isParkingNode(id: string | undefined): boolean {
    return id !== undefined && this.roadNodes.get(id)?.parking === true;
  }

  public assignDriver(
    vehicleId: string,
    npcId: string,
    destRoadId: string,
    onArrive: (v: UnifiedVehicle) => void
  ): boolean {
    const v = this.vehicles.find((x) => x.id === vehicleId);
    if (!v || v.mode === 'held' || v.mode === 'disabled' || v.mode === 'physics') return false;
    let nearestId = v.currentNodeId;
    if (!nearestId) {
      let bestD = Infinity;
      for (const n of this.roadNodes.values()) {
        if (n.cityId !== v.cityId) continue;
        const d = n.pos.distanceToSquared(v.position);
        if (d < bestD) {
          bestD = d;
          nearestId = n.id;
        }
      }
    }
    if (!nearestId) return false;
    const path = this.findRoadPath(nearestId, destRoadId);
    if (path.length === 0) return false;

    v.driverNpcId = npcId;
    v.driverDestRoadId = destRoadId;
    v.onDriverArrive = onArrive;
    v.currentNodeId = nearestId;
    v.pathQueue = path.slice(1);
    v.targetNodeId = v.pathQueue.shift() ?? destRoadId;
    v.mode = 'traffic';
    v.asleep = false;
    return true;
  }

  private detachAutopilotAndDriver(v: UnifiedVehicle, newMode: VehicleMode): void {
    if (v.driverNpcId) {
      const driverId = v.driverNpcId;
      v.driverNpcId = null;
      v.driverDestRoadId = null;
      v.onDriverArrive = undefined;
      this.onDriverEvacuate?.(v, driverId);
    }
    v.targetNodeId = null;
    v.pathQueue.length = 0;
    v.mode = newMode;
  }

  public syncCollider(v: UnifiedVehicle): void {
    if (v.mode === 'held') {
      this.collision.removeBoxById(v.colliderId);
      return;
    }
    this.collision.updateOBB(
      CollisionWorld.makeOrientedBox({
        id: v.colliderId,
        center: v.position,
        quat: v.mesh.quaternion,
        hx: v.halfWidth,
        hy: v.halfHeight,
        hz: v.halfLength,
        surface: 'metal',
        isSolid: true,
        isClimbableRoof: true,
        tag: 'vehicle',
        regionId: v.regionId,
      })
    );
  }

  public onGrabbed(v: UnifiedVehicle): void {
    this.detachAutopilotAndDriver(v, 'held');
    v.mesh.visible = true;
    v.wasThrown = false;
    v.throwAttackId = undefined;
    v.asleep = false;
    v.velocity.set(0, 0, 0);
    v.angVel.set(0, 0, 0);
    v.frameVelocityTangent.set(0, 0, 0);
    this.collision.removeBoxById(v.colliderId);
  }

  public onReleased(v: UnifiedVehicle, vel: THREE.Vector3, thrown: boolean): void {
    v.mode = v.damageState === 'disabled' ? 'disabled' : 'physics';
    v.targetNodeId = null;
    v.pathQueue.length = 0;
    v.asleep = false;
    v.wasThrown = thrown;
    const maxSpd = GAMEPLAY_CONFIG.physics.maxPropSpeed;
    v.velocity.copy(vel);
    if (v.velocity.length() > maxSpd) v.velocity.setLength(maxSpd);
    if (thrown) {
      v.angVel.set((Math.random() - 0.5) * 4.2, (Math.random() - 0.5) * 3.4, (Math.random() - 0.5) * 4.2);
    }
    this.syncCollider(v);
  }

  public getSurfaceVelocityByColliderId(colliderId: string, out: THREE.Vector3): boolean {
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.colliderId === colliderId && v.mode !== 'held') {
        out.copy(v.frameVelocityTangent);
        return out.lengthSq() > 0.0004;
      }
    }
    return false;
  }

  public applyPushFromHero(colliderId: string, pushDir: THREE.Vector3, impulse: number): boolean {
    const v = this.vehicles.find((item) => item.colliderId === colliderId);
    if (!v || v.mode === 'held') return false;
    if (v.mode === 'traffic') {
      this.detachAutopilotAndDriver(v, 'physics');
    }
    v.asleep = false;
    const accel = impulse / Math.max(0.6, v.mass);
    v.velocity.addScaledVector(pushDir, accel);
    return true;
  }

  public applyDamage(v: UnifiedVehicle, amount: number, attackId: string, impulse?: THREE.Vector3): void {
    if (v.appliedAttacks.has(attackId)) return;
    v.appliedAttacks.add(attackId);
    if (v.appliedAttacks.size > 20) v.appliedAttacks.clear();

    if (v.mode === 'traffic') {
      this.detachAutopilotAndDriver(v, 'physics');
    }
    v.asleep = false;
    if (impulse) {
      v.velocity.addScaledVector(impulse, 1 / Math.max(0.7, v.mass * 0.7));
      const maxSpd = GAMEPLAY_CONFIG.physics.maxPropSpeed;
      if (v.velocity.length() > maxSpd) v.velocity.setLength(maxSpd);
      v.angVel.set((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3);
    }

    v.hp = Math.max(0, v.hp - amount);
    if (v.hp <= 0) {
      const firstDisable = v.damageState !== 'disabled';
      v.damageState = 'disabled';
      if (firstDisable) v.onDisabled?.(v);
      this.detachAutopilotAndDriver(v, 'disabled');
      v.bodyMat.color.setHex(0x28292b);
      v.bodyMat.roughness = 0.88;
    } else if (v.hp <= v.maxHp * 0.55 && v.damageState === 'intact') {
      v.damageState = 'damaged';
      v.bodyMat.color.setHex(v.baseColor).multiplyScalar(0.62);
      v.bodyMat.roughness = 0.68;
    }
  }

  public applyShockwave(center: THREE.Vector3, radius: number, impulse: number, attackId: string): void {
    for (const v of this.vehicles) {
      if (v.mode === 'held') continue;
      const diff = new THREE.Vector3().subVectors(v.position, center);
      const dist = diff.length();
      if (dist < radius && dist > 0.01) {
        const falloff = 1 - dist / radius;
        const vRad = diff.dot(v.up);
        diff.addScaledVector(v.up, -vRad);
        if (diff.lengthSq() < 0.001) diff.copy(v.forward);
        diff.normalize();
        const imp = diff.multiplyScalar((impulse * (0.45 + 0.55 * falloff)) / v.mass);
        imp.addScaledVector(v.up, 6.5 * falloff);
        this.applyDamage(v, 24 * falloff, attackId, imp);
      }
    }
  }

  public restoreZone(cityId: CityId): void {
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (v.cityId !== cityId || v.mode === 'held') continue;
      if (!v.permanent) this.removeVehicleById(v.id);
      else this.resetSingleVehicle(v);
    }
  }

  public restoreAll(): void {
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (v.mode === 'held') continue;
      if (!v.permanent) this.removeVehicleById(v.id);
      else this.resetSingleVehicle(v);
    }
  }

  private resetSingleVehicle(v: UnifiedVehicle): void {
    v.hp = v.maxHp;
    v.damageState = 'intact';
    v.bodyMat.color.setHex(v.baseColor);
    v.bodyMat.roughness = 0.34;
    v.mode = v.homeMode;
    v.currentNodeId = v.homeNodeId;
    const node = v.homeNodeId ? this.roadNodes.get(v.homeNodeId) : undefined;
    v.targetNodeId = node && node.nextIds.length > 0 ? node.nextIds[0] : null;
    v.pathQueue.length = 0;
    v.driverNpcId = null;
    v.driverDestRoadId = null;
    v.onDriverArrive = undefined;
    v.currentTrafficSpeed = v.cruiseSpeed;
    v.position.copy(v.homePos);
    v.up.copy(v.homeUp);
    v.forward.copy(v.homeForward);
    v.velocity.set(0, 0, 0);
    v.angVel.set(0, 0, 0);
    v.frameVelocityTangent.set(0, 0, 0);
    v.wasThrown = false;
    v.throwAttackId = undefined;
    v.asleep = v.mode === 'stopped';
    v.mesh.position.copy(v.position);
    this.orientVehicleMesh(v);
    this.syncCollider(v);
  }

  public getSerializableStates() {
    return this.vehicles
      .filter((v) => v.permanent && v.mode !== 'held')
      .map((v) => ({
        id: v.id,
        pos: [v.position.x, v.position.y, v.position.z] as [number, number, number],
        halfHeightM: v.halfHeight,
        quat: [v.mesh.quaternion.x, v.mesh.quaternion.y, v.mesh.quaternion.z, v.mesh.quaternion.w] as [
          number,
          number,
          number,
          number,
        ],
        mode: (v.mode === 'held' ? 'physics' : v.mode) as 'traffic' | 'stopped' | 'physics' | 'disabled',
        damageState: v.damageState,
      }));
  }

  public applySavedStates(
    saved: Array<{
      id: string;
      pos: [number, number, number];
      halfHeightM?: number;
      quat?: [number, number, number, number];
      mode: 'traffic' | 'stopped' | 'physics' | 'disabled';
      damageState: VehicleDamageState;
    }>
  ): void {
    this.restoreAll();
    for (const st of saved) {
      const v = this.vehicles.find((x) => x.id === st.id);
      if (!v) continue;
      v.mode = st.mode;
      if (st.mode !== 'traffic') {
        v.targetNodeId = null;
      }
      v.damageState = st.damageState;
      v.position.set(st.pos[0], st.pos[1], st.pos[2]);
      getUpAt(v.position, v.up);
      if (v.regionId !== 'zona_pruebas' && (v.mode === 'traffic' || v.mode === 'stopped')) {
        // Old traffic saves placed the car's pivot at the middle of the proxy body.
        // The generic neighborhood slot previously contained either a sedan or a van.
        const oldVariant = v.id.startsWith('life_car_') ? 'sedan' : v.variant;
        const previousHalfHeight = oldVariant === 'truck' ? 1.15 : oldVariant === 'suv' ? .9 : .83;
        const savedHalfHeight = typeof st.halfHeightM === 'number' && Number.isFinite(st.halfHeightM) && st.halfHeightM > 0
          ? st.halfHeightM : previousHalfHeight;
        v.position.addScaledVector(v.up, v.halfHeight - savedHalfHeight);
      }
      v.mesh.position.copy(v.position);
      if (st.quat) {
        v.mesh.quaternion.set(st.quat[0], st.quat[1], st.quat[2], st.quat[3]);
        v.forward.set(0, 0, 1).applyQuaternion(v.mesh.quaternion).normalize();
      } else {
        this.orientVehicleMesh(v);
      }
      if (st.damageState === 'damaged') {
        v.hp = v.maxHp * 0.45;
        v.bodyMat.color.setHex(v.baseColor).multiplyScalar(0.62);
      } else if (st.damageState === 'disabled') {
        v.hp = 0;
        v.bodyMat.color.setHex(0x28292b);
      }
      this.syncCollider(v);
    }
  }

  public getStats(): { active: number; npcDriven: number } {
    let active = 0;
    let npcDriven = 0;
    for (const v of this.vehicles) {
      if (v.mode !== 'disabled') active++;
      if (v.driverNpcId && v.mode === 'traffic') npcDriven++;
    }
    return { active, npcDriven };
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    loadedRegions?: Set<RegionId>,
    pedestrianPositions?: THREE.Vector3[]
  ): void {
    const simRadiusSq = GAMEPLAY_CONFIG.planet.detailedVehicleRadiusM ** 2;
    const maxSpd = GAMEPLAY_CONFIG.physics.maxPropSpeed;
    const invDt = dt > 1e-4 ? 1 / dt : 0;

    for (const v of this.vehicles) {
      if (v.mode === 'held') {
        v.frameVelocityTangent.set(0, 0, 0);
        continue;
      }

      const regionLoaded = !loadedRegions || loadedRegions.has(v.regionId);
      v.mesh.visible = regionLoaded;
      if (!regionLoaded) {
        v.frameVelocityTangent.set(0, 0, 0);
        continue;
      }

      const distSq = v.position.distanceToSquared(playerPos);

      if (distSq < 120 * 120) this.loadTrafficVisual(v);
      const trafficModel = this.trafficModels.get(v);
      if (v.mode !== 'traffic') trafficModel?.(v.damageState);

      if (v.damageState !== 'intact' && distSq < 150 * 150) {
        v.smokeTimer -= dt;
        if (v.smokeTimer <= 0) {
          v.smokeTimer = v.damageState === 'disabled' ? 0.24 : 0.48;
          this._smokePos.copy(v.position).addScaledVector(v.up, 0.85);
          this.vfx.emitDustBurst(this._smokePos, 1, v.damageState === 'disabled' ? 0x2d3034 : 0x8d9298);
        }
      }

      if (distSq > simRadiusSq) {
        v.frameVelocityTangent.set(0, 0, 0);
        continue;
      }

      const prevX = v.position.x;
      const prevY = v.position.y;
      const prevZ = v.position.z;

      if (v.mode === 'traffic' && v.targetNodeId) {
        const targetNode = this.roadNodes.get(v.targetNodeId);
        if (!targetNode) {
          v.targetNodeId = null;
          continue;
        }

        getUpAt(v.position, v.up);
        this._toTarget.subVectors(targetNode.pos, v.position);
        const radDot = this._toTarget.dot(v.up);
        this._toTarget.addScaledVector(v.up, -radDot);
        const distToNode = this._toTarget.length();

        if (distToNode < (targetNode.parking ? 0.85 : 3.6)) {
          v.currentNodeId = targetNode.id;
          if (v.driverNpcId && v.driverDestRoadId === targetNode.id) {
            const cb = v.onDriverArrive;
            v.driverNpcId = null;
            v.driverDestRoadId = null;
            v.onDriverArrive = undefined;
            v.mode = 'stopped';
            v.currentTrafficSpeed = 0;
            v.frameVelocityTangent.set(0, 0, 0);
            this.syncCollider(v);
            cb?.(v);
            continue;
          }
          if (v.pathQueue.length > 0) {
            v.targetNodeId = v.pathQueue.shift()!;
          } else if (targetNode.nextIds.length > 0) {
            // Simple balanced loop selection avoiding immediate U-turn unless dead-end
            const lanes = targetNode.nextIds.filter(id => !this.roadNodes.get(id)?.parking);
            const nextIdx = Math.abs(v.id.length + Math.floor(v.position.x)) % Math.max(1, lanes.length);
            v.targetNodeId = lanes[nextIdx] ?? null;
          }
          continue;
        }

        this._toTarget.multiplyScalar(1 / distToNode);
        this._targetForward.copy(v.forward).lerp(this._toTarget, 1 - Math.exp(-9 * dt));
        parallelTransportForward(v.up, v.up, this._targetForward);
        this._right.crossVectors(v.up, this._targetForward).normalize();

        let blocked = false;
        // 1. Check hero ahead
        this._toHero.subVectors(playerPos, v.position);
        const hAlong = this._toHero.dot(v.forward);
        const hSide = Math.abs(this._toHero.dot(this._right));
        const hUp = Math.abs(this._toHero.dot(v.up));
        if (hAlong > 2.0 && hAlong < 12.5 && hSide < 2.5 && hUp < 2.6) blocked = true;

        // 2. Check pedestrians ahead
        if (!blocked && pedestrianPositions) {
          for (let pi = 0; pi < pedestrianPositions.length; pi++) {
            const pp = pedestrianPositions[pi];
            if (pp.distanceToSquared(v.position) > 100) continue;
            this._toOther.subVectors(pp, v.position);
            const pAlong = this._toOther.dot(v.forward);
            const pSide = Math.abs(this._toOther.dot(this._right));
            if (pAlong > 1.8 && pAlong < 8.5 && pSide < 2.1
              && Math.abs(this._toOther.dot(v.up)) < v.halfHeight + 1.4) {
              blocked = true;
              break;
            }
          }
        }

        // 3. Check other vehicles ahead
        if (!blocked) {
          for (const other of this.vehicles) {
            if (other === v || other.mode === 'held') continue;
            if (other.position.distanceToSquared(v.position) < 11.5 * 11.5) {
              this._toOther.subVectors(other.position, v.position);
              if (this._toOther.dot(v.forward) > 2.2 && Math.abs(this._toOther.dot(this._right)) < 2.2
                && Math.abs(this._toOther.dot(v.up)) < v.halfHeight + other.halfHeight + 0.4) {
                blocked = true;
                break;
              }
            }
          }
        }

        // 4. Check intersection claim
        if (!blocked && targetNode.intersectionGroup && distToNode < 11) {
          const holder = this._intersectionClaims.get(targetNode.intersectionGroup);
          if (holder && holder !== v.id) {
            const holderV = this.vehicles.find((x) => x.id === holder);
            if (holderV && holderV.position.distanceTo(targetNode.pos) < 12) {
              blocked = true;
            } else {
              this._intersectionClaims.set(targetNode.intersectionGroup, v.id);
            }
          } else {
            this._intersectionClaims.set(targetNode.intersectionGroup, v.id);
          }
        }

        // 5. Brake for solid obstacles on the same vertical layer as this lane.
        if (!blocked) {
          this._aheadPos.copy(v.position).addScaledVector(v.forward, 5.2);
          this.collision.queryNearInto3D(this._aheadPos.x, this._aheadPos.y, this._aheadPos.z, 3.4, this._nearCols);
          for (let ci = 0; ci < this._nearCols.length; ci++) {
            const b = this._nearCols[ci];
            if (b.id === v.colliderId || !b.isSolid || b.tag === 'road') continue;
            this._locPt.subVectors(this._aheadPos, b.origin).applyQuaternion(b.invQuat);
            if (
              this._locPt.x > b.minX - 1.0 &&
              this._locPt.x < b.maxX + 1.0 &&
              this._locPt.z > b.minZ - 1.0 &&
              this._locPt.z < b.maxZ + 1.0 &&
              this._locPt.y + v.halfHeight > b.minY &&
              this._locPt.y - v.halfHeight < b.maxY
            ) {
              blocked = true;
              break;
            }
          }
        }

        // Stuck detour recovery without clipping
        if (blocked) {
          v.stuckTimer += dt;
          if (v.stuckTimer > 3.2 && !v.driverNpcId && v.currentNodeId) {
            const curNode = this.roadNodes.get(v.currentNodeId);
            if (curNode && curNode.nextIds.length > 1) {
              const alt = curNode.nextIds.find((nid) => nid !== v.targetNodeId);
              if (alt) {
                v.targetNodeId = alt;
                v.stuckTimer = 0;
              }
            }
          }
        } else {
          v.stuckTimer = 0;
        }

        const targetSpd = blocked ? 0 : v.cruiseSpeed;
        const rate = 1 - Math.exp(-(blocked ? 9.0 : 3.2) * dt);
        v.currentTrafficSpeed = THREE.MathUtils.lerp(v.currentTrafficSpeed, targetSpd, rate);

        if (v.currentTrafficSpeed > 0.12) {
          this._aheadPos.copy(v.position).addScaledVector(this._targetForward, v.currentTrafficSpeed * dt);
          getUpAt(this._aheadPos, this._upAfter);
          this._feetStart.copy(this._aheadPos).addScaledVector(this._upAfter, -v.halfHeight);
          const support = this.collision.getSupportBelow(this._feetStart, this._upAfter, 0.08, 0.8, v.colliderId, ROAD_SUPPORT);
          this._aheadPos.copy(this._upAfter).multiplyScalar(support.radius + v.halfHeight + 0.035);
          this._delta.subVectors(this._aheadPos, v.position);
          parallelTransportForward(v.up, this._upAfter, this._targetForward);
          this.bodyOrientation(this._upAfter, this._targetForward, this._bodyRotation);
          this._bodyHalf.set(v.halfWidth, v.halfHeight, v.halfLength);
          this._ignoreSet.clear();
          this._ignoreSet.add(v.colliderId);
          // The wheel support already follows the top of a tiled street. A tire reaching
          // the overlap should not register the upright edge of that same road as a wall.
          this.collision.queryNearInto3D(v.position.x, v.position.y, v.position.z, v.halfLength + 1, this._nearCols);
          for (const box of this._nearCols) {
            if (box.tag !== 'road' || box.surface !== 'asphalt' || box.maxY - box.minY > 0.5) continue;
            this._locPt.subVectors(this._feetStart, box.origin).applyQuaternion(box.invQuat);
            if (Math.abs(this._locPt.y - box.maxY) < 0.45) this._ignoreSet.add(box.id);
          }
          const hit = this.collision.sweepOrientedBody(v.position, this._delta, this._bodyHalf,
            v.mesh.quaternion, this._bodyRotation, this._ignoreSet, !!support.colliderId);
          v.position.copy(hit.position);
          if (hit.rotated) v.mesh.quaternion.copy(this._bodyRotation);
          v.forward.set(0, 0, 1).applyQuaternion(v.mesh.quaternion);
          getUpAt(v.position, v.up);
          if (hit.hitSolid) v.currentTrafficSpeed = 0;
          v.mesh.position.copy(v.position);
          this.syncCollider(v);
        }
        v.frameVelocityTangent.set((v.position.x - prevX) * invDt, (v.position.y - prevY) * invDt, (v.position.z - prevZ) * invDt);
        const wheelTravel = v.frameVelocityTangent.dot(v.forward) * dt;
        if (trafficModel) trafficModel(v.damageState, wheelTravel, blocked);
        else if (v.mesh.children[0].visible) this.wheelMotion.get(v)?.(wheelTravel);
      } else if (!v.asleep) {
        getUpAt(v.position, v.up);
        v.velocity.addScaledVector(v.up, -GAMEPLAY_CONFIG.physics.gravity * dt);
        if (v.velocity.lengthSq() > maxSpd * maxSpd) v.velocity.setLength(maxSpd);

        const projectileFrom = v.position.clone(), incomingVelocity = v.velocity.clone();
        this._delta.copy(v.velocity).multiplyScalar(dt);
        this._ignoreSet.clear();
        this._ignoreSet.add(v.colliderId);
        this._bodyHalf.set(v.halfWidth, v.halfHeight, v.halfLength);
        this._targetForward.copy(v.forward).applyAxisAngle(v.up, v.angVel.y * dt);
        getUpAt(this._aheadPos.copy(v.position).add(this._delta), this._upAfter);
        parallelTransportForward(v.up, this._upAfter, this._targetForward);
        this.bodyOrientation(this._upAfter, this._targetForward, this._bodyRotation);
        const hit = this.collision.sweepOrientedBody(v.position, this._delta, this._bodyHalf,
          v.mesh.quaternion, this._bodyRotation, this._ignoreSet);
        v.position.copy(hit.position);
        getUpAt(v.position, v.up);
        if (hit.rotated) v.mesh.quaternion.copy(this._bodyRotation);
        else v.angVel.y *= 0.25;
        v.forward.set(0, 0, 1).applyQuaternion(v.mesh.quaternion);

        if (v.wasThrown && v.throwAttackId) this.onProjectileSweep?.(projectileFrom, v.position, incomingVelocity, v.radius * 0.72, v.throwAttackId, v.mass, v.colliderId);
        const spd = v.velocity.length();
        if (hit.hitGround || hit.hitSolid) {
          if (spd > 9.5) {
            const impactAttackId = v.throwAttackId ?? `veh_${v.id}_${Math.floor(performance.now() / 160)}`;
            this._vDir.copy(v.velocity).normalize();
            this._impactPos.copy(v.position).addScaledVector(this._vDir, v.radius * 0.65);
            this.destructibles.applyImpactDamage({
              source: v.wasThrown ? 'player' : 'prop',
              pos: this._impactPos,
              dir: this._vDir,
              radius: v.radius + 2.4,
              force: spd * (0.85 + v.mass * 0.45),
              speed: spd,
              attackId: impactAttackId,
            });
            if (spd > 15) {
              this.applyDamage(v, spd * 0.85, impactAttackId);
              this.vfx.emitDustBurst(v.position, 10);
            }
            this.onImpactCallback?.(v.position, v.velocity, spd, v);
          }

          if (hit.hitGround) {
            const vRad = v.velocity.dot(v.up);
            this._tan.copy(v.velocity).addScaledVector(v.up, -vRad).multiplyScalar(Math.exp(-5.2 * dt));
            const bounceRad = Math.abs(vRad) > 3.2 ? -vRad * 0.24 : 0;
            v.velocity.copy(this._tan).addScaledVector(v.up, bounceRad);
            v.angVel.multiplyScalar(Math.exp(-6.5 * dt));
          }
          if (hit.hitSolid) {
            if (hit.hitTag === 'npc' && hit.hitColliderId) this.onNpcHit?.(hit.hitColliderId,v.velocity);
            if (hit.hitTag === 'vehicle' && hit.hitColliderId) {
              const other = this.vehicles.find((o) => o.colliderId === hit.hitColliderId);
              if (other && spd > 4) {
                this._push.copy(v.velocity).multiplyScalar(0.55);
                this.applyDamage(other, spd * 0.7, `v2v_${v.id}_${Math.floor(performance.now() / 150)}`, this._push);
              }
            }
            const into = v.velocity.dot(hit.normal);
            if (into < 0) v.velocity.addScaledVector(hit.normal, -into * 1.34);
          }
        }

        const elev = getPlanetElevation(v.up);
        if (elev < SEA_LEVEL && v.position.length() < PLANET_RADIUS + SEA_LEVEL + v.halfHeight + 0.3) {
          v.velocity.multiplyScalar(Math.exp(-4 * dt));
        }

        v.mesh.position.copy(v.position);
        this.syncCollider(v);
        v.frameVelocityTangent.set((v.position.x - prevX) * invDt, (v.position.y - prevY) * invDt, (v.position.z - prevZ) * invDt);

        if (hit.hitGround && v.velocity.lengthSq() < 0.08 && v.angVel.lengthSq() < 0.05) {
          v.velocity.set(0, 0, 0);
          v.angVel.set(0, 0, 0);
          v.wasThrown = false;
          v.throwAttackId = undefined;
          v.asleep = true;
          v.frameVelocityTangent.set(0, 0, 0);
        }
      } else {
        v.frameVelocityTangent.set(0, 0, 0);
      }
    }
  }
}
