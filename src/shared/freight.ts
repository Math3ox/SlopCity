import type { Tile } from './roads';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';

/**
 * Fret fluvial : port fluvial (monument de genre 7, 3 × 3 cases) et péniches. Les règles sont
 * dans sim-rs/src/freight.rs ; ce fichier garde de quoi prévoir la pose et tracer les chemins
 * des péniches sur l'eau pour l'affichage.
 */
export const RIVER_PORT = 7;
/** Gare de fret : monument de genre 8, 4 × 3 cases, n'importe où le long d'une route. */
export const RAIL_STATION = 8;
/** Rayon (cases) des usines desservies par la gare de fret. */
export const RAIL_RADIUS = 20;
export const PORT_SIZE = 3;
export const MIN_QUAY_WATER = 2;
/** Rayon (cases) des usines desservies, depuis le centre du port. */
export const PORT_RADIUS = 24;

/** État du port envoyé par la simulation à chaque jour. */
export interface FreightInfo {
  built: boolean;
  active: boolean;
  /** Côté du quai : 0 nord (y - 1), 1 est (x + 3), 2 sud (y + 3), 3 ouest (x - 1). */
  quaySide: number;
  servedJobs: number;
  barges: number;
  income: number;
  upkeep: number;
  demandI: number;
}

export function sideTiles(o: Tile, side: number, w = PORT_SIZE, h = PORT_SIZE): Tile[] {
  const out: Tile[] = [];
  if (side === 0 || side === 2) {
    const y = side === 0 ? o.y - 1 : o.y + h;
    for (let x = o.x; x < o.x + w; x++) out.push({ x, y });
  } else {
    const x = side === 1 ? o.x + w : o.x - 1;
    for (let y = o.y; y < o.y + h; y++) out.push({ x, y });
  }
  return out;
}

function isWater(terrain: Uint8Array, size: number, t: Tile): boolean {
  return inBounds(t.x, t.y, size) && terrain[tileIndex(t.x, t.y, size)] === Terrain.Water;
}

/** Côté du quai : celui qui touche le plus d'eau (au moins MIN_QUAY_WATER cases), ou -1. */
export function quaySide(terrain: Uint8Array, o: Tile, size = MAP_SIZE): number {
  let best = -1;
  let bestN = 0;
  for (let side = 0; side < 4; side++) {
    const n = sideTiles(o, side).filter((t) => isWater(terrain, size, t)).length;
    if (n >= MIN_QUAY_WATER && n > bestN) {
      best = side;
      bestN = n;
    }
  }
  return best;
}

/**
 * Chemins des péniches : pour chaque bord de la carte que l'eau du quai atteint, la suite de cases
 * du bord jusqu'à la case d'eau devant le milieu du quai. Le coût évite les berges, pour que les
 * bateaux suivent le milieu de la rivière. Liste vide si l'eau ne mène à aucun bord.
 */
export function bargeRoutes(terrain: Uint8Array, o: Tile, side: number, size = MAP_SIZE): Tile[][] {
  if (side < 0) return [];
  const quay = sideTiles(o, side).filter((t) => isWater(terrain, size, t));
  if (quay.length === 0) return [];
  const n = size * size;
  const cost = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const shore = (x: number, y: number): number => {
    let k = 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (inBounds(x + dx, y + dy, size) && !isWater(terrain, size, { x: x + dx, y: y + dy }))
          k++;
    return k;
  };
  // Départ : la case d'eau devant le milieu du quai (la plus proche du milieu).
  const mid = quay[Math.floor(quay.length / 2)] as Tile;
  const start = tileIndex(mid.x, mid.y, size);
  cost[start] = 0;
  // File de priorité simple (tas binaire sur [coût, case]).
  const heap: [number, number][] = [[0, start]];
  const push = (c: number, i: number) => {
    heap.push([c, i]);
    let k = heap.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if ((heap[p] as [number, number])[0] <= c) break;
      [heap[p], heap[k]] = [heap[k] as [number, number], heap[p] as [number, number]];
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0] as [number, number];
    const last = heap.pop() as [number, number];
    if (heap.length > 0) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && (heap[l] as [number, number])[0] < (heap[m] as [number, number])[0])
          m = l;
        if (r < heap.length && (heap[r] as [number, number])[0] < (heap[m] as [number, number])[0])
          m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k] as [number, number], heap[m] as [number, number]];
        k = m;
      }
    }
    return top;
  };
  while (heap.length > 0) {
    const [c, i] = pop();
    if (c > (cost[i] as number)) continue;
    const x = i % size;
    const y = Math.floor(i / size);
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      if (!isWater(terrain, size, { x: nx, y: ny })) continue;
      const j = tileIndex(nx, ny, size);
      const nc = c + 1 + shore(nx, ny) * 1.5;
      if (nc < (cost[j] as number)) {
        cost[j] = nc;
        prev[j] = i;
        push(nc, j);
      }
    }
  }
  // Meilleure case de chaque bord.
  const last = size - 1;
  const best = [-1, -1, -1, -1];
  for (let k = 0; k < size; k++) {
    const edges: [number, number][] = [
      [0, tileIndex(k, 0, size)],
      [1, tileIndex(last, k, size)],
      [2, tileIndex(k, last, size)],
      [3, tileIndex(0, k, size)],
    ];
    for (const [e, i] of edges) {
      const b = best[e] as number;
      if ((cost[i] as number) < Infinity && (b < 0 || (cost[i] as number) < (cost[b] as number)))
        best[e] = i;
    }
  }
  const routes: Tile[][] = [];
  for (const b of best) {
    if (b < 0) continue;
    const path: Tile[] = [];
    for (let i = b; i >= 0; i = prev[i] as number)
      path.push({ x: i % size, y: Math.floor(i / size) });
    routes.push(path);
  }
  return routes;
}

/** Problème de pose propre au port (quai sur l'eau, eau navigable), ou undefined. */
export function portPlacementProblem(
  terrain: Uint8Array,
  x: number,
  y: number,
  size = MAP_SIZE,
): string | undefined {
  const side = quaySide(terrain, { x, y }, size);
  if (side < 0) return 'Le quai doit border l’eau (un côté entier ou presque)';
  if (bargeRoutes(terrain, { x, y }, side, size).length === 0)
    return 'Cette eau ne mène nulle part : posez le port sur la rivière';
  return undefined;
}
