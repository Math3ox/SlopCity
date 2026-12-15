import { Container, Graphics, type Rectangle } from 'pixi.js';
import { tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { CHUNK_SIZE } from './GroundRenderer';
import { LEGACY_SCALE, groundToWorld } from './iso';

interface Palette {
  top: number;
  left: number;
  right: number;
}

/** Hauteur en pixels selon le type de zone et le niveau. */
const HEIGHTS: Record<number, readonly number[]> = {
  [Zone.Residential]: [0, 12, 26, 58],
  [Zone.Commercial]: [0, 14, 34, 72],
  [Zone.Industrial]: [0, 12, 20, 28],
};

/** Quelques teintes par type de zone, choisies selon la tuile pour varier les façades. */
const PALETTES: Record<number, readonly Palette[]> = {
  [Zone.Residential]: [
    { top: 0xa2452b, left: 0xd9c49a, right: 0xb39f78 },
    { top: 0x8e3a23, left: 0x9b4a32, right: 0x74331f },
    { top: 0x7d7b76, left: 0xc9b39f, right: 0xa38f7c },
  ],
  [Zone.Commercial]: [
    { top: 0x7d7b76, left: 0xa7a9a6, right: 0x868884 },
    { top: 0x716f6a, left: 0x8fa6c0, right: 0x6d849c },
    { top: 0x7d7b76, left: 0xb6b0a0, right: 0x948e7f },
  ],
  [Zone.Industrial]: [
    { top: 0x5f6266, left: 0x9a8f7a, right: 0x786e5c },
    { top: 0x6b6e72, left: 0x8a8d90, right: 0x6b6e71 },
  ],
};

const WINDOW = 0x2f4058;
const WINDOW_LIT = 0xe5c46a;

/** Petit hachage stable pour varier les bâtiments d'une tuile à l'autre. */
function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Bloc isométrique sur une partie de la tuile (inset en fraction de tuile), haut de h pixels. */
function box(g: Graphics, x: number, y: number, inset: number, h: number, p: Palette): void {
  const t = groundToWorld(x + inset, y + inset);
  const r = groundToWorld(x + 1 - inset, y + inset);
  const b = groundToWorld(x + 1 - inset, y + 1 - inset);
  const l = groundToWorld(x + inset, y + 1 - inset);
  g.poly([l.x, l.y, b.x, b.y, b.x, b.y - h, l.x, l.y - h]).fill(p.left);
  g.poly([b.x, b.y, r.x, r.y, r.x, r.y - h, b.x, b.y - h]).fill(p.right);
  g.poly([t.x, t.y - h, r.x, r.y - h, b.x, b.y - h, l.x, l.y - h]).fill(p.top);
  // Rangées de fenêtres sur les deux façades, une tous les 8 pixels de hauteur.
  if (h < 10) return;
  const seed = hash(x, y);
  for (let row = 6; row < h - 3; row += 8) {
    for (const [a, c] of [
      [l, b],
      [b, r],
    ] as const) {
      for (let k = 1; k <= 3; k++) {
        const f = k / 4;
        const wx = a.x + (c.x - a.x) * f;
        const wy = a.y + (c.y - a.y) * f - row;
        const lit = (seed >>> (row + k)) % 7 === 0;
        g.rect(wx - 1.5, wy - 4, 3, 4).fill(lit ? WINDOW_LIT : WINDOW);
      }
    }
  }
}

/** Dessine le bâtiment qui a poussé sur la tuile. */
function drawBuilding(g: Graphics, x: number, y: number, zone: number, level: number): void {
  const palettes = PALETTES[zone];
  const h = (HEIGHTS[zone]?.[level] ?? 0) * LEGACY_SCALE;
  if (!palettes || !h) return;
  const p = palettes[hash(x, y) % palettes.length] ?? palettes[0];
  if (!p) return;
  const inset = level === 3 ? 0.08 : 0.16;
  box(g, x, y, inset, h, p);
  if (zone === Zone.Industrial) {
    // Cheminée d'usine.
    box(g, x + 0.55, y + 0.15, 0.08, h + 18 * LEGACY_SCALE, {
      top: 0x2b2b2b,
      left: 0x8a4a35,
      right: 0x6a3828,
    });
  } else if (zone === Zone.Residential && level === 1) {
    // Petite maison : toit en pente simplifié.
    const t = groundToWorld(x + 0.5, y + 0.16);
    const r = groundToWorld(x + 0.84, y + 0.5);
    const l = groundToWorld(x + 0.16, y + 0.84);
    g.poly([l.x, l.y - h, t.x, t.y - h - 8 * LEGACY_SCALE, r.x, r.y - h]).fill(p.top);
  }
}

/** Calque des bâtiments des zones, découpé en blocs et dessiné du fond vers l'avant. */
export class BuildingRenderer {
  readonly container = new Container();
  private readonly chunks: Graphics[] = [];
  private readonly perSide: number;

  constructor(
    readonly buildings: Uint8Array,
    private readonly zones: Uint8Array,
    private readonly size: number,
  ) {
    this.perSide = Math.ceil(size / CHUNK_SIZE);
    for (let i = 0; i < this.perSide * this.perSide; i++) {
      const g = new Graphics();
      this.chunks.push(g);
      this.container.addChild(g);
      this.redrawChunk(i % this.perSide, Math.floor(i / this.perSide));
    }
  }

  applyChanges(changes: readonly number[]): void {
    const dirty = new Set<number>();
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      this.buildings[i] = changes[k + 1] ?? 0;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      dirty.add(Math.floor(y / CHUNK_SIZE) * this.perSide + Math.floor(x / CHUNK_SIZE));
    }
    for (const c of dirty) this.redrawChunk(c % this.perSide, Math.floor(c / this.perSide));
  }

  private redrawChunk(cx: number, cy: number): void {
    const g = this.chunks[cy * this.perSide + cx];
    if (!g) return;
    g.clear();
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    const x1 = Math.min(this.size, x0 + CHUNK_SIZE);
    const y1 = Math.min(this.size, y0 + CHUNK_SIZE);
    for (let s = x0 + y0; s <= x1 + y1 - 2; s++) {
      for (let x = Math.max(x0, s - y1 + 1); x <= Math.min(x1 - 1, s - y0); x++) {
        const y = s - x;
        const i = tileIndex(x, y, this.size);
        const level = this.buildings[i] ?? 0;
        if (level) drawBuilding(g, x, y, this.zones[i] ?? 0, level);
      }
    }
  }

  cull(view: Rectangle, isVisible: (index: number, view: Rectangle) => boolean): void {
    this.chunks.forEach((g, i) => (g.visible = isVisible(i, view)));
  }
}
