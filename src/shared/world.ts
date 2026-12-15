/** Taille de la carte en tuiles (carrée). */
export const MAP_SIZE = 128;

/** Types de terrain stockés dans la grille, un octet par tuile. */
export const Terrain = {
  Grass: 0,
  Water: 1,
  Sand: 2,
} as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];

/** Index d'une tuile dans les tableaux typés de la carte. */
export function tileIndex(x: number, y: number, size = MAP_SIZE): number {
  return y * size + x;
}

export function inBounds(x: number, y: number, size = MAP_SIZE): boolean {
  return x >= 0 && y >= 0 && x < size && y < size;
}
