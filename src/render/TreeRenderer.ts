import { Container, Sprite, type Rectangle } from 'pixi.js';
import { tileIndex } from '../shared/world';
import { tileToWorld } from './iso';
import { CHUNK_SIZE, mapOverlaySprite } from './MapRenderer';
import { TEXTURE_SCALE, TREE_ANCHOR, TREE_VARIANTS, type TerrainTextures } from './textures';

function rand(x: number, y: number, k: number): number {
  const h = Math.imul((x * 92837111) ^ (y * 689287499) ^ (k * 283923481), 0x85ebca6b) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Positions des arbres d'une tuile, stables d'une partie à l'autre. */
const SPOTS: [number, number][] = [
  [0.35, 0.3],
  [0.7, 0.45],
  [0.4, 0.72],
];

/** En dessous de ce zoom, les arbres sont remplacés par une simple tache de forêt. */
export const TREE_LOD_ZOOM = 0.5;

/**
 * Forêts : 1 à 3 arbres par tuile boisée, triés de l'arrière vers l'avant.
 * Seuls les blocs modifiés sont reconstruits. Vu de loin, une image d'un pixel
 * par tuile remplace les milliers d'arbres.
 */
export class TreeRenderer {
  readonly container = new Container();
  private readonly treeLayer = new Container();
  private readonly canopyCanvas = document.createElement('canvas');
  private readonly canopy: Sprite;
  private readonly chunks: Container[] = [];
  private readonly perSide: number;

  constructor(
    readonly trees: Uint8Array,
    private readonly size: number,
    private readonly textures: TerrainTextures,
  ) {
    this.perSide = Math.ceil(size / CHUNK_SIZE);
    this.canopyCanvas.width = size;
    this.canopyCanvas.height = size;
    this.paintCanopy();
    this.canopy = mapOverlaySprite(this.canopyCanvas);
    this.canopy.visible = false;
    this.container.addChild(this.treeLayer, this.canopy);
    // Les blocs sont empilés dans l'ordre isométrique pour que les arbres
    // d'un bloc avant passent devant ceux d'un bloc arrière.
    const order: number[] = [];
    for (let i = 0; i < this.perSide * this.perSide; i++) order.push(i);
    order.sort(
      (a, b) =>
        (a % this.perSide) +
        Math.floor(a / this.perSide) -
        ((b % this.perSide) + Math.floor(b / this.perSide)),
    );
    for (let i = 0; i < this.perSide * this.perSide; i++) {
      this.chunks.push(new Container({ isRenderGroup: true }));
    }
    for (const i of order) {
      const c = this.chunks[i];
      if (c) this.treeLayer.addChild(c);
      this.rebuild(i);
    }
  }

  applyChanges(changes: readonly number[]): void {
    const dirty = new Set<number>();
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      this.trees[i] = changes[k + 1] ?? 0;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      dirty.add(Math.floor(y / CHUNK_SIZE) * this.perSide + Math.floor(x / CHUNK_SIZE));
    }
    for (const c of dirty) this.rebuild(c);
    this.paintCanopy();
    this.canopy.texture.source.update();
  }

  /** Choisit entre arbres détaillés et tache de forêt selon le zoom. */
  setZoom(zoom: number): void {
    const far = zoom < TREE_LOD_ZOOM;
    this.treeLayer.visible = !far;
    this.canopy.visible = far;
  }

  private paintCanopy(): void {
    const ctx = this.canopyCanvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(this.size, this.size);
    for (let i = 0; i < this.trees.length; i++) {
      const n = this.trees[i] ?? 0;
      if (!n) continue;
      img.data.set([48, 98, 40, 90 + n * 45], i * 4);
    }
    ctx.putImageData(img, 0, 0);
  }

  private rebuild(index: number): void {
    const chunk = this.chunks[index];
    if (!chunk) return;
    for (const child of chunk.removeChildren()) child.destroy();
    const cx = index % this.perSide;
    const cy = Math.floor(index / this.perSide);
    const sprites: Sprite[] = [];
    for (let y = cy * CHUNK_SIZE; y < Math.min(this.size, (cy + 1) * CHUNK_SIZE); y++) {
      for (let x = cx * CHUNK_SIZE; x < Math.min(this.size, (cx + 1) * CHUNK_SIZE); x++) {
        const n = this.trees[tileIndex(x, y, this.size)] ?? 0;
        for (let k = 0; k < n; k++) {
          const [su, sv] = SPOTS[k] ?? [0.5, 0.5];
          const u = su + (rand(x, y, k) - 0.5) * 0.2;
          const v = sv + (rand(x, y, k + 9) - 0.5) * 0.2;
          const tex = this.textures.trees[Math.floor(rand(x, y, k + 20) * TREE_VARIANTS)];
          if (!tex) continue;
          const s = new Sprite(tex);
          s.anchor.set(TREE_ANCHOR.x, TREE_ANCHOR.y);
          const scale = (0.6 + rand(x, y, k + 30) * 0.35) / TEXTURE_SCALE;
          s.scale.set(scale);
          const p = tileToWorld(x + u, y + v);
          s.position.set(p.x, p.y);
          sprites.push(s);
        }
      }
    }
    sprites.sort((a, b) => a.y - b.y);
    if (sprites.length) chunk.addChild(...sprites);
  }

  cull(view: Rectangle, isVisible: (index: number, view: Rectangle) => boolean): void {
    this.chunks.forEach((c, i) => (c.visible = isVisible(i, view)));
  }
}
