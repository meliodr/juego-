import * as THREE from 'three';
import { WallMaterialKey } from './config/gameplayConfig';

export type HeroId = 'H01' | 'H02';

export type CityId =
  | 'central'
  | 'forja_sur'
  | 'cumbre_alta'
  | 'puerto_delta'
  | 'vertice_norte'
  | 'bazar_alba'
  | 'estacion_meridiana'
  | 'zona_pruebas';

export type RegionId =
  | CityId
  | 'paso_polar_norte'
  | 'paso_polar_sur'
  | 'archipielago_este'
  | 'canon_oeste';

export interface CityInfo {
  id: CityId;
  name: string;
  subtitle: string;
  latDeg: number;
  lonDeg: number;
  baseElev: number;
  radiusM: number;
  landmarkName: string;
  color: string;
}

export type HeroMotionState =
  | 'reposo'
  | 'caminar'
  | 'correr'
  | 'sprint'
  | 'salto'
  | 'supersalto_carga'
  | 'caida'
  | 'despegue'
  | 'vuelo_estacionario'
  | 'vuelo_desplazamiento'
  | 'frenado'
  | 'aterrizaje_normal'
  | 'aterrizaje_impacto'
  | 'transporte'
  | 'escudo'
  | 'golpe_ligero'
  | 'golpe_cargado'
  | 'esquiva'
  | 'embestida';

export type SurfaceType = 'concrete' | 'asphalt' | 'metal' | 'sand' | 'grass' | 'water' | 'wood';

export type QualityPreset = 'baja' | 'media' | 'alta';

export interface GameSettings {
  quality: QualityPreset;
  shadows: boolean;
  particles: 'baja' | 'media' | 'alta';
  viewDistance: 'corta' | 'media' | 'larga';
  reduceCameraShake: boolean;
  speedEffects: boolean;
  creativeMode: boolean;
  maxImpactForce: number;
  masterVolume: number;
  musicVolume: number;
  mouseSensitivity: number;
  invertY: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  quality: 'media',
  shadows: true,
  particles: 'media',
  viewDistance: 'media',
  reduceCameraShake: false,
  speedEffects: true,
  creativeMode: false,
  maxImpactForce: 68,
  masterVolume: 0.78,
  musicVolume: 0.30,
  mouseSensitivity: 1.0,
  invertY: false,
};

export type ColliderTag = 'building' | 'vehicle' | 'tree' | 'wall' | 'prop' | 'column' | 'debris' | 'road' | 'crate' | 'ship' | 'npc';

/** Oriented Bounding Box collider in a local tangent frame (world origin + quaternion) */
export interface OBBCollider {
  id: string;
  /** Exact top corners of a paved strip, ordered left/right at its start and end. */
  roadTop?: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  roadThickness?: number;
  origin: THREE.Vector3;
  quat: THREE.Quaternion;
  invQuat: THREE.Quaternion;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  worldCenter: THREE.Vector3;
  boundRadius: number;
  surface: SurfaceType;
  isSolid: boolean;
  isClimbableRoof?: boolean;
  tag?: ColliderTag;
  regionId?: RegionId;
}

/** Legacy flat-space box descriptor (converted cleanly into an OBBCollider) */
export interface AABBCollider {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  surface: SurfaceType;
  isSolid: boolean;
  isClimbableRoof?: boolean;
  tag?: ColliderTag;
}

export type DestructibleKind = 'tree' | 'prop' | 'wall_module' | 'support_column';

export type VehicleDamageState = 'intact' | 'damaged' | 'disabled';

export type GrabbableKind = 'vehicle' | 'crate' | 'tree_log' | 'debris' | 'robot_part' | 'fragile_cargo';

export type CarryContacts = readonly [THREE.Vector3, THREE.Vector3];

export interface PropBreakage {
  health: number;
  resistance: number;
  dustColor: number;
  fragmentLabel: string;
  makeFragment: (index: number, dimensions: [number, number, number]) => THREE.Group;
}

export interface SharedPhysicsProp {
  parentPropId?: string;
  collisionHalfExtents?: THREE.Vector3;
  surface?: SurfaceType;
  breakage?: PropBreakage;
  broken?: boolean;
  carryContacts?: CarryContacts;
  id: string;
  label: string;
  kind: GrabbableKind;
  cityId: CityId;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  angVel: THREE.Vector3;
  mass: number;
  hp: number;
  maxHp: number;
  damageState: VehicleDamageState;
  radius: number;
  halfHeight: number;
  isHeld: boolean;
  isShielded: boolean;
  wasThrown: boolean;
  throwAttackId?: string;
  asleep: boolean;
  colliderId: string;
  fragileIntegrity?: number;
  appliedAttacks: Set<string>;
}

export type ActivityType =
  | 'convoy'
  | 'rescue_trapped'
  | 'defend_facility'
  | 'contain_robot'
  | 'fragile_cargo'
  | 'rescue_height'
  | 'flight_circuit';

export type ActivityStatus = 'available' | 'active' | 'completed';

export interface ActivitySummary {
  id: string;
  cityId: CityId;
  type: ActivityType;
  title: string;
  description: string;
  hint: string;
  status: ActivityStatus;
  pos: [number, number, number];
  progressText?: string;
}

