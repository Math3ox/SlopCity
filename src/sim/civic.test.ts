import { describe, expect, it } from 'vitest';
import {
  BASE_LAND_VALUE,
  CIVIC,
  Civic,
  DENSE_LAND_VALUE,
  civicStats,
  computeLandValue,
} from '../shared/civic';
import { decodeSave, encodeSave } from '../shared/save';
import { Net, STRUCTURES, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { growthStep } from './growth';
import { Simulation } from './simulation';

const N = 40;

/** Carte plate avec une centrale reliée à une route par une ligne. */
function base(): Simulation {
  const sim = new Simulation(5, N);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  sim.funds = 1_000_000;
  sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
  sim.buildRoad({ x: 0, y: 10 }, { x: 39, y: 10 });
  sim.layNet(Net.PowerLine, { x: 1, y: 3 }, { x: 1, y: 9 });
  return sim;
}

/** Ajoute un commissariat au bord de la route, alimenté par une ligne. */
function withPolice(sim: Simulation): Simulation {
  sim.placeStructure(Structure.PoliceStation, { x: 20, y: 8 });
  sim.layNet(Net.PowerLine, { x: 2, y: 9 }, { x: 19, y: 9 });
  return sim;
}

const cov = (sim: Simulation, service: Civic, x: number, y: number) =>
  sim.coverage[service * N * N + tileIndex(x, y, N)] ?? 0;

describe('services publics', () => {
  it('un commissariat alimenté et desservi couvre un disque autour de lui', () => {
    const sim = withPolice(base());
    expect(cov(sim, Civic.Police, 21, 9)).toBe(CIVIC[Structure.PoliceStation].strength);
    expect(cov(sim, Civic.Police, 26, 9)).toBeGreaterThan(0);
    expect(cov(sim, Civic.Police, 21, 30)).toBe(0);
    // Les autres services restent à zéro.
    expect(cov(sim, Civic.Fire, 21, 9)).toBe(0);
  });

  it('sans courant ou sans route, le bâtiment ne couvre rien', () => {
    const sim = base();
    // On coupe la ligne : la route n'est plus reliée à la centrale.
    sim.bulldoze({ x: 1, y: 9 }, { x: 1, y: 9 });
    sim.placeStructure(Structure.FireStation, { x: 20, y: 8 });
    expect(cov(sim, Civic.Fire, 21, 9)).toBe(0);
    // Le courant suit la rue jusqu'à la caserne dès que la ligne est rétablie.
    sim.layNet(Net.PowerLine, { x: 1, y: 9 }, { x: 1, y: 9 });
    expect(cov(sim, Civic.Fire, 21, 9)).toBeGreaterThan(0);
    // Loin de toute route, même avec du courant : rien.
    sim.placeStructure(Structure.Clinic, { x: 20, y: 20 });
    sim.layNet(Net.PowerLine, { x: 21, y: 11 }, { x: 21, y: 19 });
    expect(cov(sim, Civic.Health, 21, 21)).toBe(0);
  });

  it('un module augmente le rayon, coûte et s’annule', () => {
    const sim = withPolice(base());
    expect(cov(sim, Civic.Police, 21, 22)).toBe(0);
    const funds = sim.funds;
    const r = sim.addModule({ x: 21, y: 9 }, 0);
    expect(r.ok).toBe(true);
    expect(sim.funds).toBe(funds - (CIVIC[Structure.PoliceStation].modules[0]?.cost ?? 0));
    expect(sim.modules[tileIndex(20, 8, N)]).toBe(1);
    expect(cov(sim, Civic.Police, 21, 22)).toBeGreaterThan(0);
    expect(sim.addModule({ x: 20, y: 8 }, 0).ok).toBe(false);
    sim.undo();
    expect(sim.modules[tileIndex(20, 8, N)]).toBe(0);
    expect(cov(sim, Civic.Police, 21, 22)).toBe(0);
    expect(sim.funds).toBe(funds);
  });

  it('refuse un module hors d’un bâtiment de service', () => {
    const sim = base();
    expect(sim.addModule({ x: 0, y: 0 }, 0).ok).toBe(false);
    expect(sim.addModule({ x: 30, y: 30 }, 0).ok).toBe(false);
  });

  it('additionne rayon, force et entretien des modules', () => {
    const s = civicStats(Structure.School, 0b11);
    const spec = CIVIC[Structure.School];
    expect(s.radius).toBe(spec.radius + 5);
    expect(s.strength).toBe(Math.min(100, spec.strength + 35));
    expect(s.upkeep).toBe(STRUCTURES[Structure.School].upkeep + 40 + 60);
  });

  it('l’entretien apparaît dans le budget', () => {
    const sim = withPolice(base());
    sim.addModule({ x: 20, y: 8 }, 1);
    const line = sim.budget
      .report(sim)
      .expenses.find((l) => l.id === `service-${Structure.PoliceStation}`);
    expect(line?.amount).toBe(STRUCTURES[Structure.PoliceStation].upkeep + 50);
  });

  it('démolir le bâtiment retire ses modules', () => {
    const sim = withPolice(base());
    sim.addModule({ x: 20, y: 8 }, 0);
    sim.bulldoze({ x: 21, y: 9 }, { x: 21, y: 9 });
    expect(sim.structures[tileIndex(20, 8, N)]).toBe(0);
    expect(sim.modules[tileIndex(20, 8, N)]).toBe(0);
    expect(cov(sim, Civic.Police, 21, 9)).toBe(0);
    sim.undo();
    expect(sim.modules[tileIndex(20, 8, N)]).toBe(1);
  });

  it('la valeur du terrain monte avec les services', () => {
    const n = 4;
    const coverage = new Uint8Array(4 * n);
    coverage[Civic.Police * n + 1] = 100;
    for (let s = 0; s < 4; s++) coverage[s * n + 2] = 100;
    const v = computeLandValue(coverage, 2);
    expect(v[0]).toBe(BASE_LAND_VALUE);
    expect(v[1]).toBe(BASE_LAND_VALUE + 20);
    expect(v[2]).toBe(100);
  });

  it('les modules et la couverture survivent à la sauvegarde', async () => {
    const sim = withPolice(base());
    sim.addModule({ x: 20, y: 8 }, 0);
    const back = Simulation.fromSave(await decodeSave(await encodeSave(sim.toSave())));
    expect(back.modules[tileIndex(20, 8, N)]).toBe(1);
    expect(back.coverage).toEqual(sim.coverage);
  });
});

describe('effet sur la croissance', () => {
  const w = (landValue: Uint8Array, level: number) => ({
    size: 1,
    zones: new Uint8Array([Zone.Residential]),
    roads: new Uint8Array([1]),
    services: new Uint8Array([3]),
    buildings: new Uint8Array([level]),
    trees: new Uint8Array(1),
    landValue,
  });
  const strong = { r: 1, c: 1, i: 1 };

  it('sans assez de services, pas de niveau 3', () => {
    const input = w(new Uint8Array([DENSE_LAND_VALUE - 1]), 2);
    for (let k = 0; k < 200; k++) growthStep(input, strong, () => 0, 1);
    expect(input.buildings[0]).toBe(2);
  });

  it('avec des services, le niveau 3 pousse', () => {
    const input = w(new Uint8Array([DENSE_LAND_VALUE]), 2);
    growthStep(input, strong, () => 0, 1);
    expect(input.buildings[0]).toBe(3);
  });

  it('un grand immeuble sans services finit par décliner', () => {
    const input = w(new Uint8Array([BASE_LAND_VALUE]), 3);
    growthStep(input, strong, () => 0, 1);
    expect(input.buildings[0]).toBe(2);
  });
});

describe('bonheur', () => {
  it('les services publics comptent dans le bonheur', () => {
    const sim = withPolice(base());
    const ids = sim.population.factors.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(['police', 'pompiers', 'sante', 'ecole']));
    const police = sim.population.factors.find((f) => f.id === 'police');
    const facts = { size: 2, workers: 1, job: -1, commute: -1 };
    // La police compte à travers la délinquance qu'elle fait baisser (voir life.test.ts).
    const calm = tileIndex(21, 11, N);
    const rough = tileIndex(5, 35, N);
    sim.life.crime[rough] = 45;
    const near = police?.score(sim, calm, facts) ?? 0;
    const far = police?.score(sim, rough, facts) ?? 0;
    expect(near).toBe(1);
    expect(far).toBeLessThan(0.5);
  });
});
