import { Assets, Container, Rectangle, Sprite, Texture } from 'pixi.js';
import atlasUrl from '../assets/fret.png';
import { type FreightInfo, RIVER_PORT, bargeRoutes, quaySide } from '../shared/freight';
import { landmarkOrigin } from '../shared/progress';
import type { Tile } from '../shared/roads';
import { tileToWorld } from './iso';
import { SHOW_FROM, lodOf } from './lod';

/**
 * Péniches du port fluvial : elles entrent par un bord de la carte en suivant la rivière, restent
 * à quai le temps du chargement, puis repartent par un bord (souvent l'autre). Leur nombre vient
 * de la simulation (`FreightInfo.barges`) ; le chemin est tracé ici sur l'eau (bargeRoutes).
 */

/** Port fluvial dans fret.png (tools/art/fret.py) : 4 cases, quai au n, e, s, o. */
export const PORT_CELL = { w: 352, h: 306, ox: 176, oy: 130 } as const;
/** Gare de fret dans fret.png, sous les péniches. */
export const RAIL_CELL = { y: 509, w: 408, h: 314, ox: 176, oy: 110 } as const;

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
  ax: number;
  ay: number;
}

/** Péniches dans fret.png, caps +x, +y, -x, -y : Freycinet chargée de sable, puis conteneurs. */
const BARGE_CELLS: readonly (readonly Cell[])[] = [
  [
    { x: 0, y: 306, w: 147, h: 85, ax: 76, ay: 49 },
    { x: 147, y: 306, w: 147, h: 85, ax: 71, ay: 49 },
    { x: 294, y: 306, w: 147, h: 80, ax: 71, ay: 41 },
    { x: 441, y: 306, w: 147, h: 80, ax: 76, ay: 41 },
  ],
  [
    { x: 0, y: 391, w: 212, h: 118, ax: 109, ay: 66 },
    { x: 212, y: 391, w: 212, h: 118, ax: 103, ay: 66 },
    { x: 424, y: 391, w: 211, h: 113, ax: 103, ay: 58 },
    { x: 635, y: 391, w: 211, h: 113, ax: 108, ay: 58 },
  ],
];

export interface FreightTextures {
  port: Texture[];
  /** [genre][cap] */
  barges: Texture[][];
  railYard: Texture;
}

export async function loadFreightTextures(): Promise<FreightTextures> {
  const atlas = await Assets.load<Texture>(atlasUrl);
  const source = atlas.source;
  source.style.magFilter = 'nearest';
  source.style.minFilter = 'linear';
  source.style.mipmapFilter = 'linear';
  source.autoGenerateMipmaps = true;
  source.updateMipmaps();
  const port = [0, 1, 2, 3].map(
    (k) =>
      new Texture({
        source,
        frame: new Rectangle(k * PORT_CELL.w, 0, PORT_CELL.w, PORT_CELL.h),
      }),
  );
  const barges = BARGE_CELLS.map((row) =>
    row.map((c) => new Texture({ source, frame: new Rectangle(c.x, c.y, c.w, c.h) })),
  );
  const railYard = new Texture({
    source,
    frame: new Rectangle(0, RAIL_CELL.y, RAIL_CELL.w, RAIL_CELL.h),
  });
  return { port, barges, railYard };
}

/** Vitesse en cases par seconde réelle, à la vitesse ×1 du temps. */
const SPEED = 0.8;
/** Secondes à quai (chargement), à la vitesse ×1. */
const DOCK_SECONDS = 8;
/** Cases parcourues hors de la carte avant d'entrer (et après être sortie). */
const OUTSIDE = 3;
/** Jours par seconde à la vitesse ×1. */
const BASE_DAYS_PER_SECOND = 0.5;

/** Chemin lissé, en coordonnées de case (centre = +0,5), du dehors de la carte jusqu'au quai. */
interface Route {
  pts: { x: number; y: number }[];
  /** Longueur cumulée à chaque point. */
  len: number[];
}

interface Barge {
  sprite: Sprite;
  kind: number;
  route: number;
  phase: 'in' | 'dock' | 'out' | 'wait';
  /** Distance parcourue depuis le début de la phase. */
  s: number;
  timer: number;
}

