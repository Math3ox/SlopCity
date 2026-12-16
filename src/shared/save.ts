import type { TaxRates } from './budget';
import type { District } from './districts';

/** Version du format. À augmenter si on change le sens d'un champ existant. */
export const SAVE_VERSION = 1;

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
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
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

/** Relit un texte produit par `encodeSave`. Lève une erreur si le texte est abîmé. */
export async function decodeSave(text: string): Promise<SaveData> {
  const json = await pipe(fromBase64(text), new DecompressionStream('gzip'));
  const raw = JSON.parse(new TextDecoder().decode(json)) as Omit<SaveData, 'layers'> & {
    layers: Record<string, string>;
  };
  if (typeof raw.version !== 'number' || raw.version > SAVE_VERSION) {
    throw new Error('Sauvegarde d’une version plus récente du jeu');
  }
  const layers: Record<string, Uint8Array> = {};
  for (const [name, b64] of Object.entries(raw.layers)) layers[name] = fromBase64(b64);
  return { ...raw, layers };
}
