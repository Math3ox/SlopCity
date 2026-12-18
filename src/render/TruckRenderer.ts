import { Assets, Container, Rectangle, Sprite, Texture } from 'pixi.js';
import atlasUrl from '../assets/camions.png';
import {
  type FreightInfo,
  PORT_RADIUS,
  RAIL_RADIUS,
  RAIL_STATION,
  RIVER_PORT,
} from '../shared/freight';
import { LANDMARKS, landmarkOrigin } from '../shared/progress';
import { roadSpec } from '../shared/traffic';
import { Zone } from '../shared/zones';
import type { Heightmap } from './heightmap';
import { TILE_M, tileToWorld } from './iso';
import { SHOW_FROM, lodOf } from './lod';
import { RoutePlanner, accessRoads } from './serviceRoutes';

/**
 * Camions de marchandises : des semi-remorques partent des usines vers le port fluvial ou la
 * gare de fret quand l'usine est à leur portée, sinon vers un commerce de la ville ou vers une
 * route qui quitte la carte (les villes voisines). Purement décoratif : leur nombre suit les
 * emplois industriels, ils ne pèsent pas sur le trafic de la simulation.
 */

/** Planche tools/art/camions.py : 4 directions (+x, -x, +y, -y) × 3 camions. */
const CELL_W = 72;
const CELL_H = 52;
const ORIGIN_X = 36;
const ORIGIN_Y = 32;
const KINDS = 3;

/** Un camion pour tant d'emplois industriels, au plus MAX_TRUCKS. */
const JOBS_PER_TRUCK = 120;
export const MAX_TRUCKS = 24;
/** Vitesse dans une rue, en cases par seconde réelle à ×1. */
const SPEED = 1.6;
/** Usines et voies relues à cet intervalle (secondes). */
const REFRESH_EVERY = 2;
/** Part des trajets vers le port ou la gare, quand l'usine est à leur portée. */
const HUB_SHARE = 0.7;

export type TruckTextures = Texture[][];

export async function loadTruckTextures(): Promise<TruckTextures> {
  const atlas = await Assets.load<Texture>(atlasUrl);
  atlas.source.style.magFilter = 'nearest';
  atlas.source.style.minFilter = 'nearest';
  return Array.from({ length: KINDS }, (_, k) =>
    [0, 1, 2, 3].map(
      (d) =>
        new Texture({
          source: atlas.source,
          frame: new Rectangle(d * CELL_W, k * CELL_H, CELL_W, CELL_H),
        }),
    ),
  );
}

interface Truck {
  sprite: Sprite;
  kind: number;
  path: Int32Array;
  t: number;
  dir: number;
}

interface Hub {
  access: number[];
  cx: number;
  cy: number;
  radius: number;
}

/** Ce que les camions lisent du jeu ; les grilles sont modifiées sur place. */
export interface TruckData {
  roads: Uint8Array;
  zones: Uint8Array;
  buildings: Uint8Array;
  structures: Uint8Array;
}

/** Cases de route qui touchent un rectangle w × h (coin en x0, y0). */
function rectAccess(roads: Uint8Array, size: number, x0: number, y0: number, w: number, h: number) {
  const out: number[] = [];
  const n = Math.max(w, h);
  for (const i of accessRoads(roads, size, x0, y0, n)) {
    const x = i % size;
    const y = Math.floor(i / size);
    if (x >= x0 - 1 && x <= x0 + w && y >= y0 - 1 && y <= y0 + h) out.push(i);
  }
  return out;
}

export class TruckRenderer {
  readonly container = new Container();
  daysPerSecond = 0.5;
  deckAt?: (xm: number, ym: number) => number | undefined;
  private readonly trucks: Truck[] = [];
  private readonly planner: RoutePlanner;
  private age = REFRESH_EVERY;
  private factories: number[] = [];
  private shops: number[] = [];
  private edges: number[] = [];
  private hubs: Hub[] = [];
  private wanted = 0;
  private freight: FreightInfo | undefined;
  private rail: FreightInfo | undefined;

  constructor(
    private readonly textures: TruckTextures,
    private readonly data: TruckData,
    private readonly size: number,
    private readonly heights: Heightmap,
  ) {
    this.planner = new RoutePlanner(data.roads, size);
    this.container.sortableChildren = true;
  }

  /** État du port et de la gare (chaque jour). */
  setHubs(freight: FreightInfo | undefined, rail: FreightInfo | undefined): void {
    this.freight = freight;
    this.rail = rail;
  }

