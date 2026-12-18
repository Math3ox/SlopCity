import { describe, expect, it } from 'vitest';
import { Dir, roadMask, roadPathCost } from './roads';
import { BRIDGE_FACTOR, ROAD_SPECS, RoadType, roadsConnect, servesBuildings } from './traffic';
import { Terrain } from './world';

describe('types de voies', () => {
  it('relie l’autoroute à l’autoroute, aux bretelles et aux avenues, jamais aux rues', () => {
    const { Street, Avenue, Highway, Ramp } = RoadType;
    expect(roadsConnect(Street, Avenue)).toBe(true);
    expect(roadsConnect(Highway, Highway)).toBe(true);
    expect(roadsConnect(Highway, Ramp)).toBe(true);
    expect(roadsConnect(Ramp, Street)).toBe(true);
    expect(roadsConnect(Highway, Street)).toBe(false);
    expect(roadsConnect(Avenue, Highway)).toBe(true);
    expect(roadsConnect(RoadType.Regional, Avenue)).toBe(true);
    expect(roadsConnect(RoadType.Regional, Street)).toBe(false);
    expect(roadsConnect(Street, 0)).toBe(false);
  });

  it('ne dessert les bâtiments que par les rues et les avenues', () => {
    expect(servesBuildings(RoadType.Street)).toBe(true);
    expect(servesBuildings(RoadType.Avenue)).toBe(true);
    expect(servesBuildings(RoadType.Highway)).toBe(false);
    expect(servesBuildings(RoadType.Ramp)).toBe(false);
    expect(servesBuildings(0)).toBe(false);
  });

  it('dessine une autoroute qui passe à côté d’une rue sans s’y raccorder', () => {
    // Ligne : rue, autoroute, autoroute, bretelle, rue.
    const roads = new Uint8Array(25);
    roads.set([1, 3, 3, 4, 1]);
    expect(roadMask(roads, 0, 0, 5)).toBe(0);
    expect(roadMask(roads, 1, 0, 5)).toBe(Dir.E);
    expect(roadMask(roads, 2, 0, 5)).toBe(Dir.E | Dir.W);
    expect(roadMask(roads, 3, 0, 5)).toBe(Dir.E | Dir.W);
  });

  it('fait payer chaque type au bon prix, et le changement de type', () => {
    const terrain = new Uint8Array([Terrain.Grass, Terrain.Water, Terrain.Grass, 0]);
    const roads = new Uint8Array([RoadType.Street, 0, RoadType.Avenue, 0]);
    const path = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
    ];
    const avenue = ROAD_SPECS[RoadType.Avenue].cost;
    // La rue devient avenue (prix plein), le pont coûte BRIDGE_FACTOR fois plus, l'avenue existante est gratuite.
    expect(roadPathCost(path, terrain, roads, 2, RoadType.Avenue)).toBe(
      avenue + avenue * BRIDGE_FACTOR,
    );
  });
});