export interface MapMarker {
  x: number;
  y: number;
  z: number;
  latDeg: number;
  lonDeg: number;
  label: string;
}

export interface TrustState {
  score: number;
  rescuesCompleted: number;
  combatsWon: number;
}

export type NpcRole = 'trabajador' | 'comerciante' | 'repartidor' | 'estudiante' | 'visitante' | 'emergencias';

export type NpcRoutineState =
  | 'en_casa'
  | 'yendo_al_carro'
  | 'conduciendo'
  | 'caminando'
  | 'esperando_paso'
  | 'recalculando'
  | 'en_actividad'
  | 'parada_opcional'
  | 'regresando'
  | 'curioso'
  | 'apartandose'
  | 'refugiado'
  | 'despejando_incidente'
  | 'need_help'
  | 'carried'
  | 'rescued';

export interface NpcSavedState {
  id: string;
  cityId: CityId;
  state: NpcRoutineState;
  targetNodeId: string;
  homeDamaged: boolean;
  workDamaged: boolean;
  rerouteCount: number;
}

export interface DiagnosticsSnapshot {
  latDeg: number;
  lonDeg: number;
  altitudeM: number;
  worldClockText: string;
  dayPhaseLabel: string;
  loadedRegions: string[];
  predictedRegions: string[];
  detailedNpcs: number;
  simplifiedNpcs: number;
  totalNpcs: number;
  activeVehicles: number;
  npcDrivenVehicles: number;
  blockedNavEdges: number;
  colliderCount: number;
  nearestNpc: {
    id: string;
    name: string;
    role: NpcRole;
    state: NpcRoutineState;
    targetNodeId: string;
    transport: 'pie' | 'vehiculo';
    reroutes: number;
    lastReason: string | null;
  } | null;
}

export interface SaveDataV3 {
  version: 3;
  savedAt: string;
  worldTimeHours: number;
  heroId: HeroId;
  position: [number, number, number];
  heroForward: [number, number, number];
  isFlying: boolean;
  speedLevel: 1 | 2 | 3 | 4 | 5;
  trust: TrustState;
  creativeMode: boolean;
  customMarker: MapMarker | null;
  completedActivities: string[];
  brokenDestructibles: string[];
  brokenNature?: string[];
  collapsedBuildings: string[];
  vehicleStates: Array<{
    id: string;
    pos: [number, number, number];
    quat: [number, number, number, number];
    mode: 'traffic' | 'stopped' | 'physics' | 'disabled';
    damageState: VehicleDamageState;
  }>;
  npcStates: NpcSavedState[];
}

export type { WallMaterialKey };

export interface HudSnapshot {
  screen: 'menu' | 'playing' | 'paused' | 'map';
  heroId: HeroId;
  currentCity: CityId;
  currentCityName: string;
  worldClockText: string;
  dayPhaseLabel: string;
  latDeg: number;
  lonDeg: number;
  inTestArena: boolean;
  motionState: HeroMotionState;
  isFlying: boolean;
  flightModeLabel: 'Flotación' | 'Vuelo urbano' | 'Viaje rápido';
  isAiming: boolean;
  isShielding: boolean;
  isInCombat: boolean;
  speedLevel: 1 | 2 | 3 | 4 | 5;
  speedDisplayMps: number;
  speedActualMps: number;
  altitudeM: number;
  isBoosting: boolean;
  isBraking: boolean;
  heroHp: number;
  heroMaxHp: number;
  chargeRatio: number;
  chargeKind: 'throw' | 'superjump' | null;
  grabPrompt: string | null;
  catchPrompt: string | null;
  pushPrompt: string | null;
  holdingPropName: string | null;
  holdingPropMass: number | null;
  holdingFragilePct: number | null;
  cloudDensity: number;
  trust: TrustState;
  creativeMode: boolean;
  activeActivity: ActivitySummary | null;
  nearbyActivity: ActivitySummary | null;
  activities: ActivitySummary[];
  customMarker: MapMarker | null;
  waypointScreen: { x: number; y: number; visible: boolean; distanceM: number; label: string; color?: string } | null;
  nearestEnemyHud: {
    name: string;
    kind: string;
    hp: number;
    maxHp: number;
    distanceM: number;
    stateLabel: string;
    disarmed: boolean;
  } | null;
  lockedTargetScreen: {x:number;y:number;visible:boolean;name:string} | null;
  lockedTargetId: string | null;
  laserHeat: number;
  laserActive: boolean;
  laserOverheated: boolean;
  mapRangeM: number;
  mapHeroAngle: number;
  mapNorthAngle: number;
  mapRoads: Array<[number,number,number,number]>;
  mapBuildings: Array<Array<[number,number]>>;
  mapSurfaces: Array<Array<[number,number]>>;
  mapObjective: {dx:number;dz:number;distance:number} | null;
  comboCount: number;
  toastText: string | null;
  fps: number;
  pointerLocked: boolean;
  gamepadConnected: boolean;
  hasSaveData: boolean;
  playerPos: [number, number, number];
  localMapItems: {
    enemies: Array<[number, number]>;
    vehicles: Array<[number, number]>;
    npcs: Array<[number, number]>;
    cities: Array<{ dx: number; dz: number; radius: number; color: string; name: string }>;
  };
  diagnostics: DiagnosticsSnapshot | null;
}
