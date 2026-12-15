import { Assets, Container, Rectangle, Sprite, Texture, type Rectangle as Rect } from 'pixi.js';
import atlasUrl from '../assets/batiments.png';
import { tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { CHUNK_SIZE } from './GroundRenderer';
import type { Heightmap } from './heightmap';
import { TILE_M, tileToWorld } from './iso';

/**
 * Planche générée par tools/art/batiments.py : 9 colonnes (R, C, I × niveaux 1 à 3)
 * et 3 lignes de variantes. Le coin nord de la case de jeu est en (ORIGIN_X, ORIGIN_Y) dans chaque case.
 */
const CELL_W = 160;
const CELL_H = 280;
const ORIGIN_X = 80;
const ORIGIN_Y = 212;
const VARIANTS = 3;
const ZONE_COLUMN: Partial<Record<number, number>> = {
  [Zone.Residential]: 0,
  [Zone.Commercial]: 3,
  [Zone.Industrial]: 6,
};

/** Textures des bâtiments : [zone][niveau - 1][variante]. */
export type BuildingTextures = Partial<Record<number, Texture[][]>>;

/** Charge la planche des bâtiments (pixels nets au zoom 1 et plus, lissés en dézoomant). */
export async function loadBuildingTextures(): Promise<BuildingTextures> {
  const atlas = await Assets.load<Texture>(atlasUrl);
  const source = atlas.source;
  source.style.magFilter = 'nearest';
  source.style.minFilter = 'linear';
  source.style.mipmapFilter = 'linear';
  source.autoGenerateMipmaps = true;
  source.updateMipmaps();
  const out: BuildingTextures = {};
  for (const [zone, col] of Object.entries(ZONE_COLUMN)) {
    if (col === undefined) continue;
    out[Number(zone)] = [0, 1, 2].map((level) =>
      Array.from(
        { length: VARIANTS },
        (_, v) =>
          new Texture({
            source,
            frame: new Rectangle((col + level) * CELL_W, v * CELL_H, CELL_W, CELL_H),
          }),
      ),
    );
  }
  return out;
}

/** Petit hachage stable pour varier les bâtiments d'une tuile à l'autre. */
function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Calque des bâtiments des zones : un sprite pixel art par tuile construite, posé sur le relief
 * au pixel entier près, trié de l'arrière vers l'avant. Seuls les blocs modifiés sont reconstruits.
 */
export class BuildingRenderer {
  readonly container = new Container();
  private readonly chunks: Container[] = [];
  private readonly perSide: number;

  constructor(
    readonly buildings: Uint8Array,
    private readonly zones: Uint8Array,
    private readonly size: number,
    private readonly textures: BuildingTextures,
    private readonly heights: Heightmap,
  ) {
    this.perSide = Math.ceil(size / CHUNK_SIZE);
    const order: number[] = [];
    for (let i = 0; i < this.perSide * this.perSide; i++) {
      order.push(i);
      this.chunks.push(new Container({ isRenderGroup: true }));
    }
    // Blocs empilés dans l'ordre isométrique : un bloc avant passe devant un bloc arrière.
    const diag = (i: number) => (i % this.perSide) + Math.floor(i / this.perSide);
    order.sort((a, b) => diag(a) - diag(b));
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
      this.buildings[i] = changes[k + 1] ?? 0;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      dirty.add(Math.floor(y / CHUNK_SIZE) * this.perSide + Math.floor(x / CHUNK_SIZE));
    }
    for (const c of dirty) this.rebuild(c);
  }

  /** Texture du bâtiment de la tuile, ou rien si elle est vide. */
  private textureAt(x: number, y: number, i: number): Texture | undefined {
    const level = this.buildings[i] ?? 0;
    if (!level) return undefined;
    const variants = this.textures[this.zones[i] ?? 0]?.[level - 1];
    return variants?.[hash(x, y) % variants.length];
  }

  private rebuild(index: number): void {
    const chunk = this.chunks[index];
    if (!chunk) return;
    for (const child of chunk.removeChildren()) child.destroy();
    const cx = index % this.perSide;
    const cy = Math.floor(index / this.perSide);
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    const x1 = Math.min(this.size, x0 + CHUNK_SIZE);
    const y1 = Math.min(this.size, y0 + CHUNK_SIZE);
    // Parcours par diagonales (x + y croissant) : l'arrière d'abord.
    for (let s = x0 + y0; s <= x1 + y1 - 2; s++) {
      for (let x = Math.max(x0, s - y1 + 1); x <= Math.min(x1 - 1, s - y0); x++) {
        const y = s - x;
        const tex = this.textureAt(x, y, tileIndex(x, y, this.size));
        if (!tex) continue;
        // Le lot est posé à plat à l'altitude du centre de la tuile.
        const z = Math.max(0, this.heights.heightAt((x + 0.5) * TILE_M, (y + 0.5) * TILE_M));
        const p = tileToWorld(x, y, z);
        const sprite = new Sprite(tex);
        sprite.anchor.set(ORIGIN_X / CELL_W, ORIGIN_Y / CELL_H);
        sprite.position.set(Math.round(p.x), Math.round(p.y));
        chunk.addChild(sprite);
      }
    }
  }

  cull(view: Rect, isVisible: (index: number, view: Rect) => boolean): void {
    this.chunks.forEach((c, i) => (c.visible = isVisible(i, view)));
  }
}
