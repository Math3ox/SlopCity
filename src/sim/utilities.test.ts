import { RoadType } from '../shared/traffic';
import { describe, expect, it } from 'vitest';
import {
  Net,
  STRUCTURES,
  Service,
  Structure,
  computeServices,
  encodeStructure,
  structureOrigin,
} from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { Simulation } from './simulation';

const N = 16;

function flatSim(): Simulation {
  const sim = new Simulation(1, N);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  return sim;
}

const powered = (sim: Simulation, x: number, y: number) =>
  ((sim.services[tileIndex(x, y, N)] ?? 0) & Service.Power) !== 0;
const watered = (sim: Simulation, x: number, y: number) =>
  ((sim.services[tileIndex(x, y, N)] ?? 0) & Service.Water) !== 0;

describe('électricité', () => {
  it('retrouve le coin d’un bâtiment depuis n’importe quelle tuile', () => {
    const v = encodeStructure(Structure.CoalPlant, 2, 1);
    expect(structureOrigin(v, 7, 4)).toEqual({ x: 5, y: 3 });
  });

  it('la centrale alimente les zones reliées par une ligne', () => {
    const sim = flatSim();
    expect(sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 }).ok).toBe(true);
    sim.zone({ x: 8, y: 0 }, { x: 10, y: 2 }, Zone.Residential);
    expect(powered(sim, 9, 1)).toBe(false);
    const r = sim.layNet(Net.PowerLine, { x: 3, y: 1 }, { x: 7, y: 1 });
    expect(r.ok).toBe(true);
    // Le courant traverse toutes les tuiles zonées contiguës.
    expect(powered(sim, 10, 2)).toBe(true);
    expect(sim.power.demand).toBe(9);
  });

  it('la centrale nucléaire et les éoliennes produisent du courant', () => {
    const sim = flatSim();
    expect(sim.placeStructure(Structure.NuclearPlant, { x: 0, y: 0 }).ok).toBe(true);
    expect(sim.placeStructure(Structure.WindTurbine, { x: 5, y: 5 }).ok).toBe(true);
    expect(sim.power.capacity).toBe(
      STRUCTURES[Structure.NuclearPlant].capacity + STRUCTURES[Structure.WindTurbine].capacity,
    );
    sim.zone({ x: 8, y: 0 }, { x: 10, y: 2 }, Zone.Residential);
    sim.layNet(Net.PowerLine, { x: 3, y: 1 }, { x: 7, y: 1 });
    expect(powered(sim, 10, 2)).toBe(true);
  });

  it('la ligne efface la zone et abat les arbres', () => {
    const sim = flatSim();
    sim.zone({ x: 0, y: 0 }, { x: 3, y: 0 }, Zone.Commercial);
    sim.trees[tileIndex(5, 0, N)] = 2;
    sim.layNet(Net.PowerLine, { x: 0, y: 0 }, { x: 5, y: 0 });
    expect(sim.zones[tileIndex(1, 0, N)]).toBe(Zone.None);
    expect(sim.trees[tileIndex(5, 0, N)]).toBe(0);
  });

  it('sans assez de production, les tuiles éloignées restent dans le noir', () => {
    const zones = new Uint8Array(N * N);
    const nets = new Uint8Array(N * N);
    const structures = new Uint8Array(N * N);
    const cap = STRUCTURES[Structure.CoalPlant].capacity;
    // Une centrale de 3×3 et une très longue bande zonée qui dépasse sa capacité.
    for (let dy = 0; dy < 3; dy++)
      for (let dx = 0; dx < 3; dx++)
        structures[tileIndex(dx, dy, N)] = encodeStructure(Structure.CoalPlant, dx, dy);
    const big = 64;
    const z = new Uint8Array(big * big);
    const s = new Uint8Array(big * big);
    for (let dy = 0; dy < 3; dy++)
      for (let dx = 0; dx < 3; dx++)
        s[tileIndex(dx, dy, big)] = encodeStructure(Structure.CoalPlant, dx, dy);
    for (let i = 0; i < big * big; i++) if (!s[i]) z[i] = Zone.Residential;
    const r = computeServices(new Uint8Array(big * big), z, s, big);
    let lit = 0;
    for (let i = 0; i < big * big; i++) if (z[i] && r.service[i]) lit++;
    expect(lit).toBe(cap);
    expect(r.power.demand).toBeGreaterThan(cap);
    expect(computeServices(nets, zones, structures, N).power.capacity).toBe(cap);
  });

  it('le bulldozer démolit tout le bâtiment et l’annulation le rend', () => {
    const sim = flatSim();
    sim.placeStructure(Structure.CoalPlant, { x: 2, y: 2 });
    sim.bulldoze({ x: 4, y: 4 }, { x: 4, y: 4 });
    expect(sim.structures.every((v) => v === 0)).toBe(true);
    sim.undo();
    expect(sim.structures[tileIndex(2, 2, N)]).not.toBe(0);
    expect(sim.power.capacity).toBe(STRUCTURES[Structure.CoalPlant].capacity);
  });

  it('le courant et l’eau suivent les rues, d’un côté à l’autre', () => {
    const sim = flatSim();
    sim.terrain[tileIndex(0, 15, N)] = Terrain.Water;
    sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
    sim.placeStructure(Structure.WaterPump, { x: 1, y: 14 });
    // Une rue longe la centrale et la pompe, puis passe entre deux zones.
    sim.buildRoad({ x: 3, y: 0 }, { x: 3, y: 15 });
    sim.buildRoad({ x: 3, y: 8 }, { x: 15, y: 8 });
    sim.zone({ x: 10, y: 6 }, { x: 12, y: 7 }, Zone.Residential);
    sim.zone({ x: 10, y: 9 }, { x: 12, y: 10 }, Zone.Commercial);
    for (const [x, y] of [
      [11, 6],
      [11, 10],
    ] as const) {
      expect(powered(sim, x, y)).toBe(true);
      expect(watered(sim, x, y)).toBe(true);
    }
  });

  it('une autoroute ne transporte pas le courant', () => {
    const sim = flatSim();
    sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
    sim.buildRoad({ x: 3, y: 0 }, { x: 3, y: 8 }, RoadType.Highway);
    sim.zone({ x: 4, y: 7 }, { x: 5, y: 8 }, Zone.Residential);
    expect(powered(sim, 4, 8)).toBe(false);
  });

  it('refuse un bâtiment sur une route', () => {
    const sim = flatSim();
    sim.buildRoad({ x: 0, y: 1 }, { x: 5, y: 1 });
    const r = sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
    expect(r.ok).toBe(false);
  });
});

