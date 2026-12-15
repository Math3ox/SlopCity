/** Largeur et hauteur d'une tuile en losange, en pixels, au zoom 1. */
export const TILE_W = 64;
export const TILE_H = 32;

/** Position à l'écran (dans le monde) du sommet haut du losange de la tuile (x, y). */
export function tileToWorld(x: number, y: number): { x: number; y: number } {
  return { x: (x - y) * (TILE_W / 2), y: (x + y) * (TILE_H / 2) };
}

/** Tuile qui contient le point du monde (px, py). */
export function worldToTile(px: number, py: number): { x: number; y: number } {
  const a = px / (TILE_W / 2);
  const b = py / (TILE_H / 2);
  return { x: Math.floor((a + b) / 2), y: Math.floor((b - a) / 2) };
}
