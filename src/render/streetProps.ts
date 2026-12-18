import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import { Dir, roadMask } from '../shared/roads';
import { RoadType } from '../shared/traffic';
import { Terrain, inBounds, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { Lod, SHOW_FROM } from './lod';
import { TILE_M } from './iso';

/**
 * Mobilier urbain qu'on ne voit que de près (voir lod.ts) : lampadaires, bancs, poubelles,
 * feux tricolores, colonnes Morris ; et de très près, terrasses de café, vélos, jardinières,
 * bornes à incendie. Dessiné au pixel près à la taille finale (1 m = 3,5 px), comme le reste.
 *
 * Les positions suivent le sol : les lampadaires sont posés là où le shader peint leur halo
 * la nuit (coin +x +y de chaque case de rue ou d'avenue), le reste sur le trottoir qui longe
 * un lot bâti. Tout est tiré au hasard par case, de façon stable.
 */

type Rgb = readonly [number, number, number, number?];
const hex = (h: number, a = 255): Rgb => [(h >> 16) & 255, (h >> 8) & 255, h & 255, a];

const PALETTE: Record<string, Rgb> = {
  k: hex(0x1b211d), // fonte presque noire
  g: hex(0x2c4636), // vert « mobilier parisien »
  G: hex(0x46705a),
  y: hex(0xcfc8a4), // verre du lampadaire, éteint
  Y: hex(0xfff0b0), // verre allumé
  h: hex(0xffd890, 110), // halo autour du verre allumé
  w: hex(0x7a4e2a), // bois
  W: hex(0xa8743e),
  m: hex(0x45464c), // métal
  M: hex(0x7c7e84),
  r: hex(0xb02c26), // rouge borne / feu
  R: hex(0xe0524a),
  a: hex(0xe0a030), // orange du feu
  v: hex(0x3cc060), // vert du feu
  d: hex(0x2a1c1a), // feu éteint
  p: hex(0x8e877a), // pierre de la jardinière
  P: hex(0xaaa292),
  o: hex(0x202022), // pneus
  c: hex(0x3a6cc0), // cadre de vélo
  C: hex(0xc04a3a),
  u: hex(0xe8e0cc), // toile du parasol
  U: hex(0xb8342e),
  q: hex(0xe0b850), // affiches
  Q: hex(0xc85a3c),
  e: hex(0x3a7a2c), // feuillage
  1: hex(0xe8c840), // fleurs
  2: hex(0xe27a9a),
  3: hex(0xeee8d4),
  s: hex(0x000000, 70), // ombre au sol
};

/** Dessins : une ligne par rangée de pixels, `.` = transparent. Le pied est au milieu de la dernière ligne. */
const ART = {
  lamp: [
    '...k...',
    '..kkk..',
    '.kyyyk.',
    '.kyyyk.',
    '.kyyyk.',
    '..kgk..',
    '...g...',
    '...g...',
    '...g...',
    '...g...',
    '...G...',
    '...g...',
    '...g...',
    '...g...',
    '...g...',
    '..ggg..',
    '..kgkss',
  ],
  lampLit: ['..hhh..', '.hhhhh.', 'hhYYYhh', 'hhYYYhh', 'hhYYYhh', '.hhhhh.'],
  benchX: [
    'W........',
    'wW.......',
    'wwWW.....',
    'k.wwWW...',
    '..k.wwWW.',
    '....k.ww.',
    '......kss',
  ],
  bin: ['.M.', 'gGg', 'gGg', 'ggg', 'sks'],
  hydrant: ['.r.', 'rRr', '.r.', 'sks'],
  morris: [
    '..k..',
    '.kgk.',
    'kgggk',
    '.qQq.',
    '.Qqq.',
    '.qqQ.',
    '.Qqq.',
    '.qQq.',
    '.ggg.',
    '.ggg.',
    '.kkkss',
  ],
  planterX: ['.e1e2..', 'e2e3e1.', 'Ppe1e2e', '.pPppe.', '...pPps', '.....ss'],
  bikeX: ['..C....', '.oCCo..', 'o.oC.o.', '.o..oCo', '....o.o', '.....os'],
  cafe: [
    '..uUuUu..',
    '.UuUuUuU.',
    'uUuUuUuUu',
    '....m....',
    '....m....',
    '.w..m..w.',
    '.wMMMMMw.',
    '.w..m..w.',
    '....m..ss',
  ],
  signal: ['kk.', 'Rk.', 'dk.', 'dk.', 'kk.', '.k.', '.k.', '.k.', '.k.', '.k.', '.k.', '.ks'],
} as const;

/** Feux : les trois têtes possibles (rouge, orange, vert), même silhouette. */
const SIGNAL_HEADS = ['Rdd', 'dad', 'ddv'] as const;

export interface PropTextures {
  lamp: Texture;
  lampLit: Texture;
  /** Banc le long de l'axe x, puis le long de l'axe y (miroir). */
  bench: [Texture, Texture];
  bin: Texture;
  hydrant: Texture;
  morris: Texture;
  planter: [Texture, Texture];
  bike: [Texture, Texture];
  cafe: Texture;
  /** Feu tricolore : rouge, orange, vert. */
  signal: [Texture, Texture, Texture];
}

function drawAll(): PropTextures {
  const items: { key: string; rows: readonly string[]; mirror?: boolean }[] = [
    { key: 'lamp', rows: ART.lamp },
    {
      key: 'lampLit',
      rows: [...ART.lampLit, ...Array<string>(ART.lamp.length - 6).fill('.......')],
    },
    { key: 'benchX', rows: ART.benchX },
    { key: 'benchY', rows: ART.benchX, mirror: true },
    { key: 'bin', rows: ART.bin },
    { key: 'hydrant', rows: ART.hydrant },
    { key: 'morris', rows: ART.morris },
    { key: 'planterX', rows: ART.planterX },
    { key: 'planterY', rows: ART.planterX, mirror: true },
    { key: 'bikeX', rows: ART.bikeX },
    { key: 'bikeY', rows: ART.bikeX, mirror: true },
    { key: 'cafe', rows: ART.cafe },
    ...SIGNAL_HEADS.map((head, k) => ({
      key: `signal${k}`,
      rows: ART.signal.map((row, y) => (y >= 1 && y <= 3 ? `${head[y - 1]}k.` : row)),
    })),
  ];
  const gutter = 2;
  const width = items.reduce((w, it) => w + Math.max(...it.rows.map((r) => r.length)) + gutter, 0);
  const height = Math.max(...items.map((it) => it.rows.length));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  const img = g?.createImageData(width, height);
  const frames: Record<string, Rectangle> = {};
  let ox = 0;
  for (const it of items) {
    const w = Math.max(...it.rows.map((r) => r.length));
    it.rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const c = PALETTE[row[x] ?? '.'];
        if (!c || !img) continue;
        const px = ox + (it.mirror ? w - 1 - x : x);
        const o = (y * width + px) * 4;
        img.data[o] = c[0];
        img.data[o + 1] = c[1];
        img.data[o + 2] = c[2];
        img.data[o + 3] = c[3] ?? 255;
      }
    });
    frames[it.key] = new Rectangle(ox, 0, w, it.rows.length);
    ox += w + gutter;
  }
  if (g && img) g.putImageData(img, 0, 0);
  const source = new CanvasSource({ resource: canvas, scaleMode: 'nearest' });
  const t = (key: string) =>
    new Texture({ source, frame: frames[key] ?? new Rectangle(0, 0, 1, 1) });
  return {
    lamp: t('lamp'),
    lampLit: t('lampLit'),
    bench: [t('benchX'), t('benchY')],
    bin: t('bin'),
    hydrant: t('hydrant'),
    morris: t('morris'),
    planter: [t('planterX'), t('planterY')],
    bike: [t('bikeX'), t('bikeY')],
    cafe: t('cafe'),
    signal: [t('signal0'), t('signal1'), t('signal2')],
  };
}

