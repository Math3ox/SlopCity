import { describe, expect, it } from 'vitest';
import { Net, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { GRACE_DAYS, householdName } from './population';
import { Simulation } from './simulation';

const N = 24;

/** Petite ville : centrale, eau, une route, des logements et (en option) des emplois. */
function town(jobs: boolean): Simulation {
  const sim = new Simulation(5, N);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  sim.funds = 1_000_000;
  sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
  sim.buildRoad({ x: 0, y: 4 }, { x: 23, y: 4 });
  sim.zone({ x: 3, y: 5 }, { x: 10, y: 7 }, Zone.Residential);
  if (jobs) sim.zone({ x: 11, y: 5 }, { x: 18, y: 7 }, Zone.Commercial);
  sim.layNet(Net.PowerLine, { x: 3, y: 1 }, { x: 3, y: 4 });
  sim.terrain[tileIndex(23, 0, N)] = Terrain.Water;
  sim.placeStructure(Structure.WaterPump, { x: 21, y: 0 });
  sim.layNet(Net.WaterPipe, { x: 20, y: 1 }, { x: 10, y: 1 });
  sim.layNet(Net.WaterPipe, { x: 10, y: 1 }, { x: 10, y: 5 });
  return sim;
}

function run(sim: Simulation, days: number): void {
  for (let d = 0; d < days; d++) sim.step();
}

describe('habitants', () => {
  it('des foyers s’installent dans les logements construits, sans dépasser la place', () => {
    const sim = town(true);
    run(sim, 200);
    const pop = sim.population;
    expect(pop.count).toBeGreaterThan(5);
    expect(sim.stats.population).toBe(pop.people);
    for (let i = 0; i < N * N; i++) {
      expect(pop.residents[i]).toBeLessThanOrEqual(pop.housing(sim, i));
      expect(pop.employees[i]).toBeLessThanOrEqual(pop.jobs(sim, i));
    }
  });

  it('les actifs trouvent un emploi et les trajets sont exposés au trafic', () => {
    const sim = town(true);
    run(sim, 250);
    const commutes = sim.population.commutes();
    expect(commutes.length).toBeGreaterThan(0);
    const employed = commutes.reduce((s, c) => s + c.people, 0);
    const jobs = [...sim.population.employees].reduce((s, v) => s + v, 0);
    expect(employed).toBe(jobs);
    for (const c of commutes) expect(sim.zones[c.work]).toBe(Zone.Commercial);
  });

  it('sans emplois, les gens se plaignent puis repartent', () => {
    const sim = town(false);
    run(sim, 60);
    const before = sim.population.people;
    expect(before).toBeGreaterThan(0);
    expect(sim.population.unemployed).toBeGreaterThan(0);
    // Un logement où vit au moins un actif (les retraités ne cherchent pas d'emploi).
    const reports = [...sim.population.residents.keys()]
      .filter((i) => (sim.population.residents[i] ?? 0) > 0)
      .map((i) => sim.inspectTile(i % N, Math.floor(i / N)));
    const report = reports.find(
      (r) => r?.kind === 'home' && r.households.some((h) => h.workers > 0),
    );
    expect(report?.kind).toBe('home');
    if (report?.kind !== 'home') return;
    expect(report.grievances.map((g) => g.label)).toContain('Pas de travail');
    // On bloque les nouvelles arrivées pour ne voir que les départs.
    sim.population.addFactor({
      id: 'test-repoussant',
      label: 'Ville repoussante',
      weight: 20,
      score: () => 0,
      complaint: 'Quelle horreur.',
      praise: '',
    });
    run(sim, GRACE_DAYS + 200);
    // Quelques arrivées peuvent encore compenser : on vérifie les départs eux-mêmes.
    expect(sim.population.departures).toBeGreaterThan(0);
    expect(sim.population.people).toBeLessThanOrEqual(before);
    expect(sim.population.averageHappiness ?? 100).toBeLessThan(35);
  });

  it('un critère branché de l’extérieur change le bonheur', () => {
    const a = town(true);
    const b = town(true);
    b.population.addFactor({
      id: 'parcs',
      label: 'Pas de parcs',
      weight: 5,
      perHome: true,
      score: () => 1,
      complaint: 'Aucun parc.',
      praise: 'Les parcs sont magnifiques.',
    });
    run(a, 120);
    run(b, 120);
    expect(b.population.averageHappiness ?? 0).toBeGreaterThan(a.population.averageHappiness ?? 0);
  });

  it('raser un logement met ses habitants dehors', () => {
    const sim = town(true);
    run(sim, 150);
    const home = sim.population.residents.findIndex((r) => r > 0);
    const x = home % N;
    const y = Math.floor(home / N);
    sim.bulldoze({ x, y }, { x, y });
    sim.step();
    expect(sim.population.residents[home]).toBe(0);
  });

  it('la fiche d’un logement liste ses foyers et leurs avis', () => {
    const sim = town(true);
    run(sim, 150);
    const home = sim.population.residents.findIndex((r) => r > 0);
    const r = sim.inspectTile(home % N, Math.floor(home / N));
    if (r?.kind !== 'home') throw new Error('logement attendu');
    expect(r.totalHouseholds).toBeGreaterThanOrEqual(r.households.length);
    expect(r.residents).toBeGreaterThanOrEqual(r.households.reduce((s, h) => s + h.size, 0));
    expect(r.households[0]?.opinion.length).toBeGreaterThan(5);
    expect(r.households[0]?.name).toMatch(/^(M\.|Mme|Couple|Famille) /);
  });

  it('nomme les foyers selon leur taille', () => {
    expect(householdName(9, 1)).toMatch(/^(M\.|Mme) Moreau$/);
    expect(householdName(9, 2)).toBe('Couple Moreau');
    expect(householdName(9, 4)).toBe('Famille Moreau');
  });

  it('les foyers survivent à la sauvegarde', () => {
    const sim = town(true);
    run(sim, 150);
    const copy = Simulation.fromSave(sim.toSave());
    expect(copy.population.count).toBe(sim.population.count);
    expect(copy.population.people).toBe(sim.population.people);
    expect(copy.population.commutes()).toEqual(sim.population.commutes());
    expect(copy.snapshot().happiness).toBe(sim.snapshot().happiness);
  });
});
