import { Assets, Container, Rectangle, Sprite, Texture } from 'pixi.js';
import atlasUrl from '../assets/voitures.png';
import { type CarPaths, roadSpec } from '../shared/traffic';
import type { Heightmap } from './heightmap';
import { TILE_M, tileToWorld } from './iso';
import type { RoadCurves } from './roadCurves';

/** Planche générée par tools/art/voitures.py : 4 directions (+x, -x, +y, -y) × 6 couleurs. */
const CELL_W = 32;
const CELL_H = 24;
const ORIGIN_X = 16;
const ORIGIN_Y = 14;
const COLORS = 6;

/** Voitures à l'écran au plus : assez pour animer la ville, peu pour une HD 520. */
export const MAX_CARS = 300;
/** Actifs représentés par une voiture affichée (avant le plafond). */
const PEOPLE_PER_CAR = 12;
/** Vitesse d'une voiture dans une rue libre (40 km/h), en cases par seconde réelle. */
const SPEED = 1.6;
/** En dessous de ce palier de zoom, les voitures feraient 3 pixels : on les cache. */
const MIN_LEVEL = 0.5;

export type CarTextures = Texture[][];

/** Charge la planche des voitures : [couleur][direction]. */
export async function loadCarTextures(): Promise<CarTextures> {
  const atlas = await Assets.load<Texture>(atlasUrl);
  atlas.source.style.magFilter = 'nearest';
  atlas.source.style.minFilter = 'nearest';
  return Array.from({ length: COLORS }, (_, c) =>
    [0, 1, 2, 3].map(
      (d) =>
        new Texture({
          source: atlas.source,
          frame: new Rectangle(d * CELL_W, c * CELL_H, CELL_W, CELL_H),
        }),
    ),
  );
}

interface Car {
  sprite: Sprite;
  path: Int32Array;
  /** Position le long de l'itinéraire, en cases depuis le départ. */
  t: number;
  /** Sens du trajet : aller (matin) ou retour (soir). */
  back: boolean;
  color: number;
}

/**
 * Voitures qui roulent sur les itinéraires calculés par la simulation. Leur nombre suit le
 * nombre d'actifs (plafonné), elles ralentissent dans les bouchons et roulent à droite.
 */
export class CarRenderer {
  readonly container = new Container();
  private paths: Int32Array[] = [];
  private weights: number[] = [];
  private totalWeight = 0;
  private target = 0;
  private readonly cars: Car[] = [];
  private seed = 1;
  /** Altitude des tabliers de pont (m), pour que les voitures montent sur le dos d'âne. */
  deckAt: ((xm: number, ym: number) => number | undefined) | undefined;
  /** Axes lissés des routes courbes : les voitures suivent la courbe au lieu des cases. */
  curves: RoadCurves | undefined;

  constructor(
    private readonly textures: CarTextures,
    /** Niveau de trafic par case (0 à 255), pour ralentir dans les bouchons. */
    public levels: Uint8Array,
    /** Type de voie par case : vitesse et voie de droite en dépendent. */
    private readonly roads: Uint8Array,
    private readonly size: number,
    private readonly heights: Heightmap,
  ) {}

