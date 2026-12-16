import { ROAD_SPECS, RoadType } from '../shared/traffic';
import { describe, expect, it } from 'vitest';
import { ROAD_COST } from '../shared/roads';
import { Terrain, tileIndex } from '../shared/world';
import { DEZONE_COST, ZONE_COST, Zone } from '../shared/zones';
import { START_FUNDS, Simulation } from './simulation';
import { FallbackCommutes } from './traffic';

/** Simulation sur une petite carte toute en herbe, pour des tests prévisibles. */
function flatSim(size = 16): Simulation {
  const sim = new Simulation(1, size);
  sim.terrain.fill(Terrain.Grass);
  return sim;
}

describe('Simulation', () => {
  it('commence au tick 0 avec le budget de départ', () => {
    expect(new Simulation().snapshot()).toMatchObject({ tick: 0, funds: START_FUNDS });
  });

  it('avance d’un tick à chaque step', () => {
    const sim = new Simulation();
    sim.step();
    sim.step();
    expect(sim.step().tick).toBe(3);
  });
});

describe('routes', () => {
  it('construit une route et débite le coût', () => {
    const sim = flatSim();
    const r = sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 });
    expect(r.ok).toBe(true);
    expect(r.cost).toBe(5 * ROAD_COST);
    expect(sim.funds).toBe(START_FUNDS - 5 * ROAD_COST);
    expect(sim.roads[tileIndex(4, 0, 16)]).toBe(1);
  });

  it('ne refait pas payer une route déjà construite', () => {
    const sim = flatSim();
    sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 });
    const r = sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 });
    expect(r.cost).toBe(0);
    expect(r.roadChanges).toEqual([]);
  });

  it('refuse si l’argent manque', () => {
    const sim = flatSim();
    sim.funds = 5;
    const r = sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 });
    expect(r.ok).toBe(false);
    expect(sim.roads[0]).toBe(0);
  });

  it('démolit puis annule', () => {
    const sim = flatSim();
    sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 });
    const afterBuild = sim.funds;
    sim.bulldoze({ x: 1, y: 0 }, { x: 2, y: 0 });
    expect(sim.roads[tileIndex(1, 0, 16)]).toBe(0);
    sim.undo();
    expect(sim.roads[tileIndex(1, 0, 16)]).toBe(1);
    expect(sim.funds).toBe(afterBuild);
    sim.undo();
    expect(sim.roads.every((v) => v === 0)).toBe(true);
    expect(sim.funds).toBe(START_FUNDS);
    expect(sim.undo().ok).toBe(false);
  });

  it('abat les arbres sous la route et les replante en annulant', () => {
    const sim = flatSim();
    sim.trees.fill(0);
    sim.trees[tileIndex(2, 0, 16)] = 3;
    const r = sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 });
    expect(r.treeChanges).toEqual([tileIndex(2, 0, 16), 0]);
    expect(sim.trees[tileIndex(2, 0, 16)]).toBe(0);
    sim.undo();
    expect(sim.trees[tileIndex(2, 0, 16)]).toBe(3);
  });

  it('ignore les tuiles hors de la carte', () => {
    const sim = flatSim();
    const r = sim.buildRoad({ x: 14, y: 0 }, { x: 20, y: 0 });
    expect(r.cost).toBe(2 * ROAD_COST);
  });
});

