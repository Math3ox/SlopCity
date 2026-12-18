import { SAVE_VERSION, type SaveData } from '../shared/save';
import { Engine } from './engine/engine';

/** Grilles enregistrées dans les sauvegardes (carte, foyers, vie de la ville). */
export const SAVED_LAYERS = [
  'terrain',
  'roads',
  'bridges',
  'trees',
  'zones',
  'nets',
  'structures',
  'buildings',
  'modules',
  'districts',
  'households',
  'fire',
  'ruins',
  'garbage',
  'stock',
];

/** Exporte la partie du moteur au format des sauvegardes (copie des grilles). */
export function saveOf(engine: Engine): SaveData {
  const meta = JSON.parse(engine.saveMeta()) as Omit<SaveData, 'layers' | 'savedAt'>;
  const layers: Record<string, Uint8Array> = {};
  for (const name of SAVED_LAYERS) {
    const grid = engine.layer(name);
    if (grid) layers[name] = grid;
  }
  return { ...meta, version: SAVE_VERSION, layers, savedAt: Date.now() };
}

/** Recrée un moteur depuis une sauvegarde déjà mise au format actuel (voir migrateSave). */
export function engineFromSave(data: SaveData): Engine {
  const names = Object.keys(data.layers);
  const lengths = names.map((n) => data.layers[n]?.length ?? 0);
  const all = new Uint8Array(lengths.reduce((a, b) => a + b, 0));
  let at = 0;
  for (const n of names) {
    const g = data.layers[n];
    if (!g) continue;
    all.set(g, at);
    at += g.length;
  }
  const meta = JSON.stringify({ ...data, layers: undefined });
  return Engine.fromSave(meta, names, all, new Uint32Array(lengths));
}