describe('eau', () => {
  it('la pompe doit toucher l’eau', () => {
    const sim = flatSim();
    expect(sim.placeStructure(Structure.WaterPump, { x: 5, y: 5 }).ok).toBe(false);
    sim.terrain[tileIndex(4, 5, N)] = Terrain.Water;
    expect(sim.placeStructure(Structure.WaterPump, { x: 5, y: 5 }).ok).toBe(true);
  });

  it('l’eau passe par les tuyaux, pas par les lignes électriques', () => {
    const sim = flatSim();
    sim.terrain[tileIndex(0, 0, N)] = Terrain.Water;
    sim.placeStructure(Structure.WaterPump, { x: 1, y: 0 });
    sim.zone({ x: 10, y: 0 }, { x: 11, y: 1 }, Zone.Industrial);
    sim.layNet(Net.PowerLine, { x: 3, y: 0 }, { x: 9, y: 0 });
    expect(watered(sim, 10, 0)).toBe(false);
    sim.layNet(Net.WaterPipe, { x: 3, y: 1 }, { x: 9, y: 1 });
    expect(watered(sim, 11, 1)).toBe(true);
    expect(powered(sim, 11, 1)).toBe(false);
  });

  it('les tuyaux passent sous l’eau mais pas les lignes', () => {
    const sim = flatSim();
    sim.terrain[tileIndex(3, 3, N)] = Terrain.Water;
    expect(sim.layNet(Net.PowerLine, { x: 3, y: 3 }, { x: 3, y: 3 }).cost).toBe(0);
    expect(sim.layNet(Net.WaterPipe, { x: 3, y: 3 }, { x: 3, y: 3 }).cost).toBeGreaterThan(0);
  });
});
