import { Container, Graphics } from 'pixi.js';
import { civicStats, isCivic } from '../shared/civic';
import { PARKS, isPark } from '../shared/life';
import type { Tile } from '../shared/roads';
import { STRUCTURES, Structure, structureOrigin, structureType } from '../shared/utilities';
import { inBounds, tileIndex } from '../shared/world';
import { groundToWorld } from './iso';

/** Disque d'action d'un bâtiment : centre et rayon en tuiles. */
interface Disk {
  cx: number;
  cy: number;
  r: number;
}

/** Couleur du disque selon le genre de bâtiment. */
function rangeColor(type: number): number {
  if (isPark(type)) return 0x6ccf5a;
  switch (type) {
    case Structure.PoliceStation:
      return 0x5c8dff;
    case Structure.FireStation:
      return 0xff6a3d;
    case Structure.Clinic:
      return 0xff8fb8;
    case Structure.School:
      return 0xffd84a;
    case Structure.Landfill:
      return 0xc8a060;
    default:
      return 0xffffff;
  }
}

/** Rayon d'action d'un bâtiment de ce genre avec ces modules, ou 0 s'il n'en a pas. */
export function structureRadius(type: number, modules = 0): number {
  if (isCivic(type)) return civicStats(type, modules).radius;
  if (isPark(type)) return PARKS[type].radius;
  return 0;
}

/**
 * Rayon d'action affiché au sol pendant la pose (et au survol avec la sélection) :
 * - commissariat, caserne, santé, école, décharge et parcs : le disque couvert, plus foncé
 *   jusqu'à mi-rayon (pleine force), plus clair jusqu'au bord (40 %), comme le calcule la
 *   simulation ; les bâtiments du même genre déjà posés montrent leur disque en pointillé léger ;
 * - lignes électriques, tuyaux, centrales et pompe : les cases voisines qu'ils vont alimenter.
 * Dessiné sous les bâtiments, comme les teintes des vues.
 */
export class RangeRenderer {
  readonly container = new Container();
  private readonly g = new Graphics();
  /** Ce qui est dessiné, pour ne rien refaire tant que la souris reste sur la même case. */
  private key = '';

  constructor(
    private readonly structures: Uint8Array,
    private readonly modules: Uint8Array,
    private readonly size: number,
  ) {
    this.container.addChild(this.g);
    this.container.eventMode = 'none';
  }

  clear(): void {
    if (!this.key) return;
    this.key = '';
    this.g.clear();
  }

  /** Pose d'un bâtiment de genre `type` avec son coin en `at`. */
  showPlacement(type: number, at: Tile, blocked: boolean): void {
    const r = structureRadius(type);
    if (!r) {
      this.clear();
      return;
    }
    const half = STRUCTURES[type as Exclude<Structure, 0>].size / 2;
    const key = `p${type},${at.x},${at.y},${blocked}`;
    if (key === this.key) return;
    this.key = key;
    this.g.clear();
    const color = rangeColor(type);
    for (const d of this.existing(type)) this.drawDisk(d, color, 0.07, 0.45);
    this.drawDisk({ cx: at.x + half, cy: at.y + half, r }, blocked ? 0xe5484d : color, 0.22, 0.95);
  }

  /** Survol d'un bâtiment déjà posé (outil de sélection) : son disque, modules compris. */
  showExisting(at: Tile | undefined): void {
    const v = at ? (this.structures[tileIndex(at.x, at.y, this.size)] ?? 0) : 0;
    const type = structureType(v);
    const o = at && v ? structureOrigin(v, at.x, at.y) : undefined;
    if (!o || !structureRadius(type)) {
      this.clear();
      return;
    }
    const mods = this.modules[tileIndex(o.x, o.y, this.size)] ?? 0;
    const key = `e${o.x},${o.y},${mods}`;
    if (key === this.key) return;
    this.key = key;
    this.g.clear();
    const half = STRUCTURES[type as Exclude<Structure, 0>].size / 2;
    this.drawDisk(
      { cx: o.x + half, cy: o.y + half, r: structureRadius(type, mods) },
      rangeColor(type),
      0.2,
      0.95,
    );
  }

