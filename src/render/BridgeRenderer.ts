import { BufferImageSource, Container, Sprite, Texture } from 'pixi.js';
import { BridgeStyle } from '../shared/bridges';
import { tileIndex } from '../shared/world';
import type { Heightmap } from './heightmap';
import { PX_PER_M, TILE_M } from './iso';
import {
  type BridgeRun,
  archSpans,
  deckHalfWidth,
  deckZ,
  findBridgeRuns,
  spansOf,
} from './bridges';

const ASPHALT = [0x2a2b2e, 0x323336, 0x3a3b3e, 0x424346];
const STONE = [0x76716a, 0x8d877c, 0x958f83];
const STONE_RING = 0xaaa395;
const STONE_WET = 0x5e5a54;
const SLAB = 0x8f8c85;
const SLAB_TOP = 0xb3ad9f;
const LINE = 0xd8d2b8;
const RAIL = 0xd2cdbe;
const POST = 0x64686a;
const CONCRETE = 0xa7a296;
const CONCRETE_LIGHT = 0xc9c4b6;
const STEEL_GREEN = 0x5f7a68;
const STEEL_PALE = 0xb9c6cc;
const STEEL_BLUE = 0x3f5a78;
const WHITE = 0xe9e6dc;
const CABLE = 0xd4cfc0;
const MAIN_CABLE = 0x34383d;
const GIRDER_DARK = 0x4b4f55;

/** Pas d'échantillonnage (m) : un peu moins d'un tiers de pixel, pour ne laisser aucun trou. */
const STEP = 0.09;

function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Couleur assombrie (ou éclaircie) d'un facteur k. */
function shade(c: number, k: number): number {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f((c >> 16) & 255) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255);
}

interface Placed {
  run: BridgeRun;
  z0: number;
  z1: number;
  /** Surélévation du plateau pour passer au-dessus d'une butte (viaduc). */
  extra: number;
}

/** Hauteur (m) des pylônes, mâts ou arcs au-dessus du tablier, pour le cadre du dessin. */
function towerHeight(run: BridgeRun): number {
  const L = run.length * TILE_M;
  switch (run.style) {
    case BridgeStyle.Suspension:
      return Math.max(14, Math.min(40, 0.14 * L));
    case BridgeStyle.CableStayed:
      return Math.max(18, Math.min(50, 0.18 * L));
    case BridgeStyle.Viaduct:
      return 34;
    case BridgeStyle.Bowstring:
      return 18;
    case BridgeStyle.Lift:
      return 20;
    case BridgeStyle.Truss:
      return 7;
    default:
      return 3;
  }
}

