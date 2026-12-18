import { Assets, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import atlasUrl from '../assets/secours.png';
import { type CivicBuilding, civicBuildings, civicProblem, civicStats } from '../shared/civic';
import type { CityEvent } from '../shared/life';
import { roadSpec } from '../shared/traffic';
import { STRUCTURES, Structure } from '../shared/utilities';
import type { Heightmap } from './heightmap';
import { TILE_M, tileToWorld } from './iso';
import type { RoadCurves } from './roadCurves';
import { RoutePlanner, accessRoads, covers } from './serviceRoutes';

/** Planche générée par tools/art/secours.py : 4 directions × 2 images, 4 véhicules. */
const CELL_W = 48;
const CELL_H = 36;
const ORIGIN_X = 24;
const ORIGIN_Y = 22;

export const Vehicle = { Fire: 0, Police: 1, Ambulance: 2, Garbage: 3 } as const;
export type Vehicle = (typeof Vehicle)[keyof typeof Vehicle];

/** Véhicules de service à l'écran au plus. */
export const MAX_VEHICLES = 80;
/** Vitesse dans une rue libre, en cases par seconde réelle à la vitesse ×1. */
const SPEED: Record<Vehicle, number> = { 0: 2.6, 1: 2.8, 2: 2.6, 3: 1.3 };
/** En dessous de ce palier de zoom, les véhicules feraient 3 pixels : on les cache. */
const MIN_LEVEL = 0.5;
/** Temps passé sur place, en secondes : arrestation, soins, ramassage. */
const STAY: Record<Vehicle, number> = { 0: 3, 1: 3.5, 2: 4, 3: 1.4 };
/** Les flammes restent visibles jusqu'à l'arrivée du camion, puis encore le temps d'arroser. */
const SPRAY = 2;
/** Au-delà, on n'attend plus le camion : le feu s'éteint à l'écran (embouteillage, détour). */
const HOLD_MAX = 12;
/** Bâtiments de service relus à cet intervalle (en secondes) : ils changent rarement. */
const STATIONS_EVERY = 2;

export type VehicleTextures = Texture[][][];

/** Charge la planche : [véhicule][direction][image (gyrophare allumé, éteint)]. */
export async function loadVehicleTextures(): Promise<VehicleTextures> {
  const atlas = await Assets.load<Texture>(atlasUrl);
  atlas.source.style.magFilter = 'nearest';
  atlas.source.style.minFilter = 'nearest';
  return [0, 1, 2, 3].map((v) =>
    [0, 1, 2, 3].map((d) =>
      [0, 1].map(
        (f) =>
          new Texture({
            source: atlas.source,
            frame: new Rectangle((d * 2 + f) * CELL_W, v * CELL_H, CELL_W, CELL_H),
          }),
      ),
    ),
  );
}

type Phase = 'go' | 'stay' | 'back';

interface Unit {
  kind: Vehicle;
  sprite: Sprite;
  /** Du bâtiment de service vers la destination. */
  path: Int32Array;
  t: number;
  phase: Phase;
  /** Secondes restantes sur place. */
  wait: number;
  /** Tuile visée (bâtiment en feu, lieu du délit…). */
  target: number;
  /** Tuile d'origine du bâtiment de service, pour le compte par caserne. */
  home: number;
  /** Mission d'urgence : gyrophare allumé à l'aller et sur place. */
  urgent: boolean;
  dir: number;
}

/** Ce que les véhicules lisent du reste du jeu ; les grilles sont modifiées sur place. */
export interface ServiceData {
  structures: Uint8Array;
  modules: Uint8Array;
  roads: Uint8Array;
  services: () => Uint8Array;
  stock: Uint8Array;
  /** Niveaux des bâtiments des zones (0 = terrain vide). */
  buildings: Uint8Array;
}

/**
 * Véhicules de service animés, au-dessus des voitures : les pompiers partent de la caserne la
 * plus proche vers chaque incendie (avec une ambulance quand il y a un centre de santé), la
 * police va sur les lieux des arrestations et patrouille, les bennes font leurs tournées
 * depuis les décharges. Purement visuel : la simulation décide seule des feux et des délits.
 */
export class ServiceVehicles {
  readonly container = new Container();
  /** Jets d'eau des lances, dessinés au-dessus des bâtiments qu'ils arrosent. */
  readonly jets = new Graphics();
  private readonly units: Unit[] = [];
  private readonly planner: RoutePlanner;
  private stations: CivicBuilding[] = [];
  private stationAge = Infinity;
  /** Feux vus au dernier instantané. */
  private fires = new Set<number>();
  /** Feux éteints dans la simulation mais gardés à l'écran jusqu'à l'arrivée des pompiers. */
  private readonly held = new Map<number, number>();
  /** Bâtiments brûlés : les flammes n'ont plus à attendre le camion. */
  private readonly gone = new Set<number>();
  private time = 0;
  private seed = 7;
  /** Jours simulés par seconde : les véhicules vont plus vite quand le temps s'accélère. */
  daysPerSecond = 1;
  /** Altitude des tabliers de pont (m). */
  deckAt: ((xm: number, ym: number) => number | undefined) | undefined;
  /** Axes lissés des routes courbes, suivis par les véhicules. */
  curves: RoadCurves | undefined;

  constructor(
    private readonly textures: VehicleTextures,
    private readonly data: ServiceData,
    private readonly size: number,
    private readonly heights: Heightmap,
  ) {
    this.planner = new RoutePlanner(data.roads, size);
    this.container.sortableChildren = false;
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) >>> 0;
    return (this.seed >>> 8) / 16777216;
  }

  /** Bâtiments de service qui fonctionnent (courant, route, décharge pas pleine). */
  private refreshStations(): void {
    const { structures, modules, roads, stock } = this.data;
    const services = this.data.services();
    this.stations = civicBuildings(structures, modules, this.size).filter(
      (b) => !civicProblem(b.type, b.at, services, roads, this.size, stock, modules),
    );
    this.stationAge = 0;
  }

  private originOf(b: CivicBuilding): number {
    return b.at.y * this.size + b.at.x;
  }

  private countFrom(home: number, kind: Vehicle, urgent?: boolean): number {
    let n = 0;
    for (const u of this.units) {
      if (u.home === home && u.kind === kind && (urgent === undefined || u.urgent === urgent)) n++;
    }
    return n;
  }

  /** Véhicules qu'un bâtiment peut envoyer en même temps en intervention. */
  private fleet(b: CivicBuilding): number {
    // Le premier module ajoute des véhicules (grande échelle, patrouilles, ambulances).
    return 2 + (b.modules & 1 ? 2 : 0);
  }

  /** Envoie un véhicule de la caserne (ou du commissariat…) la plus proche vers `target`. */
  private dispatch(kind: Vehicle, type: number, target: number, urgent: boolean): boolean {
    if (this.units.length >= MAX_VEHICLES) return false;
    if (this.stationAge > 0.25) this.refreshStations();
    const candidates = this.stations.filter((b) => b.type === type);
    const route = this.planner.fromNearest(target, candidates, (k) => {
      const b = candidates[k];
      if (!b || !covers(b, target, this.size, 2)) return false;
      return this.countFrom(this.originOf(b), kind, true) < this.fleet(b);
    });
    if (!route) return false;
    const b = candidates[route.from];
    if (!b) return false;
    this.spawn(kind, route.path, target, this.originOf(b), urgent);
    return true;
  }

  private spawn(kind: Vehicle, path: Int32Array, target: number, home: number, urgent: boolean) {
    const p = path.length >= 2 ? path : Int32Array.of(path[0] ?? 0, path[0] ?? 0);
    const sprite = new Sprite(this.textures[kind]?.[0]?.[0]);
    sprite.anchor.set(ORIGIN_X / CELL_W, ORIGIN_Y / CELL_H);
    this.container.addChild(sprite);
    this.units.push({
      kind,
      sprite,
      path: p,
      t: 0,
      phase: 'go',
      wait: 0,
      target,
      home,
      urgent,
      dir: 0,
    });
  }

  /** Nouvel instantané de la simulation : feux en cours et événements du jour. */
  onTick(fires: readonly number[], events: readonly CityEvent[]): void {
    const now = new Set(fires);
    for (const e of events) {
      if (e.kind === 'burned') this.gone.add(e.tile);
    }
    // Feux éteints dans la simulation : on les garde tant que les pompiers sont en route.
    for (const i of this.fires) {
      if (now.has(i) || this.gone.has(i)) continue;
      if (this.units.some((u) => u.kind === Vehicle.Fire && u.target === i && u.phase === 'go')) {
        this.held.set(i, this.time);
      }
    }
    for (const i of now) this.held.delete(i);
    for (const i of now) {
      if (this.fires.has(i)) continue;
      // Nouvel incendie : un camion de pompiers, et une ambulance si un centre de santé couvre.
      this.dispatch(Vehicle.Fire, Structure.FireStation, i, true);
      this.dispatch(Vehicle.Ambulance, Structure.Clinic, i, true);
    }
    this.fires = now;
    this.gone.clear();
    for (const e of events) {
      if (e.kind === 'arrest') this.dispatch(Vehicle.Police, Structure.PoliceStation, e.tile, true);
    }
  }

  /** Feux à dessiner : ceux de la simulation, plus ceux qui attendent encore le camion. */
  visibleFires(simFires: readonly number[]): number[] {
    if (this.held.size === 0) return simFires as number[];
    return [...simFires, ...this.held.keys()];
  }

  /** Une destination au hasard dans le rayon d'un bâtiment : une tuile bâtie desservie. */
  private randomTarget(b: CivicBuilding, preferGarbage?: Uint8Array): number | undefined {
    const { radius } = civicStats(b.type, b.modules);
    const half = STRUCTURES[b.type].size / 2;
    let fallback: number | undefined;
    for (let k = 0; k < 24; k++) {
      const a = this.random() * Math.PI * 2;
      const r = Math.sqrt(this.random()) * radius;
      const x = Math.floor(b.at.x + half + Math.cos(a) * r);
      const y = Math.floor(b.at.y + half + Math.sin(a) * r);
      if (x < 0 || y < 0 || x >= this.size || y >= this.size) continue;
      const i = y * this.size + x;
      if (!this.data.buildings[i]) continue;
      if (accessRoads(this.data.roads, this.size, x, y, 1).length === 0) continue;
      if (!preferGarbage || (preferGarbage[i] ?? 0) > 0) return i;
      fallback ??= i;
    }
    return fallback;
  }

  /** Tournées sans urgence : bennes des décharges et patrouilles de police. */
  private rounds(dt: number, garbage: Uint8Array | undefined): void {
    for (const b of this.stations) {
      let kind: Vehicle;
      let want: number;
      if (b.type === Structure.Landfill) {
        kind = Vehicle.Garbage;
        want = 2 + (b.modules & 1 ? 1 : 0);
      } else if (b.type === Structure.PoliceStation) {
        kind = Vehicle.Police;
        want = b.modules & 1 ? 2 : 1;
      } else continue;
      const home = this.originOf(b);
      if (this.countFrom(home, kind, false) >= want || this.units.length >= MAX_VEHICLES) continue;
      // Départs étalés : pas toute la flotte au même instant.
      if (this.random() > dt * 0.8) continue;
      const target = this.randomTarget(b, kind === Vehicle.Garbage ? garbage : undefined);
      if (target === undefined) continue;
      const from = accessRoads(this.data.roads, this.size, b.at.x, b.at.y, STRUCTURES[b.type].size);
      const path = this.planner.between(from, target);
      if (path) this.spawn(kind, path, target, home, false);
    }
  }

  /** Avance les véhicules de `dt` secondes (0 en pause) et les place à l'écran. */
  update(dt: number, level: number, garbage?: Uint8Array): void {
    this.container.visible = level >= MIN_LEVEL;
    const dtc = Math.min(dt, 0.1);
    this.time += dtc;
    this.stationAge += dtc;
    if (dtc > 0) {
      if (this.stationAge >= STATIONS_EVERY) this.refreshStations();
      this.rounds(dtc, garbage);
      for (const [i, since] of this.held) {
        if (this.time - since > HOLD_MAX) this.held.delete(i);
      }
    }
    // À ×2 et ×3, les secours vont plus vite pour arriver avant la fin des feux.
    const pace = Math.sqrt(Math.max(1, this.daysPerSecond));
    const blink = Math.floor(this.time * 5) % 2;
    for (let k = this.units.length - 1; k >= 0; k--) {
      const u = this.units[k];
      if (!u) continue;
      const n = u.path.length;
      if (u.phase === 'stay') {
        u.wait -= dtc;
        // Les pompiers restent tant que le bâtiment brûle encore dans la simulation.
        const burning = u.kind === Vehicle.Fire && this.fires.has(u.target);
        if (u.wait <= 0 && !burning) {
          u.phase = 'back';
          u.t = 0;
          if (u.kind === Vehicle.Fire) this.held.delete(u.target);
        }
      } else {
        const kk = Math.min(n - 2, Math.floor(u.t));
        const a = this.at(u, kk);
        const spec = roadSpec(this.data.roads[a] ?? 0);
        const fast = spec ? spec.speedKmh / 40 : 1;
        u.t += SPEED[u.kind] * fast * pace * dtc;
        if (u.t >= n - 1) {
          if (u.phase === 'back') {
            u.sprite.destroy();
            this.units.splice(k, 1);
            continue;
          }
          u.t = n - 1;
          u.phase = 'stay';
          u.wait = STAY[u.kind];
          if (u.kind === Vehicle.Fire && this.held.has(u.target)) {
            // Feu déjà éteint par la simulation : on arrose un instant, puis plus de flammes.
            this.held.set(u.target, this.time - HOLD_MAX + SPRAY);
          }
        }
      }
      if (!this.container.visible) continue;
      this.place(u, blink);
    }
    if (this.container.visible) this.container.sortChildren();
    this.drawJets();
  }

  /** Lances à incendie : un arc de gouttes de la grande échelle vers le bâtiment en feu. */
  private drawJets(): void {
    const g = this.jets;
    g.clear();
    if (!this.container.visible) return;
    for (const u of this.units) {
      if (u.kind !== Vehicle.Fire || u.phase !== 'stay') continue;
      if (!this.fires.has(u.target) && !this.held.has(u.target)) continue;
      const tx = (u.target % this.size) + 0.5;
      const ty = Math.floor(u.target / this.size) + 0.5;
      const ground = Math.max(0, this.heights.heightAt(tx * TILE_M, ty * TILE_M));
      const to = tileToWorld(tx, ty, ground + 7);
      const from = { x: u.sprite.x, y: u.sprite.y - 10 };
      const lift = 26;
      const drops = 9;
      for (let d = 0; d < drops; d++) {
        // Les gouttes avancent le long de l'arc ; la fin du jet s'éparpille.
        const f = (d + ((this.time * 3) % 1)) / drops;
        const x = from.x + (to.x - from.x) * f;
        const y = from.y + (to.y - from.y) * f - lift * 4 * f * (1 - f);
        const w = f > 0.8 ? 3 : 2;
        g.rect(Math.round(x), Math.round(y), w, 2).fill(d % 3 === 0 ? 0xeaf6ff : 0x8cc8f0);
      }
    }
  }

  /** Case n° i du trajet dans le sens de marche (aller : depuis le bâtiment de service). */
  private at(u: Unit, i: number): number {
    // Le chemin va du bâtiment de service vers la cible ; au retour on le prend à l'envers.
    return u.path[u.phase === 'back' ? u.path.length - 1 - i : i] ?? 0;
  }

  private place(u: Unit, blink: number): void {
    const n = u.path.length;
    const back = u.phase === 'back';
    const t = Math.min(u.t, n - 1);
    const k = Math.min(n - 2, Math.floor(t));
    const a = this.at(u, k);
    const b = this.at(u, k + 1);
    const f = t - k;
    const ax = a % this.size;
    const ay = (a - ax) / this.size;
    const dx = (b % this.size) - ax;
    const dy = Math.floor(b / this.size) - ay;
    const spec = roadSpec(this.data.roads[a] ?? 0);
    const lane = spec?.lane ?? 0.13;
    let x = ax + 0.5 + dx * f - dy * lane;
    let y = ay + 0.5 + dy * f + dx * lane;
    let hx = dx;
    let hy = dy;
    if (this.curves && a !== b) {
      const c = this.curves.travel(a, b, f, lane);
      x = c.x;
      y = c.y;
      hx = Math.abs(c.dx) >= Math.abs(c.dy) ? Math.sign(c.dx) : 0;
      hy = hx ? 0 : Math.sign(c.dy);
    }
    const xm = x * TILE_M;
    const ym = y * TILE_M;
    const z = this.deckAt?.(xm, ym) ?? Math.max(0, this.heights.heightAt(xm, ym));
    const p = tileToWorld(x, y, z);
    u.sprite.position.set(Math.round(p.x), Math.round(p.y));
    if (hx || hy) u.dir = hx > 0 ? 0 : hx < 0 ? 1 : hy > 0 ? 2 : 3;
    // Gyrophare : urgence à l'aller et sur place ; la benne clignote quand elle ramasse.
    const flashing = (u.urgent && !back) || (u.kind === Vehicle.Garbage && u.phase === 'stay');
    const frame = flashing ? blink : 1;
    const tex = this.textures[u.kind]?.[u.dir]?.[frame];
    if (tex && u.sprite.texture !== tex) u.sprite.texture = tex;
    u.sprite.zIndex = x + y;
  }

  get count(): number {
    return this.units.length;
  }

  /** Nombre de véhicules de chaque sorte (débogage). */
  census(): Record<Vehicle, number> {
    const out: Record<Vehicle, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
    for (const u of this.units) out[u.kind] += 1;
    return out;
  }
}
