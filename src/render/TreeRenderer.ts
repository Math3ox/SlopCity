import { Container, Sprite, type Rectangle } from 'pixi.js';
import { tileIndex } from '../shared/world';
import type { GroundRenderer } from './GroundRenderer';
import { CHUNK_SIZE } from './GroundRenderer';
import { TILE_M, metresToWorld } from './iso';
import { TREE_ANCHOR, type TreeTextures } from './textures';
import { SHOW_FROM, lodOf } from './lod';

function rand(x: number, y: number, k: number): number {
  const h = Math.imul((x * 92837111) ^ (y * 689287499) ^ (k * 283923481), 0x85ebca6b) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Arbres par tuile selon la densité (0 à 3). */
const TREES_PER_DENSITY = [0, 3, 6, 10];

/**
 * Forêts : des petits arbres en pixel art, posés sur le relief au pixel entier près
 * et triés de l'arrière vers l'avant. Seuls les blocs modifiés sont reconstruits.
 */
export class TreeRenderer {
  readonly container = new Container();
  private readonly chunks: Container[] = [];
  private readonly perSide: number;

  constructor(
    readonly trees: Uint8Array,
    private readonly size: number,
    private readonly textures: TreeTextures,
    private readonly ground: GroundRenderer,
  ) {
    this.perSide = Math.ceil(size / CHUNK_SIZE);
    // Les blocs sont empilés dans l'ordre isométrique pour que les arbres
    // d'un bloc avant passent devant ceux d'un bloc arrière.
    const order: number[] = [];
    for (let i = 0; i < this.perSide * this.perSide; i++) {
      order.push(i);
      this.chunks.push(new Container({ isRenderGroup: true }));
    }
    order.sort(
      (a, b) =>
        (a % this.perSide) +
        Math.floor(a / this.perSide) -
        ((b % this.perSide) + Math.floor(b / this.perSide)),
    );
    for (const i of order) {
      const c = this.chunks[i];
      if (c) this.container.addChild(c);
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
    this.ground.applyTreeChanges(changes);
  }

  /** Choisit entre arbres détaillés et tache de forêt selon le zoom. */
  setZoom(zoom: number): void {
    // En dessous, le sol dessine une tache de forêt à la place des arbres.
    this.container.visible = lodOf(zoom) >= SHOW_FROM.trees;
  }

  private rebuild(index: number): void {
    const chunk = this.chunks[index];
    if (!chunk) return;
    for (const child of chunk.removeChildren()) child.destroy();
    const cx = index % this.perSide;
    const cy = Math.floor(index / this.perSide);
    const heights = this.ground.heights;
    const sprites: Sprite[] = [];
    for (let y = cy * CHUNK_SIZE; y < Math.min(this.size, (cy + 1) * CHUNK_SIZE); y++) {
      for (let x = cx * CHUNK_SIZE; x < Math.min(this.size, (cx + 1) * CHUNK_SIZE); x++) {
        const n = TREES_PER_DENSITY[this.trees[tileIndex(x, y, this.size)] ?? 0] ?? 0;
        for (let k = 0; k < n; k++) {
          const mx = (x + 0.08 + rand(x, y, k) * 0.84) * TILE_M;
          const my = (y + 0.08 + rand(x, y, k + 50) * 0.84) * TILE_M;
          const z = heights.heightAt(mx, my);
          if (z <= 0.3) continue; // pas les pieds dans l'eau
          const r = rand(x, y, k + 20);
          // Quelques conifères, plus nombreux sur les hauteurs.
          const list =
            r < 0.15 + Math.min(0.5, z / 20) ? this.textures.conifers : this.textures.leafy;
          const tex = list[Math.floor(rand(x, y, k + 30) * list.length)];
          if (!tex) continue;
          const s = new Sprite(tex);
          s.anchor.set(TREE_ANCHOR.x, TREE_ANCHOR.y);
          const p = metresToWorld(mx, my, z);
          s.position.set(Math.round(p.x), Math.round(p.y));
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
