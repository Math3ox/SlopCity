import { afterEach, describe, expect, it } from 'vitest';
import {
  type Deal,
  PROJECT_TYPES,
  REGION_SIZE,
  type RegionData,
  createRegion,
  neighborSlot,
  regionContext,
  sideToward,
} from '../shared/region';
import { Net, Service, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { RoadType } from '../shared/traffic';
import { generateRegionTerrain } from './mapgen';
import { Simulation } from './simulation';
import { borderTiles } from './region';

const N = 16;

/** Région de petites villes (16 cases) : la case 5 a des voisines sur ses quatre côtés. */
function region(): RegionData {
  const r = createRegion('r1', 'Test', 42, N);
  for (const c of r.cities) {
    c.gameId = `ville-${c.slot}`;
    c.summary = {
      day: 100,
      population: 1000,
      jobs: 600,
      funds: 5000,
      unemployed: 80,
      openJobs: 200,
      commutersOut: { n: 0, e: 0, s: 0, o: 0 },
      power: { capacity: 4000, demand: 1000 },
      water: { capacity: 500, demand: 400 },
      garbageCapacity: 300,
    };
  }
  return r;
}

/** Ville de test toute en herbe dans la case `slot`. */
function citySim(r: RegionData, slot = 5): Simulation {
  const sim = new Simulation(1, N);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  sim.setRegion(regionContext(r, slot));
  return sim;
}

const deal = (d: Partial<Deal>): Deal => ({
  id: 'd1',
  resource: 'power',
  seller: 1,
  buyer: 5,
  amount: 50,
  price: 0.6,
  ...d,
});

describe('géographie de la région', () => {
  it('trouve les voisines et les côtés qui se font face', () => {
    expect(neighborSlot(5, 'n')).toBe(1);
    expect(neighborSlot(5, 'o')).toBe(4);
    expect(neighborSlot(0, 'n')).toBeNull();
    expect(neighborSlot(REGION_SIZE - 1, 'e')).toBeNull();
    expect(sideToward(5, 6)).toBe('e');
    expect(sideToward(6, 5)).toBe('o');
  });

  it('raccorde le terrain sans couture d’une ville à l’autre', () => {
    // Une carte de 64 cases = quatre villes de 32 : elles doivent coïncider case pour case.
    const big = generateRegionTerrain(7, 0, 0, 64, 128);
    for (const [cx, cy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ] as const) {
      const small = generateRegionTerrain(7, cx, cy, 32, 128);
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
          expect(small[y * 32 + x]).toBe(big[(cy * 32 + y) * 64 + cx * 32 + x]);
        }
      }
    }
  });

  it('fait couler une rivière à travers la région', () => {
    const t = generateRegionTerrain(3, 1, 1, 128, 512);
    expect(t.some((v) => v === Terrain.Water)).toBe(true);
  });
});

describe('contexte d’une ville', () => {
  it('compte les emplois libres des voisines, moins ceux déjà pris par leurs autres voisines', () => {
    const r = region();
    const north = r.cities[0];
    if (north?.summary) north.summary.commutersOut.e = 50; // la case 0 travaille dans la case 1
    const ctx = regionContext(r, 5);
    expect(ctx.neighbors.n?.slot).toBe(1);
    expect(ctx.neighbors.n?.availableJobs).toBe(150);
    expect(ctx.neighbors.s?.availableJobs).toBe(200);
  });

  it('ignore les cases non fondées', () => {
    const r = region();
    const c = r.cities[1];
    if (c) c.gameId = null;
    expect(regionContext(r, 5).neighbors.n?.summary).toBeNull();
  });
});

