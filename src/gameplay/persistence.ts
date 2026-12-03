import { SaveDataV3 } from '../types';

const SAVE_KEY = 'impact_beyond_sandbox_save_v3';

export function hasSavedGame(): boolean {
  try {
    return localStorage.getItem(SAVE_KEY) !== null;
  } catch {
    return false;
  }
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
    const parsed = JSON.parse(raw) as SaveDataV3;
    if (parsed && parsed.version === 3) return parsed;
  } catch {
    // ignore corrupt save
  }
  return null;
}
