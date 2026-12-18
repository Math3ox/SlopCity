import { type SaveData, decodeSave, encodeSave, packJson, unpackJson } from '../shared/save';
import { REGION_VERSION, type RegionData, migrateRegion } from '../shared/region';

/**
 * Emplacements de sauvegarde. Les identifiants `manuelle` et `auto` sont ceux des
 * premières versions du jeu : les garder tels quels, c'est ce qui retrouve les anciennes parties.
 */
export const SLOTS = [
  { id: 'manuelle', label: 'Rapide (Ctrl+S)', auto: false },
  { id: 'emplacement-1', label: 'Emplacement 1', auto: false },
  { id: 'emplacement-2', label: 'Emplacement 2', auto: false },
  { id: 'emplacement-3', label: 'Emplacement 3', auto: false },
  { id: 'auto', label: 'Automatique', auto: true },
  { id: 'auto-precedente', label: 'Automatique (partie d’avant)', auto: true },
] as const;
export type SaveSlot = (typeof SLOTS)[number]['id'];

/** Où les sauvegardes sont rangées : stockage du navigateur, ou fichiers sur le disque dans l'exe. */
interface SaveStore {
  read(slot: string): Promise<string | null>;
  write(slot: string, text: string): Promise<void>;
  remove(slot: string): Promise<void>;
}

const KEY_PREFIX = 'slopcity:sauvegarde:';
/** Copie de secours laissée dans le navigateur après le passage aux fichiers. */
const MOVED_PREFIX = 'slopcity:copie-avant-fichiers:';
/** Clés posées juste avant de recharger la page pour reprendre une partie. */
const PENDING_LOAD_KEY = 'slopcity:a-charger';
const PENDING_IMPORT_KEY = 'slopcity:a-importer';

const browserStore: SaveStore = {
  read: (slot) => Promise.resolve(localStorage.getItem(KEY_PREFIX + slot)),
  write: (slot, text) => {
    localStorage.setItem(KEY_PREFIX + slot, text);
    return Promise.resolve();
  },
  remove: (slot) => {
    localStorage.removeItem(KEY_PREFIX + slot);
    return Promise.resolve();
  },
};

export const isDesktopApp = (): boolean => '__TAURI_INTERNALS__' in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(cmd, args);
}

/** Dans l'exe : un fichier par emplacement dans %APPDATA%\SlopCity\Sauvegardes (voir main.rs). */
const fileStore: SaveStore = {
  read: (slot) => invoke<string | null>('lire_sauvegarde', { slot }),
  write: (slot, texte) => invoke('ecrire_sauvegarde', { slot, texte }),
  remove: (slot) => invoke('supprimer_sauvegarde', { slot }),
};

let storePromise: Promise<SaveStore> | null = null;

/**
 * Le stockage à utiliser. Dans l'exe, la première fois, les parties gardées par
 * la vue web (anciennes versions) sont recopiées dans les fichiers.
 */
function store(): Promise<SaveStore> {
  storePromise ??= isDesktopApp()
    ? moveBrowserSavesToFiles().then(() => fileStore)
    : Promise.resolve(browserStore);
  return storePromise;
}

async function moveBrowserSavesToFiles(): Promise<void> {
  for (const { id } of SLOTS) {
    const text = localStorage.getItem(KEY_PREFIX + id);
    if (!text) continue;
    try {
      if ((await fileStore.read(id)) === null) await fileStore.write(id, text);
      // On garde une copie dans le navigateur, sous un autre nom, par prudence.
      localStorage.setItem(MOVED_PREFIX + id, text);
      localStorage.removeItem(KEY_PREFIX + id);
    } catch (err) {
      console.error('Recopie de la sauvegarde', id, err);
    }
  }
}

/** Dernier identifiant de partie écrit dans l'emplacement automatique pendant cette session. */
let lastAutoGameId: string | null = null;

