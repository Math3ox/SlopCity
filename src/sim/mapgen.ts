import { MAP_SIZE, Terrain, tileIndex } from '../shared/world';

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bruit de valeur lissé : grille aléatoire grossière interpolée. */
export function valueNoise(size: number, cell: number, rng: () => number): Float32Array {
  const grid = Math.ceil(size / cell) + 2;
  const lattice = new Float32Array(grid * grid);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng();
  const out = new Float32Array(size * size);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const gy = Math.floor(y / cell);
    const ty = smooth((y % cell) / cell);
    for (let x = 0; x < size; x++) {
      const gx = Math.floor(x / cell);
      const tx = smooth((x % cell) / cell);
      const v00 = lattice[gy * grid + gx] ?? 0;
      const v10 = lattice[gy * grid + gx + 1] ?? 0;
      const v01 = lattice[(gy + 1) * grid + gx] ?? 0;
      const v11 = lattice[(gy + 1) * grid + gx + 1] ?? 0;
      const top = v00 + (v10 - v00) * tx;
      const bottom = v01 + (v11 - v01) * tx;
      out[y * size + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

/**
 * Génère le terrain : de l'herbe, quelques lacs et une rivière, avec du sable sur les berges.
 * Même graine = même carte.
 */
export function generateTerrain(seed: number, size = MAP_SIZE): Uint8Array {
  const rng = createRng(seed);
  const coarse = valueNoise(size, 32, rng);
  const fine = valueNoise(size, 8, rng);
  const terrain = new Uint8Array(size * size);

  // Lacs : là où le bruit est bas.
  for (let i = 0; i < terrain.length; i++) {
    const h = (coarse[i] ?? 0) * 0.75 + (fine[i] ?? 0) * 0.25;
    terrain[i] = h < 0.28 ? Terrain.Water : Terrain.Grass;
  }

  // Rivière qui serpente du nord au sud.
  let rx = Math.floor(size * (0.3 + rng() * 0.4));
  for (let y = 0; y < size; y++) {
    rx += Math.round((rng() - 0.5) * 2);
    rx = Math.max(3, Math.min(size - 4, rx));
    for (let dx = -1; dx <= 1; dx++) terrain[tileIndex(rx + dx, y, size)] = Terrain.Water;
  }

  // Sable sur les tuiles d'herbe qui touchent l'eau.
  const copy = terrain.slice();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (copy[tileIndex(x, y, size)] !== Terrain.Grass) continue;
      const nearWater =
        (x > 0 && copy[tileIndex(x - 1, y, size)] === Terrain.Water) ||
        (x < size - 1 && copy[tileIndex(x + 1, y, size)] === Terrain.Water) ||
        (y > 0 && copy[tileIndex(x, y - 1, size)] === Terrain.Water) ||
        (y < size - 1 && copy[tileIndex(x, y + 1, size)] === Terrain.Water);
      if (nearWater) terrain[tileIndex(x, y, size)] = Terrain.Sand;
    }
  }
  return terrain;
}

/**
 * Place des forêts sur l'herbe : 0 = aucun arbre, 1 à 3 = densité.
 * Les forêts suivent un bruit lisse pour former des bosquets plutôt qu'un semis uniforme.
 */
export function generateTrees(seed: number, terrain: Uint8Array, size = MAP_SIZE): Uint8Array {
  const rng = createRng(seed ^ 0x5eed7);
  const coarse = valueNoise(size, 16, rng);
  const fine = valueNoise(size, 4, rng);
  const trees = new Uint8Array(size * size);
  for (let i = 0; i < trees.length; i++) {
    if (terrain[i] !== Terrain.Grass) continue;
    const f = (coarse[i] ?? 0) * 0.7 + (fine[i] ?? 0) * 0.3;
    if (f > 0.68) trees[i] = 3;
    else if (f > 0.62) trees[i] = 2;
    else if (f > 0.57 || rng() < 0.015) trees[i] = 1;
  }
  return trees;
}

/** Valeur pseudo-aléatoire (0 à 1) attachée à un point de la grille, sans état. */
function hash01(seed: number, gx: number, gy: number, salt: number): number {
  let h =
    Math.imul(gx | 0, 0x27d4eb2d) ^ Math.imul(gy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h ^= Math.imul(salt, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/**
 * Bruit de valeur en coordonnées de région : deux villes voisines lisent les mêmes
 * points de grille le long de leur frontière, le terrain se raccorde donc sans couture.
 */
function regionNoise(
  seed: number,
  x0: number,
  y0: number,
  w: number,
  cell: number,
  salt: number,
): Float32Array {
  const out = new Float32Array(w * w);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < w; y++) {
    const gyf = (y0 + y) / cell;
    const gy = Math.floor(gyf);
    const ty = smooth(gyf - gy);
    for (let x = 0; x < w; x++) {
      const gxf = (x0 + x) / cell;
      const gx = Math.floor(gxf);
      const tx = smooth(gxf - gx);
      const v00 = hash01(seed, gx, gy, salt);
      const v10 = hash01(seed, gx + 1, gy, salt);
      const v01 = hash01(seed, gx, gy + 1, salt);
      const v11 = hash01(seed, gx + 1, gy + 1, salt);
      const top = v00 + (v10 - v00) * tx;
      const bottom = v01 + (v11 - v01) * tx;
      out[y * w + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

/**
 * Tracé de la rivière de la région : abscisse (en cases de région) pour chaque ligne,
 * de la première à la dernière ligne de la région. Même graine = même rivière.
 */
export function regionRiver(seed: number, height: number): Int32Array {
  const rng = createRng(seed ^ 0x51f3a);
  const xs = new Int32Array(height);
  const base = height * (0.3 + rng() * 0.4);
  const phase = rng() * Math.PI * 2;
  let drift = 0;
  for (let y = 0; y < height; y++) {
    drift += Math.round((rng() - 0.5) * 2);
    drift = Math.max(-40, Math.min(40, drift));
    xs[y] = Math.round(base + Math.sin(y / 70 + phase) * 26 + drift);
  }
  return xs;
}

/**
 * Terrain d'une ville de région, en case (cx, cy) d'une région de `regionTiles` cases
 * de côté : lacs et rivière se prolongent chez les voisines.
 */
export function generateRegionTerrain(
  seed: number,
  cx: number,
  cy: number,
  size = MAP_SIZE,
  regionTiles = size * 4,
): Uint8Array {
  // On calcule une bordure d'une case de plus pour poser le sable au bon endroit à la frontière.
  const w = size + 2;
  const x0 = cx * size - 1;
  const y0 = cy * size - 1;
  const coarse = regionNoise(seed, x0, y0, w, 32, 1);
  const fine = regionNoise(seed, x0, y0, w, 8, 2);
  const river = regionRiver(seed, regionTiles);
  const big = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    const rx = river[Math.max(0, Math.min(regionTiles - 1, y0 + y))] ?? 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const h = (coarse[i] ?? 0) * 0.75 + (fine[i] ?? 0) * 0.25;
      const gx = x0 + x;
      big[i] = h < 0.28 || Math.abs(gx - rx) <= 1 ? Terrain.Water : Terrain.Grass;
    }
  }
  const terrain = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const bi = (y + 1) * w + (x + 1);
      let t = big[bi] ?? 0;
      if (
        t === Terrain.Grass &&
        (big[bi - 1] === Terrain.Water ||
          big[bi + 1] === Terrain.Water ||
          big[bi - w] === Terrain.Water ||
          big[bi + w] === Terrain.Water)
      ) {
        t = Terrain.Sand;
      }
      terrain[tileIndex(x, y, size)] = t;
    }
  }
  return terrain;
}
