/**
 * Projection isométrique 2:1 au pixel près.
 *
 * Échelle validée : 1 m le long d'un axe = 3,5 px horizontaux et 1,75 px verticaux,
 * 1 m de hauteur = 3,5 px. Une case de 16 m fait donc 112 × 56 px au zoom 1.
 */

/** Taille d'une case en mètres. */
export const TILE_M = 16;
/** Pixels horizontaux par mètre le long d'un axe (et pixels par mètre de hauteur). */
export const PX_PER_M = 3.5;

/** Largeur et hauteur d'une tuile en losange, en pixels, au zoom 1. */
export const TILE_W = TILE_M * PX_PER_M * 2;
export const TILE_H = TILE_W / 2;

/** Position à l'écran (dans le monde) du sommet haut du losange de la tuile (x, y), à l'altitude z (m). */
export function tileToWorld(x: number, y: number, z = 0): { x: number; y: number } {
  return { x: (x - y) * (TILE_W / 2), y: (x + y) * (TILE_H / 2) - z * PX_PER_M };
}

/** Projection d'un point (x, y, z) en mètres. */
export function metresToWorld(x: number, y: number, z = 0): { x: number; y: number } {
  return tileToWorld(x / TILE_M, y / TILE_M, z);
}

/** Point au sol (en mètres) projeté en (px, py), pour une altitude z donnée. */
export function worldToMetres(px: number, py: number, z = 0): { x: number; y: number } {
  const a = px / PX_PER_M; // x - y
  const b = (py + z * PX_PER_M) / (PX_PER_M / 2); // x + y
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

/** Tuile qui contient le point du monde (px, py), sur un sol plat à l'altitude 0. */
export function worldToTile(px: number, py: number): { x: number; y: number } {
  const a = px / (TILE_W / 2);
  const b = py / (TILE_H / 2);
  return { x: Math.floor((a + b) / 2), y: Math.floor((b - a) / 2) };
}

/**
 * Point du relief sous le pixel (px, py) : on part du sol à z = 0 et on corrige
 * l'altitude quelques fois. Converge vite tant que les pentes restent douces.
 */
export function pickGround(
  px: number,
  py: number,
  heightAt: (x: number, y: number) => number,
): { x: number; y: number } {
  let z = 0;
  let p = worldToMetres(px, py, z);
  for (let i = 0; i < 6; i++) {
    z = heightAt(p.x, p.y);
    p = worldToMetres(px, py, z);
  }
  return p;
}

/** Altitude du sol (m) en un point (x, y) en mètres ; plat tant que le relief n'est pas chargé. */
let groundHeight: (x: number, y: number) => number = () => 0;

export function setGroundHeight(fn: (x: number, y: number) => number): void {
  groundHeight = fn;
}

/** Comme tileToWorld, mais posé sur le relief (coordonnées en tuiles). */
export function groundToWorld(x: number, y: number): { x: number; y: number } {
  return tileToWorld(x, y, groundHeight(x * TILE_M, y * TILE_M));
}

/** Facteur entre l'ancienne case de 64 px et la case actuelle, pour les dessins provisoires. */
export const LEGACY_SCALE = TILE_W / 64;