describe('achat d’électricité', () => {
  it('alimente la ville par la ligne qui touche la frontière', () => {
    const r = region();
    r.deals.push(deal({}));
    const sim = citySim(r);
    // Zone résidentielle au milieu, ligne électrique jusqu'au bord nord.
    sim.zone({ x: 7, y: 5 }, { x: 9, y: 7 }, Zone.Residential);
    sim.layNet(Net.PowerLine, { x: 8, y: 0 }, { x: 8, y: 4 });
    expect(sim.power.imported).toBe(50);
    expect((sim.services[tileIndex(8, 6, N)] ?? 0) & Service.Power).toBeTruthy();
    expect(sim.budget.report(sim).expenses.find((l) => l.id === 'achats-region')?.amount).toBe(30);
  });

  it('ne livre rien sans raccordement à la frontière', () => {
    const r = region();
    r.deals.push(deal({}));
    const sim = citySim(r);
    sim.zone({ x: 7, y: 5 }, { x: 9, y: 7 }, Zone.Residential);
    sim.layNet(Net.PowerLine, { x: 8, y: 2 }, { x: 8, y: 4 });
    expect((sim.services[tileIndex(8, 6, N)] ?? 0) & Service.Power).toBeFalsy();
    const status = sim.regionStatus().deals[0];
    expect(status?.active).toBe(false);
    expect(status?.note).toContain('ligne électrique');
  });

  it('le vendeur prend la vente sur sa production et l’encaisse', () => {
    const r = region();
    r.deals.push(deal({ seller: 5, buyer: 6, amount: 100 }));
    const sim = citySim(r);
    sim.funds = 100_000;
    sim.placeStructure(Structure.CoalPlant, { x: 2, y: 2 });
    sim.layNet(Net.PowerLine, { x: 5, y: 3 }, { x: N - 1, y: 3 });
    expect(sim.power.exported).toBe(100);
    expect(sim.power.demand).toBe(100);
    const sales = sim.budget.report(sim).income.find((l) => l.id === 'ventes-region');
    expect(sales?.amount).toBe(60);
    expect(sim.regionStatus().spare.power).toBe(800 - 100);
  });

  it('ne vend pas plus que ce qu’il produit', () => {
    const r = region();
    r.deals.push(deal({ seller: 5, buyer: 6, amount: 100 }));
    const sim = citySim(r);
    sim.funds = 100_000;
    sim.placeStructure(Structure.WindTurbine, { x: 2, y: 2 });
    sim.layNet(Net.PowerLine, { x: 3, y: 2 }, { x: N - 1, y: 2 });
    expect(sim.power.exported).toBe(60);
    const s = sim.regionStatus().deals[0];
    expect(s?.monthly).toBe(36);
    expect(s?.note).toContain('partielle');
  });
});

describe('routes vers l’extérieur et travailleurs', () => {
  it('une route qui sort de la carte fait monter la demande industrielle', () => {
    const sim = new Simulation(1, N);
    sim.terrain.fill(Terrain.Grass);
    sim.step();
    const before = sim.demand.i;
    sim.buildRoad({ x: 8, y: 0 }, { x: 8, y: 8 });
    sim.step();
    expect(sim.region.links.n.road).toBe(1);
    expect(sim.demand.i).toBeGreaterThan(before);
  });

  it('une autoroute compte double', () => {
    const sim = new Simulation(1, N);
    sim.terrain.fill(Terrain.Grass);
    sim.buildRoad({ x: 8, y: 0 }, { x: 8, y: 8 }, RoadType.Highway);
    expect(sim.region.links.n.road).toBe(2);
    expect(sim.region.regionalDemand(sim).tradeI).toBe(50);
  });

  it('les habitants vont travailler chez la voisine par la route de la frontière', () => {
    const r = region();
    const sim = citySim(r);
    sim.funds = 100_000;
    sim.buildRoad({ x: 8, y: 0 }, { x: 8, y: N - 1 });
    const gate = tileIndex(8, 0, N);
    expect(sim.region.gateJobs[gate]).toBeGreaterThan(0);
    // Des logements le long de la route, sans aucun emploi en ville.
    sim.zone({ x: 9, y: 4 }, { x: 10, y: 12 }, Zone.Residential);
    sim.placeStructure(Structure.CoalPlant, { x: 2, y: 12 });
    sim.layNet(Net.PowerLine, { x: 5, y: 13 }, { x: 9, y: 13 });
    sim.placeStructure(Structure.WaterPump, { x: 12, y: 13 });
    for (let d = 0; d < 200; d++) sim.step();
    expect(sim.stats.population).toBeGreaterThan(0);
    const out = sim.region.commutersOut(sim);
    expect(out.n + out.e + out.s + out.o).toBeGreaterThan(0);
    const report = sim.regionReport();
    expect(report.summary.commutersOut.n).toBe(out.n);
    expect(report.links.n.road).toBe(1);
  });

  it('une voisine reliée offre des emplois : la demande résidentielle monte', () => {
    const r = region();
    const sim = citySim(r);
    sim.step();
    const before = sim.demand.r;
    sim.buildRoad({ x: 8, y: 0 }, { x: 8, y: 8 });
    sim.step();
    expect(sim.demand.r).toBeGreaterThan(before);
  });
});

