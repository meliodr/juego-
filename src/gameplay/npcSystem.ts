import { PedestrianShadows } from '../character/pedestrianShadows';
import { buildPedestrian, disposePedestrian, posePedestrian, type PedestrianFigure } from '../character/pedestrianFigure';
import * as THREE from 'three';
import {
  CityId,
  NpcRole,
  NpcRoutineState,
  NpcSavedState,
  OBBCollider,
  RegionId,
} from '../types';
import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { CollisionWorld } from '../world/collision';
import {
  PLANET_RADIUS,
  SEA_LEVEL,
  TangentFrame,
  UP_Y,
  getPlanetElevation,
  getUpAt,
  getLocalSolarHours,
  parallelTransportForward,
  placeOnSphere,
} from '../world/planet';
import { DestructibleSystem } from '../world/destructibles';
import { VehicleSystem, UnifiedVehicle } from './vehicles';

export type NavNodeKind =
  | 'home'
  | 'work'
  | 'shop'
  | 'park'
  | 'bus_stop'
  | 'emergency_base'
  | 'sidewalk'
  | 'crosswalk'
  | 'parking';

export interface NavNode {
  id: string;
  cityId: CityId;
  regionId: RegionId;
  kind: NavNodeKind;
  pos: THREE.Vector3;
  up: THREE.Vector3;
  neighbors: string[];
  roadNodeId?: string;
}

export interface ActivitySpot {
  nodeId: string;
  cityId: CityId;
  kind: 'conversar' | 'esperar' | 'comercio' | 'carga' | 'trabajo' | 'emergencia';
  capacity: number;
  occupants: string[];
  slotOffsets: Array<[number, number]>;
}

export interface NpcAgent {
  id: string;
  name: string;
  label: string;
  cityId: CityId;
  regionId: RegionId;
  role: NpcRole;
  mesh: THREE.Group;
  figure: PedestrianFigure;
  heroNoticed: boolean;
  position: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  phase: number;

  homeNodeId: string;
  workNodeId: string;
  errandNodeIds: string[];
  parkNodeId: string;
  scheduleOffsetH: number;
  transportMode: 'pie' | 'vehiculo';
  assignedVehicleId: string | null;

  state: NpcRoutineState;
  currentNodeId: string;
  targetNodeId: string;
  goalNodeId: string;
  routePath: string[];
  blockedEdges: Set<string>;
  waitTimer: number;
  blockedTimer: number;
  activityTimer: number;
  rerouteCount: number;
  lastRerouteReason: string | null;
  homeDamaged: boolean;
  workDamaged: boolean;
  calmTimer: number;
  curiousTimer: number;
  incidentPosition?: THREE.Vector3;
  simTier: 'detailed' | 'simplified';
  activityId: string | null; // for rescue mission spawns
  lastGoalTag: string;
}

export class NpcSystem {
  public readonly agents: NpcAgent[] = [];
  public readonly navNodes = new Map<string, NavNode>();
  public readonly activitySpots = new Map<string, ActivitySpot>();
  public readonly pedestrianPositionsBuf: THREE.Vector3[] = [];

  private readonly bodies = new Map<string, { velocity: THREE.Vector3; stagger: number; pitch: number; roll: number }>();
  private readonly group = new THREE.Group();
  private readonly shadows = new PedestrianShadows();
  private readonly collision: CollisionWorld;
  private readonly vehicles: VehicleSystem;
  private readonly destructibles: DestructibleSystem;
  private distantAccum = 0;
  private readonly brokenPositions: THREE.Vector3[] = [];
  private readonly collapsedCenters: THREE.Vector3[] = [];

  // Scratch temporaries
  private readonly _up = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _desiredRotation = new THREE.Quaternion();
  private readonly _dir = new THREE.Vector3();
  private readonly _probe = new THREE.Vector3();
  private readonly _locPt = new THREE.Vector3();
  private readonly _nearCols: OBBCollider[] = [];
  private readonly _selfIgnore=new Set<string>();

  constructor(
    scene: THREE.Scene,
    collision: CollisionWorld,
    vehicles: VehicleSystem,
    destructibles: DestructibleSystem
  ) {
    this.group.add(this.shadows.mesh);
    this.collision = collision;
    this.vehicles = vehicles;
    this.destructibles = destructibles;

    this.vehicles.onDriverEvacuate = (veh, npcId) => {
      const npc = this.agents.find((a) => a.id === npcId);
      if (!npc) return;
      this._right.crossVectors(veh.up, veh.forward).normalize();
      npc.position.copy(veh.position).addScaledVector(this._right, 2.4);
      getUpAt(npc.position, npc.up);
      const r = PLANET_RADIUS + Math.max(SEA_LEVEL, getPlanetElevation(npc.up));
      npc.position.copy(npc.up).multiplyScalar(r);
      npc.transportMode = 'pie';
      npc.assignedVehicleId = null;
      npc.state = 'apartandose';
      npc.calmTimer = 5.0;
      npc.rerouteCount++;
      npc.lastRerouteReason = 'vehiculo_intervenido';
    };

    scene.add(this.group);
  }

  public addNavNodeOnFrame(
    frame: TangentFrame,
    regionId: RegionId,
    cityId: CityId,
    id: string,
    kind: NavNodeKind,
    lx: number,
    lyOffset: number,
    lz: number,
    roadNodeId?: string
  ): NavNode {
    const pos = new THREE.Vector3();
    placeOnSphere(frame, lx, lyOffset, lz, pos);
    const up = getUpAt(pos);
    const node: NavNode = { id, cityId, regionId, kind, pos, up, neighbors: [], roadNodeId };
    this.navNodes.set(id, node);
    return node;
  }

