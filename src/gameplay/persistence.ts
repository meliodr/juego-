import { GAMEPLAY_CONFIG } from '../config/gameplayConfig';
import { Quaternion, Vector3 } from 'three';
import type { RegionId, SaveDataV3 } from '../types';
import { PLANET_RADIUS, getPlanetElevation, getRegionDef, latLonToDir } from '../world/planet';

const SAVE_KEY = 'impact_beyond_sandbox_save_v3';
const ORIGINAL_RADIUS_M = 1400;
// These places retain their original street layouts in metres as the globe expands.
const ORIGINAL_REGIONS: RegionId[] = [
  'central', 'forja_sur', 'cumbre_alta', 'puerto_delta', 'vertice_norte', 'bazar_alba',
  'estacion_meridiana', 'zona_pruebas', 'paso_polar_norte', 'paso_polar_sur', 'archipielago_este', 'canon_oeste',
];

function updatePlanetCoordinates(save: SaveDataV3): SaveDataV3 {
  const oldRadius = save.planetRadiusM ?? ORIGINAL_RADIUS_M;
  if (oldRadius === PLANET_RADIUS) return save;

  // Keep the altitude above sea level. Near a settlement keep the local street
  // coordinates as well, so a parked car or a hero on a roof stays on that lot.
  const move = (coords: [number, number, number]): Quaternion => {
    const position = new Vector3(...coords);
    const radius = position.length();
    const up = position.clone().normalize();
    const nextUp = up.clone();
    let closestDot = -1;
    for (const id of ORIGINAL_REGIONS) {
      const { centerDir, angularRadius } = getRegionDef(id);
      const dot = up.dot(centerDir);
      if (dot <= closestDot || dot < Math.cos(angularRadius * PLANET_RADIUS / oldRadius)) continue;
      closestDot = dot;
      // Invert the tangent-plane projection used by placeOnSphere.
      nextUp.copy(up).multiplyScalar(oldRadius / dot)
        .addScaledVector(centerDir, PLANET_RADIUS - oldRadius).normalize();
    }
    position.copy(nextUp).multiplyScalar(PLANET_RADIUS + radius - oldRadius).toArray(coords);
    return new Quaternion().setFromUnitVectors(up, nextUp);
  };

  const heroRotation = move(save.position);
  new Vector3(...save.heroForward).applyQuaternion(heroRotation).toArray(save.heroForward);
  for(const p of save.worldPickups ?? []) {
    const rotation=move(p.position);
    new Quaternion(...p.rotation).premultiply(rotation).toArray(p.rotation);
    new Vector3(...p.velocity).applyQuaternion(rotation).toArray(p.velocity);
  }
  for (const vehicle of save.vehicleStates) {
    const rotation = move(vehicle.pos);
    new Quaternion(...vehicle.quat).premultiply(rotation).toArray(vehicle.quat);
  }
  if (save.customMarker) {
    const marker = save.customMarker;
    const dir = latLonToDir(marker.latDeg, marker.lonDeg);
    const point = dir.multiplyScalar(PLANET_RADIUS + Math.max(0, getPlanetElevation(dir)) + 2);
    marker.x = point.x;
    marker.y = point.y;
    marker.z = point.z;
  }
  save.planetRadiusM = PLANET_RADIUS;
  return save;
}

export function hasSavedGame(): boolean {
  return readSaveGame() !== null;
}

export function writeSaveGame(data: SaveDataV3): boolean {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function readSaveGame(): SaveDataV3 | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (isSaveGame(parsed)) return updatePlanetCoordinates(parsed);
  } catch {
    // ignore corrupt save
  }
  return null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isVector = (value: unknown, size: number): value is number[] =>
  Array.isArray(value) && value.length === size && value.every(isFiniteNumber);
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

function isSaveGame(value: unknown): value is SaveDataV3 {
  if (!isObject(value) || value.version !== 3 || typeof value.savedAt !== 'string') return false;
  if (value.planetRadiusM !== undefined && (!isFiniteNumber(value.planetRadiusM) || value.planetRadiusM <= 0)) return false;
  if (!isVector(value.position, 3) || !value.position.some(axis => axis !== 0)) return false;
  if (!isVector(value.heroForward, 3) || !isFiniteNumber(value.worldTimeHours)) return false;
  if (value.heroId !== 'H01' && value.heroId !== 'H02') return false;
  if (!isFiniteNumber(value.speedLevel) || !GAMEPLAY_CONFIG.flight.levels.some(level => level.level === value.speedLevel)) return false;
  if (typeof value.isFlying !== 'boolean' || typeof value.creativeMode !== 'boolean') return false;

  const trust = value.trust;
  if (!isObject(trust) || ![trust.score, trust.rescuesCompleted, trust.combatsWon].every(isFiniteNumber)) return false;
  const marker = value.customMarker;
  if (marker !== null && (!isObject(marker) || typeof marker.label !== 'string' ||
      ![marker.x, marker.y, marker.z, marker.latDeg, marker.lonDeg].every(isFiniteNumber))) return false;
  if (![value.completedActivities, value.brokenDestructibles, value.collapsedBuildings].every(isStringArray)) return false;
  if (value.brokenNature !== undefined && !isStringArray(value.brokenNature)) return false;
  if (value.worldPickups !== undefined && !(Array.isArray(value.worldPickups) && value.worldPickups.every(p=>
    isObject(p) && typeof p.source==='string' && isVector(p.position,3) && isVector(p.rotation,4) &&
    isVector(p.velocity,3) && isVector(p.spin,3) && isFiniteNumber(p.hp) &&
    typeof p.held==='boolean' && typeof p.thrown==='boolean' && typeof p.asleep==='boolean'))) return false;
  if (value.colossi !== undefined && !(Array.isArray(value.colossi) && value.colossi.every(e =>
    isObject(e) && (e.kind === 'kaiju' || e.kind === 'siege_mech') &&
    (e.city === undefined || (e.kind === 'kaiju' ? e.city === 'central' || e.city === 'costa_ambar'
      : e.city === 'nova_austral' || e.city === 'altos_de_lumbre')) &&
    [e.hp, e.leftHp, e.rightHp].every(n => isFiniteNumber(n) && n >= 0)))) return false;
  if (value.urbanCuts !== undefined && !(Array.isArray(value.urbanCuts) && value.urbanCuts.every(c =>
    isObject(c) && typeof c.id === 'string' && isFiniteNumber(c.height) &&
    (c.axis === 'x' || c.axis === 'z') && (c.side === -1 || c.side === 1)))) return false;

  return Array.isArray(value.vehicleStates) && value.vehicleStates.every(vehicle =>
    isObject(vehicle) && typeof vehicle.id === 'string' && isVector(vehicle.pos, 3) &&
    isVector(vehicle.quat, 4) &&
    ['traffic', 'stopped', 'physics', 'disabled'].includes(String(vehicle.mode)) &&
    ['intact', 'damaged', 'disabled'].includes(String(vehicle.damageState))
  ) && Array.isArray(value.npcStates) && value.npcStates.every(npc =>
    isObject(npc) && typeof npc.id === 'string' && typeof npc.state === 'string' &&
    typeof npc.cityId === 'string' && typeof npc.targetNodeId === 'string' &&
    typeof npc.homeDamaged === 'boolean' && typeof npc.workDamaged === 'boolean' && isFiniteNumber(npc.rerouteCount)
  );
}
