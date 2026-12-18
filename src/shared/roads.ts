import { BRIDGE_FACTOR, ROAD_SPECS, RoadType, type BuiltRoad, roadsConnect } from './traffic';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';

/** Coût par tuile d'une rue, en §. */
export const ROAD_COST = ROAD_SPECS[RoadType.Street].cost;
export const BRIDGE_COST = ROAD_COST * BRIDGE_FACTOR;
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

/** Coût de construction d'une voie sur ce chemin (cases déjà de ce type gratuites). */
export function roadPathCost(
  path: readonly Tile[],
  terrain: Uint8Array,
  roads: Uint8Array,
  size = MAP_SIZE,
  type: BuiltRoad = RoadType.Street,
): number {
  const unit = ROAD_SPECS[type].cost;
  let cost = 0;
  for (const { x, y } of path) {
    if (!inBounds(x, y, size)) continue;
    const i = tileIndex(x, y, size);
    if (roads[i] === type) continue;
    cost += terrain[i] === Terrain.Water ? unit * BRIDGE_FACTOR : unit;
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
  const own = roads[tileIndex(x, y, size)] ?? 0;
  const has = (tx: number, ty: number) =>
    inBounds(tx, ty, size) && roadsConnect(own, roads[tileIndex(tx, ty, size)] ?? 0);
  let mask = 0;
  if (has(x, y - 1)) mask |= Dir.N;
  if (has(x + 1, y)) mask |= Dir.E;
  if (has(x, y + 1)) mask |= Dir.S;
  if (has(x - 1, y)) mask |= Dir.W;
  return mask;
}

/**
 * Chemin de cases voisines (sans pas en diagonale) qui suit la courbe de Bézier quadratique
 * allant de `a` à `b` en tirant vers `bend`. Avec `bend` sur la droite [a, b], on obtient une
 * ligne droite à n'importe quel angle (diagonale en escalier). L'affichage lisse ensuite ce
 * chemin en vraie courbe (voir roadCurves) : pour cela, les marches de l'escalier sont
 * réparties le plus régulièrement possible.
 */
export function planCurve(a: Tile, bend: Tile, b: Tile): Tile[] {
  const length = Math.hypot(bend.x - a.x, bend.y - a.y) + Math.hypot(b.x - bend.x, b.y - bend.y);
  // Points serrés le long de la courbe (un tous les dixièmes de case environ).
  const count = Math.max(2, Math.ceil(length * 10));
  const sx = new Float64Array(count + 1);
  const sy = new Float64Array(count + 1);
  for (let k = 0; k <= count; k++) {
    const t = k / count;
    const u = 1 - t;
    sx[k] = u * u * a.x + 2 * u * t * bend.x + t * t * b.x;
    sy[k] = u * u * a.y + 2 * u * t * bend.y + t * t * b.y;
  }
  // On avance case par case vers la voisine la plus proche de la courbe, sans jamais reculer
  // le long de la courbe : les marches de l'escalier tombent au plus près de la vraie ligne.
  const path: Tile[] = [{ x: a.x, y: a.y }];
  const seen = new Set([`${a.x},${a.y}`]);
  let x = a.x;
  let y = a.y;
  let j = 0;
  const window = 40;
  for (let guard = 0; (x !== b.x || y !== b.y) && guard < count * 4; guard++) {
    let best: { x: number; y: number; d: number; k: number } | undefined;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (seen.has(`${nx},${ny}`)) continue;
      let d = Infinity;
      let kk = j;
      for (let k = j; k <= Math.min(count, j + window); k++) {
        const e = Math.hypot((sx[k] as number) - nx, (sy[k] as number) - ny);
        if (e < d) {
          d = e;
          kk = k;
        }
      }
      // À distance égale, on préfère la case qui avance le plus le long de la courbe.
      if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) < 1e-9 && kk > best.k)) {
        best = { x: nx, y: ny, d, k: kk };
      }
    }
    if (!best) break;
    x = best.x;
    y = best.y;
    j = best.k;
    seen.add(`${x},${y}`);
    path.push({ x, y });
  }
  return path;
}

/**
 * Un pont doit rester droit : sur un tracé courbe, chaque passage sur l'eau doit suivre
 * une seule rangée ou colonne, et y arriver dans l'axe. Renvoie le problème, ou null.
 */
export function crookedBridge(
  path: readonly Tile[],
  terrain: Uint8Array,
  size = MAP_SIZE,
): string | null {
  const wet = (t: Tile | undefined) =>
    !!t && inBounds(t.x, t.y, size) && terrain[tileIndex(t.x, t.y, size)] === Terrain.Water;
  let k = 0;
  while (k < path.length) {
    if (!wet(path[k])) {
      k++;
      continue;
    }
    let end = k;
    while (wet(path[end + 1])) end++;
    // Le passage sur l'eau, plus une case de berge de chaque côté.
    const run = path.slice(Math.max(0, k - 1), end + 2);
    const sameX = run.every((t) => t.x === run[0]?.x);
    const sameY = run.every((t) => t.y === run[0]?.y);
    if (!sameX && !sameY) return 'Un pont doit être droit';
    k = end + 1;
  }
  return null;
}
