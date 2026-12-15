import { describe, expect, it } from 'vitest';
import { ROAD_COST } from '../shared/roads';
import { Terrain, tileIndex } from '../shared/world';
import { START_FUNDS, Simulation } from './simulation';

/** Simulation sur une petite carte toute en herbe, pour des tests prévisibles. */
function flatSim(size = 16): Simulation {
  const sim = new Simulation(1, size);
  sim.terrain.fill(Terrain.Grass);
  return sim;
}

describe('Simulation', () => {
  it('commence au tick 0 avec le budget de départ', () => {
    expect(new Simulation().snapshot()).toEqual({ tick: 0, funds: START_FUNDS });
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
