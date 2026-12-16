import { ROAD_SPECS, RoadType } from '../shared/traffic';
import { describe, expect, it } from 'vitest';
import { MAX_TAX_RATE } from '../shared/budget';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { Net, STRUCTURES, Structure } from '../shared/utilities';
import { NET_UPKEEP, ROAD_UPKEEP, TAX_BASE_PER_PERSON } from './budget';
import { START_FUNDS, Simulation } from './simulation';

function flatSim(size = 16): Simulation {
  const sim = new Simulation(1, size);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  return sim;
}

/** Avance jusqu'au premier jour du mois suivant (janvier → février). */
function runFirstMonth(sim: Simulation): void {
  for (let d = 0; d < 31; d++) sim.step();
}

describe('budget', () => {
  it('ne bouge pas la caisse avant la fin du mois', () => {
    const sim = flatSim();
    sim.zone({ x: 0, y: 0 }, { x: 9, y: 0 }, Zone.Residential);
    const funds = sim.funds;
    for (let d = 0; d < 30; d++) sim.step();
    expect(sim.funds).toBe(funds);
    expect(sim.snapshot().lastMonthNet).toBeNull();
  });

  it('ne taxe pas des zones vides', () => {
    const sim = flatSim();
    sim.zone({ x: 0, y: 0 }, { x: 9, y: 0 }, Zone.Residential);
    expect(sim.budget.report(sim).net).toBe(0);
  });

  it('taxe les habitants et les emplois selon le taux de chaque zone', () => {
    const sim = flatSim();
    sim.stats = { population: 1000, commercialJobs: 100, industrialJobs: 200 };
    sim.budget.setTaxRate(Zone.Industrial, 5);
    const income = sim.budget.report(sim).income.map((l) => l.amount);
    expect(income).toEqual([
      Math.round((1000 * TAX_BASE_PER_PERSON[Zone.Residential] * 9) / 100),
      Math.round((100 * TAX_BASE_PER_PERSON[Zone.Commercial] * 9) / 100),
      Math.round((200 * TAX_BASE_PER_PERSON[Zone.Industrial] * 5) / 100),
    ]);
  });

  it('encaisse les impôts de la population en fin de mois', () => {
    const sim = flatSim();
    // Quelques maisons déjà construites et habitées.
    sim.zone({ x: 0, y: 0 }, { x: 3, y: 0 }, Zone.Residential);
    for (let x = 0; x < 4; x++) {
      sim.buildings[tileIndex(x, 0, 16)] = 1;
      // Un foyer de 4 personnes déjà installé dans chaque maison.
      sim.population.add(tileIndex(x, 0, 16), 4, 0);
    }
    const funds = sim.funds;
    sim.step();
    const perMonth = sim.budget.report(sim).net;
    expect(perMonth).toBeGreaterThan(0);
    for (let d = 1; d < 31; d++) sim.step();
    expect(sim.snapshot().lastMonthNet).not.toBeNull();
    expect(sim.funds).not.toBe(funds);
  });

  it('borne le taux entre 0 et 20 %', () => {
    const sim = flatSim();
    sim.budget.setTaxRate(Zone.Commercial, 50);
    expect(sim.budget.taxRates[Zone.Commercial]).toBe(MAX_TAX_RATE);
    sim.budget.setTaxRate(Zone.Commercial, -3);
    expect(sim.budget.taxRates[Zone.Commercial]).toBe(0);
  });

  it('paie l’entretien des routes', () => {
    const sim = flatSim();
    sim.buildRoad({ x: 0, y: 0 }, { x: 9, y: 0 });
    const funds = sim.funds;
    runFirstMonth(sim);
    expect(sim.funds - funds).toBe(-Math.round(10 * ROAD_UPKEEP));
  });

  it('fait payer plus cher l’entretien des avenues et des autoroutes', () => {
    const sim = flatSim();
    sim.buildRoad({ x: 0, y: 0 }, { x: 3, y: 0 }, RoadType.Avenue);
    sim.buildRoad({ x: 0, y: 2 }, { x: 3, y: 2 }, RoadType.Highway);
    const funds = sim.funds;
    runFirstMonth(sim);
    const upkeep = 4 * ROAD_SPECS[RoadType.Avenue].upkeep + 4 * ROAD_SPECS[RoadType.Highway].upkeep;
    expect(sim.funds - funds).toBe(-Math.round(upkeep));
  });

  it('paie l’entretien des centrales, pompes, lignes et tuyaux', () => {
    const sim = flatSim();
    sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
    sim.terrain[tileIndex(0, 6, 16)] = Terrain.Water;
    expect(sim.placeStructure(Structure.WaterPump, { x: 1, y: 6 }).ok).toBe(true);
    sim.layNet(Net.PowerLine, { x: 4, y: 1 }, { x: 8, y: 1 });
    const lines = sim.budget.report(sim).expenses;
    expect(lines.find((l) => l.id === 'centrales')?.amount).toBe(
      STRUCTURES[Structure.CoalPlant].upkeep,
    );
    expect(lines.find((l) => l.id === 'pompes')?.amount).toBe(
      STRUCTURES[Structure.WaterPump].upkeep,
    );
    expect(lines.find((l) => l.id === 'entretien-reseaux')?.amount).toBe(
      Math.round(5 * NET_UPKEEP),
    );
  });

  it('accepte de nouveaux postes de dépense (centrales, etc.)', () => {
    const sim = flatSim();
    sim.budget.addExpense({ id: 'centrales', label: 'Centrales', monthly: () => 120 });
    const report = sim.budget.report(sim);
    expect(report.expenses).toContainEqual({ id: 'centrales', label: 'Centrales', amount: 120 });
    expect(report.net).toBe(-120);
    runFirstMonth(sim);
    expect(sim.funds).toBe(START_FUNDS - 120);
  });

  it('remplace un poste qui porte le même identifiant', () => {
    const sim = flatSim();
    sim.budget.addExpense({ id: 'x', label: 'X', monthly: () => 10 });
    sim.budget.addExpense({ id: 'x', label: 'X', monthly: () => 30 });
    expect(sim.budget.report(sim).net).toBe(-30);
  });

  it('laisse brancher une autre assiette fiscale (population réelle)', () => {
    const sim = flatSim();
    sim.budget.taxBase = (_s, zone) => (zone === Zone.Residential ? 1000 : 0);
    expect(sim.budget.report(sim).net).toBe(90);
    expect(sim.zones[tileIndex(0, 0, 16)]).toBe(0);
  });
});
