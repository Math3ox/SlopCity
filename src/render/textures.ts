import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import { Terrain } from '../shared/world';

/**
 * Textures du terrain et des arbres, générées au démarrage dans une seule planche
 * (un seul envoi à la carte graphique, un seul lot de dessin).
 *
 * Tout est dessiné en double résolution (losange de 128×64 px) puis affiché à
 * l'échelle 0,5, pour rester net au zoom ×2. Les mipmaps gardent l'image propre
 * quand on dézoome.
 */

/** Facteur de résolution des textures par rapport au monde. */
export const TEXTURE_SCALE = 2;

const DIAMOND_W = 64 * TEXTURE_SCALE;
const DIAMOND_H = 32 * TEXTURE_SCALE;
/** Débord autour du losange, pour éviter les fentes entre tuiles. */
const BLEED = 2;
const CELL_W = DIAMOND_W + BLEED * 2;
const CELL_H = DIAMOND_H + BLEED * 2;
/** Marge entre les cases de la planche, pour que les mipmaps ne bavent pas. */
const GUTTER = 8;
const ATLAS_SIZE = 1024;
const TILES_PER_ROW = Math.floor(ATLAS_SIZE / (CELL_W + GUTTER));

const TREE_W = 48 * TEXTURE_SCALE;
const TREE_H = 64 * TEXTURE_SCALE;

export const BASE_VARIANTS = 4;
export const TREE_VARIANTS = 4;

/** Point d'ancrage du sommet haut du losange dans une case de tuile. */
export const TILE_ANCHOR = { x: (BLEED + DIAMOND_W / 2) / CELL_W, y: BLEED / CELL_H };
/** Point d'ancrage du pied de l'arbre. */
export const TREE_ANCHOR = { x: 0.5, y: 0.9 };

export interface TerrainTextures {
  /** base[terrain][variante] */
  base: Texture[][];
  /** overlay[terrain][masque N/E/S/W] : bordure de ce terrain qui déborde chez la voisine. */
  overlay: (Texture | undefined)[][];
  trees: Texture[];
}

type Rgb = [number, number, number];

// ---------------------------------------------------------------------------
// Bruit

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = x - xi;
  const ty = y - yi;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, seed: number): number {
  return (
    smoothNoise(x, y, seed) * 0.55 +
    smoothNoise(x * 2.1, y * 2.1, seed + 1) * 0.3 +
    smoothNoise(x * 4.3, y * 4.3, seed + 2) * 0.15
  );
}

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Couleurs des terrains, en fonction de la position (u, v) dans la tuile.
// u et v sont en tuiles ; px, py en pixels de texture pour le grain fin.

function grassColor(u: number, v: number, px: number, py: number, seed: number): Rgb {
  const n = fbm(u * 3, v * 3, seed);
  const blade = hash(px, py, seed + 7);
  let r = 92 + n * 34;
  let g = 146 + n * 34;
  let b = 64 + n * 14;
  if (blade > 0.93) {
    r += 18;
    g += 22;
    b += 6;
  } else if (blade < 0.07) {
    r -= 20;
    g -= 22;
    b -= 10;
  }
  return [r, g, b];
}

function sandColor(u: number, v: number, px: number, py: number, seed: number): Rgb {
  const n = fbm(u * 4, v * 4, seed);
  const grain = hash(px, py, seed + 3) * 14 - 7;
  return [214 + n * 18 + grain, 194 + n * 16 + grain, 140 + n * 12 + grain];
}

function waterColor(u: number, v: number, px: number, py: number, seed: number): Rgb {
  const n = fbm(u * 2.5, v * 2.5, seed);
  let r = 44 + n * 20;
  let g = 106 + n * 26;
  let b = 168 + n * 22;
  // Reflets : petits traits horizontaux à l'écran.
  const streak = smoothNoise(px / 14, py / 2.2, seed + 11);
  if (streak > 0.78) {
    const k = (streak - 0.78) * 4;
    r += 60 * k;
    g += 70 * k;
    b += 60 * k;
  }
  return [r, g, b];
}

const COLOR_FN: Record<number, typeof grassColor> = {
  [Terrain.Grass]: grassColor,
  [Terrain.Sand]: sandColor,
  [Terrain.Water]: waterColor,
};

// ---------------------------------------------------------------------------
// Peinture d'une case de tuile, pixel par pixel.

