import { REGION_SIZE, type RegionData, THUMB, citySeed, slotXY } from '../shared/region';
import { fromBase64 } from '../shared/save';
import { Terrain } from '../shared/world';
import { generateRegionTerrain, generateTrees } from '../sim/mapgen';

/**
 * Dessin de la carte de la région : chaque ville est une vignette d'un pixel par case,
 * posée en losange isométrique comme la carte du jeu. Les cases non fondées montrent leur
 * terrain naturel (le même que la ville qu'on y fondera).
 */

type Rgb = readonly [number, number, number];

/** Couleurs par genre de case et par niveau de bâtiment (0 = zone vide). */
const COLORS: Record<number, readonly Rgb[]> = {
  [THUMB.Grass]: [[111, 154, 74]],
  [THUMB.Water]: [[59, 110, 165]],
  [THUMB.Sand]: [[216, 196, 138]],
  [THUMB.Forest]: [[63, 107, 53]],
  [THUMB.Road]: [[96, 92, 88]],
  [THUMB.Highway]: [[62, 60, 60]],
  // Toits de tuiles des logements, plus sombres quand l'immeuble grandit.
  [THUMB.Residential]: [
    [128, 168, 90],
    [196, 106, 72],
    [178, 88, 62],
    [146, 72, 56],
  ],
  [THUMB.Commercial]: [
    [116, 150, 160],
    [132, 152, 184],
    [104, 126, 162],
    [82, 102, 138],
  ],
  [THUMB.Industrial]: [
    [150, 156, 100],
    [190, 160, 92],
    [164, 134, 72],
    [128, 104, 58],
  ],
  [THUMB.Civic]: [[214, 204, 180]],
  [THUMB.Plant]: [[138, 132, 128]],
  [THUMB.Park]: [[92, 160, 70]],
  // Grands projets : aéroport (piste sombre), port (quais), université (pierre), par niveau.
  [THUMB.Grand]: [
    [84, 86, 92],
    [168, 150, 110],
    [222, 206, 170],
  ],
};

function colorOf(v: number): Rgb {
  const list = COLORS[v & 15] ?? COLORS[THUMB.Grass] ?? [[0, 0, 0]];
  return list[Math.min(list.length - 1, v >> 4)] ?? [0, 0, 0];
}

const terrainCache = new Map<string, Uint8Array>();

/** Vignette d'une case non fondée : son terrain naturel. */
function naturalThumb(region: RegionData, slot: number): Uint8Array {
  const key = `${region.seed}:${slot}:${region.citySize}`;
  let t = terrainCache.get(key);
  if (!t) {
    const { x, y } = slotXY(slot);
    const terrain = generateRegionTerrain(region.seed, x, y, region.citySize);
    // Mêmes forêts que la ville qu'on fondera ici.
    const trees = generateTrees(citySeed(region.seed, slot), terrain, region.citySize);
    t = terrain.map((v, i) =>
      v === Terrain.Water
        ? THUMB.Water
        : v === Terrain.Sand
          ? THUMB.Sand
          : (trees[i] ?? 0) >= 2
            ? THUMB.Forest
            : THUMB.Grass,
    );
    terrainCache.set(key, t);
  }
  return t;
}

/** Bâtiments de la région à dessiner en relief : case (en cases de région), niveau, couleur. */
export interface RegionBuildings {
  /** Triés de l'arrière vers l'avant (x + y croissant) : [x, y, niveau, r, g, b]… */
  data: Int32Array;
  count: number;
}

/** Bâtiments des villes fondées, pour leur donner un peu de hauteur sur la carte. */
export function regionBuildings(region: RegionData): RegionBuildings {
  const n = region.citySize;
  const list: number[][] = [];
  for (const city of region.cities) {
    if (!city.gameId || !city.thumb) continue;
    const thumb = fromBase64(city.thumb);
    const { x: cx, y: cy } = slotXY(city.slot);
    for (let i = 0; i < thumb.length; i++) {
      const v = thumb[i] ?? 0;
      const level = v >> 4;
      if (!level) continue;
      const [r, g, b] = colorOf(v);
      list.push([cx * n + (i % n), cy * n + Math.floor(i / n), level, r, g, b]);
    }
  }
  list.sort((a, b) => (a[0] ?? 0) + (a[1] ?? 0) - (b[0] ?? 0) - (b[1] ?? 0));
  return { data: Int32Array.from(list.flat()), count: list.length };
}

