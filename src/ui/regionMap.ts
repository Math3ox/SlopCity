import { REGION_SIZE, type RegionData, THUMB, citySeed, projectAt, slotXY } from '../shared/region';
import { REACTOR_ANCHOR, REACTOR_R, TOWER_ANCHOR, TOWER_R, grandSiteThumb } from './grandSites';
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

const sites = new Map<string, Uint8Array>();

/**
 * Vignette affichée pour une case : la ville construite, le grand projet qui l'occupe
 * (dessiné selon l'avancement du chantier), sinon le terrain naturel.
 */
export function slotThumb(region: RegionData, slot: number): Uint8Array {
  const city = region.cities[slot];
  if (city?.gameId && city.thumb) return fromBase64(city.thumb);
  const project = projectAt(region, slot);
  if (project) {
    // Le chantier avance par dixièmes : pas besoin de repeindre à chaque pièce versée.
    const step = project.progress >= 1 ? 10 : Math.floor(project.progress * 10);
    const key = `${region.seed}:${slot}:${region.citySize}:${project.type}:${step}`;
    let t = sites.get(key);
    if (!t) {
      t = grandSiteThumb(project.type, naturalThumb(region, slot), region.citySize, step / 10);
      sites.set(key, t);
    }
    return t;
  }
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
          : { h: 13, wall: STONE, roof: [112, 120, 134], hw: 4 };
    case THUMB.Commercial:
      if (!level) return null;
      return level === 1
        ? { h: 3, wall: [222, 210, 186], roof: [150, 156, 168], hw: 3.5 }
        : level === 2
          ? { h: 10, wall: [208, 204, 196], roof: [126, 136, 152], hw: 4 }
          : { h: 22, wall: [164, 188, 206], roof: [110, 128, 150], hw: 4 };
    case THUMB.Industrial:
      if (!level) return null;
      return level === 1
        ? { h: 2, wall: [186, 164, 128], roof: [168, 168, 160], hw: 3.5 }
        : level === 2
          ? { h: 5, wall: [170, 140, 104], roof: [150, 150, 144], hw: 4 }
          : { h: 9, wall: [150, 118, 88], roof: [132, 132, 128], hw: 4 };
    case THUMB.Civic:
      return { h: 3, wall: [240, 234, 220], roof: [96, 104, 122], hw: 3.5 };
    case THUMB.Plant:
      return { h: 8, wall: [160, 156, 150], roof: [118, 114, 110], hw: 4 };
    case THUMB.Grand:
      // Aéroport : pistes plates ; port : quais bas ; université : pierre et ardoise ;
      // centrales : tours de refroidissement, réacteurs, miroirs (plats), tour solaire.
      switch (level) {
        case 0:
        case 5:
          return null;
        case 1:
          return { h: 1, wall: [150, 120, 88], roof: [176, 160, 120], hw: 4 };
        case 3:
        case 6:
        case 7:
        case 8:
          // Béton au sol ; tours et réacteurs sont dessinés en entier sur leur case de repère.
          return null;
        default:
          return { h: 4, wall: STONE, roof: [96, 104, 122], hw: 4 };
      }
    default:
      return null;
  }
}

type Put = (px: number, py: number, c: Rgb, k?: number) => void;

/**
 * Grands volumes ronds dessinés d'un bloc depuis leur case de repère (la plus en avant de
 * l'emprise, peinte en dernier) : tour de refroidissement en hyperboloïde avec son panache,
 * réacteur sous dôme, tour solaire et son foyer. (px, by) : sol au centre de la case repère.
 */
