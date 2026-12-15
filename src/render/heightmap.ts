import { Terrain } from '../shared/world';
import { TILE_M } from './iso';

/** Maille du relief en mètres : 4 × 4 mailles par case. */
export const MESH_M = 4;
export const SUB = TILE_M / MESH_M;
/** Altitude de la surface de l'eau (m). */
export const WATER_LEVEL = 0;

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bruit de valeur lissé, entre 0 et 1, période `cell` (m). */
function valueNoise(x: number, y: number, cell: number, seed: number): number {
  const fx = x / cell;
  const fy = y / cell;
  const xi = Math.floor(fx);
  const yi = Math.floor(fy);
  const tx = fx - xi;
  const ty = fy - yi;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Relief de la carte, purement visuel pour l'instant : déduit de la grille de terrain
 * (eau / terre) et de la graine. Plaine presque plate, collines douces loin de l'eau,
 * berges basses et lit de rivière sous le niveau de l'eau.
 */
export class Heightmap {
  /** Nombre de sommets par côté. */
  readonly verts: number;
  /** Altitude réelle du sol à chaque sommet (sous l'eau : négative). */
  readonly ground: Float32Array;

  constructor(
    terrain: Uint8Array,
    readonly size: number,
    seed: number,
  ) {
    const n = size * SUB + 1;
    this.verts = n;
    const isWater = (tx: number, ty: number) => {
      const cx = Math.max(0, Math.min(size - 1, tx));
      const cy = Math.max(0, Math.min(size - 1, ty));
      return terrain[cy * size + cx] === Terrain.Water;
    };

    // Pour chaque sommet : touche-t-il de l'eau, est-il entièrement dans l'eau ?
    const any = new Uint8Array(n * n);
    const all = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) {
      const tys = j % SUB === 0 ? [j / SUB - 1, j / SUB] : [Math.floor(j / SUB)];
      for (let i = 0; i < n; i++) {
        const txs = i % SUB === 0 ? [i / SUB - 1, i / SUB] : [Math.floor(i / SUB)];
        let a = 0;
        let b = 1;
        for (const ty of tys) {
          for (const tx of txs) {
            const w = isWater(tx, ty);
            if (w) a = 1;
            else b = 0;
          }
        }
        any[j * n + i] = a;
        all[j * n + i] = b;
      }
    }

    // Distances (m) : de la terre vers l'eau et de l'eau vers la terre.
    const toWater = distanceField(any, n);
    const toLand = distanceField(
      all.map((v) => 1 - v),
      n,
    );

    // Part d'eau autour de chaque sommet (rayon 12 m) : sert à arrondir les angles des
    // berges. La terre peut gagner sur les cases d'eau, jamais l'inverse.
    const wet = boxBlur(all, n, 3);

    const ground = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const x = i * MESH_M;
        const y = j * MESH_M;
        if (all[k]) {
          const w = (wet[k] ?? 1) + (valueNoise(x, y, 10, seed + 3) - 0.5) * 0.3;
          ground[k] =
            w < 0.5
              ? WATER_LEVEL + 0.15 + (0.5 - w) * 2
              : WATER_LEVEL - 0.6 - Math.min(toLand[k] ?? 0, 16) * 0.12;
          continue;
        }
        const d = toWater[k] ?? 0;
        const hills =
          Math.max(0, 9 * (valueNoise(x, y, 120, seed) - 0.35)) +
          1.5 * valueNoise(x, y, 40, seed + 1) +
          0.5 * valueNoise(x, y, 14, seed + 2);
        ground[k] = WATER_LEVEL + 0.45 + Math.min(d, 60) * 0.03 + hills * smoothstep(4, 64, d);
      }
    }
    this.ground = ground;
  }

  /** Altitude affichée d'un sommet : le sol, ou la surface de l'eau au-dessus du lit. */
  vertexZ(i: number, j: number): number {
    return Math.max(WATER_LEVEL, this.vertexGround(i, j));
  }

  vertexGround(i: number, j: number): number {
    const n = this.verts;
    const ci = Math.max(0, Math.min(n - 1, i));
    const cj = Math.max(0, Math.min(n - 1, j));
    return this.ground[cj * n + ci] ?? 0;
  }

  /** Altitude affichée au point (x, y) en mètres (interpolation bilinéaire). */
  heightAt(x: number, y: number): number {
    const u = Math.max(0, Math.min(this.verts - 1.000001, x / MESH_M));
    const v = Math.max(0, Math.min(this.verts - 1.000001, y / MESH_M));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const a = this.vertexZ(i, j) * (1 - fu) + this.vertexZ(i + 1, j) * fu;
    const b = this.vertexZ(i, j + 1) * (1 - fu) + this.vertexZ(i + 1, j + 1) * fu;
    return a * (1 - fv) + b * fv;
  }
}

/** Distance (m) de chaque sommet au plus proche sommet marqué, par chanfrein en deux passes. */
function distanceField(seeds: Uint8Array, n: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(n * n);
  for (let k = 0; k < d.length; k++) d[k] = seeds[k] ? 0 : INF;
  const s = MESH_M;
  const diag = MESH_M * Math.SQRT2;
  const relax = (k: number, other: number, w: number) => {
    const v = (d[other] ?? INF) + w;
    if (v < (d[k] ?? INF)) d[k] = v;
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (i > 0) relax(k, k - 1, s);
      if (j > 0) {
        relax(k, k - n, s);
        if (i > 0) relax(k, k - n - 1, diag);
        if (i < n - 1) relax(k, k - n + 1, diag);
      }
    }
  }
  for (let j = n - 1; j >= 0; j--) {
    for (let i = n - 1; i >= 0; i--) {
      const k = j * n + i;
      if (i < n - 1) relax(k, k + 1, s);
      if (j < n - 1) {
        relax(k, k + n, s);
        if (i < n - 1) relax(k, k + n + 1, diag);
        if (i > 0) relax(k, k + n - 1, diag);
      }
    }
  }
  return d;
}

/** Moyenne de chaque sommet sur un carré de (2r + 1)² sommets. */
function boxBlur(src: Uint8Array, n: number, r: number): Float32Array {
  const tmp = new Float32Array(n * n);
  const out = new Float32Array(n * n);
  const at = (arr: ArrayLike<number>, i: number, j: number) =>
    arr[Math.max(0, Math.min(n - 1, j)) * n + Math.max(0, Math.min(n - 1, i))] ?? 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let d = -r; d <= r; d++) s += at(src, i + d, j);
      tmp[j * n + i] = s / (2 * r + 1);
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let d = -r; d <= r; d++) s += at(tmp, i, j + d);
      out[j * n + i] = s / (2 * r + 1);
    }
  }
  return out;
}