export async function writeSave(slot: SaveSlot, data: SaveData): Promise<void> {
  const s = await store();
  if (slot === 'auto' && lastAutoGameId !== data.gameId) {
    // Une autre partie occupe l'autosauvegarde (par ex. on a lancé une nouvelle ville) :
    // on la met de côté plutôt que de l'écraser.
    // Une partie de quelques jours sans habitants ne chasse pas la vraie ville mise de côté.
    const previous = await s.read('auto');
    if (previous) {
      const old = await decodeSave(previous).catch(() => null);
      const worthKeeping = !old || (old.day > 30 && (old.summary?.population ?? 1) > 0);
      if (old?.gameId !== data.gameId && worthKeeping) await s.write('auto-precedente', previous);
    }
  }
  await s.write(slot, await encodeSave(data));
  if (slot === 'auto') lastAutoGameId = data.gameId;
}

export async function readSave(slot: SaveSlot): Promise<SaveData | null> {
  const text = await (await store()).read(slot);
  return text ? decodeSave(text) : null;
}

export async function deleteSave(slot: SaveSlot): Promise<void> {
  await (await store()).remove(slot);
}

/** Texte brut d'un emplacement, pour l'exporter tel quel. */
export async function readSaveText(slot: SaveSlot): Promise<string | null> {
  return (await store()).read(slot);
}

export interface SlotInfo {
  slot: (typeof SLOTS)[number];
  data: SaveData | null;
  /** Vrai si l'emplacement contient quelque chose d'illisible. */
  broken: boolean;
}

export async function listSaves(): Promise<SlotInfo[]> {
  const s = await store();
  return Promise.all(
    SLOTS.map(async (slot) => {
      const text = await s.read(slot.id).catch(() => null);
      if (!text) return { slot, data: null, broken: false };
      const data = await decodeSave(text).catch(() => null);
      return { slot, data, broken: data === null };
    }),
  );
}

/** Sauvegarde la plus récente, tous emplacements confondus, ou null s'il n'y en a pas. */
export async function readLatestSave(): Promise<SaveData | null> {
  const found = (await listSaves()).flatMap((s) => (s.data ? [s.data] : []));
  found.sort((a, b) => b.savedAt - a.savedAt);
  return found[0] ?? null;
}

export async function hasSave(): Promise<boolean> {
  return (await listSaves()).some((s) => s.data !== null);
}

/** Dossier des fichiers de sauvegarde (exe seulement). */
export function saveFolder(): Promise<string | null> {
  return isDesktopApp() ? invoke<string>('dossier_sauvegardes') : Promise.resolve(null);
}