  private refresh(): void {
    const { roads, zones, buildings, structures } = this.data;
    const size = this.size;
    const factories: number[] = [];
    const shops: number[] = [];
    let jobs = 0;
    for (let i = 0; i < zones.length; i++) {
      const level = buildings[i] ?? 0;
      if (!level) continue;
      if (zones[i] === Zone.Industrial) {
        factories.push(i);
        jobs += [0, 10, 30, 90, 70][level] ?? 0;
      } else if (zones[i] === Zone.Commercial) shops.push(i);
    }
    const edges: number[] = [];
    for (let k = 0; k < size; k++) {
      for (const i of [k, (size - 1) * size + k, k * size, k * size + size - 1]) {
        if (roadSpec(roads[i] ?? 0)) edges.push(i);
      }
    }
    const hubs: Hub[] = [];
    const add = (kind: number, info: FreightInfo | undefined, radius: number) => {
      if (!info?.active) return;
      const o = landmarkOrigin(structures, kind, size);
      const l = LANDMARKS[kind];
      if (!o || !l) return;
      const access = rectAccess(roads, size, o.x, o.y, l.w, l.h);
      if (access.length) hubs.push({ access, cx: o.x + l.w / 2, cy: o.y + l.h / 2, radius });
    };
    add(RIVER_PORT, this.freight, PORT_RADIUS);
    add(RAIL_STATION, this.rail, RAIL_RADIUS);
    this.factories = factories;
    this.shops = shops;
    this.edges = edges;
    this.hubs = hubs;
    this.wanted = Math.min(MAX_TRUCKS, Math.round(jobs / JOBS_PER_TRUCK));
  }

  private pick<T>(list: readonly T[]): T | undefined {
    return list[Math.floor(Math.random() * list.length)];
  }

  /** Trajet d'une usine au hasard vers le port, la gare, un commerce ou le bord de la carte. */
  private spawn(): void {
    const from = this.pick(this.factories);
    if (from === undefined) return;
    const size = this.size;
    const fx = (from % size) + 0.5;
    const fy = Math.floor(from / size) + 0.5;
    const hub = this.hubs.find((h) => Math.hypot(fx - h.cx, fy - h.cy) <= h.radius);
    let path: Int32Array | undefined;
    const r = Math.random();
    if (hub && r < HUB_SHARE) path = this.planner.between(hub.access, from);
    else if (r < 0.85 || this.edges.length === 0) {
      const shop = this.pick(this.shops);
      if (shop !== undefined)
        path = this.planner.between(
          accessRoads(this.data.roads, size, shop % size, Math.floor(shop / size), 1),
          from,
        );
    } else path = this.planner.between(this.edges, from);
    if (!path || path.length < 3) return;
    // Le planificateur donne le chemin de la destination vers l'usine : on le retourne.
    path.reverse();
    const kind = Math.floor(Math.random() * KINDS);
    const sprite = new Sprite(this.textures[kind]?.[0]);
    sprite.anchor.set(ORIGIN_X / CELL_W, ORIGIN_Y / CELL_H);
    this.container.addChild(sprite);
    this.trucks.push({ sprite, kind, path, t: 0, dir: 0 });
  }

  update(dt: number, level: number): void {
    this.container.visible = lodOf(level) >= SHOW_FROM.vehicles;
    const dtc = Math.min(dt, 0.1);
    this.age += dtc;
    if (dtc > 0 && this.age >= REFRESH_EVERY) {
      this.age = 0;
      this.refresh();
      // Un départ ou deux à la fois, pour que les camions n'arrivent pas en convoi.
      for (let k = 0; k < 2 && this.trucks.length < this.wanted; k++) this.spawn();
    }
    while (this.trucks.length > this.wanted + 4) this.trucks.shift()?.sprite.destroy();
    const pace = Math.max(1, this.daysPerSecond / 0.5);
    for (let k = this.trucks.length - 1; k >= 0; k--) {
      const u = this.trucks[k];
      if (!u) continue;
      const n = u.path.length;
      const a = u.path[Math.min(n - 2, Math.floor(u.t))] ?? 0;
      const spec = roadSpec(this.data.roads[a] ?? 0);
      if (!spec) {
        // Route démolie sous le camion : il disparaît.
        u.sprite.destroy();
        this.trucks.splice(k, 1);
        continue;
      }
      u.t += SPEED * (spec.speedKmh / 40) * pace * dtc;
      if (u.t >= n - 1) {
        u.sprite.destroy();
        this.trucks.splice(k, 1);
        continue;
      }
      if (this.container.visible) this.place(u);
    }
  }

  private place(u: Truck): void {
    const size = this.size;
    const n = u.path.length;
    const k = Math.min(n - 2, Math.floor(u.t));
    const a = u.path[k] ?? 0;
    const b = u.path[k + 1] ?? a;
    const f = u.t - k;
    const ax = a % size;
    const ay = (a - ax) / size;
    const dx = (b % size) - ax;
    const dy = Math.floor(b / size) - ay;
    const lane = roadSpec(this.data.roads[a] ?? 0)?.lane ?? 0.13;
    const x = ax + 0.5 + dx * f - dy * lane;
    const y = ay + 0.5 + dy * f + dx * lane;
    const xm = x * TILE_M;
    const ym = y * TILE_M;
    const z = this.deckAt?.(xm, ym) ?? Math.max(0, this.heights.heightAt(xm, ym));
    const p = tileToWorld(x, y, z);
    u.sprite.position.set(Math.round(p.x), Math.round(p.y));
    if (dx || dy) u.dir = dx > 0 ? 0 : dx < 0 ? 1 : dy > 0 ? 2 : 3;
    const tex = this.textures[u.kind]?.[u.dir];
    if (tex && u.sprite.texture !== tex) u.sprite.texture = tex;
    // Entrée et sortie en fondu (chargement à quai, ville voisine).
    const left = n - 1 - u.t;
    u.sprite.alpha = Math.min(1, u.t / 0.6, left / 0.6);
    u.sprite.zIndex = x + y;
  }

  get count(): number {
    return this.trucks.length;
  }
}
