import { Container, Graphics, type Rectangle } from 'pixi.js';
import { Dir, roadMask } from '../shared/roads';
import { Terrain, tileIndex } from '../shared/world';
import { tileToWorld } from './iso';
import { CHUNK_SIZE } from './MapRenderer';

const SIDEWALK = 0xb9b4a8;
const ASPHALT = 0x4a4d52;
const BRIDGE_DECK = 0x6b6258;
const MARKING = 0xe8d27a;

/** Demi-largeurs, en fraction de tuile. */
const SIDEWALK_HALF = 0.34;
const ASPHALT_HALF = 0.26;
const MARKING_HALF = 0.015;

/**
 * Dessine un rectangle défini dans l'espace de la tuile (u, v entre 0 et 1),
 * qui devient un parallélogramme en vue isométrique.
 */
function tileRect(
  g: Graphics,
  x: number,
  y: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  color: number,
): void {
  const a = tileToWorld(x + u0, y + v0);
  const b = tileToWorld(x + u1, y + v0);
  const c = tileToWorld(x + u1, y + v1);
  const d = tileToWorld(x + u0, y + v1);
  g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill(color);
}

/** Dessine une bande centrée de demi-largeur `half`, avec les bras vers les voisines. */
function band(g: Graphics, x: number, y: number, mask: number, half: number, color: number): void {
  const lo = 0.5 - half;
  const hi = 0.5 + half;
  tileRect(g, x, y, lo, lo, hi, hi, color);
  if (mask & Dir.N) tileRect(g, x, y, lo, 0, hi, lo, color);
  if (mask & Dir.S) tileRect(g, x, y, lo, hi, hi, 1, color);
  if (mask & Dir.W) tileRect(g, x, y, 0, lo, lo, hi, color);
  if (mask & Dir.E) tileRect(g, x, y, hi, lo, 1, hi, color);
}

/** Dessine une tuile de route selon ses connexions (droite, virage, T, carrefour, impasse). */
export function drawRoadTile(
  g: Graphics,
  x: number,
  y: number,
  mask: number,
  onWater: boolean,
): void {
  band(g, x, y, mask, SIDEWALK_HALF, onWater ? BRIDGE_DECK : SIDEWALK);
  band(g, x, y, mask, ASPHALT_HALF, ASPHALT);
  // Ligne centrale seulement sur les tronçons droits.
  const lo = 0.5 - MARKING_HALF;
  const hi = 0.5 + MARKING_HALF;
  if (mask === (Dir.N | Dir.S)) {
    tileRect(g, x, y, lo, 0.1, hi, 0.4, MARKING);
    tileRect(g, x, y, lo, 0.6, hi, 0.9, MARKING);
  } else if (mask === (Dir.E | Dir.W)) {
    tileRect(g, x, y, 0.1, lo, 0.4, hi, MARKING);
    tileRect(g, x, y, 0.6, lo, 0.9, hi, MARKING);
  }
}

/**
 * Calque des routes, découpé en blocs comme le terrain. Seuls les blocs touchés
 * par une modification sont redessinés.
 */
export class RoadRenderer {
  readonly container = new Container();
  private readonly chunks: Graphics[] = [];
  private readonly perSide: number;

  constructor(
    private readonly terrain: Uint8Array,
    readonly roads: Uint8Array,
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
      this.roads[i] = changes[k + 1] ?? 0;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      // Les voisines changent de forme aussi, et peuvent être dans un autre bloc.
      for (const [nx, ny] of [
        [x, y],
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= this.size || ny >= this.size) continue;
        dirty.add(Math.floor(ny / CHUNK_SIZE) * this.perSide + Math.floor(nx / CHUNK_SIZE));
      }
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
        const i = tileIndex(x, y, this.size);
        if (!this.roads[i]) continue;
        drawRoadTile(
          g,
          x,
          y,
          roadMask(this.roads, x, y, this.size),
          this.terrain[i] === Terrain.Water,
        );
      }
    }
  }

  /** Reprend la visibilité des blocs de terrain (même découpage). */
  cull(view: Rectangle, isVisible: (index: number, view: Rectangle) => boolean): void {
    this.chunks.forEach((g, i) => (g.visible = isVisible(i, view)));
  }
}
