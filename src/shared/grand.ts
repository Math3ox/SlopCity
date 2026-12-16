import type { Tile } from './roads';
import { GRAND_KEYS, GRAND_PROJECTS, type GrandKey } from './region';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';

/**
 * Grands projets sur la carte de la ville : toutes les tuiles de l'emprise valent
 * `encodeGrand(genre)` dans le calque des bâtiments (type 13 sur les 4 bits hauts, genre sur
 * les 4 bits bas) ; le coin est la première de ces tuiles. Règles : sim-rs/src/grand.rs.
 */
export const GRAND_STRUCTURE = 13;

/** Prix du site payé par la ville hôte à la pose (copie de sim-rs/src/grand.rs). */
export const GRAND_SITE_COST: Record<GrandKey, number> = {
  aeroport: 6000,
  port: 4000,
  universite: 4000,
};

export function encodeGrand(kind: number): number {
  return (GRAND_STRUCTURE << 4) | kind;
}

/** Genre du grand projet qui occupe la tuile (valeur du calque), ou -1. */
export function grandKindOf(value: number): number {
  return value >> 4 === GRAND_STRUCTURE ? value & 15 : -1;
}

export function grandKey(kind: number): GrandKey | undefined {
  return GRAND_KEYS[kind];
}

/** Coin haut du grand projet de ce genre, s'il est sur la carte. */
export function grandOrigin(structures: Uint8Array, kind: number, size = MAP_SIZE): Tile | null {
  const i = structures.indexOf(encodeGrand(kind));
  return i < 0 ? null : { x: i % size, y: Math.floor(i / size) };
}

/** Tuiles de l'emprise posée avec son coin en (x, y). */
export function grandFootprint(kind: number, x: number, y: number): Tile[] {
  const key = grandKey(kind);
  if (!key) return [];
  const { w, h } = GRAND_PROJECTS[key];
  const out: Tile[] = [];
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) out.push({ x: x + dx, y: y + dy });
  return out;
}

/** Problème visible sur la carte (place libre, eau pour le port) ; la simulation tranche. */
export function grandPlacementProblem(
  kind: number,
  x: number,
  y: number,
  terrain: Uint8Array,
  roads: Uint8Array,
  structures: Uint8Array,
  size = MAP_SIZE,
): string | undefined {
  const tiles = grandFootprint(kind, x, y);
  for (const t of tiles) {
    if (!inBounds(t.x, t.y, size)) return 'Hors de la carte';
    const i = tileIndex(t.x, t.y, size);
    if (terrain[i] === Terrain.Water) return 'Impossible sur l’eau';
    if (roads[i]) return 'Une route est sur le passage';
    if (structures[i]) return 'Un bâtiment est déjà là';
  }
  if (grandKey(kind) === 'port') {
    const inside = new Set(tiles.map((t) => tileIndex(t.x, t.y, size)));
    let n = 0;
    for (const t of tiles) {
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = t.x + dx;
        const ny = t.y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const j = tileIndex(nx, ny, size);
        if (!inside.has(j) && terrain[j] === Terrain.Water) n++;
      }
    }
    if (n < 3) return 'Le port doit border l’eau';
  }
  return undefined;
}