function drawLandmark(put: Put, lvl: number, px: number, by: number, shade: number): void {
  const S = PAINT_S;
  const ellipse = (cx: number, cy: number, hw: number, f: (dx: number, dy: number) => void) => {
    for (let dy = -Math.ceil(hw / 2); dy <= Math.ceil(hw / 2); dy++)
      for (let dx = -Math.ceil(hw); dx <= Math.ceil(hw); dx++)
        if ((dx / hw) ** 2 + (dy / (hw / 2)) ** 2 <= 1) f(dx, dy);
  };
  const body = (
    cx: number,
    base: number,
    height: number,
    radius: (t: number) => number,
    col: Rgb,
  ) => {
    // Colonnes verticales, éclairées à gauche ; le pied suit le bas de l'ellipse.
    for (let yy = 0; yy < height; yy++) {
      const t = yy / height;
      const w = radius(t);
      for (let dx = -Math.floor(w); dx <= Math.floor(w); dx++) {
        const u = dx / Math.max(1, w);
        const light = 1.08 - 0.42 * ((u + 1) / 2) ** 1.4;
        const foot = Math.sqrt(Math.max(0, 1 - u * u)) * (w / 2);
        put(cx + dx, Math.round(base + foot - yy), col, light * shade);
      }
    }
  };
  if (lvl === 7) {
    // Centre de la tour : TOWER_ANCHOR cases en arrière en x et en y (même colonne d'écran).
    const cy = by - TOWER_ANCHOR * S;
    const R = TOWER_R * S * 1.41;
    const H = Math.round(R * 2.3);
    const concrete: Rgb = [218, 214, 204];
    // Hyperboloïde : large au pied, étranglé aux trois quarts, évasé au sommet.
    const radius = (t: number) => R * Math.sqrt(0.36 + ((t - 0.78) / 0.78) ** 2 * 0.64);
    body(px, cy, H, radius, concrete);
    // Ouverture au sommet, intérieur sombre, bord clair.
    const top = cy - H;
    const rt = radius(1);
    ellipse(px, top, rt, (dx, dy) => put(px + dx, top + dy, [96, 94, 90]));
    ellipse(px, top, rt, (dx, dy) => {
      if ((dx / rt) ** 2 + (dy / (rt / 2)) ** 2 > 0.72) put(px + dx, top + dy, concrete, 1.1);
    });
    // Panache de vapeur qui monte et s'étale.
    for (let k = 0; k < 9; k++) {
      const pr = rt * (0.8 + k * 0.18);
      const ox = Math.round(k * k * 0.5);
      const oy = top - 4 - k * 6;
      ellipse(px + ox, oy, pr, (dx, dy) => {
        if (hash(dx + k * 31, dy, 40) < 0.85 - k * 0.07)
          put(px + ox + dx, oy + dy, [240, 242, 244], dy < 0 ? 1 : 0.9);
      });
    }
  } else if (lvl === 8) {
    const cy = by - REACTOR_ANCHOR * S;
    const R = REACTOR_R * S * 1.41;
    const H = Math.round(R * 1.2);
    const col: Rgb = [232, 228, 220];
    body(px, cy, H, () => R, col);
    // Dôme.
    const top = cy - H;
    for (let yy = 0; yy < R * 0.7; yy++) {
      const w = R * Math.sqrt(Math.max(0, 1 - (yy / (R * 0.7)) ** 2));
      for (let dx = -Math.floor(w); dx <= Math.floor(w); dx++) {
        const u = dx / Math.max(1, R);
        put(px + dx, Math.round(top + (w / 2) * 0 - yy), col, (1.1 - 0.35 * ((u + 1) / 2)) * shade);
      }
    }
    ellipse(px, top, R, (dx, dy) => put(px + dx, top + dy, col, 1.04 * shade));
  } else if (lvl === 6) {
    // Tour solaire : fût élancé, récepteur éblouissant, halo.
    const H = 92;
    body(px, by, H, () => 2.5, [206, 202, 194]);
    const top = by - H;
    for (let yy = -6; yy < 4; yy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.hypot(dx, yy + 1);
        if (d < 4.5) put(px + dx, top + yy, [255, 248, 200], 1);
        else if (d < 7 && hash(dx, yy, 50) < 0.5) put(px + dx, top + yy, [255, 226, 120], 0.95);
      }
  }
}

