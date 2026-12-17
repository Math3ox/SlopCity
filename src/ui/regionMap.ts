import { REGION_SIZE, type RegionData, THUMB, citySeed, slotXY } from '../shared/region';
import { fromBase64 } from '../shared/save';
import { Terrain } from '../shared/world';
import { generateRegionTerrain, generateTrees, regionRiver } from '../sim/mapgen';

/**
 * Carte de la région, dessinée comme un très grand dézoom du jeu : toute la région
 * existe dès le départ (relief, rivière, lacs, forêts), et chaque ville construite y
 * apparaît avec ses rues et ses bâtiments en petits volumes isométriques. Une case
 * sans ville construite montre seulement son terrain naturel.
 *
 * L'image est peinte une fois, pixel par pixel, à 8 × 4 px par case (le jeu au zoom
 * 1/14 environ), puis réduite ou agrandie à l'écran ; elle n'est repeinte que quand une
 * ville change.
 */

type Rgb = readonly [number, number, number];

/** Demi-largeur d'une case dans l'image peinte (une case fait 8 × 4 px). */
export const PAINT_S = 4;
/** Marge au-dessus de l'image pour les bâtiments de la rangée du fond. */
const TOP = 16;

const cache = new Map<string, Uint8Array>();

/** Terrain naturel d'une case de région (celui de la ville qu'on y fondera), en vignette. */
export function naturalThumb(region: RegionData, slot: number): Uint8Array {
  const key = `${region.seed}:${slot}:${region.citySize}`;
  let t = cache.get(key);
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
    cache.set(key, t);
  }
  return t;
}

/** Une ville compte sur la carte dès qu'on y a construit quelque chose. */
export function isBuilt(thumb: Uint8Array): boolean {
  for (const v of thumb) if ((v & 15) >= THUMB.Road) return true;
  return false;
}

/** Vignette affichée pour une case : la ville construite, sinon le terrain naturel. */
export function slotThumb(region: RegionData, slot: number): Uint8Array {
  const city = region.cities[slot];
  if (city?.gameId && city.thumb) return fromBase64(city.thumb);
  return naturalThumb(region, slot);
}

// ------------------------------------------------------------------ ressources d'une carte

/** Ce que la nature offre sur la carte d'une case (avant toute construction). */
export interface SlotResources {
  /** Cases de la carte. */
  tiles: number;
  /** Hectares par case (une case fait 16 × 16 m). */
  haPerTile: number;
  /** Cases où l'on peut bâtir (herbe et forêt). */
  buildable: number;
  water: number;
  forest: number;
  /** Cases de rive : là où se posent les pompes à eau. */
  shore: number;
  /** La rivière de la région traverse la carte (barrage, port). */
  river: boolean;
  /** Cases d'eau hors rivière (lacs). */
  lake: number;
  /** Côtés où l'eau franchit la frontière. */
  waterSides: number;
}

export function slotResources(region: RegionData, slot: number): SlotResources {
  const n = region.citySize;
  const t = naturalThumb(region, slot);
  const { x: cx, y: cy } = slotXY(slot);
  const river = regionRiver(region.seed, n * REGION_SIZE);
  const r: SlotResources = {
    tiles: n * n,
    haPerTile: 0.0256,
    buildable: 0,
    water: 0,
    forest: 0,
    shore: 0,
    river: false,
    lake: 0,
    waterSides: 0,
  };
  const sides = [false, false, false, false];
  for (let y = 0; y < n; y++) {
    const rx = (river[cy * n + y] ?? 0) - cx * n;
    for (let x = 0; x < n; x++) {
      const k = (t[y * n + x] ?? 0) & 15;
      if (k === THUMB.Water) {
        r.water++;
        if (Math.abs(x - rx) <= 1) r.river = true;
        else r.lake++;
        if (y === 0) sides[0] = true;
        if (x === n - 1) sides[1] = true;
        if (y === n - 1) sides[2] = true;
        if (x === 0) sides[3] = true;
      } else if (k === THUMB.Sand) r.shore++;
      else {
        r.buildable++;
        if (k === THUMB.Forest) r.forest++;
      }
    }
  }
  r.waterSides = sides.filter(Boolean).length;
  return r;
}

