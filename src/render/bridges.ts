import { BridgeStyle, ELEVATED, resolveStyle } from '../shared/bridges';
import { roadSpec } from '../shared/traffic';
import { Terrain, tileIndex } from '../shared/world';

/** Un pont : suite droite de cases de route posées sur l'eau ou en viaduc. */
export interface BridgeRun {
  /** Sens du pont : le long de x ou le long de y. */
  axis: 'x' | 'y';
  /** Première case du pont. */
  x: number;
  y: number;
  /** Nombre de cases du pont. */
  length: number;
  /** Type de voie (largeur du tablier). */
  type: number;
  /** Style dessiné (choix du joueur, ou celui qui va à cette longueur). */
  style: BridgeStyle;
  /** Vrai si une partie du tablier passe au-dessus de la terre ferme (viaduc). */
  elevated: boolean;
}

/** Hauteur maximale du dos d'âne du pont de pierre (m). */
export const MAX_RISE = 6;
/** Hauteur du tablier au-dessus de la berge, aux extrémités (m). */
export const BANK_CLEARANCE = 0.3;
/** Longueur maximale d'une arche de pierre (m) : au-delà, on pose des piles intermédiaires. */
export const MAX_SPAN = 24;

/**
 * Repère les ponts : chaque case de route sur l'eau (ou marquée « viaduc » dans le calque
 * des ponts) est rattachée à une suite droite, le long de l'axe où elle a des voisines
 * routières. Un croisement sur l'eau suit l'axe x.
 */
export function findBridgeRuns(
  roads: Uint8Array,
  terrain: Uint8Array,
  size: number,
  bridges?: Uint8Array,
): BridgeRun[] {
  const isBridge = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return false;
    const i = tileIndex(x, y, size);
    return (
      roads[i] !== 0 && (terrain[i] === Terrain.Water || ((bridges?.[i] ?? 0) & ELEVATED) !== 0)
    );
  };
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
      let style = 0;
      let elevated = false;
      while (isBridge(x + dx * length, y + dy * length)) {
        const j = tileIndex(x + dx * length, y + dy * length, size);
        used[j] = 1;
        const b = bridges?.[j] ?? 0;
        if (!style && b & 15) style = b & 15;
        if (b & ELEVATED) elevated = true;
        length++;
      }
      runs.push({
        axis: alongX ? 'x' : 'y',
        x,
        y,
        length,
        type: roads[i] ?? 1,
        style: resolveStyle(style, length, elevated),
        elevated,
      });
    }
  }
  return runs;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Hauteur du tablier au-dessus de la ligne des berges, et part de rampe à chaque bout. */
export function deckLift(style: BridgeStyle, lengthM: number): { lift: number; ramp: number } {
  const L = lengthM;
  switch (style) {
    case BridgeStyle.Beam:
      return { lift: Math.min(8, 0.1 * L), ramp: 0.3 };
    case BridgeStyle.Truss:
      return { lift: Math.min(10, 0.1 * L), ramp: 0.3 };
    case BridgeStyle.Bowstring:
      return { lift: Math.min(8, 0.1 * L), ramp: 0.3 };
    case BridgeStyle.Suspension:
      return { lift: Math.min(18, 0.1 * L), ramp: 0.25 };
    case BridgeStyle.CableStayed:
      return { lift: Math.min(20, 0.1 * L), ramp: 0.25 };
    case BridgeStyle.Viaduct:
      return { lift: Math.min(42, 0.14 * L), ramp: 0.22 };
    case BridgeStyle.Arcades:
      return { lift: Math.min(24, 0.12 * L), ramp: 0.25 };
    case BridgeStyle.Lift:
      return { lift: Math.min(6, 0.08 * L), ramp: 0.3 };
    case BridgeStyle.ConcreteArch:
      return { lift: Math.min(16, 0.1 * L), ramp: 0.25 };
    default:
      return { lift: 0, ramp: 0.5 };
  }
}

/**
 * Altitude du dessus du tablier à la distance `s` (m) du début du pont, entre deux berges
 * d'altitudes `z0` et `z1`. Le pont de pierre monte en dos d'âne ; les autres montent par
 * deux rampes vers un tablier plat, d'autant plus haut que le pont est long. `extra` relève
 * le plateau (viaduc au-dessus d'une butte).
 */
export function deckZ(run: BridgeRun, s: number, z0: number, z1: number, extra = 0): number {
  const L = run.length * 16;
  const t = Math.max(0, Math.min(1, s / L));
  const base = z0 + (z1 - z0) * t + BANK_CLEARANCE;
  if (run.style === BridgeStyle.Stone) {
    const rise = Math.min(MAX_RISE, 0.2 * L);
    return base + rise * Math.sin(Math.PI * t);
  }
  const { lift, ramp } = deckLift(run.style, L);
  return base + (lift + extra) * smooth(0, ramp, t) * smooth(0, ramp, 1 - t);
}

/** Demi-largeur du tablier (m), garde-corps compris. */
export function deckHalfWidth(type: number): number {
  const t = roadSpec(type) ? type : 1;
  return (t === 2 ? 6.5 : t === 3 ? 7.2 : t === 4 ? 3.5 : t === 5 ? 7.8 : 4.0) + 0.6;
}

/** Travées égales d'au plus `max` m sur la longueur L : bornes [début, fin]. */
export function spansOf(L: number, max: number): [number, number][] {
  const count = Math.max(1, Math.ceil(L / max - 1e-9));
  const spans: [number, number][] = [];
  for (let k = 0; k < count; k++) spans.push([(k * L) / count, ((k + 1) * L) / count]);
  return spans;
}

/** Bornes des arches de pierre : aucune arche plus longue que MAX_SPAN. */
export function archSpans(run: BridgeRun): [number, number][] {
  return spansOf(run.length * 16, MAX_SPAN);
}