/** Pour chaque pixel de la case : couverture du losange et position (u, v) dans la tuile. */
function forEachTilePixel(
  cb: (px: number, py: number, u: number, v: number, coverage: number) => void,
): void {
  const cx = BLEED + DIAMOND_W / 2;
  const top = BLEED;
  // Distance du centre à un bord, mesurée perpendiculairement, en pixels.
  const edgeDist = ((DIAMOND_W / 2) * (DIAMOND_H / 2)) / Math.hypot(DIAMOND_W / 2, DIAMOND_H / 2);
  for (let py = 0; py < CELL_H; py++) {
    for (let px = 0; px < CELL_W; px++) {
      const a = (px + 0.5 - cx) / (DIAMOND_W / 2);
      const b = (py + 0.5 - top) / (DIAMOND_H / 2);
      const m = Math.abs(a) + Math.abs(b - 1);
      // +1,5 px de débord pour recouvrir les joints entre tuiles.
      const coverage = clamp((1 - m) * edgeDist + 1.5);
      if (coverage <= 0) continue;
      cb(px, py, (a + b) / 2, (b - a) / 2, coverage);
    }
  }
}

function paintBase(img: ImageData, terrain: number, seed: number): void {
  const color = COLOR_FN[terrain] ?? grassColor;
  forEachTilePixel((px, py, u, v, cov) => {
    const [r, g, b] = color(u, v, px, py, seed);
    const o = (py * CELL_W + px) * 4;
    img.data[o] = clamp(r, 0, 255);
    img.data[o + 1] = clamp(g, 0, 255);
    img.data[o + 2] = clamp(b, 0, 255);
    img.data[o + 3] = cov * 255;
  });
}

/**
 * Bordure du terrain `over` qui s'étend sur une tuile voisine, côté des bits du masque
 * (N = 1 : bord v = 0, E = 2 : u = 1, S = 4 : v = 1, W = 8 : u = 0).
 * Avec `foam`, ajoute une ligne d'écume là où la bordure rejoint l'eau.
 */
function paintOverlay(
  img: ImageData,
  over: number,
  mask: number,
  seed: number,
  foam: boolean,
): void {
  const color = COLOR_FN[over] ?? grassColor;
  const width = 0.3;
  forEachTilePixel((px, py, u, v, cov) => {
    const jitter = (fbm(u * 6, v * 6, seed + 5) - 0.5) * 0.14;
    let alpha = 0;
    if (mask & 1) alpha = Math.max(alpha, 1 - smoothstep(0, width, v + jitter));
    if (mask & 2) alpha = Math.max(alpha, 1 - smoothstep(0, width, 1 - u + jitter));
    if (mask & 4) alpha = Math.max(alpha, 1 - smoothstep(0, width, 1 - v + jitter));
    if (mask & 8) alpha = Math.max(alpha, 1 - smoothstep(0, width, u + jitter));
    let [r, g, b] = color(u, v, px, py, seed);
    let a = alpha;
    if (foam) {
      // Écume blanche juste au-delà du bord du sable.
      const f = smoothstep(0.02, 0.12, alpha) * (1 - smoothstep(0.18, 0.4, alpha));
      if (f > 0) {
        const k = f * 0.85;
        r = r * (1 - k) + 240 * k;
        g = g * (1 - k) + 248 * k;
        b = b * (1 - k) + 255 * k;
        a = Math.max(a, f * 0.7);
      }
      // Sable mouillé, plus sombre, près de l'eau.
      const wet = 1 - smoothstep(0.3, 0.7, alpha);
      r *= 1 - wet * 0.15;
      g *= 1 - wet * 0.15;
      b *= 1 - wet * 0.1;
    }
    if (a <= 0.002) return;
    const o = (py * CELL_W + px) * 4;
    img.data[o] = clamp(r, 0, 255);
    img.data[o + 1] = clamp(g, 0, 255);
    img.data[o + 2] = clamp(b, 0, 255);
    img.data[o + 3] = a * cov * 255;
  });
}

// ---------------------------------------------------------------------------
// Arbres, dessinés avec l'API Canvas 2D.