// ------------------------------------------------------------------ peinture de la région

/** Couleurs du sol (deux nuances pour le grain). */
const GROUND: Record<number, readonly [Rgb, Rgb]> = {
  [THUMB.Grass]: [
    [112, 156, 72],
    [104, 147, 67],
  ],
  [THUMB.Forest]: [
    [78, 122, 58],
    [72, 114, 54],
  ],
  [THUMB.Water]: [
    [58, 108, 164],
    [64, 116, 172],
  ],
  [THUMB.Sand]: [
    [212, 194, 140],
    [204, 186, 132],
  ],
  [THUMB.Road]: [
    [108, 104, 100],
    [100, 96, 92],
  ],
  [THUMB.Highway]: [
    [76, 74, 74],
    [70, 68, 68],
  ],
  // Zones sans bâtiment : terrain tondu, teinté selon la zone.
  [THUMB.Residential]: [
    [132, 170, 88],
    [126, 164, 84],
  ],
  [THUMB.Commercial]: [
    [124, 158, 150],
    [118, 152, 146],
  ],
  [THUMB.Industrial]: [
    [164, 162, 112],
    [156, 154, 106],
  ],
  [THUMB.Civic]: [
    [190, 184, 168],
    [182, 176, 160],
  ],
  [THUMB.Plant]: [
    [132, 128, 120],
    [126, 122, 114],
  ],
  [THUMB.Park]: [
    [96, 168, 72],
    [90, 160, 68],
  ],
  [THUMB.Grand]: [
    [150, 146, 136],
    [142, 138, 128],
  ],
};

/** Volume d'un bâtiment : hauteur (px), murs, toit. */
interface Block {
  h: number;
  wall: Rgb;
  roof: Rgb;
  /** Demi-largeur de l'emprise (px) : les maisons laissent un peu de jardin. */
  hw: number;
}

const STONE: Rgb = [226, 214, 188];
/** Bâtiments par genre de case et par niveau (style français : tuiles, ardoise, zinc). */
function blockOf(v: number): Block | null {
  const k = v & 15;
  const level = v >> 4;
  switch (k) {
    case THUMB.Residential:
      if (!level) return null;
      return level === 1
        ? { h: 2, wall: [232, 220, 196], roof: [190, 96, 64], hw: 3 }
        : level === 2
          ? { h: 4, wall: STONE, roof: [172, 84, 58], hw: 3.5 }
          : { h: 7, wall: STONE, roof: [112, 120, 134], hw: 4 };
    case THUMB.Commercial:
      if (!level) return null;
      return level === 1
        ? { h: 3, wall: [222, 210, 186], roof: [150, 156, 168], hw: 3.5 }
        : level === 2
          ? { h: 6, wall: [208, 204, 196], roof: [126, 136, 152], hw: 4 }
          : { h: 11, wall: [164, 188, 206], roof: [110, 128, 150], hw: 4 };
    case THUMB.Industrial:
      if (!level) return null;
      return level === 1
        ? { h: 2, wall: [186, 164, 128], roof: [168, 168, 160], hw: 3.5 }
        : level === 2
          ? { h: 3, wall: [170, 140, 104], roof: [150, 150, 144], hw: 4 }
          : { h: 5, wall: [150, 118, 88], roof: [132, 132, 128], hw: 4 };
    case THUMB.Civic:
      return { h: 3, wall: [240, 234, 220], roof: [96, 104, 122], hw: 3.5 };
    case THUMB.Plant:
      return { h: 5, wall: [160, 156, 150], roof: [118, 114, 110], hw: 4 };
    case THUMB.Grand:
      // Aéroport : pistes plates ; port : quais bas ; université : pierre et ardoise.
      return level === 0
        ? null
        : level === 1
          ? { h: 1, wall: [150, 120, 88], roof: [176, 160, 120], hw: 4 }
          : { h: 4, wall: STONE, roof: [96, 104, 122], hw: 4 };
    default:
      return null;
  }
}

