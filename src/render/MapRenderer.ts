import { Container, Graphics, type Rectangle } from 'pixi.js';
import { Terrain, tileIndex } from '../shared/world';
import { TILE_H, TILE_W, tileToWorld } from './iso';

/** Côté d'un bloc de carte, en tuiles. */
export const CHUNK_SIZE = 32;

const COLORS: Record<number, number> = {
  [Terrain.Grass]: 0x6fa64a,
  [Terrain.Water]: 0x3a78b5,
  [Terrain.Sand]: 0xd8c48a,
};

/** Petite variation de teinte stable par tuile, pour casser l'effet damier. */
function shade(color: number, x: number, y: number): number {
  const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
  const f = 0.94 + ((h % 1000) / 1000) * 0.08;
  const r = Math.min(255, Math.round(((color >> 16) & 0xff) * f));
  const g = Math.min(255, Math.round(((color >> 8) & 0xff) * f));
  const b = Math.min(255, Math.round((color & 0xff) * f));
  return (r << 16) | (g << 8) | b;
}

interface Chunk {
  graphics: Graphics;
  /** Rectangle englobant du bloc, en coordonnées du monde. */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Dessine le terrain par blocs de 32×32 tuiles. La géométrie de chaque bloc est
 * construite une seule fois puis gardée sur la carte graphique. Seuls les blocs
 * visibles sont affichés.
 */
export class MapRenderer {
  readonly container = new Container();
  private readonly chunks: Chunk[] = [];

  constructor(
    private readonly terrain: Uint8Array,
    private readonly size: number,
  ) {
    const perSide = Math.ceil(size / CHUNK_SIZE);
    for (let cy = 0; cy < perSide; cy++) {
      for (let cx = 0; cx < perSide; cx++) {
        this.chunks.push(this.buildChunk(cx, cy));
      }
    }
  }

  private buildChunk(cx: number, cy: number): Chunk {
    const g = new Graphics();
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    const x1 = Math.min(this.size, x0 + CHUNK_SIZE);
    const y1 = Math.min(this.size, y0 + CHUNK_SIZE);
    const hw = TILE_W / 2;
    const hh = TILE_H / 2;

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const t = this.terrain[tileIndex(x, y, this.size)] ?? Terrain.Grass;
        const p = tileToWorld(x, y);
        g.poly([p.x, p.y, p.x + hw, p.y + hh, p.x, p.y + TILE_H, p.x - hw, p.y + hh]).fill(
          shade(COLORS[t] ?? 0xff00ff, x, y),
        );
      }
    }
    // Quadrillage discret, utile pour placer les zones et les routes.
    for (let y = y0; y <= y1; y++) {
      const a = tileToWorld(x0, y);
      const b = tileToWorld(x1, y);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
    }
    for (let x = x0; x <= x1; x++) {
      const a = tileToWorld(x, y0);
      const b = tileToWorld(x, y1);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
    }
    g.stroke({ width: 1, color: 0x000000, alpha: 0.08 });

    this.container.addChild(g);

    const top = tileToWorld(x0, y0);
    const right = tileToWorld(x1, y0);
    const left = tileToWorld(x0, y1);
    const bottom = tileToWorld(x1, y1);
    return { graphics: g, minX: left.x, maxX: right.x, minY: top.y, maxY: bottom.y };
  }

  /** Masque les blocs hors de la zone visible (coordonnées du monde). */
  cull(view: Rectangle): void {
    this.chunks.forEach((c, i) => (c.graphics.visible = this.isChunkVisible(i, view)));
  }

  /** Le bloc n° index est-il dans la zone visible ? */
  isChunkVisible(index: number, view: Rectangle): boolean {
    const c = this.chunks[index];
    if (!c) return false;
    return (
      c.maxX >= view.x &&
      c.minX <= view.x + view.width &&
      c.maxY >= view.y &&
      c.minY <= view.y + view.height
    );
  }

  get visibleChunks(): number {
    return this.chunks.filter((c) => c.graphics.visible).length;
  }
}
