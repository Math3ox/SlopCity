import { type SaveData, decodeSave, encodeSave } from '../shared/save';

/** Emplacements de sauvegarde dans le stockage local du navigateur. */
export type SaveSlot = 'manuelle' | 'auto';
const KEY_PREFIX = 'slopcity:sauvegarde:';
/** Clé posée juste avant de recharger la page pour reprendre une sauvegarde. */
const PENDING_LOAD_KEY = 'slopcity:a-charger';

export async function writeSave(slot: SaveSlot, data: SaveData): Promise<void> {
  localStorage.setItem(KEY_PREFIX + slot, await encodeSave(data));
}

export async function readSave(slot: SaveSlot): Promise<SaveData | null> {
  const text = localStorage.getItem(KEY_PREFIX + slot);
  return text ? decodeSave(text) : null;
}

/** Sauvegarde la plus récente (manuelle ou automatique), ou null s'il n'y en a pas. */
export async function readLatestSave(): Promise<SaveData | null> {
  const saves = await Promise.all([readSave('manuelle'), readSave('auto')]);
  const found = saves.filter((s): s is SaveData => s !== null);
  found.sort((a, b) => b.savedAt - a.savedAt);
  return found[0] ?? null;
}

export function hasSave(): boolean {
  return (['manuelle', 'auto'] as const).some((s) => localStorage.getItem(KEY_PREFIX + s));
}

/** Demande de reprendre la dernière sauvegarde au prochain chargement de la page. */
export function requestLoadOnReload(): void {
  sessionStorage.setItem(PENDING_LOAD_KEY, '1');
}

/** Vrai (une seule fois) si la page a été rechargée pour reprendre une sauvegarde. */
export function takeLoadRequest(): boolean {
  const pending = sessionStorage.getItem(PENDING_LOAD_KEY) !== null;
  sessionStorage.removeItem(PENDING_LOAD_KEY);
  return pending;
}
