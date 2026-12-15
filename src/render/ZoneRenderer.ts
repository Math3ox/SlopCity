import { Container, Graphics, type Rectangle } from 'pixi.js';
import { tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { TILE_H, TILE_W, tileToWorld } from './iso';
import { CHUNK_SIZE } from './MapRenderer';

/** Couleur de chaque type de zone : vert habitat, bleu commerce, jaune industrie. */
export const ZONE_COLORS: Record<number, number> = {
  [Zone.Residential]: 0x3fbf5f,
  [Zone.Commercial]: 0x3d8bfd,
  [Zone.Industrial]: 0xf0b429,
};

/** Retrait du losange coloré par rapport au bord de la tuile, en fraction de tuile. */
const INSET = 0.08;

/** Dessine le losange d'une tuile zonée : fond translucide et liseré plus franc. */
function drawZoneTile(g: Graphics, x: number, y: number, color: number): void {
  const p = tileToWorld(x, y);
  const ix = (TILE_W / 2) * INSET * 2;
  const iy = (TILE_H / 2) * INSET * 2;
  g.poly([
    p.x,
    p.y + iy,
    p.x + TILE_W / 2 - ix,
    p.y + TILE_H / 2,
    p.x,
    p.y + TILE_H - iy,
    p.x - TILE_W / 2 + ix,
    p.y + TILE_H / 2,
  ])
    .fill({ color, alpha: 0.28 })
    .stroke({ width: 1, color, alpha: 0.85 });
}

/** Calque des zones, découpé en blocs comme le terrain et les routes. */
export class ZoneRenderer {
  readonly container = new Container();
  private readonly chunks: Graphics[] = [];
  private readonly perSide: number;

  constructor(
    readonly zones: Uint8Array,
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

  /** Applique des modifications [index, valeur…] et redessine les blocs concernés. */
  applyChanges(changes: readonly number[]): void {
    const dirty = new Set<number>();
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      this.zones[i] = changes[k + 1] ?? 0;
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
    for (let y = y0; y < Math.min(this.size, y0 + CHUNK_SIZE); y++) {
      for (let x = x0; x < Math.min(this.size, x0 + CHUNK_SIZE); x++) {
        const color = ZONE_COLORS[this.zones[tileIndex(x, y, this.size)] ?? 0];
        if (color !== undefined) drawZoneTile(g, x, y, color);
      }
    }
  }

  /** Reprend la visibilité des blocs de terrain (même découpage). */
  cull(view: Rectangle, isVisible: (index: number, view: Rectangle) => boolean): void {
    this.chunks.forEach((g, i) => (g.visible = isVisible(i, view)));
  }
}
