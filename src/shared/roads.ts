import { BRIDGE_FACTOR, ROAD_SPECS, RoadType, type BuiltRoad, roadsConnect } from './traffic';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';
import { BRIDGE_SPECS, type BridgeStyle } from './bridges';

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

/**
 * Autoroute régionale : deux cases de large, une chaussée par sens. Chaque case du tracé
 * reçoit sa jumelle à droite de l'axe suivi (y + 1 le long de x, x + 1 le long de y) ;
 * au coude d'un tracé en L, les deux.
 */
export function widenPath(path: readonly Tile[]): Tile[] {
  const out: Tile[] = [];
  const seen = new Set<string>();
  const add = (x: number, y: number) => {
    const k = `${x},${y}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ x, y });
  };
  path.forEach((t, i) => {
    add(t.x, t.y);
    const prev = path[i - 1];
    const next = path[i + 1];
    const alongX = (o?: Tile) => o !== undefined && o.y === t.y;
    const alongY = (o?: Tile) => o !== undefined && o.x === t.x;
    const lone = !prev && !next;
    if (lone || alongX(prev) || alongX(next)) add(t.x, t.y + 1);
    if (alongY(prev) || alongY(next)) add(t.x + 1, t.y);
    if ((alongX(prev) && alongY(next)) || (alongY(prev) && alongX(next))) add(t.x + 1, t.y + 1);
  });
  return out;
}

/** Toutes les tuiles du rectangle entre deux coins (inclus). */
export function planRect(a: Tile, b: Tile): Tile[] {
  const out: Tile[] = [];
  for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) {
    for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) out.push({ x, y });
  }
  return out;
}

/**
 * Coût de construction d'une voie sur ce chemin (cases déjà de ce type gratuites), même
 * calcul que la simulation : cases sur l'eau au prix du pont choisi, et avec l'outil pont
 * (`elevated`), tout le tracé sauf ses deux bouts.
 */
export function roadPathCost(
  path: readonly Tile[],
  terrain: Uint8Array,
  roads: Uint8Array,
  size = MAP_SIZE,
  type: BuiltRoad = RoadType.Street,
  style = 0,
  elevated = false,
): number {
  const unit = ROAD_SPECS[type].cost;
  const bridge = unit * BRIDGE_FACTOR * (BRIDGE_SPECS[(style & 15) as BridgeStyle]?.factor ?? 1);
  let cost = 0;
  path.forEach(({ x, y }, k) => {
    if (!inBounds(x, y, size)) return;
    const i = tileIndex(x, y, size);
    const end = k === 0 || k === path.length - 1;
    const onBridge = terrain[i] === Terrain.Water || (elevated && !end);
    if (roads[i] === type && !elevated) return;
    cost += onBridge ? bridge : unit;
  });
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
 * Code d'une case de route pour l'affichage du sol : 16 × type + connexions (bits Dir).
 * Une autoroute régionale de deux cases de large devient une chaussée (types 6 à 9 :
 * 6 + côté de sa jumelle N, E, S, O) dont le masque ne garde que les bras dans l'axe.
 * Un bloc ambigu (coude, carrefour) garde le type 5, dessiné comme une dalle d'enrobé.
 */
export function roadCode(roads: Uint8Array, x: number, y: number, size = MAP_SIZE): number {
  const own = roads[tileIndex(x, y, size)] ?? 0;
  if (!own) return 0;
  const mask = roadMask(roads, x, y, size);
  if (own !== RoadType.Regional) return 16 * own + mask;
  const reg = (tx: number, ty: number) =>
    inBounds(tx, ty, size) && roads[tileIndex(tx, ty, size)] === RoadType.Regional;
  // Longueur de la régionale dans chaque axe autour de la case (jusqu'à 4 de chaque côté).
  const run = (dx: number, dy: number) => {
    let k = 0;
    for (let s = 1; s <= 4 && reg(x + dx * s, y + dy * s); s++) k++;
    for (let s = 1; s <= 4 && reg(x - dx * s, y - dy * s); s++) k++;
    return k;
  };
  const rx = run(1, 0);
  const ry = run(0, 1);
  let partner = -1;
  if (rx > ry) {
    // Chaussée le long de x : la jumelle est au nord ou au sud.
    const n = reg(x, y - 1);
    const s = reg(x, y + 1);
    if (n !== s) partner = n ? 0 : 2;
  } else if (ry > rx) {
    const e = reg(x + 1, y);
    const w = reg(x - 1, y);
    if (e !== w) partner = e ? 1 : 3;
  }
  if (partner < 0) return 16 * own + mask;
  const axis = partner === 0 || partner === 2 ? Dir.E | Dir.W : Dir.N | Dir.S;
  return 16 * (6 + partner) + (mask & axis);
}
