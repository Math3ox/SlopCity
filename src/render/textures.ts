import { CanvasSource, Rectangle, Texture } from 'pixi.js';

/**
 * Sprites d'arbres en pixel art, posés pixel par pixel à leur taille finale
 * (aucune mise à l'échelle, aucun lissage), d'après les scripts de style validés.
 * Lumière en haut à gauche, ombre portée vers la droite.
 */

const CELL_W = 24;
const CELL_H = 28;
/** Marge entre les cases de la planche, pour que les mipmaps ne bavent pas. */
const GUTTER = 4;
/** Pied de l'arbre dans sa case (pixels). */
const FOOT_X = 9;
const FOOT_Y = 23;

export const TREE_ANCHOR = { x: FOOT_X / CELL_W, y: FOOT_Y / CELL_H };

export interface TreeTextures {
  /** Feuillus, du plus petit au plus grand. */
  leafy: Texture[];
  conifers: Texture[];
}

type Rgb = readonly [number, number, number];
const hex = (h: number): Rgb => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

const LEAF = [0x2a4a1c, 0x36602a, 0x4a7a33, 0x5f9140].map(hex);
const CON = [0x1d3518, 0x27441e, 0x335627, 0x41692f].map(hex);
const TRUNK = hex(0x4b3320);

class Pixels {
  constructor(
    private readonly img: ImageData,
    private readonly ox: number,
    private readonly oy: number,
  ) {}
  put(x: number, y: number, c: Rgb, a = 255): void {
    const px = this.ox + x;
    const py = this.oy + y;
    if (px < this.ox || py < this.oy || px >= this.ox + CELL_W || py >= this.oy + CELL_H) return;
    const o = (py * this.img.width + px) * 4;
    this.img.data[o] = c[0];
    this.img.data[o + 1] = c[1];
    this.img.data[o + 2] = c[2];
    this.img.data[o + 3] = a;
  }
  /** Assombrit le sol : pixel noir translucide, seulement là où rien n'est peint. */
  shadow(x: number, y: number): void {
    const o = ((this.oy + y) * this.img.width + this.ox + x) * 4;
    if ((this.img.data[o + 3] ?? 0) === 0) this.put(x, y, [0, 0, 0], 80);
  }
}

/** Ombre portée au sol, en losange aplati vers la droite du pied. */
function groundShadow(p: Pixels, r: number): void {
  for (let yy = -2; yy <= 1; yy++) {
    for (let xx = 0; xx <= r * 2; xx++) {
      if (Math.abs(yy + 0.5) * 2.4 + Math.abs(xx - r) * 0.55 <= r * 0.9)
        p.shadow(FOOT_X + xx - 1, FOOT_Y + yy);
    }
  }
}

/** Feuillu : tronc puis houppier en ellipse, quatre teintes selon la lumière. */
function leafy(p: Pixels, s: number, seed: number): void {
  const r = Math.floor(5 * s);
  const trunk = Math.floor(4 * s);
  groundShadow(p, r);
  for (let i = 0; i < trunk; i++) p.put(FOOT_X, FOOT_Y - i, TRUNK);
  const cy = FOOT_Y - trunk - r + 1;
  for (let yy = -r; yy <= r; yy++) {
    for (let xx = -r - 1; xx <= r + 1; xx++) {
      if ((xx / (r + 1.2)) ** 2 + (yy / r) ** 2 > 1) continue;
      const t = (xx + yy) / (2 * r);
      const n = (((xx * 7 + yy * 13 + seed * 3) % 5) + 5) % 5;
      const c = t < -0.45 ? LEAF[3] : t < -0.05 + n * 0.04 ? LEAF[2] : t < 0.4 ? LEAF[1] : LEAF[0];
      if (c) p.put(FOOT_X + xx, cy + yy, c);
    }
  }
}

/** Conifère : étages de triangles, contour sombre à droite et en bas. */
function conifer(p: Pixels, s: number): void {
  const hgt = Math.floor(11 * s);
  groundShadow(p, Math.floor(3 * s));
  for (let i = 0; i < hgt; i++) {
    const w = Math.floor((i + 2) * 0.38 * (1 + (i % 3 === 2 ? 0.25 : 0)));
    for (let dx = -w; dx <= w; dx++) {
      let c = dx < -Math.floor(w / 2) ? CON[3] : dx <= 0 ? CON[2] : CON[1];
      if (i === hgt - 1 || dx === w) c = CON[0];
      if (c) p.put(FOOT_X + dx, FOOT_Y - 1 - hgt + i, c);
    }
  }
  p.put(FOOT_X, FOOT_Y, TRUNK);
}

/** Génère la planche des arbres et découpe les textures. */
export function buildTreeTextures(): TreeTextures {
  const leafySizes = [0.8, 0.95, 1.1, 1.25];
  const coniferSizes = [1.25, 1.5, 1.75];
  const count = leafySizes.length + coniferSizes.length;
  const canvas = document.createElement('canvas');
  canvas.width = count * (CELL_W + GUTTER);
  canvas.height = CELL_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const frames: Rectangle[] = [];
  let slot = 0;
  const cell = () => {
    const r = new Rectangle(slot * (CELL_W + GUTTER), 0, CELL_W, CELL_H);
    slot++;
    frames.push(r);
    return new Pixels(img, r.x, r.y);
  };
  leafySizes.forEach((s, k) => leafy(cell(), s, k));
  coniferSizes.forEach((s) => conifer(cell(), s));
  ctx.putImageData(img, 0, 0);

  // Net au zoom 1 et plus (plus proche voisin), lissé seulement en dézoomant.
  const source = new CanvasSource({ resource: canvas, autoGenerateMipmaps: true });
  source.style.magFilter = 'nearest';
  source.style.minFilter = 'linear';
  source.style.mipmapFilter = 'linear';
  const tex = (frame: Rectangle) => new Texture({ source, frame });
  const all = frames.map(tex);
  return { leafy: all.slice(0, leafySizes.length), conifers: all.slice(leafySizes.length) };
}