describe('zones', () => {
  it('trace une zone résidentielle et la facture par tuile', () => {
    const sim = flatSim();
    const r = sim.zone({ x: 0, y: 0 }, { x: 2, y: 1 }, Zone.Residential);
    expect(r.ok).toBe(true);
    expect(r.cost).toBe(6 * ZONE_COST[Zone.Residential]);
    expect(sim.zones[tileIndex(2, 1, 16)]).toBe(Zone.Residential);
    expect(r.zoneChanges.length).toBe(12);
  });

  it('ne zone ni sur l’eau ni sur une route', () => {
    const sim = flatSim();
    sim.terrain[tileIndex(1, 0, 16)] = Terrain.Water;
    sim.buildRoad({ x: 0, y: 1 }, { x: 3, y: 1 });
    const r = sim.zone({ x: 0, y: 0 }, { x: 3, y: 1 }, Zone.Commercial);
    expect(r.cost).toBe(3 * ZONE_COST[Zone.Commercial]);
    expect(sim.zones[tileIndex(1, 0, 16)]).toBe(Zone.None);
    expect(sim.zones[tileIndex(0, 1, 16)]).toBe(Zone.None);
  });

  it('une route efface la zone, et l’annulation la rend', () => {
    const sim = flatSim();
    sim.zone({ x: 0, y: 0 }, { x: 3, y: 3 }, Zone.Industrial);
    sim.buildRoad({ x: 0, y: 2 }, { x: 3, y: 2 });
    expect(sim.zones[tileIndex(1, 2, 16)]).toBe(Zone.None);
    sim.undo();
    expect(sim.zones[tileIndex(1, 2, 16)]).toBe(Zone.Industrial);
    expect(sim.roads[tileIndex(1, 2, 16)]).toBe(0);
  });

  it('le bulldozer efface les zones et l’annulation rembourse', () => {
    const sim = flatSim();
    sim.zone({ x: 0, y: 0 }, { x: 1, y: 1 }, Zone.Residential);
    const before = sim.funds;
    const r = sim.bulldoze({ x: 0, y: 0 }, { x: 1, y: 1 });
    expect(r.cost).toBe(4 * DEZONE_COST);
    expect(sim.zones.every((z) => z === Zone.None)).toBe(true);
    sim.undo();
    expect(sim.funds).toBe(before);
    expect(sim.zones[tileIndex(1, 1, 16)]).toBe(Zone.Residential);
  });

  it('retracer la même zone ne coûte rien', () => {
    const sim = flatSim();
    sim.zone({ x: 0, y: 0 }, { x: 1, y: 1 }, Zone.Residential);
    const r = sim.zone({ x: 0, y: 0 }, { x: 1, y: 1 }, Zone.Residential);
    expect(r.cost).toBe(0);
  });
});

describe('types de voies', () => {
  it('transforme une rue en avenue et fait payer l’avenue', () => {
    const sim = flatSim();
    sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 });
    const funds = sim.funds;
    const r = sim.buildRoad({ x: 0, y: 0 }, { x: 4, y: 0 }, RoadType.Avenue);
    expect(r.ok).toBe(true);
    expect(r.cost).toBe(5 * ROAD_SPECS[RoadType.Avenue].cost);
    expect(sim.funds).toBe(funds - r.cost);
    expect(sim.roads[tileIndex(2, 0, 16)]).toBe(RoadType.Avenue);
    expect(sim.undo().roadChanges).toContain(RoadType.Street);
  });
});

describe('trafic', () => {
  it('prend les trajets des foyers de la population', () => {
    const sim = flatSim();
    expect(sim.commuteProvider).toBe(sim.population);
  });

  it('envoie les niveaux de trafic quand un calcul se termine', () => {
    const sim = flatSim();
    // Trajets de repli : pas besoin d'attendre que des foyers emménagent.
    sim.commuteProvider = new FallbackCommutes(sim.zones, sim.buildings);
    sim.buildRoad({ x: 0, y: 5 }, { x: 15, y: 5 });
    sim.zones[tileIndex(1, 4, 16)] = Zone.Residential;
    sim.buildings[tileIndex(1, 4, 16)] = 2;
    sim.zones[tileIndex(14, 6, 16)] = Zone.Industrial;
    sim.buildings[tileIndex(14, 6, 16)] = 2;
    const first = sim.step();
    expect(first.trafficLevels).toBeInstanceOf(Uint8Array);
    expect(first.traffic.commuters).toBeGreaterThan(0);
    expect(first.trafficLevels?.[tileIndex(8, 5, 16)]).toBeGreaterThan(0);
    // Le tick suivant n'a rien de neuf à envoyer.
    expect(sim.step().trafficLevels).toBeUndefined();
  });
});