function smooth(path: Tile[], size: number): { x: number; y: number }[] {
  let pts = path.map((t) => ({ x: t.x + 0.5, y: t.y + 0.5 }));
  // Prolonge le premier point hors de la carte, dans la direction du bord.
  const first = path[0];
  if (first) {
    const out = { x: 0, y: 0 };
    if (first.x === 0) out.x = -1;
    else if (first.x === size - 1) out.x = 1;
    else if (first.y === 0) out.y = -1;
    else if (first.y === size - 1) out.y = 1;
    const p0 = pts[0] as { x: number; y: number };
    pts.unshift({ x: p0.x + out.x * OUTSIDE, y: p0.y + out.y * OUTSIDE });
  }
  // Deux passes de Chaikin : coins arrondis, mêmes extrémités.
  for (let pass = 0; pass < 2; pass++) {
    if (pts.length < 3) break;
    const next = [pts[0] as { x: number; y: number }];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i] as { x: number; y: number };
      const b = pts[i + 1] as { x: number; y: number };
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    next.push(pts[pts.length - 1] as { x: number; y: number });
    pts = next;
  }
  return pts;
}

function measure(pts: { x: number; y: number }[]): number[] {
  const len = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as { x: number; y: number };
    const b = pts[i] as { x: number; y: number };
    len.push((len[i - 1] as number) + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return len;
}

export class BargeRenderer {
  readonly container = new Container();
  private routes: Route[] = [];
  private readonly barges: Barge[] = [];
  private wanted = 0;
  /** Clé du port connu (coin et côté), pour ne recalculer les chemins qu'au changement. */
  private key = '';
  private dock: { x: number; y: number; heading: number } | null = null;
  daysPerSecond = BASE_DAYS_PER_SECOND;

  constructor(
    private readonly textures: FreightTextures,
    private readonly terrain: Uint8Array,
    private readonly structures: Uint8Array,
    private readonly size: number,
  ) {
    this.container.sortableChildren = true;
  }

  /** État du port envoyé par la simulation (chaque jour). */
  setFreight(info: FreightInfo | undefined): void {
    const o = info?.active ? landmarkOrigin(this.structures, RIVER_PORT, this.size) : null;
    const side = o ? quaySide(this.terrain, o, this.size) : -1;
    const key = o && side >= 0 ? `${o.x},${o.y},${side}` : '';
    if (key !== this.key) {
      this.key = key;
      this.routes = [];
      this.dock = null;
      for (const b of this.barges.splice(0)) b.sprite.destroy();
      if (o && side >= 0) {
        this.routes = bargeRoutes(this.terrain, o, side, this.size).map((path) => {
          const pts = smooth(path, this.size);
          return { pts, len: measure(pts) };
        });
        // À quai : le long du milieu du quai, un peu tirée vers la rive.
        const mid = [
          { x: o.x + 1.5, y: o.y - 0.5, heading: 0 },
          { x: o.x + 3.5, y: o.y + 1.5, heading: 1 },
          { x: o.x + 1.5, y: o.y + 3.5, heading: 2 },
          { x: o.x - 0.5, y: o.y + 1.5, heading: 3 },
        ][side];
        this.dock = mid ?? null;
      }
    }
    this.wanted = this.routes.length > 0 ? (info?.barges ?? 0) : 0;
    while (this.barges.length > this.wanted) this.barges.pop()?.sprite.destroy();
    while (this.barges.length < this.wanted) this.spawn(true);
  }

  private spawn(scatter: boolean): void {
    const kind = Math.random() < 0.55 ? 0 : 1;
    const sprite = new Sprite(this.textures.barges[kind]?.[0]);
    this.container.addChild(sprite);
    const b: Barge = {
      sprite,
      kind,
      route: Math.floor(Math.random() * this.routes.length),
      phase: 'in',
      s: 0,
      timer: 0,
    };
    if (scatter) {
      // Au chargement d'une partie, les péniches sont déjà en route, à quai ou en partance.
      const r = this.routes[b.route] as Route;
      const total = r.len[r.len.length - 1] as number;
      const pick = Math.random();
      if (pick < 0.15) {
        b.phase = 'dock';
        b.timer = Math.random() * DOCK_SECONDS;
      } else {
        b.phase = pick < 0.6 ? 'in' : 'out';
        b.s = Math.random() * total;
      }
    }
    this.barges.push(b);
  }

  update(dt: number, level: number): void {
    this.container.visible = lodOf(level) >= SHOW_FROM.vehicles && this.barges.length > 0;
    if (this.barges.length === 0) return;
    const pace = Math.max(1, this.daysPerSecond / BASE_DAYS_PER_SECOND);
    const step = dt * pace;
    for (const b of this.barges) {
      const r = this.routes[b.route];
      if (!r) continue;
      const total = r.len[r.len.length - 1] as number;
      if (b.phase === 'wait') {
        b.timer -= step;
        if (b.timer <= 0) {
          b.phase = 'in';
          b.s = 0;
          b.route = Math.floor(Math.random() * this.routes.length);
          b.kind = Math.random() < 0.55 ? 0 : 1;
        }
      } else if (b.phase === 'dock') {
        b.timer -= step;
        if (b.timer <= 0) {
          b.phase = 'out';
          b.s = 0;
          // Repart de préférence par un autre bord : le fret traverse la ville.
          if (this.routes.length > 1 && Math.random() < 0.7) {
            b.route =
              (b.route + 1 + Math.floor(Math.random() * (this.routes.length - 1))) %
              this.routes.length;
          }
        }
      } else {
        b.s += SPEED * step;
        const end = b.phase === 'in' ? total : (this.routes[b.route]?.len.at(-1) ?? 0);
        if (b.s >= end) {
          if (b.phase === 'in') {
            b.phase = 'dock';
            b.timer = DOCK_SECONDS * (0.7 + Math.random() * 0.6);
          } else {
            b.phase = 'wait';
            b.timer = 2 + Math.random() * 10;
          }
        }
      }
      this.place(b);
    }
  }

  private place(b: Barge): void {
    const sprite = b.sprite;
    if (b.phase === 'wait') {
      sprite.visible = false;
      return;
    }
    let x: number;
    let y: number;
    let heading: number;
    if (b.phase === 'dock' && this.dock) {
      ({ x, y, heading } = this.dock);
    } else {
      const r = this.routes[b.route];
      if (!r) return;
      const total = r.len[r.len.length - 1] as number;
      // Aller : du bord vers le quai ; retour : même chemin à l'envers.
      const d = b.phase === 'in' ? b.s : total - b.s;
      let k = 1;
      while (k < r.len.length - 1 && (r.len[k] as number) < d) k++;
      const a = r.pts[k - 1] as { x: number; y: number };
      const c = r.pts[k] as { x: number; y: number };
      const l0 = r.len[k - 1] as number;
      const seg = Math.max(1e-6, (r.len[k] as number) - l0);
      const f = Math.min(1, Math.max(0, (d - l0) / seg));
      x = a.x + (c.x - a.x) * f;
      y = a.y + (c.y - a.y) * f;
      let dx = c.x - a.x;
      let dy = c.y - a.y;
      if (b.phase === 'out') {
        dx = -dx;
        dy = -dy;
      }
      heading = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 0 : 2) : dy > 0 ? 1 : 3;
    }
    const cell = BARGE_CELLS[b.kind]?.[heading];
    const tex = this.textures.barges[b.kind]?.[heading];
    if (!cell || !tex) return;
    if (sprite.texture !== tex) sprite.texture = tex;
    const p = tileToWorld(x, y, 0);
    sprite.position.set(Math.round(p.x) - cell.ax, Math.round(p.y) - cell.ay);
    // Fondu au bord de la carte : la péniche arrive de la ville voisine.
    const inside = Math.min(x, y, this.size - x, this.size - y);
    sprite.alpha = Math.min(1, Math.max(0, inside / 2));
    sprite.visible = sprite.alpha > 0;
    sprite.zIndex = x + y;
  }

  get count(): number {
    return this.barges.length;
  }
}
