import { servesBuildings } from '../shared/traffic';
import { Service } from '../shared/utilities';
import { inBounds, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';

/** Niveau de densité maximal d'un bâtiment (1 petit, 2 moyen, 3 grand). */
export const MAX_LEVEL = 3;

/** Habitants (zone R) ou emplois (zones C et I) selon le niveau du bâtiment. */
export const CAPACITY: Record<number, readonly number[]> = {
  [Zone.Residential]: [0, 8, 30, 120],
  [Zone.Commercial]: [0, 6, 20, 80],
  [Zone.Industrial]: [0, 10, 30, 90],
};

/** Distance maximale (en tuiles) entre un bâtiment et une route. */
export const ROAD_REACH = 3;

export interface CityStats {
  population: number;
  commercialJobs: number;
  industrialJobs: number;
}

/** Demande de chaque type de zone, entre -1 (trop de bâtiments) et 1 (forte demande). */
export interface Demand {
  r: number;
  c: number;
  i: number;
}

export function cityStats(zones: Uint8Array, buildings: Uint8Array): CityStats {
  const s = { population: 0, commercialJobs: 0, industrialJobs: 0 };
  for (let k = 0; k < zones.length; k++) {
    const level = buildings[k] ?? 0;
    if (!level) continue;
    const zone = zones[k] ?? 0;
    const n = CAPACITY[zone]?.[level] ?? 0;
    if (zone === Zone.Residential) s.population += n;
    else if (zone === Zone.Commercial) s.commercialJobs += n;
    else if (zone === Zone.Industrial) s.industrialJobs += n;
  }
  return s;
}

/**
 * Demande RCI, modèle simple : les habitants veulent des emplois et des commerces,
 * les emplois attirent des habitants. Une ville vide demande surtout du résidentiel
 * et un peu d'industrie pour démarrer.
 */
export function computeDemand(s: CityStats): Demand {
  const workers = s.population * 0.5;
  const jobs = s.commercialJobs + s.industrialJobs;
  const r = jobs - workers + 60;
  const c = s.population * 0.18 - s.commercialJobs + 10;
  const i = s.population * 0.3 - s.industrialJobs + 30;
  const squash = (v: number) => Math.tanh(v / 80);
  return { r: squash(r), c: squash(c), i: squash(i) };
}

export function demandFor(zone: number, d: Demand): number {
  if (zone === Zone.Residential) return d.r;
  if (zone === Zone.Commercial) return d.c;
  if (zone === Zone.Industrial) return d.i;
  return 0;
}

/** Une route se trouve-t-elle à moins de ROAD_REACH tuiles (carré autour de la tuile) ? */
export function hasRoadAccess(roads: Uint8Array, x: number, y: number, size: number): boolean {
  for (let dy = -ROAD_REACH; dy <= ROAD_REACH; dy++) {
    for (let dx = -ROAD_REACH; dx <= ROAD_REACH; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      // Une autoroute ou une bretelle ne dessert pas les bâtiments.
      if (inBounds(nx, ny, size) && servesBuildings(roads[tileIndex(nx, ny, size)] ?? 0)) {
        return true;
      }
    }
  }
  return false;
}

export interface GrowthInput {
  size: number;
  zones: Uint8Array;
  roads: Uint8Array;
  services: Uint8Array;
  buildings: Uint8Array;
  trees: Uint8Array;
}

export interface GrowthResult {
  /** Bâtiments modifiés : [index, niveau…]. */
  buildingChanges: number[];
  /** Arbres abattus pour construire : [index, 0…]. */
  treeChanges: number[];
}

/**
 * Fait évoluer un échantillon de tuiles zonées. Une tuile grandit si elle a du courant,
 * une route proche et de la demande ; le niveau 2 et plus demande aussi de l'eau.
 * Sans courant, sans route ou avec une demande très négative, elle peut décliner.
 */
export function growthStep(
  w: GrowthInput,
  demand: Demand,
  rng: () => number,
  samples: number,
): GrowthResult {
  const out: GrowthResult = { buildingChanges: [], treeChanges: [] };
  const n = w.size * w.size;
  for (let s = 0; s < samples; s++) {
    const i = Math.floor(rng() * n);
    const zone = w.zones[i] ?? 0;
    if (!zone) continue;
    const level = w.buildings[i] ?? 0;
    const svc = w.services[i] ?? 0;
    const powered = (svc & Service.Power) !== 0;
    const watered = (svc & Service.Water) !== 0;
    const x = i % w.size;
    const y = Math.floor(i / w.size);
    const road = hasRoadAccess(w.roads, x, y, w.size);
    const d = demandFor(zone, demand);
    let next = level;
    if (!powered || !road || d < -0.3) {
      // Déclin : lent, pour ne pas vider la ville au moindre souci.
      if (level > 0 && rng() < 0.25) next = level - 1;
    } else if (d > 0 && level < MAX_LEVEL && (level === 0 || watered)) {
      if (rng() < d * 0.6) next = level + 1;
    }
    if (next === level) continue;
    w.buildings[i] = next;
    out.buildingChanges.push(i, next);
    if (next > 0 && w.trees[i]) {
      w.trees[i] = 0;
      out.treeChanges.push(i, 0);
    }
  }
  return out;
}
