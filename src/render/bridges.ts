import { roadSpec } from '../shared/traffic';
import { Terrain, tileIndex } from '../shared/world';

/** Un pont : suite droite de cases de route posées sur l'eau. */
export interface BridgeRun {
  /** Sens du pont : le long de x ou le long de y. */
  axis: 'x' | 'y';
  /** Première case sur l'eau. */
  x: number;
  y: number;
  /** Nombre de cases sur l'eau. */
  length: number;
  /** Type de voie (largeur du tablier). */
  type: number;
}

/** Hauteur maximale du dos d'âne au milieu du pont (m). */
export const MAX_RISE = 6;
/** Hauteur du tablier au-dessus de la berge, aux extrémités (m). */
export const BANK_CLEARANCE = 0.3;
/** Longueur maximale d'une arche (m) : au-delà, on pose des piles intermédiaires. */
export const MAX_SPAN = 24;

/**
 * Repère les ponts : chaque case de route sur l'eau est rattachée à une suite droite,
 * le long de l'axe où elle a des voisines routières. Un croisement sur l'eau suit l'axe x.
 */
export function findBridgeRuns(roads: Uint8Array, terrain: Uint8Array, size: number): BridgeRun[] {
  const isBridge = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < size &&
    y < size &&
    roads[tileIndex(x, y, size)] !== 0 &&
    terrain[tileIndex(x, y, size)] === Terrain.Water;
  const hasRoad = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < size && y < size && roads[tileIndex(x, y, size)] !== 0;
  const used = new Uint8Array(size * size);
  const runs: BridgeRun[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = tileIndex(x, y, size);
      if (used[i] || !isBridge(x, y)) continue;
      const alongX =
        hasRoad(x - 1, y) || hasRoad(x + 1, y) || !(hasRoad(x, y - 1) || hasRoad(x, y + 1));
      const [dx, dy] = alongX ? [1, 0] : [0, 1];
      // On part du début de la suite (la case précédente n'est pas un pont dans cet axe).
      let length = 0;
      while (isBridge(x + dx * length, y + dy * length)) {
        used[tileIndex(x + dx * length, y + dy * length, size)] = 1;
        length++;
      }
      runs.push({ axis: alongX ? 'x' : 'y', x, y, length, type: roads[i] ?? 1 });
    }
  }
  return runs;
}

/**
 * Altitude du dessus du tablier à la distance `s` (m) du début du pont, entre deux berges
 * d'altitudes `z0` et `z1` : on monte en dos d'âne pour laisser passer l'arche.
 */
export function deckZ(run: BridgeRun, s: number, z0: number, z1: number): number {
  const L = run.length * 16;
  const t = Math.max(0, Math.min(1, s / L));
  const rise = Math.min(MAX_RISE, 0.2 * L);
  return z0 + (z1 - z0) * t + BANK_CLEARANCE + rise * Math.sin(Math.PI * t);
}

/** Demi-largeur du tablier (m), garde-corps compris. */
export function deckHalfWidth(type: number): number {
  const t = roadSpec(type) ? type : 1;
  return (t === 2 ? 6.5 : t === 3 ? 7.2 : t === 4 ? 3.5 : t === 5 ? 7.8 : 4.0) + 0.6;
}

/** Bornes des arches : piles régulièrement espacées, aucune arche plus longue que MAX_SPAN. */
export function archSpans(run: BridgeRun): [number, number][] {
  const L = run.length * 16;
  const count = Math.max(1, Math.ceil(L / MAX_SPAN));
  const spans: [number, number][] = [];
  for (let k = 0; k < count; k++) spans.push([(k * L) / count, ((k + 1) * L) / count]);
  return spans;
}
