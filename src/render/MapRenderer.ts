import { Container, Graphics, Matrix, Sprite, Texture, type Rectangle } from 'pixi.js';
import { Terrain, tileIndex } from '../shared/world';
import { TILE_H, TILE_W, tileToWorld } from './iso';
import { BASE_VARIANTS, TEXTURE_SCALE, TILE_ANCHOR, type TerrainTextures } from './textures';

/** Côté d'un bloc de carte, en tuiles. */
export const CHUNK_SIZE = 32;

/** Ordre de recouvrement : un terrain déborde sur ceux de rang inférieur. */
const PRIORITY: Record<number, number> = {
  [Terrain.Water]: 0,
  [Terrain.Sand]: 1,
  [Terrain.Grass]: 2,
};

/** Couleur moyenne de chaque terrain, pour le fond sous les tuiles. */
const AVERAGE_RGB: Record<number, [number, number, number]> = {
  [Terrain.Grass]: [108, 162, 70],
  [Terrain.Water]: [54, 118, 180],
  [Terrain.Sand]: [222, 202, 148],
};

/**
 * Sprite qui couvre toute la carte en vue isométrique à partir d'une image d'un
 * pixel par tuile. Sert de fond (sous les tuiles) ou de calque vu de loin.
 */
export function mapOverlaySprite(canvas: HTMLCanvasElement): Sprite {
  const sprite = new Sprite(Texture.from(canvas));
  sprite.setFromMatrix(new Matrix(TILE_W / 2, TILE_H / 2, -TILE_W / 2, TILE_H / 2, 0, 0));
  return sprite;
}

/** Variante stable par tuile, pour casser la répétition. */
function variantOf(x: number, y: number, count: number): number {
  const h = Math.imul((x * 73856093) ^ (y * 19349663), 0x9e3779b1) >>> 0;
  return (h >>> 7) % count;
}

interface ChunkBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Dessine le terrain par blocs de 32×32 tuiles, avec des tuiles texturées et des
 * transitions douces entre terrains. Chaque bloc est un groupe de rendu statique,
 * et seuls les blocs visibles sont affichés.
 */
export class MapRenderer {
  readonly container = new Container();
  /** Quadrillage, affiché seulement quand un outil de construction est actif. */
  readonly grid = new Graphics();
  private readonly chunks: Container[] = [];
  private readonly bounds: ChunkBounds[] = [];

  constructor(
    private readonly terrain: Uint8Array,
    private readonly size: number,
    private readonly textures: TerrainTextures,
  ) {
    // Fond aux couleurs du terrain : il comble les fines fentes entre tuiles
    // qui apparaissent quand on dézoome.
    this.container.addChild(this.buildUnderlay());
    const perSide = Math.ceil(size / CHUNK_SIZE);
    for (let cy = 0; cy < perSide; cy++) {
      for (let cx = 0; cx < perSide; cx++) this.buildChunk(cx, cy);
    }
    this.buildGrid();
    this.grid.visible = false;
  }

  private buildUnderlay(): Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = this.size;
    canvas.height = this.size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(this.size, this.size);
      for (let i = 0; i < this.terrain.length; i++) {
        const [r, g, b] = AVERAGE_RGB[this.terrain[i] ?? 0] ?? [0, 0, 0];
        img.data.set([r, g, b, 255], i * 4);
      }
      ctx.putImageData(img, 0, 0);
    }
    return mapOverlaySprite(canvas);
  }

  private terrainAt(x: number, y: number): number | undefined {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return undefined;
    return this.terrain[tileIndex(x, y, this.size)];
  }

  private addTile(chunk: Container, x: number, y: number, texture: Sprite['texture']): void {
    const s = new Sprite(texture);
    s.anchor.set(TILE_ANCHOR.x, TILE_ANCHOR.y);
    s.scale.set(1 / TEXTURE_SCALE);
    const p = tileToWorld(x, y);
    s.position.set(p.x, p.y);
    chunk.addChild(s);
  }

  private buildChunk(cx: number, cy: number): void {
    const chunk = new Container({ isRenderGroup: true });
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    const x1 = Math.min(this.size, x0 + CHUNK_SIZE);
    const y1 = Math.min(this.size, y0 + CHUNK_SIZE);

    // Ordre isométrique : de l'arrière vers l'avant.
    for (let d = x0 + y0; d <= x1 + y1 - 2; d++) {
      for (let x = Math.max(x0, d - (y1 - 1)); x <= Math.min(x1 - 1, d - y0); x++) {
        const y = d - x;
        const t = this.terrainAt(x, y) ?? Terrain.Grass;
        const base = this.textures.base[t]?.[variantOf(x, y, BASE_VARIANTS)];
        if (base) this.addTile(chunk, x, y, base);
        // Bordures des terrains voisins « plus hauts » qui débordent sur cette tuile.
        for (const over of [Terrain.Sand, Terrain.Grass]) {
          if ((PRIORITY[over] ?? 0) <= (PRIORITY[t] ?? 0)) continue;
          let mask = 0;
          if (this.terrainAt(x, y - 1) === over) mask |= 1;
          if (this.terrainAt(x + 1, y) === over) mask |= 2;
          if (this.terrainAt(x, y + 1) === over) mask |= 4;
          if (this.terrainAt(x - 1, y) === over) mask |= 8;
          const overlay = mask ? this.textures.overlay[over]?.[mask] : undefined;
          if (overlay) this.addTile(chunk, x, y, overlay);
        }
      }
    }
    this.container.addChild(chunk);
    this.chunks.push(chunk);

    const top = tileToWorld(x0, y0);
    const right = tileToWorld(x1, y0);
    const left = tileToWorld(x0, y1);
    const bottom = tileToWorld(x1, y1);
    this.bounds.push({ minX: left.x, maxX: right.x, minY: top.y, maxY: bottom.y });
  }

  private buildGrid(): void {
    const g = this.grid;
    for (let i = 0; i <= this.size; i++) {
      const a = tileToWorld(0, i);
      const b = tileToWorld(this.size, i);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
      const c = tileToWorld(i, 0);
      const d = tileToWorld(i, this.size);
      g.moveTo(c.x, c.y).lineTo(d.x, d.y);
    }
    g.stroke({ width: 1, color: 0xffffff, alpha: 0.12 });
  }

  /** Le bloc n° index est-il dans la zone visible ? */
  isChunkVisible(index: number, view: Rectangle): boolean {
    const c = this.bounds[index];
    if (!c) return false;
    // Marge pour les arbres qui dépassent vers le haut.
    return (
      c.maxX >= view.x &&
      c.minX <= view.x + view.width &&
      c.maxY >= view.y &&
      c.minY - 64 <= view.y + view.height
    );
  }

  /** Masque les blocs hors de la zone visible (coordonnées du monde). */
  cull(view: Rectangle): void {
    this.chunks.forEach((c, i) => (c.visible = this.isChunkVisible(i, view)));
  }

  get visibleChunks(): number {
    return this.chunks.filter((c) => c.visible).length;
  }
}