  /**
   * Réseaux : les cases voisines des tuiles posées, là où le courant ou l'eau passe.
   * `conducts` dit si une case voisine prend le relais (zone, rue, bâtiment, ligne…).
   */
  showNeighbours(tiles: readonly Tile[], color: number, conducts: (i: number) => boolean): void {
    const own = new Set<number>();
    for (const { x, y } of tiles)
      if (inBounds(x, y, this.size)) own.add(tileIndex(x, y, this.size));
    const key = `n${color},${[...own].join(',')}`;
    if (key === this.key) return;
    this.key = key;
    this.g.clear();
    const ring = new Set<number>();
    for (const i of own) {
      const x = i % this.size;
      const y = (i / this.size) | 0;
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (!inBounds(nx, ny, this.size)) continue;
        const k = tileIndex(nx, ny, this.size);
        if (!own.has(k)) ring.add(k);
      }
    }
    for (const k of ring) {
      const on = conducts(k);
      this.fillTile(k % this.size, (k / this.size) | 0, color, on ? 0.45 : 0.12);
    }
    // Liseré autour de l'ensemble (tuiles posées + voisines).
    this.outline(new Set([...own, ...ring]), color, 0.8);
  }

  /** Disques des bâtiments du même genre déjà posés. */
  private existing(type: number): Disk[] {
    const out: Disk[] = [];
    const half = STRUCTURES[type as Exclude<Structure, 0>].size / 2;
    for (let i = 0; i < this.structures.length; i++) {
      const v = this.structures[i] ?? 0;
      if (!v || (v & 15) !== 0 || structureType(v) !== type) continue;
      const x = i % this.size;
      const y = (i / this.size) | 0;
      out.push({ cx: x + half, cy: y + half, r: structureRadius(type, this.modules[i] ?? 0) });
    }
    return out;
  }

  /** Disque couvert : cases dont le centre est à moins de r, plus foncé jusqu'à mi-rayon. */
  private drawDisk(d: Disk, color: number, alpha: number, lineAlpha: number): void {
    const inside = new Set<number>();
    const r = Math.ceil(d.r);
    for (
      let y = Math.max(0, Math.floor(d.cy - r));
      y < Math.min(this.size, Math.ceil(d.cy + r));
      y++
    ) {
      for (
        let x = Math.max(0, Math.floor(d.cx - r));
        x < Math.min(this.size, Math.ceil(d.cx + r));
        x++
      ) {
        const dist = Math.hypot(x + 0.5 - d.cx, y + 0.5 - d.cy);
        if (dist > d.r) continue;
        inside.add(tileIndex(x, y, this.size));
        this.fillTile(x, y, color, dist <= d.r / 2 ? alpha : alpha * 0.5);
      }
    }
    this.outline(inside, color, lineAlpha);
  }

  private fillTile(x: number, y: number, color: number, alpha: number): void {
    const a = groundToWorld(x, y);
    const b = groundToWorld(x + 1, y);
    const c = groundToWorld(x + 1, y + 1);
    const e = groundToWorld(x, y + 1);
    this.g.poly([a.x, a.y, b.x, b.y, c.x, c.y, e.x, e.y]).fill({ color, alpha });
  }

  /** Bord de l'ensemble de cases : chaque côté qui donne sur une case hors de l'ensemble. */
  private outline(set: ReadonlySet<number>, color: number, alpha: number): void {
    if (!set.size) return;
    const n = this.size;
    const has = (x: number, y: number) => inBounds(x, y, n) && set.has(tileIndex(x, y, n));
    const seg = (x0: number, y0: number, x1: number, y1: number) => {
      const p = groundToWorld(x0, y0);
      const q = groundToWorld(x1, y1);
      this.g.moveTo(p.x, p.y).lineTo(q.x, q.y);
    };
    for (const i of set) {
      const x = i % n;
      const y = (i / n) | 0;
      if (!has(x, y - 1)) seg(x, y, x + 1, y);
      if (!has(x + 1, y)) seg(x + 1, y, x + 1, y + 1);
      if (!has(x, y + 1)) seg(x, y + 1, x + 1, y + 1);
      if (!has(x - 1, y)) seg(x, y, x, y + 1);
    }
    this.g.stroke({ color, alpha, width: 4, cap: 'round' });
  }
}