/** Petit hachage sans état, pour le grain du sol et la place des arbres. */
function hash(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Pixels de hauteur par mètre dans l'image peinte : le relief est exagéré pour se lire de loin. */
const Z = 1;
/** Profondeur du socle sous le niveau de l'eau (m), visible sur la coupe avant. */
const BASE_M = -40;

/** Bruit lisse en coordonnées de région (sans état), entre 0 et 1. */
function noise(x: number, y: number, cell: number, salt: number): number {
  const fx = x / cell;
  const fy = y / cell;
  const xi = Math.floor(fx);
  const yi = Math.floor(fy);
  const sx = (fx - xi) * (fx - xi) * (3 - 2 * (fx - xi));
  const sy = (fy - yi) * (fy - yi) * (3 - 2 * (fy - yi));
  const a = hash(xi, yi, salt);
  const b = hash(xi + 1, yi, salt);
  const c = hash(xi, yi + 1, salt);
  const d = hash(xi + 1, yi + 1, salt);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/**
 * Altitude (m) de chaque case de la région, pour la fausse 3D : même esprit que le relief
 * du jeu (plaine, berges basses, collines douces loin de l'eau), d'un seul tenant sur
 * toute la région. L'eau est à 0.
 */
export function regionElevation(
  seed: number,
  T: number,
  isWater: (x: number, y: number) => boolean,
): Float32Array {
  // Distance (en cases) à l'eau, par chanfrein en deux passes.
  const INF = 1e9;
  const d = new Float32Array(T * T);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) d[y * T + x] = isWater(x, y) ? 0 : INF;
  const relax = (k: number, o: number, w: number) => {
    const v = (d[o] ?? INF) + w;
    if (v < (d[k] ?? INF)) d[k] = v;
  };
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const k = y * T + x;
      if (x > 0) relax(k, k - 1, 1);
      if (y > 0) {
        relax(k, k - T, 1);
        if (x > 0) relax(k, k - T - 1, 1.41);
        if (x < T - 1) relax(k, k - T + 1, 1.41);
      }
    }
  }
  for (let y = T - 1; y >= 0; y--) {
    for (let x = T - 1; x >= 0; x--) {
      const k = y * T + x;
      if (x < T - 1) relax(k, k + 1, 1);
      if (y < T - 1) {
        relax(k, k + T, 1);
        if (x < T - 1) relax(k, k + T + 1, 1.41);
        if (x > 0) relax(k, k + T - 1, 1.41);
      }
    }
  }
  const s = (seed >>> 0) % 100000;
  const h = new Float32Array(T * T);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const k = y * T + x;
      const dist = d[k] ?? 0;
      if (dist === 0) continue;
      const hills =
        Math.max(0, 16 * (noise(x, y, 40, s) - 0.38)) +
        2.5 * noise(x, y, 11, s + 1) +
        0.8 * noise(x, y, 4, s + 2);
      const ramp = Math.min(1, Math.max(0, (dist - 1) / 10));
      h[k] = 0.6 + Math.min(dist, 12) * 0.15 + hills * ramp * ramp * (3 - 2 * ramp);
    }
  }
  return h;
}

/** Image de la région peinte en isométrique, avec ses versions réduites. */
export interface RegionPainting {
  /** Pleine taille, puis 1/2, 1/4, 1/8 : on dessine la plus proche pour éviter le scintillement. */
  levels: HTMLCanvasElement[];
  /** Position du sommet haut de la case (0, 0), au niveau de l'eau, dans l'image pleine taille. */
  originX: number;
  originY: number;
}

/**
 * Les routes se rejoignent d'une case à l'autre : une route de ville qui arrive au bord
 * d'un grand projet continue dans sa case jusqu'aux installations (son accès), et une
 * route qui arrive en face d'une route voisine décalée de quelques cases (tolérance des
 * raccords) la rejoint par un court crochet le long de la frontière. Les vignettes
 * d'origine ne sont pas modifiées.
 */