describe('ordures', () => {
  it('la décharge du vendeur reçoit les ordures des voisins', () => {
    const r = region();
    r.deals.push(deal({ resource: 'garbage', seller: 5, buyer: 6, amount: 100, price: 0.5 }));
    const sim = citySim(r);
    sim.funds = 100_000;
    sim.buildRoad({ x: N - 1, y: 8 }, { x: 4, y: 8 });
    sim.placeStructure(Structure.CoalPlant, { x: 1, y: 1 });
    sim.placeStructure(Structure.Landfill, { x: 5, y: 9 });
    sim.layNet(Net.PowerLine, { x: 4, y: 2 }, { x: 6, y: 9 });
    const status = sim.regionStatus().deals[0];
    expect(status?.active).toBe(true);
    expect(sim.region.garbageImports(sim)?.units).toBe(75);
    for (let d = 0; d < 30; d++) sim.step();
    const origin = tileIndex(5, 9, N);
    // Remplissage interne de la décharge (la jauge visible bouge à peine en un mois).
    const fill = (sim.life as unknown as { fill: Map<number, number> }).fill;
    expect(fill.get(origin)).toBeGreaterThanOrEqual(75 * 30);
  });
});

describe('sauvegarde d’une ville de région', () => {
  it('garde la région, la case et le nom', () => {
    const r = region();
    const sim = citySim(r);
    const save = sim.toSave();
    expect(save.region).toEqual({ id: 'r1', slot: 5, name: r.cities[5]?.name });
  });

  it('une nouvelle ville prend le terrain de sa case de région', () => {
    const r = createRegion('r2', 'Test', 9, 128);
    const ctx = regionContext(r, 6);
    const sim = Simulation.forRegion(ctx, 123);
    expect([...sim.terrain]).toEqual([...generateRegionTerrain(9, 2, 1, 128)]);
    expect(sim.toSave().region?.slot).toBe(6);
  });

  it('la vignette range les cases par genre', () => {
    const sim = citySim(region());
    sim.buildRoad({ x: 0, y: 3 }, { x: 5, y: 3 });
    const thumb = sim.regionReport().thumb;
    expect(thumb.length).toBe(N * N);
    expect((thumb[tileIndex(2, 3, N)] ?? 0) & 15).toBe(4);
  });
});

describe('grands projets (architecture)', () => {
  afterEach(() => {
    delete PROJECT_TYPES.test;
  });

  it('un grand projet agit sur la demande et le budget des villes proches', () => {
    PROJECT_TYPES.test = {
      name: 'Aéroport de test',
      effects: (_p, distance) =>
        distance <= 1 ? [{ label: 'Aéroport', demand: { c: 0.3 }, monthly: 100 }] : [],
    };
    const r = region();
    r.projects.push({ id: 'p', type: 'test', slot: 6, progress: 1, contributions: {} });
    const near = citySim(r, 5);
    const far = citySim(r, 15);
    near.step();
    far.step();
    expect(near.demand.c).toBeGreaterThan(far.demand.c);
    expect(near.budget.report(near).income.find((l) => l.id === 'grands-projets')?.amount).toBe(
      100,
    );
  });

  it('les bords de carte font la bonne longueur', () => {
    expect(borderTiles('e', N)).toHaveLength(N);
    expect(borderTiles('e', N)[0]).toBe(N - 1);
    expect(borderTiles('s', N)[0]).toBe(N * (N - 1));
  });
});

describe('rues à la frontière', () => {
  it('une rue qui touche la frontière amène aussi l’électricité achetée', () => {
    const r = region();
    r.deals.push(deal({}));
    const sim = citySim(r);
    sim.buildRoad({ x: 8, y: 0 }, { x: 8, y: 6 });
    sim.zone({ x: 9, y: 4 }, { x: 10, y: 6 }, Zone.Residential);
    expect(sim.region.links.n).toEqual({ road: 1, power: true, water: true });
    expect((sim.services[tileIndex(9, 5, N)] ?? 0) & Service.Power).toBeTruthy();
  });

  it('une autoroute ne transporte pas le courant', () => {
    const sim = citySim(region());
    sim.buildRoad({ x: 8, y: 0 }, { x: 8, y: 6 }, RoadType.Highway);
    expect(sim.region.links.n.power).toBe(false);
  });
});

describe('surplus à vendre', () => {
  it('compte la production propre, moins la consommation locale et les accords', async () => {
    const { spareOf } = await import('../shared/region');
    const r = region();
    const s = r.cities[1]?.summary;
    if (!s) throw new Error('résumé manquant');
    s.power = { capacity: 1000, demand: 500, imported: 100, exported: 200 };
    // Production propre 900, consommation locale 300 → 600, moins 150 déjà vendus.
    r.deals.push(deal({ seller: 1, buyer: 2, amount: 150 }));
    expect(spareOf(s, 'power', r.deals, 1)).toBe(450);
  });
});
