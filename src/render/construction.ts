import { Assets, Rectangle, Texture } from 'pixi.js';
import chantierUrl from '../assets/chantier.png';

/**
 * Animation de construction des bâtiments des zones (rendu seulement, la simulation n'en sait rien).
 *
 * Un chantier passe par trois temps : terrain de chantier (terre, grillage, bungalow), montée du
 * bâtiment étage par étage dans son échafaudage (avec une grue pour les grands), puis démontage de
 * l'échafaudage. Un bâtiment qui change de niveau rejoue d'abord l'animation à l'envers (l'ancien se
 * déconstruit), puis la construction du nouveau.
 *
 * Le bâtiment « monte » sans planche supplémentaire : on dessine sa texture habituelle découpée sous un
 * plan horizontal à `h` pixels au-dessus du sol (polygone sous l'arête avant de la case, remontée de h).
 */

/** Durée d'une construction et d'une déconstruction (secondes de jeu en marche). */
export const BUILD_SECONDS = 3.2;
export const UNBUILD_SECONDS = 1.6;
/** Au-delà, les nouveaux bâtiments apparaissent directement (garde-fou pour les petites cartes graphiques). */
export const MAX_SITES = 80;

/** Parts du temps : terrain seul, puis montée, puis démontage de l'échafaudage. */
const SITE_END = 0.14;
const RISE_END = 0.8;
const FLOOR_PX = 10;
/** Hauteur des murs à partir de laquelle un chantier a sa grue (pixels, 6 étages). */
export const CRANE_FROM_PX = 60;
/** Pas deux grues à moins de tant de cases l'une de l'autre. */
export const CRANE_SPACING = 4;

// Planche tools/art/chantier.py : cases de 160 × 280 (origine 80, 212), têtes de grue 320 × 280 (160, 200).
const CELL_W = 160;
const CELL_H = 280;
const CRANE_W = 320;
const CRANE_H = 280;
export const CRANE_ANCHOR = { x: 160 / CRANE_W, y: 200 / CRANE_H };

export interface ConstructionTextures {
  siteBack: Texture;
  siteFront: Texture;
  /** Étage d'échafaudage [petite, grande emprise] × [arrière, avant]. */
  scaffold: [Texture, Texture][];
  mast: Texture;
  mastBase: Texture;
  craneTops: Texture[];
}

export async function loadConstructionTextures(): Promise<ConstructionTextures> {
  const atlas = await Assets.load<Texture>(chantierUrl);
  const source = atlas.source;
  source.style.magFilter = 'nearest';
  source.style.minFilter = 'linear';
  source.style.mipmapFilter = 'linear';
  source.autoGenerateMipmaps = true;
  source.updateMipmaps();
  const cell = (col: number) =>
    new Texture({ source, frame: new Rectangle(col * CELL_W, 0, CELL_W, CELL_H) });
  return {
    siteBack: cell(0),
    siteFront: cell(1),
    scaffold: [
      [cell(2), cell(3)],
      [cell(4), cell(5)],
    ],
    mast: cell(6),
    mastBase: cell(7),
    craneTops: [0, 1, 2, 3].map(
      (k) => new Texture({ source, frame: new Rectangle(k * CRANE_W, CELL_H, CRANE_W, CRANE_H) }),
    ),
  };
}

/**
 * Hauteur de chaque bâtiment de la planche, en pixels au-dessus de l'arête avant de la case :
 * le plan de coupe doit monter jusque-là pour que le bâtiment soit entier. [colonne][ligne].
 */
export function measureHeights(
  image: CanvasImageSource,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number,
  originX: number,
  originY: number,
): number[][] {
  const w = cols * cellW;
  const h = rows * cellH;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, w, h).data;
  const out: number[][] = [];
  for (let c = 0; c < cols; c++) {
    const col: number[] = [];
    for (let r = 0; r < rows; r++) {
      let best = 0;
      for (let y = 0; y < cellH; y++) {
        const row = (r * cellH + y) * w;
        for (let x = 0; x < cellW; x++) {
          if ((data[(row + c * cellW + x) * 4 + 3] ?? 0) < 200) continue;
          const v = frontEdge(x - originX, originY) - y;
          if (v > best) best = v;
        }
      }
      col.push(Math.ceil(best));
    }
    out.push(col);
  }
  return out;
}

/** Ordonnée de l'arête avant de la case (losange de 112 × 56) à la colonne dx du coin nord. */
function frontEdge(dx: number, originY: number): number {
  return originY + 56 - Math.abs(dx) / 2;
}

/**
 * Polygone de coupe dans le repère du sprite (origine au coin nord de la case) : tout ce qui est sous
 * l'arête avant remontée de h pixels. 5 sommets, triangulés en éventail depuis le creux du V.
 */
export function clipVertices(out: Float32Array, h: number, ox: number, oy: number): void {
  const l = -ox;
  const r = CELL_W - ox;
  const b = CELL_H - oy;
  const edge = (x: number) => 56 - Math.abs(x) / 2 - h;
  out.set([l, edge(l), 0, edge(0), r, edge(r), r, b, l, b]);
}

export const CLIP_INDICES = new Uint32Array([1, 2, 3, 1, 3, 4, 1, 4, 0]);

/** Coordonnées de texture des sommets de coupe (la texture suit le polygone, case de 160 × 280). */
export function clipUvs(vertices: Float32Array, ox: number, oy: number): Float32Array {
  const v = new Float32Array(vertices.length);
  for (let k = 0; k < v.length; k += 2) {
    v[k] = ((vertices[k] ?? 0) + ox) / CELL_W;
    v[k + 1] = ((vertices[k + 1] ?? 0) + oy) / CELL_H;
  }
  return v;
}

/** Ce qu'il faut dessiner d'un chantier à l'avancement p (0 → 1) d'une construction. */
export interface SiteState {
  /** Hauteur visible du bâtiment (px), Infinity = bâtiment entier avec son terrain. */
  cut: number;
  /** Terrain de chantier et grillage visibles. */
  site: boolean;
  /** Nombre d'étages d'échafaudage. */
  scaffold: number;
  crane: boolean;
}

/**
 * Hauteur des murs (px) d'un bâtiment de hauteur de coupe H : H compte aussi la profondeur de
 * l'emprise (le fond du toit est plus haut à l'écran que la façade avant), qu'on retire ici.
 */
export function wallHeight(height: number, large: boolean): number {
  return Math.max(FLOOR_PX, height - (large ? 50 : 40));
}

/** Avancement p (0 → 1) d'une construction : H = hauteur de coupe, wall = hauteur des murs. */
export function siteState(p: number, height: number, wall: number, crane: boolean): SiteState {
  const levels = Math.max(1, Math.round(wall / FLOOR_PX));
  if (p < SITE_END) return { cut: 0, site: true, scaffold: 0, crane: crane && p > SITE_END / 2 };
  if (p < RISE_END) {
    const q = (p - SITE_END) / (RISE_END - SITE_END);
    // Le bâtiment monte d'un étage à la fois ; l'échafaudage a un étage d'avance.
    const steps = Math.ceil(height / FLOOR_PX);
    const built = Math.min(steps, Math.floor(q * (steps + 1)));
    const cut = Math.min(height, built * FLOOR_PX);
    return {
      cut,
      site: true,
      scaffold: Math.min(levels, Math.ceil((levels * cut) / height) + 1),
      crane,
    };
  }
  const q = (p - RISE_END) / (1 - RISE_END);
  return { cut: Infinity, site: false, scaffold: Math.ceil(levels * (1 - q)), crane: false };
}
