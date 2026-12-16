import { describe, expect, it } from 'vitest';
import type { CivicBuilding } from '../shared/civic';
import { RoadType } from '../shared/traffic';
import { Structure } from '../shared/utilities';
import { RoutePlanner, accessRoads, covers } from './serviceRoutes';

const SIZE = 16;

function roadsWith(tiles: [number, number, number?][]): Uint8Array {
  const g = new Uint8Array(SIZE * SIZE);
  for (const [x, y, t] of tiles) g[y * SIZE + x] = t ?? RoadType.Street;
  return g;
}

/** Rue horizontale en y = 5, de x = 0 à 15. */
const street = Array.from({ length: SIZE }, (_, x) => [x, 5] as [number, number]);

describe('itinéraires des véhicules de service', () => {
  it('trouve les routes qui touchent une emprise', () => {
    const roads = roadsWith(street);
    // Caserne 2×2 posée en (2, 3) : sa rangée du bas (y = 4) touche la rue en y = 5.
    expect(accessRoads(roads, SIZE, 2, 3, 2)).toEqual([1, 2, 3, 4].map((x) => 5 * SIZE + x));
  });

  it('part de la caserne la plus proche et suit la rue', () => {
    const roads = roadsWith(street);
    const stations: CivicBuilding[] = [
      { type: Structure.FireStation, at: { x: 1, y: 3 }, modules: 0 },
      { type: Structure.FireStation, at: { x: 12, y: 3 }, modules: 0 },
    ];
    const target = 6 * SIZE + 9; // maison sous la rue, en (9, 6)
    const route = new RoutePlanner(roads, SIZE).fromNearest(target, stations, () => true);
    expect(route?.from).toBe(1);
    const path = Array.from(route?.path ?? []);
    // De la route de la caserne de droite (x = 11) jusqu'à celle de la maison (x = 10).
    expect(path[0]).toBe(5 * SIZE + 11);
    expect(path[path.length - 1]).toBe(5 * SIZE + 10);
  });

  it("ne passe pas de l'autoroute à la rue sans bretelle", () => {
    const tiles: [number, number, number?][] = street.map(([x, y]) => [
      x,
      y,
      x === 7 ? RoadType.Highway : RoadType.Street,
    ]);
    const roads = roadsWith(tiles);
    const stations: CivicBuilding[] = [
      { type: Structure.PoliceStation, at: { x: 1, y: 3 }, modules: 0 },
    ];
    const route = new RoutePlanner(roads, SIZE).fromNearest(6 * SIZE + 12, stations, () => true);
    expect(route).toBeUndefined();
  });

  it('respecte le rayon de couverture', () => {
    const b: CivicBuilding = { type: Structure.FireStation, at: { x: 0, y: 0 }, modules: 0 };
    expect(covers(b, 5 * 64 + 5, 64)).toBe(true);
    expect(covers(b, 40 * 64 + 40, 64)).toBe(false);
  });
});