  public connectNav(aId: string, bId: string, bidirectional = true): void {
    const a = this.navNodes.get(aId);
    const b = this.navNodes.get(bId);
    if (!a || !b) return;
    if (!a.neighbors.includes(bId)) a.neighbors.push(bId);
    if (bidirectional && !b.neighbors.includes(aId)) b.neighbors.push(aId);
  }

  public addActivitySpot(
    nodeId: string,
    cityId: CityId,
    kind: ActivitySpot['kind'],
    capacity = 3
  ): void {
    this.activitySpots.set(nodeId, {
      nodeId,
      cityId,
      kind,
      capacity,
      occupants: [],
      slotOffsets: [
        [0.85, 0],
        [-0.85, 0],
        [0, 0.85],
        [0, -0.85],
      ],
    });
  }

  private orientMesh(mesh: THREE.Object3D, up: THREE.Vector3, forward: THREE.Vector3, turnStep = Math.PI): void {
    this._fwd.copy(forward).addScaledVector(up, -forward.dot(up));
    if (this._fwd.lengthSq() < 1e-5) {
      this._fwd.set(Math.abs(up.y) < 0.9 ? 0 : 1, Math.abs(up.y) < 0.9 ? 1 : 0, 0).cross(up);
    }
    this._fwd.normalize();
    this._right.crossVectors(up, this._fwd).normalize();
    this._fwd.crossVectors(this._right, up).normalize();
    this._mat4.makeBasis(this._right, up, this._fwd);
    mesh.quaternion.rotateTowards(this._desiredRotation.setFromRotationMatrix(this._mat4), turnStep);
  }

  public spawnPersistentNpc(opts: {
    id: string;
    name: string;
    cityId: CityId;
    regionId: RegionId;
    role: NpcRole;
    homeNodeId: string;
    workNodeId: string;
    errandNodeIds: string[];
    parkNodeId: string;
    scheduleOffsetH?: number;
    transportMode?: 'pie' | 'vehiculo';
    assignedVehicleId?: string | null;
    shirtHex: number;
  }): NpcAgent | null {
    const home = this.navNodes.get(opts.homeNodeId);
    if (!home) return null;
    const figure = buildPedestrian(opts.id, opts.shirtHex);
    const grp = figure.root;
    const up = home.up.clone();
    const forward = new THREE.Vector3(0, 1, 0);
    parallelTransportForward(UP_Y, up, forward);
    const spawnPos=this.getSlotWorldPos(home,opts.id);
    grp.position.copy(spawnPos);
    this.orientMesh(grp, up, forward);
    this.group.add(grp);

    const agent: NpcAgent = {
      id: opts.id,
      name: opts.name,
      label: `${opts.name} (${opts.role})`,
      cityId: opts.cityId,
      regionId: opts.regionId,
      role: opts.role,
      mesh: grp,
      figure,
      heroNoticed: false,
      position: spawnPos.clone(),
      up,
      forward,
      phase: Math.random() * Math.PI * 2,
      homeNodeId: opts.homeNodeId,
      workNodeId: opts.workNodeId,
      errandNodeIds: opts.errandNodeIds,
      parkNodeId: opts.parkNodeId,
      scheduleOffsetH: opts.scheduleOffsetH ?? 0,
      transportMode: opts.transportMode ?? 'pie',
      assignedVehicleId: opts.assignedVehicleId ?? null,
      state: 'en_casa',
      currentNodeId: opts.homeNodeId,
      targetNodeId: opts.homeNodeId,
      goalNodeId: opts.homeNodeId,
      routePath: [],
      blockedEdges: new Set(),
      waitTimer: 0,
      blockedTimer: 0,
      activityTimer: 0,
      rerouteCount: 0,
      lastRerouteReason: null,
      homeDamaged: false,
      workDamaged: false,
      calmTimer: 0,
      curiousTimer: 0,
      simTier: 'simplified',
      activityId: null,
      lastGoalTag: 'home',
    };
    this.agents.push(agent);
    return agent;
  }

  /** Legacy-compatible spawn for rescue mission objectives */
  public spawnRescueCivilian(opts: {
    id: string;
    label: string;
    cityId: CityId;
    regionId?: RegionId;
    pos: THREE.Vector3;
    shirtHex: number;
    state?: NpcRoutineState;
    activityId?: string | null;
  }): NpcAgent {
    const figure = buildPedestrian(opts.id, opts.shirtHex);
    const grp = figure.root;
    const up = getUpAt(opts.pos);
    const forward = new THREE.Vector3(0, 1, 0);
    parallelTransportForward(UP_Y, up, forward);
    grp.position.copy(opts.pos);
    this.orientMesh(grp, up, forward);
    this.group.add(grp);

    const agent: NpcAgent = {
      id: opts.id,
      name: opts.label,
      label: opts.label,
      cityId: opts.cityId,
      regionId: opts.regionId ?? (opts.cityId as RegionId),
      role: 'visitante',
      mesh: grp,
      figure,
      heroNoticed: false,
      position: opts.pos.clone(),
      up,
      forward,
      phase: Math.random() * Math.PI * 2,
      homeNodeId: '',
      workNodeId: '',
      errandNodeIds: [],
      parkNodeId: '',
      scheduleOffsetH: 0,
      transportMode: 'pie',
      assignedVehicleId: null,
      state: opts.state ?? 'need_help',
      currentNodeId: '',
      targetNodeId: '',
      goalNodeId: '',
      routePath: [],
      blockedEdges: new Set(),
      waitTimer: 0,
      blockedTimer: 0,
      activityTimer: 0,
      rerouteCount: 0,
      lastRerouteReason: null,
      homeDamaged: false,
      workDamaged: false,
      calmTimer: 0,
      curiousTimer: 0,
      simTier: 'detailed',
      activityId: opts.activityId ?? null,
      lastGoalTag: 'rescue',
    };
    this.agents.push(agent);
    return agent;
  }

