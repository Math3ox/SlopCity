import type { TaxRates } from './budget';
import type { District } from './districts';
import type { JournalEntry } from './progress';

/**
 * Version du format. À augmenter quand on change le sens d'un champ existant,
 * en ajoutant dans `MIGRATIONS` la fonction qui convertit la version d'avant.
 * Un nouveau calque n'a pas besoin de nouvelle version : absent d'une ancienne
 * sauvegarde, il garde sa valeur par défaut au chargement.
 */
export const SAVE_VERSION = 2;

/** Contenu d'une sauvegarde, tel que la simulation l'exporte. */
export interface SaveData {
  version: number;
  seed: number;
  size: number;
  /** Jours écoulés depuis le début de la partie. */
  day: number;
  funds: number;
  taxRates: TaxRates;
  /** Grilles de la carte par nom (terrain, routes…). Un calque absent garde sa valeur par défaut. */
  layers: Record<string, Uint8Array>;
  /** Quartiers (noms, impôts, ordonnances) ; absent dans les sauvegardes d'avant les quartiers. */
  districts?: District[];
  /** Date réelle de l'enregistrement (ms depuis 1970), pour l'afficher. */
  savedAt: number;
  /** Identifiant de la partie (garde l'autosauvegarde d'une autre partie). Depuis la version 2. */
  gameId: string;
  /** Chiffres affichés dans la liste des sauvegardes, sans recharger la partie. Depuis la version 2. */
  summary?: { population: number };
  /** Ville d'une région : identifiant de la région, case et nom. Absent pour une partie isolée. */
  region?: { id: string; slot: number; name: string };
  /** Contributions aux grands projets (total versé et contribution mensuelle, par genre). */
  grand?: { paid: number[]; pledge: number[] };
  /** Météo : catastrophes activées, crue ou tempête déclenchée à la main (jour de départ). */
  weather?: { disasters: boolean; floodDay?: number; stormDay?: number };
  /** Palier atteint, record de population annoncé et journal (absent dans une ville neuve). */
  progress?: { tier: number; record: number; journal: JournalEntry[] };
  /** Office du tourisme : niveau, taxe de séjour, campagne, dernier festival. */
  tourism?: {
    level: number;
    tax: number;
    campaign: number;
    festivalKind?: number;
    festivalStart: number;
  };
  /**
   * Hôtel de ville (absent tant qu'il n'est ni agrandi ni réglé) : niveau acheté, taux par classe
   * sociale, financement des services (%), emprunts en cours, taxe pollution (0 à 3).
   */
  cityHall?: {
    level: number;
    classRates: (number | null)[];
    funding: number[];
    loans: { kind: number; amount: number; rate: number; payment: number; monthsLeft: number }[];
    pollutionTax: number;
  };
}

/** Sauvegarde telle qu'elle était écrite par une version donnée du jeu. */
type RawSave = Record<string, unknown> & { version: number };

/**
 * Conversions d'une version à la suivante : `MIGRATIONS[n]` passe de n à n + 1.
 * Ne jamais en retirer une : c'est ce qui permet de relire les très vieilles parties.
 */
const MIGRATIONS: Record<number, (raw: RawSave) => RawSave> = {
  // 1 → 2 : chaque partie reçoit un identifiant.
  1: (raw) => ({ ...raw, version: 2, gameId: `v1-${String(raw.seed)}-${String(raw.savedAt)}` }),
};

/** Met une sauvegarde lue au format actuel, version après version. */
export function migrateSave(raw: RawSave): RawSave {
  let save = raw;
  while (save.version < SAVE_VERSION) {
    const step = MIGRATIONS[save.version];
    if (!step) throw new Error(`Pas de conversion depuis la version ${save.version}`);
    save = step(save);
  }
  return save;
}

/** Nouvel identifiant de partie (sans crypto.randomUUID, absent hors HTTPS). */
export function newGameId(): string {
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 2 ** 32).toString(36)}`;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

type Transform = CompressionStream | DecompressionStream;

async function pipe(bytes: Uint8Array, stream: Transform): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Transforme une sauvegarde en texte compact (JSON compressé en gzip, puis base64). */
export async function encodeSave(data: SaveData): Promise<string> {
  const layers: Record<string, string> = {};
  for (const [name, grid] of Object.entries(data.layers)) layers[name] = toBase64(grid);
  const json = JSON.stringify({ ...data, layers });
  const packed = await pipe(new TextEncoder().encode(json), new CompressionStream('gzip'));
  return toBase64(packed);
}

/**
 * Relit un texte produit par `encodeSave`, quelle que soit la version du jeu qui l'a écrit,
 * et le convertit au format actuel. Lève une erreur si le texte est abîmé.
 */
export async function decodeSave(text: string): Promise<SaveData> {
  const json = await pipe(fromBase64(text.replace(/\s+/g, '')), new DecompressionStream('gzip'));
  const parsed = JSON.parse(new TextDecoder().decode(json)) as RawSave | null;
  if (!parsed || typeof parsed.version !== 'number' || typeof parsed.layers !== 'object') {
    throw new Error('Ce fichier n’est pas une sauvegarde SlopCity');
  }
  if (parsed.version > SAVE_VERSION) {
    throw new Error('Sauvegarde d’une version plus récente du jeu : mettez le jeu à jour');
  }
  const raw = migrateSave(parsed) as unknown as Omit<SaveData, 'layers'> & {
    layers: Record<string, string>;
  };
  const layers: Record<string, Uint8Array> = {};
  for (const [name, b64] of Object.entries(raw.layers)) layers[name] = fromBase64(b64);
  return { ...raw, layers };
}

/** Objet quelconque → texte compact (JSON en gzip, puis base64), comme les sauvegardes. */
export async function packJson(value: unknown): Promise<string> {
  const packed = await pipe(
    new TextEncoder().encode(JSON.stringify(value)),
    new CompressionStream('gzip'),
  );
  return toBase64(packed);
}

/** Relit un texte produit par `packJson`. */
export async function unpackJson<T>(text: string): Promise<T> {
  const json = await pipe(fromBase64(text.replace(/\s+/g, '')), new DecompressionStream('gzip'));
  return JSON.parse(new TextDecoder().decode(json)) as T;
}