/** Petit hachage sans état, pour le grain du sol et la place des arbres. */
function hash(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Image de la région peinte en isométrique, avec ses versions réduites. */
export interface RegionPainting {
  /** Pleine taille, puis 1/2, 1/4, 1/8 : on dessine la plus proche pour éviter le scintillement. */
  levels: HTMLCanvasElement[];
  /** Position du sommet haut de la case (0, 0) dans l'image pleine taille. */
  originX: number;
  originY: number;
}

/** Peint toute la région : terrain naturel, puis villes construites. */
export function paintRegion(region: RegionData): RegionPainting {
  const n = region.citySize;
  const T = n * REGION_SIZE;
  const S = PAINT_S;
  const W = T * 2 * S;
  const H = T * S + TOP + 4;
  const originX = T * S;
  const originY = TOP;
  const thumbs: Uint8Array[] = region.cities.map((c) => slotThumb(region, c.slot));
  const at = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= T || y >= T) return -1;
    const slot = Math.floor(y / n) * REGION_SIZE + Math.floor(x / n);
    return thumbs[slot]?.[(y % n) * n + (x % n)] ?? 0;
  };
  const data = new Uint8ClampedArray(W * H * 4);
  const put = (px: number, py: number, c: Rgb, k = 1): void => {
    if (px < 0 || py < 0 || px >= W || py >= H) return;
    const o = (py * W + px) * 4;
    data[o] = c[0] * k;
    data[o + 1] = c[1] * k;
    data[o + 2] = c[2] * k;
    data[o + 3] = 255;
  };
  // Losange 8 × 4 : rangées de 4, 8, 8, 4 pixels (les voisins se chevauchent sans trou).
  const ROWS: readonly [number, number][] = [
    [-2, 2],
    [-4, 4],
    [-4, 4],
    [-2, 2],
  ];
  // Parcours de l'arrière vers l'avant : chaque diagonale x + y recouvre la précédente.
  for (let d = 0; d < 2 * T - 1; d++) {
    for (let x = Math.max(0, d - T + 1); x <= Math.min(d, T - 1); x++) {
      const y = d - x;
      const v = at(x, y);
      const k = v & 15;
      const px = originX + (x - y) * S;
      const py = originY + d * (S / 2);
      // Sol.
      const pair = GROUND[k] ?? GROUND[THUMB.Grass];
      let base: Rgb = pair?.[hash(x, y, 1) < 0.5 ? 0 : 1] ?? [0, 0, 0];
      // Pistes de l'aéroport : enrobé sombre.
      if (k === THUMB.Grand && v >> 4 === 0) base = [84, 86, 92];
      for (let r = 0; r < 4; r++) {
        const [a, b] = ROWS[r] ?? [0, 0];
        for (let c = a; c < b; c++) {
          let shade = 1;
          if (k === THUMB.Water) {
            // Reflets : quelques pixels clairs qui suivent les lignes de l'eau.
            if (hash(px + c, py + r, 2) < 0.04) shade = 1.25;
          } else if (k === THUMB.Road || k === THUMB.Highway) {
            // Bord de chaussée plus clair (trottoirs).
            if (r === 0 || r === 3) shade = 1.18;
          } else if (hash(px + c, py + r, 3) < 0.12) shade = 0.93;
          put(px + c, py + r, base, shade);
        }
      }
      // Rues : pointillé central quand la rue continue dans l'axe.
      if (k === THUMB.Highway && hash(x, y, 4) < 0.5) put(px, py + 1, [220, 206, 120]);
      // Arbres des forêts et des parcs.
      if (k === THUMB.Forest || (k === THUMB.Park && hash(x, y, 5) < 0.5)) {
        const count = k === THUMB.Forest ? 2 : 1;
        for (let t = 0; t < count; t++) {
          const tx = px - 3 + Math.floor(hash(x, y, 6 + t) * 6);
          const ty = py + 1 + Math.floor(hash(x, y, 8 + t) * 2);
          const leaf: Rgb = hash(x, y, 10 + t) < 0.5 ? [52, 96, 44] : [60, 108, 48];
          put(tx, ty, [40, 60, 32]);
          put(tx, ty - 1, leaf);
          put(tx + 1, ty - 1, leaf, 0.85);
          put(tx, ty - 2, leaf, 1.2);
          put(tx - 1, ty - 1, leaf, 1.08);
        }
      }
      const block = blockOf(v);
      if (!block) continue;
      // Volume : façade gauche (ombre), façade droite, toit en losange.
      const cy = py + 2;
      const hw = block.hw;
      const hh = hw / 2;
      for (let c = -Math.ceil(hw); c < Math.ceil(hw); c++) {
        const off = 1 - Math.abs(c + 0.5) / hw;
        if (off <= 0) continue;
        const bottom = Math.round(cy + hh * off);
        const top = Math.round(cy - hh * off);
        const wallK = c < 0 ? 0.72 : 0.9;
        for (let yy = bottom - block.h; yy < bottom; yy++) put(px + c, yy, block.wall, wallK);
        for (let yy = top - block.h; yy < bottom - block.h; yy++) {
          // Arête du toit un peu plus claire, côté lumière.
          const edge = yy === top - block.h;
          put(px + c, yy, block.roof, edge ? 1.12 : c < 0 ? 0.94 : 1);
        }
      }
      // Cheminée des centrales et de la grosse industrie.
      if (k === THUMB.Plant || (k === THUMB.Industrial && v >> 4 === 3 && hash(x, y, 12) < 0.3)) {
        for (let yy = 0; yy < 4; yy++) put(px + 1, cy - block.h - 2 - yy, [120, 110, 104]);
        put(px + 1, cy - block.h - 7, [210, 210, 210], 0.9);
      }
    }
  }
  const full = document.createElement('canvas');
  full.width = W;
  full.height = H;
  full.getContext('2d')?.putImageData(new ImageData(data, W, H), 0, 0);
  // Versions réduites, lissées une fois pour toutes.
  const levels = [full];
  for (let i = 1; i < 4; i++) {
    const prev = levels[i - 1] as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = Math.ceil(prev.width / 2);
    c.height = Math.ceil(prev.height / 2);
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(prev, 0, 0, c.width, c.height);
    }
    levels.push(c);
  }
  return { levels, originX, originY };
}

// ------------------------------------------------------------------ vue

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

/** Dessine la région avec sa coupe de terrain. */
export function drawRegion(
  ctx: CanvasRenderingContext2D,
  painting: RegionPainting,
  v: RegionView,
): void {
  const t = v.tiles;
  const left = tileToScreen(v, 0, t);
  const bottom = tileToScreen(v, t, t);
  const right = tileToScreen(v, t, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Coupe du terrain sous les bords sud-ouest et sud-est.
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
  // Échelle de l'image pleine taille, puis version réduite la plus proche.
  const k = v.s / PAINT_S;
  let level = 0;
  while (level < painting.levels.length - 1 && k <= 0.5 ** (level + 1) * 1.01) level++;
  const img = painting.levels[level] as HTMLCanvasElement;
  const full = painting.levels[0] as HTMLCanvasElement;
  const dw = full.width * k;
  const dh = full.height * k;
  const dx = v.ox - painting.originX * k;
  const dy = v.oy - painting.originY * k;
  // Agrandie, l'image garde ses pixels nets ; réduite, elle est lissée.
  ctx.imageSmoothingEnabled = k < 1;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.imageSmoothingEnabled = false;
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
