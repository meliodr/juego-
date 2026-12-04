import { SaveDataV3 } from '../types';

const SAVE_KEY = 'impact_beyond_sandbox_save_v3';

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
    if (isSaveGame(parsed)) return parsed;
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
  if (!isVector(value.position, 3) || !value.position.some(axis => axis !== 0)) return false;
  if (!isVector(value.heroForward, 3) || !isFiniteNumber(value.worldTimeHours)) return false;
  if (value.heroId !== 'H01' && value.heroId !== 'H02') return false;
  if (!isFiniteNumber(value.speedLevel) || ![1, 2, 3, 4, 5].includes(value.speedLevel)) return false;
  if (typeof value.isFlying !== 'boolean' || typeof value.creativeMode !== 'boolean') return false;

  const trust = value.trust;
  if (!isObject(trust) || ![trust.score, trust.rescuesCompleted, trust.combatsWon].every(isFiniteNumber)) return false;
  const marker = value.customMarker;
  if (marker !== null && (!isObject(marker) || typeof marker.label !== 'string' ||
      ![marker.x, marker.y, marker.z, marker.latDeg, marker.lonDeg].every(isFiniteNumber))) return false;
  if (![value.completedActivities, value.brokenDestructibles, value.collapsedBuildings].every(isStringArray)) return false;
  if (value.brokenNature !== undefined && !isStringArray(value.brokenNature)) return false;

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