export function joinRoads(region: RegionData, thumbs: Uint8Array[]): Uint8Array[] {
  const n = region.citySize;
  const out = thumbs.slice();
  const isRoad = (v: number) => (v & 15) === THUMB.Road || (v & 15) === THUMB.Highway;
  const copy = (slot: number): Uint8Array => {
    const t = out[slot];
    if (t && t === thumbs[slot]) out[slot] = Uint8Array.from(t);
    return out[slot] ?? new Uint8Array(n * n);
  };
  // Côtés : décalage de la voisine, case du bord (côté ville) et pas vers l'intérieur de la voisine.
  const sides = [
    { dx: 1, dy: 0 },
    { dx: -1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: 0, dy: -1 },
  ] as const;
  for (const city of region.cities) {
    const own = thumbs[city.slot];
    if (!city.gameId || !own) continue;
    const { x: sx, y: sy } = slotXY(city.slot);
    for (const { dx, dy } of sides) {
      const ox = sx + dx;
      const oy = sy + dy;
      if (ox < 0 || oy < 0 || ox >= REGION_SIZE || oy >= REGION_SIZE) continue;
      const other = oy * REGION_SIZE + ox;
      const project = projectAt(region, other) !== undefined;
      const built = !!region.cities[other]?.gameId;
      // Entre deux villes, un seul crochet : posé chez la voisine de numéro plus grand.
      if (!project && (!built || other < city.slot)) continue;
      // Case du bord de la ville (along = position le long de la frontière).
      const edge = (along: number) =>
        dx === 1
          ? n - 1 + along * n
          : dx === -1
            ? along * n
            : dy === 1
              ? (n - 1) * n + along
              : along;
      // Case de la voisine à `depth` cases de la frontière.
      const inner = (along: number, depth: number) =>
        dx === 1
          ? depth + along * n
          : dx === -1
            ? n - 1 - depth + along * n
            : dy === 1
              ? depth * n + along
              : (n - 1 - depth) * n + along;
      for (let along = 0; along < n; along++) {
        const v = own[edge(along)] ?? 0;
        if (!isRoad(v)) continue;
        if (along > 0 && isRoad(own[edge(along - 1)] ?? 0)) continue; // une fois par tronçon
        const road = (v & 15) === THUMB.Highway ? THUMB.Highway : THUMB.Road;
        const t = thumbs[other];
        if (!t) continue;
        if (project) {
          // Accès au grand projet : la route entre dans sa case jusqu'aux installations.
          const natural = naturalThumb(region, other);
          const dst = copy(other);
          for (let depth = 0; depth < n / 2; depth++) {
            const i = inner(along, depth);
            const w = t[i] ?? 0;
            if (depth > 0 && w !== natural[i]) break;
            if ((w & 15) === THUMB.Water) continue; // pont
            dst[i] = road;
          }
          continue;
        }
        // Ville voisine : route en face à quelques cases près ? Crochet le long de la frontière.
        if (isRoad(t[inner(along, 0)] ?? 0)) continue;
        for (let k = 1; k <= 3; k++) {
          for (const sgn of [-1, 1]) {
            const a = along + sgn * k;
            if (a < 0 || a >= n || !isRoad(t[inner(a, 0)] ?? 0)) continue;
            const dst = copy(other);
            for (let s = 0; s <= k; s++) {
              const i = inner(along + sgn * s, 0);
              if (((dst[i] ?? 0) & 15) !== THUMB.Water && !isRoad(dst[i] ?? 0)) dst[i] = road;
            }
            k = 99;
            break;
          }
        }
      }
    }
  }
  return out;
}

/**
 * Peint toute la région en fausse 3D : relief exagéré et ombré (lumière venant du haut à
 * gauche), talus et berges en coupe, socle de terre sous les bords avant, bâtiments en
 * volumes avec leur ombre portée.
 */
