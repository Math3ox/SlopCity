import { RoadType } from '../shared/traffic';
import { describe, expect, it } from 'vitest';
import { Net, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { CAPACITY, cityStats, computeDemand, hasRoadAccess } from './growth';
import { Simulation } from './simulation';

const N = 24;

/** Petite ville prête à pousser : centrale, route, zone R reliée. Eau en option. */
function town(water: boolean): Simulation {
  const sim = new Simulation(3, N);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  sim.funds = 1_000_000;
  sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
  sim.buildRoad({ x: 0, y: 4 }, { x: 20, y: 4 });
  sim.zone({ x: 3, y: 5 }, { x: 12, y: 7 }, Zone.Residential);
  sim.layNet(Net.PowerLine, { x: 3, y: 1 }, { x: 3, y: 3 });
  sim.layNet(Net.PowerLine, { x: 3, y: 3 }, { x: 3, y: 3 });
  // La ligne rejoint la zone par la route : on passe la ligne au-dessus de la route.
  sim.layNet(Net.PowerLine, { x: 3, y: 4 }, { x: 3, y: 4 });
  if (water) {
    sim.terrain[tileIndex(23, 0, N)] = Terrain.Water;
    sim.placeStructure(Structure.WaterPump, { x: 21, y: 0 });
    sim.layNet(Net.WaterPipe, { x: 20, y: 1 }, { x: 12, y: 1 });
    sim.layNet(Net.WaterPipe, { x: 12, y: 1 }, { x: 12, y: 5 });
  }
  return sim;
}

const maxLevel = (sim: Simulation) => Math.max(...sim.buildings);

describe('croissance', () => {
  it('une ville vide demande du résidentiel', () => {
    const d = computeDemand({ population: 0, commercialJobs: 0, industrialJobs: 0 });
    expect(d.r).toBeGreaterThan(0.4);
    expect(d.i).toBeGreaterThan(0);
  });

  it('trop d’habitants sans emplois fait baisser la demande résidentielle', () => {
    const d = computeDemand({ population: 2000, commercialJobs: 0, industrialJobs: 0 });
    expect(d.r).toBeLessThan(-0.9);
    expect(d.c).toBeGreaterThan(0.9);
  });

  it('compte habitants et emplois selon le niveau', () => {
    const zones = new Uint8Array([Zone.Residential, Zone.Commercial, Zone.Industrial]);
    const buildings = new Uint8Array([2, 1, 3]);
    expect(cityStats(zones, buildings)).toEqual({
      population: CAPACITY[Zone.Residential]?.[2],
      commercialJobs: CAPACITY[Zone.Commercial]?.[1],
      industrialJobs: CAPACITY[Zone.Industrial]?.[3],
    });
  });

  it('détecte une route à portée', () => {
    const roads = new Uint8Array(N * N);
    roads[tileIndex(5, 5, N)] = 1;
    expect(hasRoadAccess(roads, 8, 8, N)).toBe(true);
    expect(hasRoadAccess(roads, 9, 5, N)).toBe(false);
  });

  it('ne compte pas l’autoroute ni les bretelles comme desserte', () => {
    const roads = new Uint8Array(N * N);
    roads[tileIndex(5, 5, N)] = RoadType.Highway;
    roads[tileIndex(6, 5, N)] = RoadType.Ramp;
    expect(hasRoadAccess(roads, 6, 6, N)).toBe(false);
    roads[tileIndex(7, 5, N)] = RoadType.Avenue;
    expect(hasRoadAccess(roads, 6, 6, N)).toBe(true);
  });

  it('une zone alimentée et desservie pousse, sans eau elle reste petite', () => {
    const sim = town(false);
    for (let t = 0; t < 200; t++) sim.step();
    expect(sim.stats.population).toBeGreaterThan(0);
    expect(maxLevel(sim)).toBe(1);
  });

  it('avec l’eau, les bâtiments grandissent', () => {
    const sim = town(true);
    for (let t = 0; t < 300; t++) sim.step();
    expect(maxLevel(sim)).toBeGreaterThan(1);
  });

  it('sans courant, rien ne pousse', () => {
    const sim = new Simulation(3, N);
    sim.terrain.fill(Terrain.Grass);
    sim.buildRoad({ x: 0, y: 4 }, { x: 20, y: 4 });
    sim.zone({ x: 3, y: 5 }, { x: 12, y: 7 }, Zone.Residential);
    for (let t = 0; t < 200; t++) sim.step();
    expect(maxLevel(sim)).toBe(0);
  });

  it('effacer la zone rase le bâtiment, l’annulation le rend', () => {
    const sim = town(false);
    for (let t = 0; t < 200; t++) sim.step();
    const i = sim.buildings.findIndex((b) => b > 0);
    const x = i % N;
    const y = Math.floor(i / N);
    sim.bulldoze({ x, y }, { x, y });
    expect(sim.buildings[i]).toBe(0);
    sim.undo();
    expect(sim.buildings[i]).toBeGreaterThan(0);
  });
});