  public removeByActivity(activityId: string): void {
    for (let i = this.agents.length - 1; i >= 0; i--) {
      if (this.agents[i].activityId === activityId) {
        this.collision.removeBoxById(`npc_${this.agents[i].id}`);
        this.bodies.delete(this.agents[i].id);
        disposePedestrian(this.agents[i].figure);
        this.group.remove(this.agents[i].mesh);
        this.agents.splice(i, 1);
      }
    }
  }

  private findNavPath(startId: string, goalId: string, blockedEdges: Set<string>): string[] {
    if (!startId || !goalId || startId === goalId) return [];
    const queue: string[] = [startId];
    const cameFrom = new Map<string, string | null>([[startId, null]]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const node = this.navNodes.get(cur);
      if (!node) continue;
      for (const nxt of node.neighbors) {
        if (blockedEdges.has(`${cur}->${nxt}`) || blockedEdges.has(`${nxt}->${cur}`)) continue;
        if (cameFrom.has(nxt)) continue;
        cameFrom.set(nxt, cur);
        if (nxt === goalId) {
          const path: string[] = [];
          let step: string | null = nxt;
          while (step) {
            if (step !== startId) path.push(step);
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

  private getScheduledGoalForAgent(agent: NpcAgent, worldHours: number): { tag: string; nodeId: string } {
    const h = (worldHours + agent.scheduleOffsetH + 24) % 24;
    if (agent.role === 'emergencias') {
      return { tag: 'emergency_shift', nodeId: agent.workNodeId };
    }
    if (h >= 7.0 && h < 12.5) {
      const tgt = agent.workDamaged ? agent.parkNodeId : agent.workNodeId;
      return { tag: 'work', nodeId: tgt };
    }
    if (h >= 12.5 && h < 16.0) {
      const errand = agent.errandNodeIds[Math.floor(h) % Math.max(1, agent.errandNodeIds.length)] ?? agent.parkNodeId;
      return { tag: 'errand', nodeId: errand };
    }
    if (h >= 16.0 && h < 20.5) {
      if (agent.role === 'comerciante' && h < 18.5 && !agent.workDamaged) {
        return { tag: 'work_late', nodeId: agent.workNodeId };
      }
      return { tag: 'park', nodeId: agent.parkNodeId };
    }
    return { tag: 'home', nodeId: agent.homeDamaged ? agent.parkNodeId : agent.homeNodeId };
  }

  private assignGoalToAgent(agent: NpcAgent, goalTag: string, nodeId: string): void {
    if (!nodeId) return;

    // Release previous spot occupancy
    if (agent.currentNodeId) {
      const prevSpot = this.activitySpots.get(agent.currentNodeId);
      if (prevSpot) prevSpot.occupants = prevSpot.occupants.filter((id) => id !== agent.id);
    }

    agent.lastGoalTag = goalTag;
    agent.goalNodeId = nodeId;
    agent.blockedEdges.clear();

    if (agent.transportMode === 'vehiculo' && agent.assignedVehicleId &&
      (agent.cityId !== 'central' || this.vehicles.isParkingNode(this.navNodes.get(nodeId)?.roadNodeId))) {
      const veh = this.vehicles.vehicles.find((v) => v.id === agent.assignedVehicleId);
      if (veh && (veh.mode === 'stopped' || veh.mode === 'physics') && veh.damageState !== 'disabled') {
        if (agent.position.distanceTo(veh.position) < 42) {
          agent.state = 'yendo_al_carro';
          return;
        }
      }
    }

    const path = this.findNavPath(agent.currentNodeId, nodeId, agent.blockedEdges);
    agent.routePath = path;
    agent.targetNodeId = path[0] ?? nodeId;
    agent.state = goalTag === 'home' ? 'regresando' : 'caminando';
  }

  private checkPointNearDestroyed(pos: THREE.Vector3): boolean {
    for (const point of this.brokenPositions) if (point.distanceToSquared(pos) < 36) return true;
    for (const point of this.collapsedCenters) if (point.distanceToSquared(pos) < 81) return true;
    return false;
  }

  /** Localized threat reaction (<= radius meters, NEVER planet-wide!) */
  public notifyThreat(threatPos: THREE.Vector3, radius = 30): void {
    const rSq = radius * radius;
    for (const a of this.agents) {
      if (a.activityId || a.state === 'need_help' || a.state === 'carried' || a.state === 'rescued' || a.state === 'conduciendo') continue;
      if (a.position.distanceToSquared(threatPos) > rSq) continue;

      if (a.role === 'emergencias') {
        (a.incidentPosition ??= new THREE.Vector3()).copy(threatPos);
        a.state = 'despejando_incidente';
        a.calmTimer = 10.0;
        const safeRoad = this.navNodes.get(a.workNodeId);
        if (safeRoad) a.targetNodeId = safeRoad.id;
      } else {
        a.state = 'refugiado';
        a.calmTimer = 9.5;
        const away = this._dir.subVectors(a.position, threatPos);
        away.addScaledVector(a.up, -away.dot(a.up));
        if (away.lengthSq() > 0.01) a.forward.copy(away.normalize());
        if (a.parkNodeId) a.goalNodeId = a.parkNodeId;
      }
    }
  }

  private probeObstacleAhead(a: NpcAgent, moveDir: THREE.Vector3): boolean {
    this._probe.copy(a.position).addScaledVector(moveDir, 1.55);
    this.collision.queryNearInto3D(this._probe.x, this._probe.y, this._probe.z, 1.8, this._nearCols);
    for (let i = 0; i < this._nearCols.length; i++) {
      const c = this._nearCols[i];
      if (!c.isSolid || c.tag === 'road' || c.tag === 'npc') continue;
      if (a.assignedVehicleId && c.id === `col_${a.assignedVehicleId}` && a.state === 'yendo_al_carro') continue;
      this._locPt.subVectors(this._probe, c.origin).applyQuaternion(c.invQuat);
      if (
        this._locPt.x > c.minX - 0.35 &&
        this._locPt.x < c.maxX + 0.35 &&
        this._locPt.y > c.minY - 0.5 &&
        this._locPt.y < c.maxY &&
        this._locPt.z > c.minZ - 0.35 &&
        this._locPt.z < c.maxZ + 0.35
      ) {
        return true;
      }
    }
    return false;
  }

  private getSlotWorldPos(node: NavNode, agentId: string): THREE.Vector3 {
    const spot = this.activitySpots.get(node.id);
    let idx=spot?.occupants.indexOf(agentId)??-1;
    if(spot && idx<0 && spot.occupants.length<spot.capacity){spot.occupants.push(agentId);idx=spot.occupants.length-1;}
    let ox:number,oz:number;
    if(spot&&idx>=0){[ox,oz]=spot.slotOffsets[idx%spot.slotOffsets.length];}
    else {
      const residents=this.agents.filter(a=>a.homeNodeId===node.id||a.workNodeId===node.id||a.parkNodeId===node.id||a.errandNodeIds.includes(node.id));
      const found=residents.findIndex(a=>a.id===agentId),stable=found<0?residents.length:found;
      const radius=(spot?2.3:1.15)+Math.floor(stable/8)*1.05,angle=stable%8*Math.PI/4;
      ox=Math.cos(angle)*radius;oz=Math.sin(angle)*radius;
    }
    this._right.crossVectors(node.up, new THREE.Vector3(0, 1, 0));
    if (this._right.lengthSq() < 0.01) this._right.set(1, 0, 0);
    this._right.normalize();
    this._fwd.crossVectors(this._right, node.up).normalize();
    return node.pos.clone().addScaledVector(this._right, ox).addScaledVector(this._fwd, oz);
  }

  public update(
    dt: number,
    elapsed: number,
    worldHours: number,
    playerPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    loadedRegions: Set<RegionId>,
    activeThreatPositions: THREE.Vector3[]
  ): void {
    const detailedSq = GAMEPLAY_CONFIG.planet.detailedNpcRadiusM ** 2;
    this.distantAccum += dt;
    const stepDistantNow = this.distantAccum >= 1.0;
    if (stepDistantNow) {
      this.distantAccum = 0;
      // Checking a resident's destination is a scheduling decision. Scan the damaged
      // world once per simulated second, shared by everyone with a loaded itinerary.
      this.brokenPositions.length = 0;
      this.collapsedCenters.length = 0;
      for (const it of this.destructibles.items.values()) if (it.broken) this.brokenPositions.push(it.position);
      for (const b of this.destructibles.buildings.values()) if (b.collapsed) this.collapsedCenters.push(b.center);
    }

    this.pedestrianPositionsBuf.length = 0;
    const heroSpeed = playerVel.length();

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      this.collision.removeBoxById(`npc_${a.id}`);
      if ((this.bodies.get(a.id)?.stagger ?? 0) > 0 && loadedRegions.has(a.regionId) && a.state !== 'carried' && a.state !== 'rescued' && a.state !== 'conduciendo') {
        a.mesh.visible = true;
        a.mesh.position.copy(a.position);
        continue;
      }

      if (a.state === 'carried' || a.state === 'rescued') {
        a.mesh.visible = a.state === 'carried';
        continue;
      }

      if (a.state === 'need_help') {
        a.mesh.visible = loadedRegions.has(a.regionId);
        if (!a.mesh.visible) continue;
        posePedestrian(a.figure, elapsed * 7 + a.phase, 0, false, true);
        getUpAt(a.position, a.up);
        this._dir.subVectors(playerPos, a.position).addScaledVector(a.up, -this._dir.dot(a.up));
        if (this._dir.lengthSq() > 0.01) a.forward.copy(this._dir.normalize());
        this.orientMesh(a.mesh, a.up, a.forward);
        a.mesh.position.copy(a.position);
        continue;
      }

      // 1. Evaluate damage to home/work only when region loaded
      const regionLoaded = loadedRegions.has(a.regionId);
      if (regionLoaded && stepDistantNow) {
        if (!a.homeDamaged && a.homeNodeId) {
          const hn = this.navNodes.get(a.homeNodeId);
          if (hn && this.checkPointNearDestroyed(hn.pos)) a.homeDamaged = true;
        }
        if (!a.workDamaged && a.workNodeId) {
          const wn = this.navNodes.get(a.workNodeId);
          if (wn && this.checkPointNearDestroyed(wn.pos)) a.workDamaged = true;
        }
      }

      // 2. Schedule transition check
      if (a.state !== 'refugiado' && a.state !== 'despejando_incidente' && a.state !== 'conduciendo' && a.calmTimer <= 0) {
        const sched = this.getScheduledGoalForAgent(a, getLocalSolarHours(worldHours,a.position));
        if (sched.tag !== a.lastGoalTag && sched.nodeId) {
          this.assignGoalToAgent(a, sched.tag, sched.nodeId);
        }
      }

      // If currently driving inside a vehicle, follow vehicle silently
      if (a.state === 'conduciendo') {
        a.mesh.visible = false;
        const veh = this.vehicles.vehicles.find((v) => v.id === a.assignedVehicleId);
        if (veh) a.position.copy(veh.position);
        continue;
      }

      const dSq = a.position.distanceToSquared(playerPos);
      if (dSq > 13 * 13) a.heroNoticed = false;
      const wantDetailed = regionLoaded && dSq < detailedSq;

      if (!wantDetailed) {
        if (a.simTier === 'detailed') {
          a.simTier = 'simplified';
        }
        a.mesh.visible = false;
        if (!stepDistantNow) continue;

        // Lightweight analytical schedule progress for distant NPCs (1 Hz)
        if (a.state === 'refugiado' || a.state === 'apartandose' || a.state === 'despejando_incidente') {
          a.calmTimer = Math.max(0, a.calmTimer - 1.0);
          if (a.calmTimer <= 0) a.state = 'caminando';
        } else if ((a.state === 'caminando' || a.state === 'regresando' || a.state === 'yendo_al_carro') && a.targetNodeId) {
          const tgt = this.navNodes.get(a.targetNodeId);
          if (tgt) {
            const dist = a.position.distanceTo(tgt.pos);
            if (dist < 2.2) {
              a.currentNodeId = tgt.id;
              if (a.routePath.length > 0) {
                a.targetNodeId = a.routePath.shift()!;
              } else {
                a.state = a.lastGoalTag === 'home' ? 'en_casa' : a.lastGoalTag === 'errand' ? 'parada_opcional' : 'en_actividad';
              }
            } else {
              this._dir.subVectors(tgt.pos, a.position).multiplyScalar(1 / dist);
              a.position.addScaledVector(this._dir, Math.min(dist, 1.8));
            }
          }
        }
        continue;
      }

      // Entering detailed tier from far away: never pop visibly `< 24 m` right on player
      if (a.simTier === 'simplified') {
        a.simTier = 'detailed';
        if (dSq > 24 * 24) {
          getUpAt(a.position, a.up);
          const sup = this.collision.getSupportBelow(a.position, a.up, 0.25, 1.5);
          a.position.copy(a.up).multiplyScalar(sup.radius);
        }
      }

      a.mesh.visible = true;
      this.pedestrianPositionsBuf.push(a.position);

      // Local combat threats nearby (< 28m) trigger brief refuge
      if (a.state !== 'refugiado' && a.state !== 'despejando_incidente') {
        for (let ti = 0; ti < activeThreatPositions.length; ti++) {
          const tp = activeThreatPositions[ti];
          if (a.position.distanceToSquared(tp) < 28 * 28) {
            this.notifyThreat(tp, 29);
            break;
          }
        }
      }

      // Hero proximity nuance
      if (a.state === 'caminando' || a.state === 'en_actividad' || a.state === 'parada_opcional') {
        if (dSq < 13 * 13 && heroSpeed > 15) {
          a.state = 'apartandose';
          a.calmTimer = 2.5;
          this._dir.subVectors(a.position, playerPos).addScaledVector(a.up, -this._dir.dot(a.up));
          if (this._dir.lengthSq() > 0.01) a.forward.copy(this._dir.normalize());
        } else if (dSq < 6 * 6 && heroSpeed < 5 && !a.heroNoticed && a.curiousTimer <= 0) {
          a.heroNoticed = true;
          a.state = 'curioso';
          a.curiousTimer = 1.6;
        }
      }

      if (a.calmTimer > 0) {
        a.calmTimer -= dt;
        if (a.calmTimer <= 0 && (a.state === 'refugiado' || a.state === 'apartandose' || a.state === 'despejando_incidente')) {
          const sched = this.getScheduledGoalForAgent(a, getLocalSolarHours(worldHours,a.position));
          this.assignGoalToAgent(a, sched.tag, sched.nodeId);
        }
      }
      if (a.curiousTimer > 0) {
        a.curiousTimer -= dt;
        if (a.curiousTimer <= 0 && a.state === 'curioso') {
          const sched = this.getScheduledGoalForAgent(a, getLocalSolarHours(worldHours,a.position));
          this.assignGoalToAgent(a, sched.tag, sched.nodeId);
        }
      }

      let moveSpeed = 0;
      getUpAt(a.position, a.up);

      if (a.state === 'curioso') {
        this._dir.subVectors(playerPos, a.position).addScaledVector(a.up, -this._dir.dot(a.up));
        if (this._dir.lengthSq() > 0.01) a.forward.copy(this._dir.normalize());
      } else if (a.state === 'refugiado' || a.state === 'apartandose') {
        moveSpeed = a.state === 'refugiado' ? 4.8 : 3.2;
      } else if (a.state === 'despejando_incidente') {
        const incident = a.incidentPosition;
        if (incident && a.position.distanceToSquared(incident) > 8.5 ** 2) {
          this._dir.subVectors(incident, a.position).addScaledVector(a.up, -this._dir.dot(a.up));
          if (this._dir.lengthSq() > 0.01) a.forward.copy(this._dir.normalize());
          moveSpeed = 3.8;
        }
      } else if (a.state === 'yendo_al_carro' && a.assignedVehicleId) {
        const veh = this.vehicles.vehicles.find((v) => v.id === a.assignedVehicleId);
        if (!veh || veh.mode === 'held' || veh.damageState === 'disabled') {
          a.routePath = this.findNavPath(a.currentNodeId, a.goalNodeId, a.blockedEdges);
          a.targetNodeId = a.routePath[0] ?? a.goalNodeId;
          a.state = a.lastGoalTag === 'home' ? 'regresando' : 'caminando';
        } else {
          const d = a.position.distanceTo(veh.position);
          if (d < 5.2) {
            const goalNode = this.navNodes.get(a.goalNodeId);
            const destRoadId = goalNode?.roadNodeId;
            if (destRoadId && this.vehicles.assignDriver(veh.id, a.id, destRoadId, (arrivedV: UnifiedVehicle) => {
              this._right.crossVectors(arrivedV.up, arrivedV.forward).normalize();
              a.position.copy(arrivedV.position).addScaledVector(this._right, 2.2);
              getUpAt(a.position, a.up);
              const sup = this.collision.getSupportBelow(a.position, a.up, 0.25, 1.5);
              a.position.copy(a.up).multiplyScalar(sup.radius);
              // Find closest navNode near parked car and walk to final destination
              let nearId = a.goalNodeId;
              let bestD = Infinity;
              for (const nn of this.navNodes.values()) {
                if (nn.cityId !== a.cityId) continue;
                const nd = nn.pos.distanceToSquared(a.position);
                if (nd < bestD) { bestD = nd; nearId = nn.id; }
              }
              a.currentNodeId = nearId;
              a.routePath = this.findNavPath(nearId, a.goalNodeId, a.blockedEdges);
              a.targetNodeId = a.routePath.shift() ?? a.goalNodeId;
              a.state = a.lastGoalTag === 'home' ? 'regresando' : 'caminando';
            })) {
              a.state = 'conduciendo';
              a.mesh.visible = false;
              continue;
            } else {
              a.routePath = this.findNavPath(a.currentNodeId, a.goalNodeId, a.blockedEdges);
              a.targetNodeId = a.routePath[0] ?? a.goalNodeId;
              a.state = a.lastGoalTag === 'home' ? 'regresando' : 'caminando';
            }
          } else {
            this._dir.subVectors(veh.position, a.position).addScaledVector(a.up, -this._dir.dot(a.up));
            if (this._dir.lengthSq() > 0.01) a.forward.copy(this._dir.normalize());
            moveSpeed = 3.4;
          }
        }
      } else if (a.state === 'esperando_paso') {
        a.blockedTimer += dt;
        const blocked = this.probeObstacleAhead(a, a.forward);
        if (!blocked) {
          a.blockedTimer = 0;
          a.state = a.lastGoalTag === 'home' ? 'regresando' : 'caminando';
        } else if (a.blockedTimer >= 0.95) {
          // Mark blocked edge and compute alternative BFS path!
          a.blockedEdges.add(`${a.currentNodeId}->${a.targetNodeId}`);
          const altPath = this.findNavPath(a.currentNodeId, a.goalNodeId, a.blockedEdges);
          a.rerouteCount++;
          if (altPath.length > 0) {
            a.routePath = altPath;
            a.targetNodeId = altPath[0];
            a.lastRerouteReason = 'ruta_alternativa_por_obstaculo';
            a.state = a.lastGoalTag === 'home' ? 'regresando' : 'caminando';
          } else {
            // Destination unreachable -> pick safe open alternative
            a.blockedEdges.clear();
            const safeFallback = a.parkNodeId || a.homeNodeId;
            if (safeFallback && safeFallback !== a.goalNodeId) {
              a.goalNodeId = safeFallback;
              a.routePath = this.findNavPath(a.currentNodeId, safeFallback, a.blockedEdges);
              a.targetNodeId = a.routePath[0] ?? safeFallback;
            }
            a.lastRerouteReason = 'destino_seguro_alternativo';
            a.state = 'recalculando';
          }
          a.blockedTimer = 0;
        }
      } else if (a.state === 'recalculando') {
        a.waitTimer += dt;
        if (a.waitTimer > 0.35) {
          a.waitTimer = 0;
          a.state = a.lastGoalTag === 'home' ? 'regresando' : 'caminando';
        }
      } else if (a.state === 'caminando' || a.state === 'regresando') {
        const tgt = this.navNodes.get(a.targetNodeId);
        if (tgt) {
          const slotPos = a.routePath.length === 0 && tgt.id === a.goalNodeId ? this.getSlotWorldPos(tgt, a.id) : tgt.pos;
          this._dir.subVectors(slotPos, a.position).addScaledVector(a.up, -this._dir.dot(a.up));
          const dist = this._dir.length();
          if (dist < 0.85) {
            a.currentNodeId = tgt.id;
            if (a.routePath.length > 0) {
              a.targetNodeId = a.routePath.shift()!;
            } else {
              a.state =
                a.lastGoalTag === 'home'
                  ? 'en_casa'
                  : a.lastGoalTag === 'errand'
                    ? 'parada_opcional'
                    : 'en_actividad';
            }
          } else {
            a.forward.copy(this._dir).multiplyScalar(1 / dist);
            if (this.probeObstacleAhead(a, a.forward)) {
              a.state = 'esperando_paso';
              a.blockedTimer = 0;
            } else {
              moveSpeed = 1.85;
            }
          }
        }
      } else if (a.state === 'en_actividad' || a.state === 'parada_opcional') {
        // Gentle conversation / working idle sway inside capacity-controlled slot
        a.activityTimer += dt;
      }

      let walkDistance = 0;
      if (moveSpeed > 0.05) {
        const oldUp = a.up.clone();
        this._selfIgnore.clear();this._selfIgnore.add(`npc_${a.id}`);
        const hit = this.collision.sweepMove(a.position, a.forward.clone().multiplyScalar(moveSpeed * dt), 0.3, 1.68,this._selfIgnore);
        walkDistance = Math.min(moveSpeed * dt, a.position.distanceTo(hit.position));
        a.position.copy(hit.position);
        parallelTransportForward(oldUp, getUpAt(a.position), a.forward);
        getUpAt(a.position, a.up);
        const sup = this.collision.getSupportBelow(a.position, a.up, 0.25, 0.6);
        a.position.copy(a.up).multiplyScalar(sup.radius);
      }

      parallelTransportForward(a.up, a.up, a.forward);
      a.phase += walkDistance * (moveSpeed > 3.5 ? 3.5 : 4.4);
      posePedestrian(a.figure, a.phase + (walkDistance === 0 ? elapsed * .7 : 0),
        dt > 0 ? walkDistance / dt : 0, a.state === 'curioso', false, dSq < (a.figure.dressed && a.figure.dressed.model.geometry === a.figure.dressed.closeGeometry ? 47 : 42) ** 2);

      a.mesh.position.copy(a.position);
      this.orientMesh(a.mesh, a.up, a.forward, dt * (moveSpeed > 3 ? 7.5 : 5.0));
    }
  }

  public hitCollider(id: string, velocity: THREE.Vector3): void {
    const a = this.agents.find(n=>`npc_${n.id}`===id);
    if (!a) return;
    this.applyImpulseAt(a.position.clone().addScaledVector(a.up,0.8),velocity.clone().multiplyScalar(0.65).addScaledVector(a.up,3),0.7);
  }

  public applyImpulseAt(center: THREE.Vector3, impulse: THREE.Vector3, radius: number): void {
    for (const a of this.agents) {
      if (!a.mesh.visible || a.state === 'carried' || a.state === 'rescued' || a.state === 'conduciendo') continue;
      if (a.position.clone().addScaledVector(a.up, 0.85).distanceTo(center) > radius + 0.4) continue;
      let body = this.bodies.get(a.id);
      if (!body) { body = {velocity:new THREE.Vector3(),stagger:0,pitch:0,roll:0}; this.bodies.set(a.id,body); }
      if (body.stagger > 0.65) continue;
      body.velocity.add(impulse).clampLength(0, 24);
      this._right.crossVectors(a.up,a.forward).normalize();
      body.pitch = THREE.MathUtils.clamp(impulse.dot(a.forward) * .065,-.75,.75);
      body.roll = THREE.MathUtils.clamp(-impulse.dot(this._right) * .065,-.75,.75);
      body.stagger = 1.15;
      a.calmTimer = Math.max(a.calmTimer, 4);
    }
  }

  public resolveHeroContacts(pos: THREE.Vector3, velocity: THREE.Vector3, up: THREE.Vector3, radius: number, height: number): void {
    for (const a of this.agents) {
      if (!a.mesh.visible || a.state === 'carried' || a.state === 'rescued' || a.state === 'conduciendo') continue;
      const diff = this._locPt.subVectors(pos,a.position), vertical = diff.dot(up);
      if (vertical > 1.7 || vertical < -height) continue;
      diff.addScaledVector(up, -vertical);
      const d = diff.length(), contact = radius + 0.35;
      if (d > contact + 0.15 || d < 0.001) continue;
      const away = diff.multiplyScalar(1 / d);
      const speed = Math.max(0, -velocity.dot(away));
      if (d < contact) pos.addScaledVector(away, contact - d);
      if (speed <= .45) continue;
      velocity.addScaledVector(away, speed * 0.18);
      this.applyImpulseAt(a.position.clone().addScaledVector(up,0.8), away.clone().multiplyScalar(-Math.max(1.2, speed * 0.65)).addScaledVector(up,speed > 8 ? 3 : 0), 0.7);
    }
  }

  public updatePhysics(dt: number, loaded: Set<RegionId>): void {
    this.shadows.mesh.count = 0;
    this.pedestrianPositionsBuf.length = 0;
    for (const a of this.agents) {
      const id = `npc_${a.id}`;
      this.collision.removeBoxById(id);
      if (!a.mesh.visible || !loaded.has(a.regionId) || a.state === 'carried' || a.state === 'rescued' || a.state === 'conduciendo') { this.bodies.delete(a.id); continue; }
      const body = this.bodies.get(a.id);
      if (body && body.stagger > 0) {
        body.velocity.addScaledVector(a.up,-13*dt);
        const hit = this.collision.sweepMove(a.position,body.velocity.clone().multiplyScalar(dt),0.3,1.68);
        a.position.copy(hit.position);
        getUpAt(a.position,a.up);
        if (hit.hitGround || hit.hitSolid) {
          const into = body.velocity.dot(hit.normal);
          if (into < 0) body.velocity.addScaledVector(hit.normal,-into);
          body.velocity.multiplyScalar(Math.exp(-8*dt));
        }
        body.velocity.multiplyScalar(Math.exp(-1.2*dt));
        const sup = this.collision.getSupportBelow(a.position,a.up,0.3,0.2);
        const airborne = a.position.length() > sup.radius + 0.15;
        body.stagger = Math.max(airborne ? 0.12 : 0,body.stagger-dt);
        a.mesh.position.copy(a.position);
        this.orientMesh(a.mesh,a.up,a.forward);
        const brace = THREE.MathUtils.smoothstep(body.stagger,0,.45)
          * (.55 + .45 * THREE.MathUtils.smoothstep(1.15-body.stagger,0,.12));
        a.mesh.rotateX(body.pitch * brace);
        a.mesh.rotateZ(body.roll * brace);
        posePedestrian(a.figure,a.phase,0,false,false,true,brace);
      }
      if (a.figure.dressed && a.figure.dressed.model.geometry === a.figure.dressed.closeGeometry && !(body && body.stagger > 0)) {
        const ground = this.collision.getSupportBelow(a.position, a.up, .12, .25);
        if (ground.surface !== 'water' && Math.abs(a.position.length() - ground.radius) < .26)
          this.shadows.add(ground.point, a.up, a.mesh.quaternion);
      }
      const quat = new THREE.Quaternion().setFromUnitVectors(UP_Y,a.up);
      this.collision.updateOBB(CollisionWorld.makeOrientedBox({id,center:a.position.clone().addScaledVector(a.up,0.83),quat,hx:0.29,hy:0.83,hz:0.29,surface:'concrete',isSolid:true,tag:'npc',regionId:a.regionId}));
      this.pedestrianPositionsBuf.push(a.position);
    }
    this.shadows.mesh.instanceMatrix.needsUpdate = true;
  }

  public clearPhysics(): void {
    for (const a of this.agents) this.collision.removeBoxById(`npc_${a.id}`);
    this.bodies.clear();
  }

  public getCounts(): { detailed: number; simplified: number; total: number; blockedEdges: number } {
    let detailed = 0;
    let simplified = 0;
    let blockedEdges = 0;
    for (const a of this.agents) {
      if (a.simTier === 'detailed') detailed++;
      else simplified++;
      blockedEdges += a.blockedEdges.size;
    }
    return { detailed, simplified, total: this.agents.length, blockedEdges };
  }

  public inspectNearestNpc(pos: THREE.Vector3) {
    let best: NpcAgent | null = null;
    let bestD = Infinity;
    for (const a of this.agents) {
      const d = a.position.distanceToSquared(pos);
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    if (!best) return null;
    return {
      id: best.id,
      name: best.name,
      role: best.role,
      state: best.state,
      targetNodeId: best.targetNodeId,
      transport: best.transportMode,
      reroutes: best.rerouteCount,
      lastReason: best.lastRerouteReason,
    };
  }

  public getNpcDebugInfo(id: string) {
    const a = this.agents.find((x) => x.id === id);
    if (!a) return null;
    return {
      id: a.id,
      name: a.name,
      cityId: a.cityId,
      role: a.role,
      state: a.state,
      currentNodeId: a.currentNodeId,
      targetNodeId: a.targetNodeId,
      goalNodeId: a.goalNodeId,
      transportMode: a.transportMode,
      assignedVehicleId: a.assignedVehicleId,
      rerouteCount: a.rerouteCount,
      lastRerouteReason: a.lastRerouteReason,
      blockedEdges: Array.from(a.blockedEdges),
      homeDamaged: a.homeDamaged,
      workDamaged: a.workDamaged,
      simTier: a.simTier,
      pos: a.position.toArray(),
    };
  }

  public getSerializableStates(): NpcSavedState[] {
    return this.agents
      .filter((a) => !a.activityId)
      .map((a) => ({
        id: a.id,
        cityId: a.cityId,
        state: a.state,
        targetNodeId: a.targetNodeId,
        homeDamaged: a.homeDamaged,
        workDamaged: a.workDamaged,
        rerouteCount: a.rerouteCount,
      }));
  }

  public applySavedStates(saved: NpcSavedState[]): void {
    for (const st of saved) {
      const a = this.agents.find((x) => x.id === st.id);
      if (!a) continue;
      a.homeDamaged = st.homeDamaged;
      a.workDamaged = st.workDamaged;
      a.rerouteCount = st.rerouteCount;
      a.state = st.state === 'conduciendo' ? 'caminando' : st.state;
      const wasReactingToIncident = a.state === 'despejando_incidente' || a.state === 'refugiado';
      if (wasReactingToIncident) {
        a.state = 'caminando';
        a.calmTimer = 0;
        a.incidentPosition = undefined;
        a.lastGoalTag = '';
      }
      if (st.targetNodeId && this.navNodes.has(st.targetNodeId)) {
        a.targetNodeId = st.targetNodeId;
        if (wasReactingToIncident) a.currentNodeId = st.targetNodeId;
        const n = this.navNodes.get(st.targetNodeId)!;
        a.position.copy(n.pos);
        a.up.copy(n.up);
        a.mesh.position.copy(a.position);
      }
    }
  }
}
