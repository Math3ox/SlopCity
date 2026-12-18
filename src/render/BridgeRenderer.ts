import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js';
import { tileIndex } from '../shared/world';
import type { Heightmap } from './heightmap';
import { PX_PER_M, TILE_M } from './iso';
import { type BridgeRun, archSpans, deckHalfWidth, deckZ, findBridgeRuns } from './bridges';

const ASPHALT = [0x2a2b2e, 0x323336, 0x3a3b3e, 0x424346];
const STONE = [0x76716a, 0x8d877c, 0x958f83];
const STONE_RING = 0xaaa395;
const STONE_WET = 0x5e5a54;
const SLAB = 0x8f8c85;
const SLAB_TOP = 0xb3ad9f;
const LINE = 0xd8d2b8;
const RAIL = 0xd2cdbe;
const POST = 0x64686a;

/** Pas d'échantillonnage (m) : un peu moins d'un tiers de pixel, pour ne laisser aucun trou. */
const STEP = 0.09;

function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface Placed {
  run: BridgeRun;
  z0: number;
  z1: number;
}

/**
 * Ponts en arc : le tablier monte en dos d'âne au-dessus de l'eau, porté par des arches
 * de pierre. Chaque pont est dessiné une fois au pixel près (dessus, face visible, garde-corps,
 * contour sombre), puis affiché comme un seul sprite. Redessiné quand les routes changent.
 */
export class BridgeRenderer {
  readonly container = new Container();
  private placed = new Map<number, Placed>();
  private sprites = new Map<string, Sprite>();

  constructor(
    private readonly roads: Uint8Array,
    private readonly terrain: Uint8Array,
    private readonly heights: Heightmap,
    private readonly size: number,
  ) {
    this.rebuild();
  }

  /** Altitude du tablier au point (x, y) en mètres, ou undefined hors des ponts. */
  deckAt(xm: number, ym: number): number | undefined {
    const tx = Math.floor(xm / TILE_M);
    const ty = Math.floor(ym / TILE_M);
    const p = this.placed.get(tileIndex(tx, ty, this.size));
    if (!p) return undefined;
    const { run } = p;
    const s = run.axis === 'x' ? xm - run.x * TILE_M : ym - run.y * TILE_M;
    return deckZ(run, s, p.z0, p.z1);
  }

  /** Redessine tous les ponts (après une modification des routes). */
  rebuild(): void {
    // Les ponts inchangés gardent leur sprite : seul un pont modifié est redessiné.
    const previous = this.sprites;
    this.sprites = new Map();
    this.container.removeChildren();
    this.placed.clear();
    for (const run of findBridgeRuns(this.roads, this.terrain, this.size)) {
      const [dx, dy] = run.axis === 'x' ? [1, 0] : [0, 1];
      // Altitude des berges, au milieu des cases qui encadrent le pont.
      const bank = (tx: number, ty: number) =>
        Math.max(0, this.heights.heightAt((tx + 0.5) * TILE_M, (ty + 0.5) * TILE_M));
      const z0 = bank(run.x - dx, run.y - dy);
      const z1 = bank(run.x + dx * run.length, run.y + dy * run.length);
      const p: Placed = { run, z0, z1 };
      for (let k = 0; k < run.length; k++) {
        this.placed.set(tileIndex(run.x + dx * k, run.y + dy * k, this.size), p);
      }
      const key = `${run.axis},${run.x},${run.y},${run.length},${run.type},${z0},${z1}`;
      const sprite = previous.get(key) ?? this.draw(p);
      previous.delete(key);
      this.sprites.set(key, sprite);
      this.container.addChild(sprite);
    }
    for (const old of previous.values()) old.destroy({ texture: true, textureSource: true });
  }

