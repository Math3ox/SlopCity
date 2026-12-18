import { Assets, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import atlasUrl from '../assets/transports.png';
import { TransitMode, type TransitLine, lineColor } from '../shared/transit';
import { roadSpec } from '../shared/traffic';
import type { Heightmap } from './heightmap';
import { TILE_M, groundToWorld, tileToWorld } from './iso';
import type { RoadCurves } from './roadCurves';

/** Vitesse d'un bus en ville (30 km/h), en cases par seconde réelle (les voitures : 1,6 à 40 km/h). */
const BUS_SPEED = 1.2;
const TRAM_SPEED = 1.1;
/** Arrêt en station, en secondes réelles. */
const DWELL_S = 1.6;
/** Une rame tous les ~12 cases de ligne, entre 1 et 6 par ligne. */
const TILES_PER_VEHICLE = 12;
const MAX_PER_LINE = 6;
/** En dessous de ce palier de zoom, comme les voitures, on cache les véhicules. */
const MIN_LEVEL = 0.5;

interface Vehicle {
  sprite: Sprite;
  line: number;
  mode: TransitMode;
  path: number[];
  /** Index dans le tracé des cases d'arrêt. */
  stopsAt: Set<number>;
  /** Position le long du tracé (cases depuis le premier terminus). */
  t: number;
  dir: 1 | -1;
  /** Temps d'arrêt restant en station. */
  wait: number;
  /** Prochain arrêt visé (index dans le tracé). */
  next: number;
}

/** Planche générée par tools/art/transports.py (arrêts en haut, véhicules dessous). */
const STOP_W = 48;
const STOP_H = 64;
const STOP_OX = 24;
const STOP_OY = 50;
export const VEH_W = 64;
export const VEH_H = 48;
export const VEH_OX = 32;
export const VEH_OY = 30;

export interface TransitTextures {
  /** Arrêt de bus, station de tram, bouche de métro. */
  stops: Texture[];
  /** [bus, tram][direction +x, -x, +y, -y]. */
  vehicles: Texture[][];
}

export async function loadTransitTextures(): Promise<TransitTextures> {
  const atlas = await Assets.load<Texture>(atlasUrl);
  atlas.source.style.magFilter = 'nearest';
  atlas.source.style.minFilter = 'nearest';
  const cut = (x: number, y: number, w: number, h: number) =>
    new Texture({ source: atlas.source, frame: new Rectangle(x, y, w, h) });
  return {
    stops: [0, 1, 2].map((k) => cut(k * STOP_W, 0, STOP_W, STOP_H)),
    vehicles: [0, 1].map((r) =>
      [0, 1, 2, 3].map((d) => cut(d * VEH_W, STOP_H + r * VEH_H, VEH_W, VEH_H)),
    ),
  };
}

/** Ligne en cours de tracé par le joueur. */
export interface TransitDraft {
  mode: TransitMode;
  stops: { x: number; y: number }[];
  /** Tracé proposé par la simulation (cases), vide s'il n'existe pas. */
  path: number[];
  ok: boolean;
}

/**
 * Arrêts posés sur les trottoirs (toujours visibles) et, en vue des transports, le plan des lignes
 * en couleurs par-dessus la ville, avec la ligne en cours de tracé.
 */
export class TransitRenderer {
  /** Arrêts : sous les bâtiments, comme les voitures. */
  readonly container = new Container();
  /** Plan des lignes : par-dessus tout, visible en vue des transports. */
  readonly overlay = new Container();
  private readonly stopSprites = new Container();
  /** Rails du tram, posés sur la chaussée. */
  private readonly rails = new Graphics();
  private readonly vehicleSprites = new Container();
  private vehicles: Vehicle[] = [];
  /** Altitude des tabliers de pont (m), comme pour les voitures. */
  deckAt: ((xm: number, ym: number) => number | undefined) | undefined;
  /** Axes lissés des routes courbes, suivis par les véhicules. */
  curves: RoadCurves | undefined;
  private readonly plan = new Graphics();
  private readonly draftLayer = new Graphics();
  private lines: TransitLine[] = [];
  private draft: TransitDraft | undefined;
  private highlighted = 0;

  constructor(
    private readonly textures: TransitTextures,
    private readonly roads: Uint8Array,
    private readonly size: number,
    private readonly heights: Heightmap,
  ) {
    this.stopSprites.sortableChildren = true;
    this.vehicleSprites.sortableChildren = true;
    this.container.addChild(this.rails, this.stopSprites, this.vehicleSprites);
    this.overlay.addChild(this.plan, this.draftLayer);
    this.overlay.visible = false;
  }

  get shown(): boolean {
    return this.overlay.visible;
  }

  setVisible(on: boolean): void {
    this.overlay.visible = on;
  }

  setLines(lines: readonly TransitLine[]): void {
    this.lines = [...lines];
    this.rebuildStops();
    this.drawRails();
    this.rebuildVehicles();
    this.drawPlan();
  }

  /** Les routes ont changé : les arrêts se recalent sur le bon trottoir. */
  roadsChanged(): void {
    this.rebuildStops();
    this.drawRails();
  }

  /** Rails du tram : deux fils sombres au milieu de la chaussée. */
  private drawRails(): void {
    const g = this.rails;
    g.clear();
    const done = new Set<string>();
    for (const line of this.lines) {
      if (line.mode !== TransitMode.Tram || line.path.length < 2) continue;
      for (let k = 0; k + 1 < line.path.length; k++) {
        const a = line.path[k] ?? 0;
        const b = line.path[k + 1] ?? 0;
        const key = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (done.has(key)) continue;
        done.add(key);
        const ax = (a % this.size) + 0.5;
        const ay = Math.floor(a / this.size) + 0.5;
        const dx = (b % this.size) + 0.5 - ax;
        const dy = Math.floor(b / this.size) + 0.5 - ay;
        for (const side of [-0.06, 0.06]) {
          if (this.curves) {
            // Les rails suivent l'axe lissé des routes courbes.
            for (let s = 0; s < 8; s++) {
              const c0 = this.curves.travel(a, b, s / 8, side);
              const c1 = this.curves.travel(a, b, (s + 1) / 8, side);
              const p = groundToWorld(c0.x, c0.y);
              const q = groundToWorld(c1.x, c1.y);
              g.moveTo(p.x, p.y).lineTo(q.x, q.y);
            }
            continue;
          }
          const p = groundToWorld(ax - dy * side, ay + dx * side);
          const q = groundToWorld(ax + dx - dy * side, ay + dy + dx * side);
          g.moveTo(p.x, p.y).lineTo(q.x, q.y);
        }
      }
    }
    g.stroke({ width: 2, color: 0xa8a49a });
  }

  /** Bus et rames répartis le long de chaque ligne (le métro roule sous terre). */
  private rebuildVehicles(): void {
    const keep = new Map<number, Vehicle[]>();
    for (const v of this.vehicles) {
      const list = keep.get(v.line) ?? [];
      list.push(v);
      keep.set(v.line, list);
    }
    const next: Vehicle[] = [];
    for (const line of this.lines) {
      const old = keep.get(line.id) ?? [];
      keep.delete(line.id);
      const n = line.path.length;
      const want =
        line.mode === TransitMode.Metro || line.broken || n < 2
          ? 0
          : Math.max(1, Math.min(MAX_PER_LINE, Math.round(n / TILES_PER_VEHICLE)));
      const stopsAt = new Set<number>();
      let s = 0;
      line.path.forEach((tile, i) => {
        if (tile === line.stops[s]) {
          stopsAt.add(i);
          s++;
        }
      });
      for (let k = 0; k < want; k++) {
        const v = old[k];
        const sprite = v?.sprite ?? new Sprite();
        if (!v) {
          sprite.anchor.set(VEH_OX / VEH_W, VEH_OY / VEH_H);
          this.vehicleSprites.addChild(sprite);
        }
        // Les véhicules partent répartis sur la ligne, la moitié dans chaque sens.
        const same = v && v.path.length === n && v.path.every((t, i) => t === line.path[i]);
        const t = same ? v.t : ((k + 0.5) / want) * (n - 1);
        const dir: 1 | -1 = same ? v.dir : k % 2 ? -1 : 1;
        const vehicle: Vehicle = {
          sprite,
          line: line.id,
          mode: line.mode,
          path: line.path,
          stopsAt,
          t,
          dir,
          wait: same ? v.wait : 0,
          next: 0,
        };
        vehicle.next = this.nextStop(vehicle);
        next.push(vehicle);
      }
      for (const v of old.slice(want)) v.sprite.destroy();
    }
    for (const list of keep.values()) for (const v of list) v.sprite.destroy();
    this.vehicles = next;
  }

  private nextStop(v: Vehicle): number {
    const n = v.path.length;
    if (v.dir > 0) {
      for (let i = Math.floor(v.t) + 1; i < n; i++) if (v.stopsAt.has(i)) return i;
      return n - 1;
    }
    for (let i = Math.ceil(v.t) - 1; i >= 0; i--) if (v.stopsAt.has(i)) return i;
    return 0;
  }

  /** Avance les véhicules de `dt` secondes et les place à l'écran. */
  update(dt: number, level: number, trafficLevels: Uint8Array): void {
    this.vehicleSprites.visible = level >= MIN_LEVEL;
    if (!this.vehicleSprites.visible || this.vehicles.length === 0) return;
    const dtc = Math.min(dt, 0.1);
    for (const v of this.vehicles) {
      const n = v.path.length;
      if (v.wait > 0) {
        v.wait -= dtc;
      } else {
        let speed = v.mode === TransitMode.Tram ? TRAM_SPEED : BUS_SPEED;
        if (v.mode === TransitMode.Bus) {
          // Le bus subit les bouchons comme les voitures.
          const here = v.path[Math.round(v.t)] ?? 0;
          const jam = trafficLevels[here] ?? 0;
          speed *= jam < 128 ? 1 : jam < 192 ? 0.45 : 0.2;
        }
        v.t += v.dir * speed * dtc;
        if ((v.dir > 0 && v.t >= v.next) || (v.dir < 0 && v.t <= v.next)) {
          v.t = v.next;
          v.wait = DWELL_S;
          if (v.next === n - 1 || v.next === 0) v.dir = v.next === 0 ? 1 : -1;
          v.next = this.nextStop(v);
        }
      }
      this.place(v);
    }
    this.vehicleSprites.sortChildren();
  }

  private place(v: Vehicle): void {
    const n = v.path.length;
    const t = Math.max(0, Math.min(n - 1, v.t));
    // Segment parcouru, dans le sens de la marche.
    const k = Math.min(n - 2, Math.floor(t));
    let f = t - k;
    let a = v.path[k] ?? 0;
    let b = v.path[k + 1] ?? 0;
    if (v.dir < 0) {
      [a, b] = [b, a];
      f = 1 - f;
    }
    const ax = a % this.size;
    const ay = (a - ax) / this.size;
    const dx = (b % this.size) - ax;
    const dy = Math.floor(b / this.size) - ay;
    // Le bus roule à droite comme les voitures ; le tram reste au milieu sur ses rails.
    const lane = v.mode === TransitMode.Bus ? (roadSpec(this.roads[a] ?? 0)?.lane ?? 0.13) : 0;
    let x = ax + 0.5 + dx * f - dy * lane;
    let y = ay + 0.5 + dy * f + dx * lane;
    let dir = dx > 0 ? 0 : dx < 0 ? 1 : dy > 0 ? 2 : 3;
    if (this.curves && a !== b) {
      const c = this.curves.travel(a, b, f, lane);
      x = c.x;
      y = c.y;
      dir = Math.abs(c.dx) >= Math.abs(c.dy) ? (c.dx > 0 ? 0 : 1) : c.dy > 0 ? 2 : 3;
    }
    const xm = x * TILE_M;
    const ym = y * TILE_M;
    const z = this.deckAt?.(xm, ym) ?? Math.max(0, this.heights.heightAt(xm, ym));
    const p = tileToWorld(x, y, z);
    v.sprite.position.set(Math.round(p.x), Math.round(p.y));
    const tex = this.textures.vehicles[v.mode === TransitMode.Tram ? 1 : 0]?.[dir];
    if (tex && v.sprite.texture !== tex) v.sprite.texture = tex;
    v.sprite.zIndex = x + y;
  }

  highlight(id: number): void {
    if (id === this.highlighted) return;
    this.highlighted = id;
    this.drawPlan();
  }

  setDraft(draft: TransitDraft | undefined): void {
    this.draft = draft;
    this.drawDraft();
  }

  /** Arrêts sur le trottoir, du côté +x ou +y de la chaussée selon le sens de la rue. */
  private rebuildStops(): void {
    for (const c of this.stopSprites.removeChildren()) c.destroy();
    const seen = new Map<number, number>();
    for (const line of this.lines) {
      for (const tile of line.stops) {
        const key = tile * 4 + line.mode;
        if (seen.has(key)) continue;
        // Plusieurs modes sur une même case : on les décale le long du trottoir.
        const rank = [0, 1, 2].filter((m) => seen.has(tile * 4 + m)).length;
        seen.set(key, rank);
        const x = tile % this.size;
        const y = Math.floor(tile / this.size);
        const alongX = this.runsAlongX(x, y);
        const slide = 0.5 + (rank - 0.5) * 0.35;
        const px = alongX ? x + slide : x + 0.9;
        const py = alongX ? y + 0.9 : y + slide;
        const p = groundToWorld(px, py);
        const s = new Sprite(this.textures.stops[line.mode]);
        s.x = Math.round(p.x - STOP_OX);
        s.y = Math.round(p.y - STOP_OY);
        s.zIndex = px + py;
        this.stopSprites.addChild(s);
      }
    }
  }

  private runsAlongX(x: number, y: number): boolean {
    const n = this.size;
    const r = (xx: number, yy: number) =>
      xx >= 0 && yy >= 0 && xx < n && yy < n ? (this.roads[yy * n + xx] ?? 0) : 0;
    const ex = (r(x - 1, y) ? 1 : 0) + (r(x + 1, y) ? 1 : 0);
    const ey = (r(x, y - 1) ? 1 : 0) + (r(x, y + 1) ? 1 : 0);
    return ex >= ey;
  }

  private centre(tile: number): { x: number; y: number } {
    return groundToWorld((tile % this.size) + 0.5, Math.floor(tile / this.size) + 0.5);
  }

  private drawPlan(): void {
    const g = this.plan;
    g.clear();
    // Lignes côte à côte quand elles partagent une rue : décalage selon leur rang.
    const count = this.lines.length;
    this.lines.forEach((line, k) => {
      if (line.path.length < 2) return;
      const color = line.broken ? 0x8a8a8a : lineColor(line.id);
      const off = (k - (count - 1) / 2) * 5;
      const width = this.highlighted === line.id ? 9 : line.mode === TransitMode.Metro ? 7 : 5;
      const pts = line.path.map((t) => this.centre(t));
      const trace = () => pts.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p.x + off, p.y));
      trace();
      g.stroke({ width: width + 4, color: 0x1c1a1e, alpha: 0.85, join: 'round', cap: 'round' });
      trace();
      g.stroke({ width, color, join: 'round', cap: 'round' });
      for (const s of line.stops) {
        const p = this.centre(s);
        g.circle(p.x + off, p.y, 7)
          .fill(0xffffff)
          .stroke({ width: 3, color });
      }
    });
  }

  private drawDraft(): void {
    const g = this.draftLayer;
    g.clear();
    const d = this.draft;
    if (!d || d.stops.length === 0) return;
    const color = d.ok ? 0xffffff : 0xe5484d;
    if (d.path.length >= 2) {
      d.path.forEach((t, i) => {
        const p = this.centre(t);
        if (i) g.lineTo(p.x, p.y);
        else g.moveTo(p.x, p.y);
      });
      g.stroke({ width: 6, color, alpha: 0.9, join: 'round', cap: 'round' });
    }
    for (const s of d.stops) {
      const p = groundToWorld(s.x + 0.5, s.y + 0.5);
      g.circle(p.x, p.y, 9).fill(0x1c1a1e).stroke({ width: 3, color });
    }
  }
}
