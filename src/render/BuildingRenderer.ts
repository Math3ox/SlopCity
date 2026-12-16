import { Assets, Container, Rectangle, Sprite, Texture, type Rectangle as Rect } from 'pixi.js';
import atlasUrl from '../assets/batiments.png';
import servicesUrl from '../assets/services.png';
import { type CivicStructure, isCivic } from '../shared/civic';
import { STRUCTURES, structureOrigin, structureType } from '../shared/utilities';
import { tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { CHUNK_SIZE } from './GroundRenderer';
import type { Heightmap } from './heightmap';
import { TILE_M, tileToWorld } from './iso';

/**
 * Planche générée par tools/art/batiments.py : 9 colonnes (R, C, I × niveaux 1 à 3)
 * et 12 lignes de variantes (style français). Le coin nord de la case de jeu est en (ORIGIN_X, ORIGIN_Y) dans chaque case.
 */
const CELL_W = 160;
const CELL_H = 280;
const ORIGIN_X = 80;
const ORIGIN_Y = 212;
const VARIANTS = 12;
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

/**
 * Planche des services publics générée par tools/art/services.py : une colonne par bâtiment
 * (Structure 3 à 6) et une ligne par combinaison de modules (bits 0 à 3).
 */
const CIVIC_W = 360;
const CIVIC_H = 320;
const CIVIC_OX = 180;
const CIVIC_OY = 110;
const FIRST_CIVIC = 3;

/** Textures des services publics : [type - 3][modules]. */
export type CivicTextures = Texture[][];

export async function loadCivicTextures(): Promise<CivicTextures> {
  const atlas = await Assets.load<Texture>(servicesUrl);
  const source = atlas.source;
  source.style.magFilter = 'nearest';
  source.style.minFilter = 'linear';
  source.style.mipmapFilter = 'linear';
  source.autoGenerateMipmaps = true;
  source.updateMipmaps();
  return [0, 1, 2, 3].map((col) =>
    [0, 1, 2, 3].map(
      (row) =>
        new Texture({
          source,
          frame: new Rectangle(col * CIVIC_W, row * CIVIC_H, CIVIC_W, CIVIC_H),
        }),
    ),
  );
}

/** Bâtiments de service à dessiner avec les bâtiments des zones. */
export interface CivicLayer {
  structures: Uint8Array;
  modules: Uint8Array;
  textures: CivicTextures;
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
    private readonly civic?: CivicLayer,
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

  /**
   * Bâtiments de service posés, démolis ou améliorés : [index, valeur…] pour chaque calque.
   * Un bâtiment est dessiné dans le bloc de sa tuile avant, qu'on marque à redessiner.
   */
  applyCivicChanges(structures: readonly number[], modules: readonly number[]): void {
    const civic = this.civic;
    if (!civic) return;
    const dirty = new Set<number>();
    const mark = (i: number) => {
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      dirty.add(Math.floor(y / CHUNK_SIZE) * this.perSide + Math.floor(x / CHUNK_SIZE));
    };
    for (let k = 0; k < structures.length; k += 2) {
      const i = structures[k] ?? 0;
      civic.structures[i] = structures[k + 1] ?? 0;
      mark(i);
    }
    for (let k = 0; k < modules.length; k += 2) {
      const i = modules[k] ?? 0;
      civic.modules[i] = modules[k + 1] ?? 0;
      const type = structureType(civic.structures[i] ?? 0);
      const n = isCivic(type) ? STRUCTURES[type].size : 1;
      mark(i + (n - 1) * (this.size + 1));
    }
    for (const c of dirty) this.rebuild(c);
  }

  /** Sprite du bâtiment de service dont (x, y) est la tuile avant, s'il y en a un. */
  private civicSprite(x: number, y: number, i: number): Sprite | undefined {
    const civic = this.civic;
    if (!civic) return undefined;
    const v = civic.structures[i] ?? 0;
    const type = structureType(v);
    if (!isCivic(type)) return undefined;
    const n = STRUCTURES[type as CivicStructure].size;
    const o = structureOrigin(v, x, y);
    if (x - o.x !== n - 1 || y - o.y !== n - 1) return undefined;
    const mods = (civic.modules[tileIndex(o.x, o.y, this.size)] ?? 0) & 3;
    const tex = civic.textures[type - FIRST_CIVIC]?.[mods];
    if (!tex) return undefined;
    const z = Math.max(0, this.heights.heightAt((o.x + n / 2) * TILE_M, (o.y + n / 2) * TILE_M));
    const p = tileToWorld(o.x, o.y, z);
    const sprite = new Sprite(tex);
    sprite.anchor.set(CIVIC_OX / CIVIC_W, CIVIC_OY / CIVIC_H);
    sprite.position.set(Math.round(p.x), Math.round(p.y));
    return sprite;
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
        const civic = this.civicSprite(x, y, tileIndex(x, y, this.size));
        if (civic) chunk.addChild(civic);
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