/**
 * Les dix ponts (voir shared/bridges) : chaque pont est dessiné une fois au pixel près
 * (tablier, piles, arches, pylônes, câbles, contour sombre), puis affiché comme un seul
 * sprite. Le pont de pierre monte en dos d'âne ; les grands ponts montent par des rampes
 * vers un tablier plat, et le grand viaduc passe très haut sur des piles effilées.
 * Redessiné quand les routes ou les ponts changent.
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
    private readonly bridges?: Uint8Array,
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
    return deckZ(run, s, p.z0, p.z1, p.extra);
  }

  /** Les ponts posés, avec leur style (pour l'aide et les tests). */
  get runs(): BridgeRun[] {
    return [...new Set(this.placed.values())].map((p) => p.run);
  }

  /** Redessine tous les ponts (après une modification des routes). */
  rebuild(): void {
    // Les ponts inchangés gardent leur sprite : seul un pont modifié est redessiné.
    const previous = this.sprites;
    this.sprites = new Map();
    this.container.removeChildren();
    this.placed.clear();
    for (const run of findBridgeRuns(this.roads, this.terrain, this.size, this.bridges)) {
      const [dx, dy] = run.axis === 'x' ? [1, 0] : [0, 1];
      // Altitude des berges, au milieu des cases qui encadrent le pont.
      const bank = (tx: number, ty: number) =>
        Math.max(0, this.heights.heightAt((tx + 0.5) * TILE_M, (ty + 0.5) * TILE_M));
      const z0 = bank(run.x - dx, run.y - dy);
      const z1 = bank(run.x + dx * run.length, run.y + dy * run.length);
      const p: Placed = { run, z0, z1, extra: 0 };
      // Un viaduc passe au moins 4 m au-dessus du sol tout du long.
      if (run.elevated) {
        const L = run.length * TILE_M;
        for (let s = 0; s <= L; s += 4) {
          const t = s / L;
          if (t < 0.25 || t > 0.75) continue;
          p.extra = Math.max(p.extra, this.groundAt(run, s) + 4 - deckZ(run, s, z0, z1));
        }
      }
      for (let k = 0; k < run.length; k++) {
        this.placed.set(tileIndex(run.x + dx * k, run.y + dy * k, this.size), p);
      }
      const key = `${run.axis},${run.x},${run.y},${run.length},${run.type},${run.style},${run.elevated},${z0},${z1}`;
      const sprite = previous.get(key) ?? this.draw(p);
      previous.delete(key);
      this.sprites.set(key, sprite);
      this.container.addChild(sprite);
    }
    for (const old of previous.values()) old.destroy({ texture: true, textureSource: true });
  }

  /** Point du monde (m) à la distance s du début du pont et à u de son axe (u > 0 : côté visible). */
  private world(run: BridgeRun, s: number, u: number): { x: number; y: number } {
    const along = run.axis === 'x';
    const ox = along ? run.x * TILE_M : (run.x + 0.5) * TILE_M;
    const oy = along ? (run.y + 0.5) * TILE_M : run.y * TILE_M;
    return along ? { x: ox + s, y: oy + u } : { x: ox + u, y: oy + s };
  }

  /** Altitude du sol ou de la surface de l'eau sous le pont. */
  private groundAt(run: BridgeRun, s: number): number {
    const p = this.world(run, s, 0);
    return Math.max(0, this.heights.heightAt(p.x, p.y));
  }

  private draw(placed: Placed): Sprite {
    const { run, z0, z1, extra } = placed;
    const L = run.length * TILE_M;
    const hw = deckHalfWidth(run.type);
    const road = hw - 0.6;
    const along = run.axis === 'x';
    const world = (s: number, u: number) => this.world(run, s, u);
    const zAt = (s: number) => deckZ(run, s, z0, z1, extra);
    const ground = (s: number) => this.groundAt(run, Math.max(0, Math.min(L, s)));
    // Faces visibles : +u (côté du joueur) et +s ; la lumière vient du haut à gauche.
    const faceU = along ? 0.9 : 0.78;
    const faceS = along ? 0.78 : 0.9;

    // Cadre en pixels du monde.
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let deckTop = 0;
    for (let s = 0; s <= L; s += 8) deckTop = Math.max(deckTop, zAt(s));
    const top = deckTop + towerHeight(run) + 4;
    for (const s of [0, L]) {
      for (const u of [-hw - 4, hw + 4]) {
        const p = world(s, u);
        for (const z of [-1, top]) {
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
    // Pixels de câbles : pas de contour sombre autour (ils resteraient tout noirs).
    const thin = new Uint8Array(w * h);

    const splat = (s: number, u: number, z: number, color: number, fine = false) => {
      const p = world(s, u);
      const px = Math.floor((p.x - p.y) * PX_PER_M) - bx;
      const py = Math.floor((p.x + p.y) * (PX_PER_M / 2) - z * PX_PER_M) - by;
      if (px < 0 || py < 0 || px >= w || py >= h) return;
      const k = py * w + px;
      const d = p.x + p.y + z;
      if (d < (depth[k] ?? -Infinity)) return;
      depth[k] = d;
      thin[k] = fine ? 1 : 0;
      rgba[k * 4] = (color >> 16) & 255;
      rgba[k * 4 + 1] = (color >> 8) & 255;
      rgba[k * 4 + 2] = color & 255;
      rgba[k * 4 + 3] = 255;
    };

    /** Pavé plein : dessus, face +u et face +s. */
    const box = (
      s0: number,
      s1: number,
      u0: number,
      u1: number,
      zb: number,
      zt: number,
      c: number,
    ) => {
      for (let s = s0; s <= s1; s += STEP) {
        for (let u = u0; u <= u1; u += STEP) splat(s, u, zt, c);
        for (let z = zb; z <= zt; z += STEP) splat(s, u1, z, shade(c, faceU));
      }
      for (let u = u0; u <= u1; u += STEP) {
        for (let z = zb; z <= zt; z += STEP) splat(s1, u, z, shade(c, faceS));
      }
    };

    /** Trait d'un pixel entre deux points (câble, suspente, hauban). */
    const line = (
      a: [number, number, number],
      b: [number, number, number],
      c: number,
      fine = true,
    ) => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const n = Math.max(1, Math.ceil(len / (STEP * 2)));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        splat(
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
          c,
          fine,
        );
      }
    };

    /** Barre épaisse (membrure, arc, jambe de pylône) : faisceau de traits. */
    const bar = (
      a: [number, number, number],
      b: [number, number, number],
      th: number,
      c: number,
    ) => {
      for (let du = 0; du <= th; du += STEP * 2) {
        for (let dz = 0; dz <= th; dz += STEP * 2) {
          const k = du >= th - STEP * 2 ? faceU : dz >= th - STEP * 2 ? 1 : 0.92;
          line([a[0], a[1] + du, a[2] + dz], [b[0], b[1] + du, b[2] + dz], shade(c, k), false);
        }
      }
    };

    /** Pile pleine de la terre (ou de l'eau) jusque sous le tablier. */
    const pier = (sp: number, halfS: number, halfU: number, c: number, cap = true) => {
      const zb = ground(sp) - 0.5;
      const zt = zAt(sp) - 1.2;
      if (zt <= zb) return;
      box(sp - halfS, sp + halfS, -halfU, halfU, zb, zt, c);
      if (cap) box(sp - halfS - 0.4, sp + halfS + 0.4, -hw + 0.4, hw - 0.4, zt - 0.8, zt, c);
    };

    /** Pile effilée du grand viaduc : large au pied, fendue en deux fûts en haut. */
    const tallPier = (sp: number) => {
      const zb = ground(sp) - 0.5;
      const zt = zAt(sp) - 2.4;
      const H = zt - zb;
      if (H <= 0) return;
      for (let z = zb; z <= zt; z += STEP) {
        const f = (z - zb) / H;
        const ws = 2.6 - 1.4 * f;
        const wu = Math.max(1.4, hw * (0.9 - 0.4 * f));
        const split = f > 0.62;
        const c = CONCRETE_LIGHT;
        for (let s = sp - ws; s <= sp + ws; s += STEP) splat(s, wu, z, shade(c, faceU));
        for (let u = -wu; u <= wu; u += STEP) {
          if (split && Math.abs(u) < 0.5 + 0.9 * (f - 0.62)) continue;
          splat(sp + ws, u, z, shade(c, faceS * (1 - 0.15 * (1 - f))));
        }
      }
    };

    // ---------------------------------------------------------------- dessous et structure

    const style = run.style;
    const zd = zAt;

    if (style === BridgeStyle.Stone) {
      // Face visible : pierre percée d'arches jusqu'à l'eau.
      const spans = archSpans(run);
      for (let s = 0; s <= L; s += STEP) {
        const zdk = zd(s);
        const zg = ground(s);
        let opening = -1;
        for (const [a, b] of spans) {
          const half = (b - a) / 2 - 1.5;
          const t = (s - (a + b) / 2) / half;
          if (Math.abs(t) < 1) {
            const crown = Math.max(1, (zd((a + b) / 2) - 1.2 - zg) * 0.85);
            opening = zg + 0.8 + (crown - 0.8) * Math.sqrt(1 - t * t);
          }
        }
        for (let z = zg; z <= zdk; z += STEP) {
          let c: number;
          if (z > zdk - 0.7) c = z > zdk - 0.2 ? SLAB_TOP : SLAB;
          else if (z < opening && z > zg + 0.8) continue;
          else if (opening > 0 && z < opening + 0.9 && z > zg + 0.8) c = STONE_RING;
          else if (z < zg + 0.35) c = STONE_WET;
          else {
            const row = Math.floor((z * PX_PER_M) / 3);
            const col = Math.floor((s * PX_PER_M + (row % 2) * 4) / 8);
            c = STONE[Math.floor(hash(row, col) * 2.99)] ?? 0;
          }
          splat(s, hw, z, c);
        }
      }
    } else if (style === BridgeStyle.Arcades) {
      // Deux étages d'arcades de pierre : grandes arches en bas, petites en haut.
      const low = spansOf(L, 16);
      const high = spansOf(L, 8);
      const opening = (spans: [number, number][], s: number, zb: number, zt: number) => {
        for (const [a, b] of spans) {
          const half = (b - a) / 2 - 1.2;
          const t = (s - (a + b) / 2) / half;
          if (Math.abs(t) < 1) {
            const spring = zb + (zt - zb) * 0.55;
            const crown = Math.min(zt, spring + half);
            const top = spring + (crown - spring) * Math.sqrt(1 - t * t);
            return [zb, top] as const;
          }
        }
        return null;
      };
      for (let s = 0; s <= L; s += STEP) {
        const zdk = zd(s);
        const zg = ground(s);
        const mid = zg + (zdk - zg) * 0.58;
        const o1 = opening(low, s, zg, mid - 1);
        const o2 = opening(high, s, mid + 0.6, zdk - 1.4);
        for (let z = zg; z <= zdk; z += STEP) {
          let c: number;
          if (z > zdk - 0.7) c = z > zdk - 0.2 ? SLAB_TOP : SLAB;
          else if ((o1 && z > o1[0] && z < o1[1]) || (o2 && z > o2[0] && z < o2[1])) continue;
          else if ((o1 && z < o1[1] + 0.7 && z > o1[0]) || (o2 && z < o2[1] + 0.6 && z > o2[0]))
            c = STONE_RING;
          else if (Math.abs(z - mid) < 0.35)
            c = SLAB_TOP; // corniche entre les deux étages
          else {
            const row = Math.floor((z * PX_PER_M) / 3);
            const col = Math.floor((s * PX_PER_M + (row % 2) * 4) / 8);
            c = STONE[Math.floor(hash(row, col) * 2.99)] ?? 0;
          }
          splat(s, hw, z, c);
        }
      }
    } else if (style === BridgeStyle.Beam || style === BridgeStyle.Lift) {
      const spans = spansOf(L, 30);
      for (let k = 1; k < spans.length; k++) pier(spans[k]?.[0] ?? 0, 1, hw * 0.55, CONCRETE);
    } else if (style === BridgeStyle.Truss) {
      const spans = spansOf(L, 48);
      for (let k = 1; k < spans.length; k++) {
        const sp = spans[k]?.[0] ?? 0;
        // Piles de pierre sous le treillis.
        const zb = ground(sp) - 0.5;
        const zt = zd(sp) - 1;
        for (let s = sp - 2; s <= sp + 2; s += STEP) {
          for (let z = zb; z <= zt; z += STEP) {
            const row = Math.floor((z * PX_PER_M) / 3);
            const col = Math.floor((s * PX_PER_M + (row % 2) * 4) / 8);
            splat(s, hw - 0.5, z, shade(STONE[Math.floor(hash(row, col) * 2.99)] ?? 0, faceU));
          }
        }
      }
    } else if (style === BridgeStyle.Bowstring) {
      const spans = spansOf(L, 72);
      for (let k = 1; k < spans.length; k++) pier(spans[k]?.[0] ?? 0, 1.4, hw * 0.7, CONCRETE);
    } else if (style === BridgeStyle.ConcreteArch) {
      const spans = spansOf(L, 150);
      for (const [a, b] of spans) {
        const sa = a + 3;
        const sb = b - 3;
        const crown = zd((a + b) / 2) - 2.2;
        const arch = (s: number) => {
          const t = (s - sa) / (sb - sa);
          const zg = Math.min(ground(sa), ground(sb));
          // L'arche reste sous le tablier, même là où il redescend vers les berges.
          return Math.min(zg + (crown - zg) * (1 - (2 * t - 1) ** 2), zd(s) - 1.3);
        };
        // Anneau de l'arche : dessus courbe et face visible.
        for (let s = sa; s <= sb; s += STEP) {
          const za = arch(s);
          for (let u = -hw + 0.8; u <= hw - 0.8; u += STEP) splat(s, u, za, CONCRETE_LIGHT);
          for (let z = za - 2.4; z <= za; z += STEP)
            splat(s, hw - 0.8, z, shade(CONCRETE_LIGHT, faceU));
        }
        // Montants entre l'arche et le tablier, tous les 6 m.
        for (let s = sa + 3; s < sb - 1; s += 6) {
          const zb = arch(s);
          const zt = zd(s) - 1.1;
          if (zt - zb < 0.5) continue;
          for (const uc of [-hw + 1.6, hw - 1.6])
            box(s - 0.4, s + 0.4, uc - 0.4, uc + 0.4, zb, zt, CONCRETE);
        }
      }
      for (let k = 1; k < spans.length; k++) pier(spans[k]?.[0] ?? 0, 2, hw * 0.8, CONCRETE);
    } else if (style === BridgeStyle.Suspension || style === BridgeStyle.CableStayed) {
      // Piles d'approche hors de la travée centrale.
      for (const sp of [0.12, 0.88].map((f) => f * L)) pier(sp, 1, hw * 0.55, CONCRETE);
    } else if (style === BridgeStyle.Viaduct) {
      for (const [, b] of spansOf(L, 64).slice(0, -1)) tallPier(b);
    }

    // ---------------------------------------------------------------- tablier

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

    // Tranche du tablier (sauf ponts de pierre, déjà murés jusqu'au tablier).
    if (style !== BridgeStyle.Stone && style !== BridgeStyle.Arcades) {
      const depthOf: Partial<Record<BridgeStyle, number>> = {
        [BridgeStyle.Beam]: 1.4,
        [BridgeStyle.Viaduct]: 2.4,
        [BridgeStyle.Suspension]: 1.6,
        [BridgeStyle.CableStayed]: 1.4,
        [BridgeStyle.ConcreteArch]: 1.1,
        [BridgeStyle.Lift]: 1.2,
      };
      const girder = depthOf[style] ?? 0.8;
      const color =
        style === BridgeStyle.Viaduct
          ? WHITE
          : style === BridgeStyle.Suspension || style === BridgeStyle.Lift
            ? GIRDER_DARK
            : style === BridgeStyle.Truss
              ? STEEL_GREEN
              : CONCRETE;
      for (let s = 0; s <= L; s += STEP) {
        const z = zAt(s);
        for (let dz = 0; dz <= girder; dz += STEP) {
          const c = dz < 0.2 ? SLAB_TOP : dz > girder - 0.25 ? shade(color, 0.7) : color;
          splat(s, hw, z - dz, shade(c, faceU));
        }
      }
    }

    // Garde-corps des deux côtés : main courante claire, poteau sombre tous les 2 m.
    for (let s = 0; s <= L; s += STEP) {
      const zdk = zAt(s);
      const post = s % 2 < STEP * 1.5;
      for (let z = zdk; z <= zdk + 1.0; z += STEP) {
        const c = z > zdk + 0.8 ? RAIL : post ? POST : -1;
        if (c < 0) continue;
        splat(s, hw, z, c);
        splat(s, -hw, z, c);
      }
    }

    // ---------------------------------------------------------------- superstructure

    if (style === BridgeStyle.Truss) {
      // Deux poutres en treillis de 5 m, panneaux de 6 m en croix de Saint-André.
      const H = 5;
      const panels = Math.max(1, Math.round(L / 6));
      const p = L / panels;
      for (const u of [-hw, hw - 0.35]) {
        bar([0, u, zd(0) + H], [L, u, zd(L) + H], 0.4, STEEL_GREEN);
        bar([0, u, zd(0)], [L, u, zd(L)], 0.35, STEEL_GREEN);
        for (let k = 0; k <= panels; k++) {
          const s = k * p;
          bar([s, u, zd(s)], [s, u, zd(s) + H], 0.35, STEEL_GREEN);
          if (k < panels) {
            const s2 = s + p;
            line([s, u, zd(s)], [s2, u, zd(s2) + H], shade(STEEL_GREEN, 0.85), false);
            line([s, u, zd(s) + H], [s2, u, zd(s2)], shade(STEEL_GREEN, 0.85), false);
          }
        }
      }
      // Contreventement au-dessus de la chaussée.
      for (let k = 0; k <= panels; k++) {
        const s = k * p;
        bar([s, -hw, zd(s) + H], [s, hw, zd(s) + H], 0.3, STEEL_GREEN);
      }
    } else if (style === BridgeStyle.Bowstring) {
      for (const [a, b] of spansOf(L, 72)) {
        const span = b - a;
        const hgt = Math.min(16, 0.22 * span);
        const arch = (s: number) => {
          const t = (s - a) / span;
          return Math.max(zd(a), zd(b)) + hgt * 4 * t * (1 - t);
        };
        for (const u of [-hw, hw - 0.5]) {
          let prev: [number, number, number] = [a, u, zd(a)];
          for (let s = a + 1; s <= b + 0.01; s += 1) {
            const cur: [number, number, number] = [s, u, arch(s)];
            bar(prev, cur, 0.55, STEEL_PALE);
            prev = cur;
          }
          for (let s = a + 4; s < b - 2; s += 4)
            line([s, u + 0.2, zd(s)], [s, u + 0.2, arch(s)], CABLE);
        }
        for (let s = a + span * 0.25; s <= b - span * 0.25; s += 6) {
          bar([s, -hw, arch(s)], [s, hw - 0.5, arch(s)], 0.3, STEEL_PALE);
        }
      }
    } else if (style === BridgeStyle.Suspension) {
      const Hp = towerHeight(run);
      const towers = [0.22 * L, 0.78 * L];
      const topAt = (sp: number) => zd(sp) + Hp;
      for (const sp of towers) {
        // Deux jambes de pierre, une poutre sous le tablier et un portique en haut.
        for (const uc of [-hw - 1.2, hw + 0.2])
          box(sp - 1.2, sp + 1.2, uc, uc + 1, ground(sp) - 0.5, topAt(sp), CONCRETE_LIGHT);
        box(
          sp - 1.2,
          sp + 1.2,
          -hw - 1.2,
          hw + 1.2,
          topAt(sp) - 2.2,
          topAt(sp) - 0.8,
          CONCRETE_LIGHT,
        );
        box(sp - 1.2, sp + 1.2, -hw - 1.2, hw + 1.2, zd(sp) - 2.4, zd(sp) - 1.2, CONCRETE_LIGHT);
      }
      const [ta, tb] = towers as [number, number];
      const sag = (s: number) => {
        if (s < ta) return zd(0) + 1 + (topAt(ta) - zd(0) - 1) * (s / ta) ** 1.3;
        if (s > tb) return zd(L) + 1 + (topAt(tb) - zd(L) - 1) * ((L - s) / (L - tb)) ** 1.3;
        const t = (s - ta) / (tb - ta);
        const low = zd((ta + tb) / 2) + 1.4;
        return low + (topAt(ta) - low) * (2 * t - 1) ** 2;
      };
      for (const u of [-hw - 0.4, hw + 0.2]) {
        let prev: [number, number, number] = [0, u, sag(0)];
        for (let s = 0.5; s <= L + 0.01; s += 0.5) {
          const cur: [number, number, number] = [s, u, sag(s)];
          bar(prev, cur, 0.35, MAIN_CABLE);
          prev = cur;
        }
        for (let s = 3; s < L - 2; s += 3) {
          if (towers.some((t) => Math.abs(t - s) < 1.5)) continue;
          line([s, u, zd(s) + 0.9], [s, u, sag(s)], CABLE);
        }
      }
    } else if (style === BridgeStyle.CableStayed) {
      const Hp = towerHeight(run);
      for (const sp of [0.25 * L, 0.75 * L]) {
        const zt = zd(sp) + Hp;
        const zg = ground(sp) - 0.5;
        // Pylône en A : deux jambes qui se rejoignent au sommet.
        const legU = (z: number) => (hw + 1.4) * (1 - Math.max(0, (z - zg) / (zt - zg)) ** 1.0);
        for (const side of [-1, 1]) {
          bar(
            [sp - 0.8, side * legU(zg) - 0.5, zg],
            [sp - 0.8, side * 0.3 - 0.5, zt],
            1.1,
            CONCRETE_LIGHT,
          );
        }
        box(sp - 1, sp + 1, -hw - 1, hw + 1, zd(sp) - 2.2, zd(sp) - 1.2, CONCRETE_LIGHT);
        // Haubans en éventail dans deux plans, de part et d'autre du pylône.
        const reach = 0.23 * L;
        const count = 9;
        for (let k = 1; k <= count; k++) {
          const f = k / count;
          const za = zd(sp) + Hp * (0.55 + 0.4 * f);
          for (const dir of [-1, 1]) {
            const s = sp + dir * reach * f;
            for (const side of [-1, 1]) {
              const ua = side * legU(za) * 0.9;
              line([sp, ua, za], [s, side * (hw - 0.2), zd(s) + 0.6], WHITE);
            }
          }
        }
      }
    } else if (style === BridgeStyle.Viaduct) {
      // Mâts au-dessus de chaque pile, haubans en éventail dans le plan de l'axe.
      const spans = spansOf(L, 64);
      const masts = spans.slice(0, -1).map(([, b]) => b);
      if (!masts.length) masts.push(L / 2);
      const span = spans[0] ? spans[0][1] - spans[0][0] : L;
      const Hm = Math.min(30, Math.max(14, span * 0.45));
      for (const sp of masts) {
        const zb = zd(sp);
        // Mât en Y renversé : deux pieds écartés le long du tablier, puis une flèche.
        bar([sp - 3.2, -0.5, zb], [sp - 0.3, -0.5, zb + Hm * 0.4], 0.8, WHITE);
        bar([sp + 3.2, -0.5, zb], [sp + 0.3, -0.5, zb + Hm * 0.4], 0.8, WHITE);
        bar([sp - 0.4, -0.5, zb + Hm * 0.38], [sp - 0.4, -0.5, zb + Hm], 0.8, WHITE);
        const count = 11;
        for (let k = 1; k <= count; k++) {
          const f = k / count;
          const za = zb + Hm * (0.5 + 0.47 * f);
          for (const dir of [-1, 1]) {
            const s = sp + dir * span * 0.44 * f;
            if (s < 0 || s > L) continue;
            line([sp, 0, za], [s, 0, zd(s) + 0.5], CABLE);
          }
        }
      }
    } else if (style === BridgeStyle.Lift) {
      // Deux tours de part et d'autre de la travée levante, reliées en haut.
      const mid = L / 2;
      const half = Math.max(12, 0.15 * L);
      const H = 18;
      for (const sp of [mid - half, mid + half]) {
        const zg = ground(sp) - 0.5;
        const zt = zd(sp) + H;
        for (const uc of [-hw - 1.6, hw + 0.4]) {
          box(sp - 1.6, sp + 1.6, uc, uc + 1.2, zg, zt, STEEL_BLUE);
          // Croisillons de la tour.
          for (let z = zd(sp) + 2; z < zt - 2; z += 4) {
            line(
              [sp + 1.6, uc + 1.2, z],
              [sp + 1.6, uc + 1.2, z + 3.5],
              shade(STEEL_BLUE, 1.4),
              false,
            );
          }
        }
        box(sp - 1.6, sp + 1.6, -hw - 1.6, hw + 1.6, zt - 1.4, zt, STEEL_BLUE);
        // Contrepoids et poulies en haut des tours.
        box(sp - 1.2, sp + 1.2, -hw - 1.2, -hw + 0.2, zt - 6, zt - 2.5, GIRDER_DARK);
        box(sp - 1.2, sp + 1.2, hw - 0.2, hw + 1.2, zt - 6, zt - 2.5, GIRDER_DARK);
      }
      // Câbles de levage de la travée.
      for (const u of [-hw - 1, hw + 0.9]) {
        line(
          [mid - half, u, zd(mid - half) + H],
          [mid - half + 2, u, zd(mid - half + 2) + 0.8],
          MAIN_CABLE,
        );
        line(
          [mid + half, u, zd(mid + half) + H],
          [mid + half - 2, u, zd(mid + half - 2) + 0.8],
          MAIN_CABLE,
        );
      }
      // Travée levante : liseré rouge et blanc sur ses bords.
      for (let s = mid - half + 2; s <= mid + half - 2; s += STEP) {
        const c = Math.floor(s / 2) % 2 === 0 ? 0xc8402f : WHITE;
        splat(s, hw, zd(s) + 1.1, c);
        splat(s, -hw, zd(s) + 1.1, c);
      }
    }

    // Contour sombre d'un pixel sur le bord des pleins, comme le reste du style.
    const out = rgba.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        if (!rgba[k * 4 + 3] || thin[k]) continue;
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