/** Image de toute la région, un pixel par case, vue de dessus. */
export function regionImage(region: RegionData): HTMLCanvasElement {
  const n = region.citySize;
  const w = n * REGION_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = w;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const img = ctx.createImageData(w, w);
  for (const city of region.cities) {
    const thumb =
      city.gameId && city.thumb ? fromBase64(city.thumb) : naturalThumb(region, city.slot);
    const { x: cx, y: cy } = slotXY(city.slot);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = thumb[y * n + x] ?? 0;
        const [r, g, b] = colorOf(v);
        // Petit damier de lumière : les vignettes ne paraissent pas plates.
        const shade = ((x + y) & 1) === 0 ? 1 : 0.94;
        const k = ((cy * n + y) * w + cx * n + x) * 4;
        img.data[k] = r * shade;
        img.data[k + 1] = g * shade;
        img.data[k + 2] = b * shade;
        img.data[k + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Projection isométrique de la région dans un canvas : échelle et décalage. */
export interface RegionView {
  /** Demi-largeur d'une case à l'écran (une case fait 2s × s). */
  s: number;
  ox: number;
  oy: number;
  /** Cases de côté de la région. */
  tiles: number;
}

/** Épaisseur de la coupe de terrain sous la région, en pixels écran. */
const EDGE = 14;

export function fitView(width: number, height: number, tiles: number): RegionView {
  const margin = 24;
  const s = Math.max(
    0.25,
    Math.min((width - margin * 2) / (2 * tiles), (height - margin * 2 - EDGE) / tiles),
  );
  return { s, tiles, ox: width / 2, oy: (height - tiles * s - EDGE) / 2 };
}

/** Case de la région (en cases de ville) sous un point de l'écran. */
export function screenToTile(v: RegionView, px: number, py: number): { x: number; y: number } {
  const a = (px - v.ox) / v.s;
  const b = (py - v.oy) / (v.s / 2);
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

export function tileToScreen(v: RegionView, x: number, y: number): { x: number; y: number } {
  return { x: v.ox + (x - y) * v.s, y: v.oy + ((x + y) * v.s) / 2 };
}

/** Dessine la région en losange avec sa coupe de terrain, puis les bâtiments en relief. */
export function drawRegion(
  ctx: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  v: RegionView,
  buildings?: RegionBuildings,
): void {
  const t = v.tiles;
  const left = tileToScreen(v, 0, t);
  const bottom = tileToScreen(v, t, t);
  const right = tileToScreen(v, t, 0);
  // Coupe du terrain sous les bords sud-ouest et sud-est.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#6b4a2e';
  ctx.beginPath();
  ctx.moveTo(left.x, left.y);
  ctx.lineTo(bottom.x, bottom.y);
  ctx.lineTo(bottom.x, bottom.y + EDGE);
  ctx.lineTo(left.x, left.y + EDGE);
  ctx.fill();
  ctx.fillStyle = '#54391f';
  ctx.beginPath();
  ctx.moveTo(bottom.x, bottom.y);
  ctx.lineTo(right.x, right.y);
  ctx.lineTo(right.x, right.y + EDGE);
  ctx.lineTo(bottom.x, bottom.y + EDGE);
  ctx.fill();
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(v.s, v.s / 2, -v.s, v.s / 2, v.ox, v.oy);
  ctx.drawImage(image, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!buildings) return;
  // Chaque bâtiment : une façade (plus sombre) et un toit, en pixels entiers.
  const d = buildings.data;
  const w = Math.max(1, Math.round(v.s * 1.4));
  for (let k = 0; k < buildings.count; k++) {
    const o = k * 6;
    const x = d[o] ?? 0;
    const y = d[o + 1] ?? 0;
    const level = d[o + 2] ?? 0;
    const r = d[o + 3] ?? 0;
    const g = d[o + 4] ?? 0;
    const b = d[o + 5] ?? 0;
    const p = tileToScreen(v, x + 0.5, y + 0.5);
    const h = Math.max(1, Math.round(v.s * level * 1.2));
    const left = Math.round(p.x - w / 2);
    const top = Math.round(p.y - h);
    ctx.fillStyle = `rgb(${r * 0.62} ${g * 0.62} ${b * 0.62})`;
    ctx.fillRect(left, top, w, h);
    ctx.fillStyle = `rgb(${r} ${g} ${b})`;
    ctx.fillRect(left, top - Math.max(1, Math.round(w / 3)), w, Math.max(1, Math.round(w / 3)));
  }
}

/** Contour en losange d'une ville de la région. */
export function outlineCity(
  ctx: CanvasRenderingContext2D,
  v: RegionView,
  slot: number,
  citySize: number,
  style: string,
  width: number,
): void {
  const { x, y } = slotXY(slot);
  const x0 = x * citySize;
  const y0 = y * citySize;
  const pts = [
    tileToScreen(v, x0, y0),
    tileToScreen(v, x0 + citySize, y0),
    tileToScreen(v, x0 + citySize, y0 + citySize),
    tileToScreen(v, x0, y0 + citySize),
  ];
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.beginPath();
  pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();
}