/** Un objet posé : sa texture et son pied, en mètres. */
export interface Prop {
  texture: Texture;
  mx: number;
  my: number;
  /** Lampadaire : à doubler la nuit par son verre allumé. */
  lamp?: boolean;
  /** Feu tricolore : groupe 0 (axe nord-sud) ou 1 (axe est-ouest). */
  signal?: 0 | 1;
}

function rand(x: number, y: number, k: number): number {
  const h = Math.imul((x * 73856093) ^ (y * 19349663) ^ (k * 83492791), 0x9e3779b1) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Côtés d'une case : bit de connexion, décalage vers la voisine, axe du trottoir. */
const SIDES = [
  { bit: Dir.N, dx: 0, dy: -1 },
  { bit: Dir.E, dx: 1, dy: 0 },
  { bit: Dir.S, dx: 0, dy: 1 },
  { bit: Dir.W, dx: -1, dy: 0 },
] as const;

/** Cycle des feux, en secondes : vert, orange, puis rouge le temps que l'autre axe passe. */
const SIGNAL_CYCLE = 14;

/** Tête de feu (0 rouge, 1 orange, 2 vert) du groupe `group` au temps `time`. */
export function signalState(group: 0 | 1, time: number): 0 | 1 | 2 {
  const t = (time + (group ? SIGNAL_CYCLE / 2 : 0)) % SIGNAL_CYCLE;
  return t < 5.5 ? 2 : t < 7 ? 1 : 0;
}

export class StreetProps {
  readonly textures = drawAll();

  constructor(
    private readonly roads: Uint8Array,
    private readonly zones: Uint8Array,
    private readonly buildings: Uint8Array,
    private readonly terrain: Uint8Array,
    private readonly size: number,
  ) {}

  /** Objets de la case (x, y) au palier de détail `lod` (aucun en dessous du mobilier urbain). */
  at(x: number, y: number, lod: Lod): Prop[] {
    if (lod < SHOW_FROM.streetFurniture) return [];
    const i = tileIndex(x, y, this.size);
    const type = this.roads[i] ?? 0;
    if (type !== RoadType.Street && type !== RoadType.Avenue) return [];
    if (this.terrain[i] === Terrain.Water) return []; // pont
    const fine = lod >= SHOW_FROM.fineFurniture;
    const tx = this.textures;
    const out: Prop[] = [];
    const ox = x * TILE_M + TILE_M / 2;
    const oy = y * TILE_M + TILE_M / 2;
    const avenue = type === RoadType.Avenue;
    // Milieu du trottoir, depuis l'axe de la rue (voir groundShader : rue 4 à 6 m, avenue 6,5 à 7,9 m).
    const walk = avenue ? 7.2 : 5;
    const put = (texture: Texture, cx: number, cy: number, extra?: Partial<Prop>) =>
      out.push({ texture, mx: ox + cx, my: oy + cy, ...extra });

    // Lampadaire : à l'endroit exact du halo peint par le sol la nuit.
    const lampAt = avenue ? 7 : 5;
    put(tx.lamp, lampAt, lampAt, { lamp: true });

    const mask = roadMask(this.roads, x, y, this.size);
    const arms = [Dir.N, Dir.E, Dir.S, Dir.W].filter((b) => mask & b).length;
    if (arms >= 3 && (avenue || rand(x, y, 1) < 0.5)) {
      // Carrefour : deux feux, un par axe, aux coins sans lampadaire.
      put(tx.signal[2], walk, -walk, { signal: 0 });
      put(tx.signal[0], -walk, walk, { signal: 1 });
    }

    SIDES.forEach((side, k) => {
      if (mask & side.bit) return; // une rue part de ce côté : pas de trottoir à meubler
      const nx = x + side.dx;
      const ny = y + side.dy;
      if (!inBounds(nx, ny, this.size)) return;
      const n = tileIndex(nx, ny, this.size);
      const zone = this.zones[n] ?? 0;
      const built = (this.buildings[n] ?? 0) > 0;
      // Le long du trottoir (évite le coin du lampadaire), en travers au milieu du trottoir.
      const along = -3 + rand(x, y, 10 + k) * 5;
      const alongX = side.dy !== 0; // trottoir nord ou sud : il suit l'axe x
      const cx = alongX ? along : side.dx * walk;
      const cy = alongX ? side.dy * walk : along;
      const axis = alongX ? 0 : 1;
      const r = rand(x, y, 20 + k);
      if (zone === Zone.Commercial && built) {
        if (fine && r < 0.35) put(tx.cafe, cx, cy);
        else if (r < 0.5) put(tx.bench[axis] as Texture, cx, cy);
        else if (r < 0.68) put(tx.bin, cx, cy);
        else if (r < 0.76) put(tx.morris, cx, cy);
        else if (fine && r < 0.9) put(tx.bike[axis] as Texture, cx, cy);
      } else if (zone === Zone.Residential && built) {
        if (r < 0.22) put(tx.bench[axis] as Texture, cx, cy);
        else if (r < 0.36) put(tx.bin, cx, cy);
        else if (fine && r < 0.52) put(tx.planter[axis] as Texture, cx, cy);
        else if (fine && r < 0.62) put(tx.bike[axis] as Texture, cx, cy);
      } else if (fine && zone === Zone.Industrial && r < 0.2) {
        put(tx.hydrant, cx, cy);
      }
      // Borne à incendie de temps en temps, près du bord du trottoir.
      if (fine && rand(x, y, 30 + k) < 0.08) {
        const b = walk - 0.9;
        put(tx.hydrant, alongX ? 2.5 : side.dx * b, alongX ? side.dy * b : 2.5);
      }
    });
    // Du fond vers l'avant, pour que les objets d'une même case se recouvrent bien.
    out.sort((a, b) => a.mx + a.my - (b.mx + b.my));
    return out;
  }
}