  private random(): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) >>> 0;
    return (this.seed >>> 8) / 16777216;
  }

  /** Nouveaux itinéraires après un calcul du trafic. */
  setPaths(p: CarPaths, commuters: number): void {
    this.paths = [];
    this.weights = [];
    let start = 0;
    let j = 0;
    for (let k = 0; k < p.tiles.length; k++) {
      if (p.tiles[k] !== -1) continue;
      if (k - start >= 2) {
        this.paths.push(p.tiles.slice(start, k));
        this.weights.push(p.people[j] ?? 1);
      }
      start = k + 1;
      j++;
    }
    this.totalWeight = this.weights.reduce((a, b) => a + b, 0);
    this.target = this.paths.length ? Math.min(MAX_CARS, Math.ceil(commuters / PEOPLE_PER_CAR)) : 0;
    // Les voitures sur un itinéraire disparu repartent sur un nouveau.
    for (const car of this.cars) this.respawn(car, true);
  }

  private pickPath(): Int32Array | undefined {
    let r = this.random() * this.totalWeight;
    for (let k = 0; k < this.paths.length; k++) {
      r -= this.weights[k] ?? 0;
      if (r <= 0) return this.paths[k];
    }
    return this.paths[this.paths.length - 1];
  }

  private respawn(car: Car, anywhere: boolean): void {
    const path = this.pickPath();
    if (!path) return;
    car.path = path;
    car.back = this.random() < 0.5;
    // Au départ d'une partie, on répartit les voitures tout le long des trajets.
    car.t = anywhere ? this.random() * (path.length - 1) : 0;
  }

  /** Avance les voitures de `dt` secondes et les place à l'écran. */
  update(dt: number, level: number): void {
    this.container.visible = level >= MIN_LEVEL;
    while (this.cars.length < this.target) {
      const color = Math.floor(this.random() * COLORS);
      const sprite = new Sprite(this.textures[color]?.[0]);
      sprite.anchor.set(ORIGIN_X / CELL_W, ORIGIN_Y / CELL_H);
      const car: Car = { sprite, path: new Int32Array(0), t: 0, back: false, color };
      this.respawn(car, true);
      this.cars.push(car);
      this.container.addChild(sprite);
    }
    while (this.cars.length > this.target) this.cars.pop()?.sprite.destroy();
    if (!this.container.visible) return;

    const dtc = Math.min(dt, 0.1);
    for (const car of this.cars) {
      const n = car.path.length;
      if (n < 2) continue;
      const k = Math.min(n - 2, Math.floor(car.t));
      const at = (i: number) => car.path[car.back ? n - 1 - i : i] ?? 0;
      const a = at(k);
      const b = at(k + 1);
      // Dans les bouchons, on roule au pas : vitesse divisée selon la charge.
      const level = this.levels[a] ?? 0;
      const slow = level < 128 ? 1 : level < 192 ? 0.45 : 0.2;
      const spec = roadSpec(this.roads[a] ?? 0);
      const fast = spec ? spec.speedKmh / 40 : 1;
      car.t += SPEED * fast * slow * dtc;
      if (car.t >= n - 1) {
        this.respawn(car, false);
        continue;
      }
      const f = car.t - k;
      const lane = spec?.lane ?? 0.13;
      let x: number;
      let y: number;
      let dir: number;
      if (this.curves) {
        const p = this.curves.travel(a, b, f, lane);
        x = p.x;
        y = p.y;
        dir = Math.abs(p.dx) >= Math.abs(p.dy) ? (p.dx > 0 ? 0 : 1) : p.dy > 0 ? 2 : 3;
      } else {
        const ax = a % this.size;
        const ay = (a - ax) / this.size;
        const dx = (b % this.size) - ax;
        const dy = Math.floor(b / this.size) - ay;
        // Voie de droite : perpendiculaire à droite du sens de marche (y vers le bas).
        x = ax + 0.5 + dx * f - dy * lane;
        y = ay + 0.5 + dy * f + dx * lane;
        dir = dx > 0 ? 0 : dx < 0 ? 1 : dy > 0 ? 2 : 3;
      }
      const xm = x * TILE_M;
      const ym = y * TILE_M;
      const z = this.deckAt?.(xm, ym) ?? Math.max(0, this.heights.heightAt(xm, ym));
      const p = tileToWorld(x, y, z);
      car.sprite.position.set(Math.round(p.x), Math.round(p.y));
      const tex = this.textures[car.color]?.[dir];
      if (tex && car.sprite.texture !== tex) car.sprite.texture = tex;
      car.sprite.zIndex = x + y;
    }
    this.container.sortChildren();
  }

  get count(): number {
    return this.cars.length;
  }
}