function paintTree(ctx: CanvasRenderingContext2D, x0: number, y0: number, variant: number): void {
  const s = TEXTURE_SCALE;
  const baseX = x0 + TREE_W / 2;
  const baseY = y0 + TREE_H * TREE_ANCHOR.y;
  ctx.save();
  // Ombre portée au sol, vers le bas à droite (soleil en haut à gauche).
  ctx.fillStyle = 'rgba(20, 40, 10, 0.32)';
  ctx.beginPath();
  ctx.ellipse(baseX + 5 * s, baseY - 1 * s, 13 * s, 5.5 * s, 0, 0, Math.PI * 2);
  ctx.fill();
  // Tronc.
  ctx.fillStyle = '#5b4030';
  ctx.fillRect(baseX - 1.5 * s, baseY - 14 * s, 3 * s, 14 * s);

  const conifer = variant >= 2;
  const palette = [
    ['#3f7a2c', '#5e9e3c', '#86c25a'],
    ['#4c7f24', '#6da336', '#9bc95a'],
    ['#2c5a34', '#3d7444', '#5d9461'],
    ['#2f5f2e', '#447a3c', '#67985a'],
  ][variant] ?? ['#3f7a2c', '#5e9e3c', '#86c25a'];
  const [dark, mid, light] = palette as [string, string, string];

  if (conifer) {
    const layers = 3;
    for (let i = 0; i < layers; i++) {
      const w = (14 - i * 3.5) * s;
      const yb = baseY - (10 + i * 9) * s;
      const h = 16 * s;
      const grad = ctx.createLinearGradient(baseX - w, 0, baseX + w, 0);
      grad.addColorStop(0, light);
      grad.addColorStop(0.45, mid);
      grad.addColorStop(1, dark);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX, yb - h);
      ctx.lineTo(baseX + w, yb);
      ctx.lineTo(baseX - w, yb);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    const blobs: [number, number, number][] = [
      [-6, -24, 9],
      [6, -23, 9],
      [0, -32, 10],
      [0, -21, 9],
    ];
    for (const [dx, dy, r] of blobs) {
      const cx = baseX + dx * s;
      const cy = baseY + dy * s;
      const grad = ctx.createRadialGradient(
        cx - r * 0.4 * s,
        cy - r * 0.45 * s,
        r * 0.1 * s,
        cx,
        cy,
        r * s,
      );
      grad.addColorStop(0, light);
      grad.addColorStop(0.55, mid);
      grad.addColorStop(1, dark);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r * s, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------

/** Génère la planche et découpe les textures. */
export function buildTerrainTextures(): TerrainTextures {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');

  const frames: Rectangle[] = [];
  let slot = 0;
  const nextTileSlot = (): Rectangle => {
    const col = slot % TILES_PER_ROW;
    const row = Math.floor(slot / TILES_PER_ROW);
    slot++;
    return new Rectangle(col * (CELL_W + GUTTER), row * (CELL_H + GUTTER), CELL_W, CELL_H);
  };
  const paint = (fill: (img: ImageData) => void): Rectangle => {
    const r = nextTileSlot();
    const img = ctx.createImageData(CELL_W, CELL_H);
    fill(img);
    ctx.putImageData(img, r.x, r.y);
    frames.push(r);
    return r;
  };

  const terrains = [Terrain.Grass, Terrain.Water, Terrain.Sand];
  const baseFrames: Rectangle[][] = [];
  for (const t of terrains) {
    baseFrames[t] = [];
    for (let v = 0; v < BASE_VARIANTS; v++) {
      baseFrames[t]?.push(paint((img) => paintBase(img, t, 100 + t * 10 + v)));
    }
  }
  const overlayFrames: (Rectangle | undefined)[][] = [];
  for (const over of [Terrain.Sand, Terrain.Grass]) {
    overlayFrames[over] = [undefined];
    for (let mask = 1; mask < 16; mask++) {
      overlayFrames[over]?.push(
        paint((img) =>
          paintOverlay(img, over, mask, 300 + over * 20 + mask, over === Terrain.Sand),
        ),
      );
    }
  }

  const treeTop = Math.ceil(slot / TILES_PER_ROW) * (CELL_H + GUTTER);
  const treeFrames: Rectangle[] = [];
  for (let v = 0; v < TREE_VARIANTS; v++) {
    const r = new Rectangle(v * (TREE_W + GUTTER), treeTop, TREE_W, TREE_H);
    paintTree(ctx, r.x, r.y, v);
    treeFrames.push(r);
  }

  const source = new CanvasSource({
    resource: canvas,
    autoGenerateMipmaps: true,
    scaleMode: 'linear',
  });
  const tex = (frame: Rectangle) => new Texture({ source, frame });
  return {
    base: baseFrames.map((list) => list.map(tex)),
    overlay: overlayFrames.map((list) => list.map((f) => (f ? tex(f) : undefined))),
    trees: treeFrames.map(tex),
  };
}