/** Nom de fichier lisible pour un export. */
function exportName(data: SaveData): string {
  const d = new Date(data.savedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}h${pad(d.getMinutes())}`;
  return `SlopCity_${stamp}.slopcity`;
}

/**
 * Exporte une sauvegarde dans un fichier `.slopcity`. Dans l'exe, il va dans le dossier
 * Téléchargements ; dans le navigateur, c'est un téléchargement normal. Renvoie le chemin s'il est connu.
 */
export async function exportSave(text: string, data: SaveData): Promise<string | null> {
  const name = exportName(data);
  if (isDesktopApp()) return invoke<string>('exporter_sauvegarde', { nom: name, texte: text });
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return null;
}

/** Demande de reprendre une partie au prochain chargement de la page (dernière sauvegarde par défaut). */
export function requestLoadOnReload(slot: SaveSlot | 'derniere' = 'derniere'): void {
  sessionStorage.setItem(PENDING_LOAD_KEY, slot);
}

/** Demande d'ouvrir une sauvegarde importée (texte déjà vérifié) au prochain chargement. */
export function requestImportOnReload(text: string): void {
  sessionStorage.setItem(PENDING_IMPORT_KEY, text);
}

/** Le jeu a demandé, avant de recharger la page, d'ouvrir une partie ou une ville de région. */
export function hasPendingStart(): boolean {
  return [PENDING_IMPORT_KEY, PENDING_LOAD_KEY, PENDING_REGION_KEY].some(
    (k) => sessionStorage.getItem(k) !== null,
  );
}

/** Ce que la page doit charger au démarrage (une seule fois), ou null pour une nouvelle partie. */
export async function takePendingSave(): Promise<SaveData | null | 'rien'> {
  const imported = sessionStorage.getItem(PENDING_IMPORT_KEY);
  const slot = sessionStorage.getItem(PENDING_LOAD_KEY);
  sessionStorage.removeItem(PENDING_IMPORT_KEY);
  sessionStorage.removeItem(PENDING_LOAD_KEY);
  if (imported) return decodeSave(imported);
  if (slot === null) return 'rien';
  // Anciennes versions : la valeur était « 1 » pour « la dernière ».
  const known = SLOTS.find((s) => s.id === slot);
  return known ? readSave(known.id) : readLatestSave();
}

// ------------------------------------------------------------------ régions

/**
 * Régions : un fichier `region-<id>` (villes, résumés, vignettes, accords) et un fichier
 * par ville fondée, `ville-<id>-<case>`. La liste des régions est dans `regions`.
 * Les noms restent courts et sans caractère spécial (règle des fichiers de l'exe).
 */
const REGION_INDEX = 'regions';
const PENDING_REGION_KEY = 'slopcity:ville-a-ouvrir';

export interface RegionEntry {
  id: string;
  name: string;
}

export async function listRegions(): Promise<RegionEntry[]> {
  const text = await (await store()).read(REGION_INDEX).catch(() => null);
  if (!text) return [];
  try {
    return JSON.parse(text) as RegionEntry[];
  } catch {
    return [];
  }
}

export async function readRegion(id: string): Promise<RegionData | null> {
  const text = await (await store()).read(`region-${id}`);
  if (!text) return null;
  const data = await unpackJson<RegionData>(text);
  if (data.version > REGION_VERSION) {
    throw new Error('Région d’une version plus récente du jeu : mettez le jeu à jour');
  }
  return migrateRegion(data);
}

export async function writeRegion(region: RegionData): Promise<void> {
  const s = await store();
  await s.write(`region-${region.id}`, await packJson(region));
  const list = await listRegions();
  const entry = { id: region.id, name: region.name };
  const k = list.findIndex((r) => r.id === region.id);
  if (k >= 0) list[k] = entry;
  else list.push(entry);
  await s.write(REGION_INDEX, JSON.stringify(list));
}

/** Efface une région (fichier + entrée de la liste). Ses villes doivent déjà être vides. */
export async function deleteRegion(id: string): Promise<void> {
  const s = await store();
  await s.remove(`region-${id}`);
  const list = (await listRegions()).filter((r) => r.id !== id);
  await s.write(REGION_INDEX, JSON.stringify(list));
}

export async function readRegionCity(id: string, slot: number): Promise<SaveData | null> {
  const text = await (await store()).read(`ville-${id}-${slot}`);
  return text ? decodeSave(text) : null;
}

export async function writeRegionCity(data: SaveData): Promise<void> {
  if (!data.region) throw new Error('Cette partie n’appartient à aucune région');
  await (
    await store()
  ).write(`ville-${data.region.id}-${data.region.slot}`, await encodeSave(data));
}

/** Demande d'ouvrir une ville de région au prochain chargement de la page. */
export function requestRegionCityOnReload(regionId: string, slot: number): void {
  sessionStorage.setItem(PENDING_REGION_KEY, JSON.stringify({ regionId, slot }));
}

/** Ville de région à ouvrir au démarrage (une seule fois), ou null. */
export function takePendingRegionCity(): { regionId: string; slot: number } | null {
  const text = sessionStorage.getItem(PENDING_REGION_KEY);
  sessionStorage.removeItem(PENDING_REGION_KEY);
  if (!text) return null;
  try {
    return JSON.parse(text) as { regionId: string; slot: number };
  } catch {
    return null;
  }
}