export function paintRegion(region: RegionData): RegionPainting {
  const n = region.citySize;
  const T = n * REGION_SIZE;
  const S = PAINT_S;
  const thumbs: Uint8Array[] = joinRoads(
    region,
    region.cities.map((c) => slotThumb(region, c.slot)),
  );
  const at = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= T || y >= T) return -1;
    const slot = Math.floor(y / n) * REGION_SIZE + Math.floor(x / n);
    return thumbs[slot]?.[(y % n) * n + (x % n)] ?? 0;
  };
  // Le relief vient du terrain naturel (une ville construite ne déplace pas les collines).
  const natural = region.cities.map((c) => naturalThumb(region, c.slot));
  const elev = regionElevation(region.seed, T, (x, y) => {
    const slot = Math.floor(y / n) * REGION_SIZE + Math.floor(x / n);
    return ((natural[slot]?.[(y % n) * n + (x % n)] ?? 0) & 15) === THUMB.Water;
  });
  // Les villes aplanissent un peu le sol sous leurs rues et leurs bâtiments.
  const height = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(T - 1, x));
    const cy = Math.max(0, Math.min(T - 1, y));
    const e = elev[cy * T + cx] ?? 0;
    return (at(cx, cy) & 15) >= THUMB.Road ? Math.min(e, 0.6 + (e - 0.6) * 0.5) : e;
  };
  // Hauteur des bâtiments (px), pour les ombres portées.
  const bh = (x: number, y: number): number => {
    const v = at(x, y);
    return v < 0 ? 0 : (blockOf(v)?.h ?? 0);
  };
  let maxE = 0;
  for (const e of elev) maxE = Math.max(maxE, e);
  const TOP = Math.ceil(maxE * Z) + 40;
  const bottom = Math.ceil(-BASE_M * Z) + 4;
  const W = T * 2 * S;
  const H = T * S + TOP + bottom;
  const originX = T * S;
  const originY = TOP;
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
  const SOIL: Rgb = [122, 88, 56];
  const ROCK: Rgb = [92, 70, 50];
  // Parcours de l'arrière vers l'avant : chaque diagonale x + y recouvre la précédente.
  for (let dg = 0; dg < 2 * T - 1; dg++) {
    for (let x = Math.max(0, dg - T + 1); x <= Math.min(dg, T - 1); x++) {
      const y = dg - x;
      const v = at(x, y);
      const k = v & 15;
      const water = k === THUMB.Water;
      const e = water ? 0 : height(x, y);
      const lift = Math.round(e * Z);
      const px = originX + (x - y) * S;
      const py = originY + dg * (S / 2) - lift;
      // Talus : les faces avant descendent jusqu'au voisin de devant (ou au socle au bord).
      const front = (nx: number, ny: number): number => {
        if (nx >= T || ny >= T) return BASE_M;
        return (at(nx, ny) & 15) === THUMB.Water ? -0.4 : height(nx, ny);
      };
      const dropL = Math.max(0, lift - Math.round(front(x, y + 1) * Z));
      const dropR = Math.max(0, lift - Math.round(front(x + 1, y) * Z));
      if (dropL || dropR) {
        for (let c = -4; c < 4; c++) {
          const drop = c < 0 ? dropL : dropR;
          if (!drop) continue;
          const edge = py + (c < 0 ? 2 + Math.floor((c + 4) / 2) : 3 - Math.floor(c / 2));
          for (let r = 1; r <= drop; r++) {
            // Bord de la région : terre puis roche ; ailleurs, talus herbeux puis terre.
            const deep = lift - r < 0;
            const col = deep ? ROCK : r <= 1 && !water ? (GROUND[THUMB.Grass]?.[1] ?? SOIL) : SOIL;
            put(px + c, edge + r, col, (c < 0 ? 0.78 : 0.95) * (deep && (r & 3) === 0 ? 0.9 : 1));
          }
        }
      }
      // Lumière venant du haut à gauche : pentes tournées vers elle plus claires.
      let shade = 1;
      if (!water) {
        const gx = height(x + 1, y) - height(x - 1, y);
        const gy = height(x, y + 1) - height(x, y - 1);
        shade = Math.max(0.72, Math.min(1.22, 1 + gx * 0.12 + gy * 0.07));
      }
      // Ombre portée des immeubles et des collines plus hautes, du côté opposé à la lumière.
      for (let s = 1; s <= 3 && shade > 0.8; s++) {
        const caster = Math.max(bh(x - s, y), bh(x - s, y - s) * 0.8) + (height(x - s, y) - e) * Z;
        if (caster > s * 2.2) shade *= 0.8;
      }
      // Sol.
      const pair = GROUND[k] ?? GROUND[THUMB.Grass];
      let base: Rgb = pair?.[hash(x, y, 1) < 0.5 ? 0 : 1] ?? [0, 0, 0];
      // Pistes de l'aéroport : enrobé sombre.
      if (k === THUMB.Grand && v >> 4 === 0) base = [84, 86, 92];
      // Dalles de béton sous les tours et les réacteurs.
      if (k === THUMB.Grand && v >> 4 >= 6 && v >> 4 !== 5) base = [176, 174, 166];
      if (k === THUMB.Grand && v >> 4 === 3) base = [176, 174, 166];
      // Miroirs : verre bleu nuit, reflets du ciel.
      if (k === THUMB.Grand && v >> 4 === 5) base = [64, 92, 140];
      for (let r = 0; r < 4; r++) {
        const [a, b] = ROWS[r] ?? [0, 0];
        for (let c = a; c < b; c++) {
          let f = shade;
          if (water) {
            // Reflets, et eau plus sombre loin des berges.
            if (hash(px + c, py + r, 2) < 0.04) f = 1.25;
          } else if (k === THUMB.Grand && v >> 4 === 5) {
            if ((r + c) % 3 === 0) f *= 1.35;
          } else if (k === THUMB.Road || k === THUMB.Highway) {
            if (r === 0 || r === 3) f *= 1.15;
          } else if (hash(px + c, py + r, 3) < 0.12) f *= 0.93;
          put(px + c, py + r, base, f);
        }
      }
      if (k === THUMB.Highway && hash(x, y, 4) < 0.5) put(px, py + 1, [220, 206, 120]);
      // Arbres : petites boules avec leur ombre au sol.
      if (k === THUMB.Forest || (k === THUMB.Park && hash(x, y, 5) < 0.5)) {
        const count = k === THUMB.Forest ? 2 : 1;
        for (let t = 0; t < count; t++) {
          const tx = px - 3 + Math.floor(hash(x, y, 6 + t) * 6);
          const ty = py + 1 + Math.floor(hash(x, y, 8 + t) * 2);
          const leaf: Rgb = hash(x, y, 10 + t) < 0.5 ? [52, 96, 44] : [60, 108, 48];
          put(tx + 1, ty, [40, 60, 32], 0.9);
          put(tx + 2, ty, [40, 60, 32], 0.9);
          put(tx, ty, [58, 44, 30]);
          put(tx - 1, ty - 1, leaf, 1.05 * shade);
          put(tx, ty - 1, leaf, 0.9 * shade);
          put(tx + 1, ty - 1, leaf, 0.78 * shade);
          put(tx - 1, ty - 2, leaf, 1.2 * shade);
          put(tx, ty - 2, leaf, shade);
          put(tx + 1, ty - 2, leaf, 0.85 * shade);
          put(tx, ty - 3, leaf, 1.15 * shade);
        }
      }
      if (k === THUMB.Grand && v >> 4 >= 6) {
        drawLandmark(put, v >> 4, px, py + 2, shade);
        continue;
      }
      const block = blockOf(v);
      if (!block) continue;
      // Volume : façade gauche (au soleil), façade droite (à l'ombre), toit en losange.
      const cy = py + 2;
      const hw = block.hw;
      const hh = hw / 2;
      for (let c = -Math.ceil(hw); c < Math.ceil(hw); c++) {
        const off = 1 - Math.abs(c + 0.5) / hw;
        if (off <= 0) continue;
        const bot = Math.round(cy + hh * off);
        const top = Math.round(cy - hh * off);
        const wallK = c < 0 ? 0.92 : 0.7;
        for (let yy = bot - block.h; yy < bot; yy++) {
          // Rangées de fenêtres sur les immeubles.
          const win = block.h >= 4 && (bot - yy) % 2 === 0 && (c & 1) === 0;
          put(px + c, yy, block.wall, wallK * (win ? 0.78 : 1));
        }
        for (let yy = top - block.h; yy < bot - block.h; yy++) {
          const edge = yy === top - block.h;
          put(px + c, yy, block.roof, edge ? 1.15 : c < 0 ? 1.04 : 0.9);
        }
      }
      // Cheminée des centrales et de la grosse industrie.
      if (k === THUMB.Plant || (k === THUMB.Industrial && v >> 4 === 3 && hash(x, y, 12) < 0.3)) {
        for (let yy = 0; yy < 7; yy++) put(px + 1, cy - block.h - 2 - yy, [120, 110, 104]);
        put(px + 1, cy - block.h - 10, [214, 214, 214], 0.9);
        put(px + 2, cy - block.h - 11, [214, 214, 214], 0.8);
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

/** Place gardée sous la région pour sa coupe de terrain, en pixels écran. */
const EDGE = 26;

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

/** Dessine l'image peinte de la région à l'échelle de la vue. */
export function drawRegion(
  ctx: CanvasRenderingContext2D,
  painting: RegionPainting,
  v: RegionView,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // La coupe du terrain sous les bords avant fait partie de l'image peinte.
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