  private draw({ run, z0, z1 }: Placed): Sprite {
    const L = run.length * TILE_M;
    const hw = deckHalfWidth(run.type);
    const road = hw - 0.6;
    const along = run.axis === 'x';
    // Point du monde (m) à la distance s du début et à u de l'axe (u > 0 : côté visible).
    const ox = along ? run.x * TILE_M : (run.x + 0.5) * TILE_M;
    const oy = along ? (run.y + 0.5) * TILE_M : run.y * TILE_M;
    const world = (s: number, u: number) =>
      along ? { x: ox + s, y: oy + u } : { x: ox + u, y: oy + s };
    const zAt = (s: number) => deckZ(run, s, z0, z1);

    // Cadre en pixels du monde.
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const top = Math.max(z0, z1) + 6;
    for (const s of [0, L]) {
      for (const u of [-hw, hw]) {
        const p = world(s, u);
        for (const z of [0, top]) {
          const px = (p.x - p.y) * PX_PER_M;
          const py = (p.x + p.y) * (PX_PER_M / 2) - z * PX_PER_M;
          minX = Math.min(minX, px);
          maxX = Math.max(maxX, px);
          minY = Math.min(minY, py);
          maxY = Math.max(maxY, py);
        }
      }
    }
    const bx = Math.floor(minX) - 1;
    const by = Math.floor(minY) - 1;
    const w = Math.ceil(maxX) - bx + 2;
    const h = Math.ceil(maxY) - by + 2;
    const rgba = new Uint8Array(w * h * 4);
    const depth = new Float32Array(w * h).fill(-Infinity);

    const splat = (s: number, u: number, z: number, color: number) => {
      const p = world(s, u);
      const px = Math.floor((p.x - p.y) * PX_PER_M) - bx;
      const py = Math.floor((p.x + p.y) * (PX_PER_M / 2) - z * PX_PER_M) - by;
      if (px < 0 || py < 0 || px >= w || py >= h) return;
      const k = py * w + px;
      const d = p.x + p.y + z;
      if (d < (depth[k] ?? -Infinity)) return;
      depth[k] = d;
      rgba[k * 4] = (color >> 16) & 255;
      rgba[k * 4 + 1] = (color >> 8) & 255;
      rgba[k * 4 + 2] = color & 255;
      rgba[k * 4 + 3] = 255;
    };

    // Dessus du tablier : chaussée, marquage, bordures.
    const gx = along ? run.x * TILE_M : run.y * TILE_M;
    for (let s = 0; s <= L; s += STEP) {
      const z = zAt(s);
      const glob = gx + s;
      for (let u = -hw; u <= hw; u += STEP) {
        const a = Math.abs(u);
        let c: number;
        if (a > road) c = SLAB_TOP;
        else if (run.type === 2 && a < 0.75) c = SLAB_TOP;
        else if ((run.type === 3 || run.type === 5) && a < 0.45) c = SLAB_TOP;
        else if (run.type === 1 && a < 0.25 && Math.floor(glob / 3) % 2 === 0) c = LINE;
        else if (run.type === 2 && Math.abs(a - 3.25) < 0.25 && Math.floor(glob / 3) % 2 === 0)
          c = LINE;
        else if (run.type === 3 && Math.abs(a - 6.75) < 0.2) c = LINE;
        else if (run.type === 5 && Math.abs(a - 6.45) < 0.2) c = LINE;
        else if (
          (run.type === 3 || run.type === 5) &&
          Math.abs(a - 3.6) < 0.2 &&
          Math.floor(glob / 4) % 2 === 0
        )
          c = LINE;
        else c = ASPHALT[Math.floor(hash(Math.floor(s * 3.5), Math.floor(u * 3.5)) * 3.99)] ?? 0;
        splat(s, u, z, c);
      }
    }

    // Face visible : tranche du tablier, puis pierre percée d'arches jusqu'à l'eau.
    const spans = archSpans(run);
    for (let s = 0; s <= L; s += STEP) {
      const zd = zAt(s);
      let opening = -1;
      for (const [a, b] of spans) {
        // Arche surbaissée entre deux piles de 3 m : piédroits jusqu'à 0,8 m, puis la voûte.
        const half = (b - a) / 2 - 1.5;
        const t = (s - (a + b) / 2) / half;
        if (Math.abs(t) < 1) {
          const crown = Math.max(1, (zAt((a + b) / 2) - 1.2) * 0.85);
          opening = 0.8 + (crown - 0.8) * Math.sqrt(1 - t * t);
        }
      }
      for (let z = 0; z <= zd; z += STEP) {
        let c: number;
        if (z > zd - 0.7) c = z > zd - 0.2 ? SLAB_TOP : SLAB;
        else if (z < opening) continue;
        else if (opening > 0 && z < opening + 0.9) c = STONE_RING;
        else if (z < 0.35)
          c = STONE_WET; // pied des piles, mouillé
        else {
          // Assises de pierre : rangées de 3 px, joints décalés d'une rangée à l'autre.
          const row = Math.floor((z * PX_PER_M) / 3);
          const col = Math.floor((s * PX_PER_M + (row % 2) * 4) / 8);
          c = STONE[Math.floor(hash(row, col) * 2.99)] ?? 0;
        }
        splat(s, hw, z, c);
      }
      // Garde-corps des deux côtés : main courante claire, poteau sombre tous les 2 m.
      const post = s % 2 < STEP * 1.5;
      for (let z = zd; z <= zd + 1.0; z += STEP) {
        const c = z > zd + 0.8 ? RAIL : post ? POST : -1;
        if (c < 0) continue;
        splat(s, hw, z, c);
        splat(s, -hw, z, c);
      }
    }

    // Contour sombre d'un pixel sur le bord des pleins, comme le reste du style.
    const out = rgba.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        if (!rgba[k * 4 + 3]) continue;
        const empty = (xx: number, yy: number) =>
          xx < 0 || yy < 0 || xx >= w || yy >= h || !rgba[(yy * w + xx) * 4 + 3];
        if (empty(x + 1, y) || empty(x - 1, y) || empty(x, y + 1) || empty(x, y - 1)) {
          for (let c = 0; c < 3; c++) out[k * 4 + c] = Math.floor((rgba[k * 4 + c] ?? 0) * 0.5);
        }
      }
    }

    const source = new BufferImageSource({
      resource: out,
      width: w,
      height: h,
      format: 'rgba8unorm',
      scaleMode: 'nearest',
      autoGenerateMipmaps: false,
    });
    const sprite = new Sprite(new Texture({ source }));
    sprite.position.set(bx, by);
    return sprite;
  }
}
