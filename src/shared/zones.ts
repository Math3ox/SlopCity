import type { Tile } from './roads';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';

/** Types de zone qu'on peut tracer sur une tuile. */
export const Zone = {
  None: 0,
  Residential: 1,
  Commercial: 2,
  Industrial: 3,
} as const;
export type Zone = (typeof Zone)[keyof typeof Zone];

/** Coût du zonage par tuile, en §. */
export const ZONE_COST: Record<Zone, number> = {
  [Zone.None]: 0,
  [Zone.Residential]: 5,
  [Zone.Commercial]: 8,
  [Zone.Industrial]: 6,
};

/** Coût pour effacer une zone au bulldozer, par tuile. */
export const DEZONE_COST = 1;

export const ZONE_NAMES: Record<Zone, string> = {
  [Zone.None]: 'aucune',
  [Zone.Residential]: 'résidentielle',
  [Zone.Commercial]: 'commerciale',
  [Zone.Industrial]: 'industrielle',
};

/** Une tuile peut-elle recevoir une zone ? Pas sur l'eau ni sur une route. */
export function canZone(
  x: number,
  y: number,
  terrain: Uint8Array,
  roads: Uint8Array,
  size = MAP_SIZE,
): boolean {
  if (!inBounds(x, y, size)) return false;
  const i = tileIndex(x, y, size);
  return terrain[i] !== Terrain.Water && !roads[i];
}

/** Tuiles du rectangle qui changeront vraiment si on y trace `zone`. */
export function zoneTargets(
  area: readonly Tile[],
  zone: Zone,
  terrain: Uint8Array,
  roads: Uint8Array,
  zones: Uint8Array,
  size = MAP_SIZE,
): Tile[] {
  return area.filter(
    ({ x, y }) => canZone(x, y, terrain, roads, size) && zones[tileIndex(x, y, size)] !== zone,
  );
}

/** Coût du zonage d'un rectangle (les tuiles déjà dans cette zone sont gratuites). */
export function zoneCost(
  area: readonly Tile[],
  zone: Zone,
  terrain: Uint8Array,
  roads: Uint8Array,
  zones: Uint8Array,
  size = MAP_SIZE,
): number {
  return zoneTargets(area, zone, terrain, roads, zones, size).length * ZONE_COST[zone];
}
