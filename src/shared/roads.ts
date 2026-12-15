import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';

/** Coût par tuile, en §. */
export const ROAD_COST = 10;
export const BRIDGE_COST = 50;
export const BULLDOZE_COST = 2;

/** Bits de connexion d'une route vers ses voisines. */
export const Dir = { N: 1, E: 2, S: 4, W: 8 } as const;

export interface Tile {
  x: number;
  y: number;
}

/**
 * Chemin en ligne droite ou en L entre deux tuiles (incluses).
 * On suit d'abord l'axe le plus long, puis l'autre.
 */
export function planLine(a: Tile, b: Tile): Tile[] {
  const path: Tile[] = [];
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  const xFirst = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  let x = a.x;
  let y = a.y;
  path.push({ x, y });
  if (xFirst) {
    while (x !== b.x) path.push({ x: (x += dx), y });
    while (y !== b.y) path.push({ x, y: (y += dy) });
  } else {
    while (y !== b.y) path.push({ x, y: (y += dy) });
    while (x !== b.x) path.push({ x: (x += dx), y });
  }
  return path;
}

/** Toutes les tuiles du rectangle entre deux coins (inclus). */
export function planRect(a: Tile, b: Tile): Tile[] {
  const out: Tile[] = [];
  for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) {
    for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) out.push({ x, y });
  }
  return out;
}

/** Coût de construction d'une route sur ce chemin (tuiles déjà routières gratuites). */
export function roadPathCost(
  path: readonly Tile[],
  terrain: Uint8Array,
  roads: Uint8Array,
  size = MAP_SIZE,
): number {
  let cost = 0;
  for (const { x, y } of path) {
    if (!inBounds(x, y, size)) continue;
    const i = tileIndex(x, y, size);
    if (roads[i]) continue;
    cost += terrain[i] === Terrain.Water ? BRIDGE_COST : ROAD_COST;
  }
  return cost;
}

/** Coût de démolition des routes présentes dans la zone. */
export function bulldozeCost(tiles: readonly Tile[], roads: Uint8Array, size = MAP_SIZE): number {
  let cost = 0;
  for (const { x, y } of tiles) {
    if (inBounds(x, y, size) && roads[tileIndex(x, y, size)]) cost += BULLDOZE_COST;
  }
  return cost;
}

/** Connexions de la route en (x, y) vers ses quatre voisines, en bits Dir. */
export function roadMask(roads: Uint8Array, x: number, y: number, size = MAP_SIZE): number {
  const has = (tx: number, ty: number) =>
    inBounds(tx, ty, size) && roads[tileIndex(tx, ty, size)] !== 0;
  let mask = 0;
  if (has(x, y - 1)) mask |= Dir.N;
  if (has(x + 1, y)) mask |= Dir.E;
  if (has(x, y + 1)) mask |= Dir.S;
  if (has(x - 1, y)) mask |= Dir.W;
  return mask;
}
