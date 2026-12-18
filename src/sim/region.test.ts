import { beforeAll, describe, expect, it } from 'vitest';
import {
  type Deal,
  REGION_SIZE,
  type RegionData,
  type RegionReport,
  createRegion,
  mergeProjects,
  launchProject,
  migrateRegion,
  projectAt,
  siteProblem,
  neighborSlot,
  regionContext,
  sideToward,
} from '../shared/region';
import { Net, Service, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { RoadType } from '../shared/traffic';
import { generateRegionTerrain } from './mapgen';
import { Engine } from './engine/engine';
import { City, loadEngine } from './testing';

beforeAll(loadEngine);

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
function citySim(r: RegionData, slot = 5): City {
  const sim = City.create(1, N);
  sim.setRegion(regionContext(r, slot));
  return sim;
}

const powered = (sim: City, x: number, y: number) =>
  ((sim.grid('services')[sim.at(x, y)] ?? 0) & Service.Power) !== 0;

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
    sim.net(Net.PowerLine, { x: 8, y: 0 }, { x: 8, y: 4 });
    expect(sim.snapshot().power.imported).toBe(50);
    expect(powered(sim, 8, 6)).toBe(true);
    expect(sim.line('achats-region')).toBe(30);
  });

  it('ne livre rien sans raccordement à la frontière', () => {
    const r = region();
    r.deals.push(deal({}));
    const sim = citySim(r);
    sim.zone({ x: 7, y: 5 }, { x: 9, y: 7 }, Zone.Residential);
    sim.net(Net.PowerLine, { x: 8, y: 2 }, { x: 8, y: 4 });
    expect(powered(sim, 8, 6)).toBe(false);
    const status = sim.status().deals[0];
    expect(status?.active).toBe(false);
    expect(status?.note).toContain('ligne électrique');
  });

  it('le vendeur prend la vente sur sa production et l’encaisse', () => {
    const r = region();
    r.deals.push(deal({ seller: 5, buyer: 6, amount: 100 }));
    const sim = citySim(r);
    sim.engine.setFunds(100_000);
    sim.place(Structure.CoalPlant, { x: 2, y: 2 });
    sim.net(Net.PowerLine, { x: 5, y: 3 }, { x: N - 1, y: 3 });
    const power = sim.snapshot().power;
    expect(power.exported).toBe(100);
    expect(power.demand).toBe(100);
    expect(sim.line('ventes-region')).toBe(60);
    expect(sim.status().spare.power).toBe(800 - 100);
  });

  it('ne vend pas plus que ce qu’il produit', () => {
    const r = region();
    r.deals.push(deal({ seller: 5, buyer: 6, amount: 100 }));
    const sim = citySim(r);
    sim.engine.setFunds(100_000);
    sim.place(Structure.WindTurbine, { x: 2, y: 2 });
    sim.net(Net.PowerLine, { x: 3, y: 2 }, { x: N - 1, y: 2 });
    expect(sim.snapshot().power.exported).toBe(60);
    const s = sim.status().deals[0];
    expect(s?.monthly).toBe(36);
    expect(s?.note).toContain('partielle');
  });
});

describe('routes vers l’extérieur et travailleurs', () => {
  it('une route qui sort de la carte fait monter la demande industrielle', () => {
    const sim = City.create(1, N);
    sim.step();
    const before = sim.snapshot().demand.i;
    sim.road({ x: 8, y: 0 }, { x: 8, y: 8 });
    sim.step();
    expect(sim.status().links.n.road).toBe(1);
    expect(sim.snapshot().demand.i).toBeGreaterThan(before);
  });

  it('une autoroute compte double', () => {
    const sim = City.create(1, N);
    sim.road({ x: 8, y: 0 }, { x: 8, y: 8 }, RoadType.Highway);
    const status = sim.status();
    expect(status.links.n.road).toBe(2);
    expect(status.trade.i).toBe(50);
  });

  it('les habitants vont travailler chez la voisine par la route de la frontière', () => {
    const r = region();
    const sim = citySim(r);
    sim.engine.setFunds(100_000);
    sim.road({ x: 8, y: 0 }, { x: 8, y: N - 1 });
    // Des logements le long de la route, sans aucun emploi en ville.
    sim.zone({ x: 9, y: 4 }, { x: 10, y: 12 }, Zone.Residential);
    sim.place(Structure.CoalPlant, { x: 2, y: 12 });
    sim.net(Net.PowerLine, { x: 5, y: 13 }, { x: 9, y: 13 });
    sim.place(Structure.WaterPump, { x: 12, y: 13 });
    sim.step(200);
    expect(sim.snapshot().population).toBeGreaterThan(0);
    const out = sim.status().commutersOut;
    expect(out.n + out.e + out.s + out.o).toBeGreaterThan(0);
    const report = sim.report();
    expect(report.summary.commutersOut.n).toBe(out.n);
    expect(report.links.n.road).toBe(1);
  });

  it('une voisine reliée offre des emplois : la demande résidentielle monte', () => {
    const r = region();
    const sim = citySim(r);
    sim.step();
    const before = sim.snapshot().demand.r;
    sim.road({ x: 8, y: 0 }, { x: 8, y: 8 });
    sim.step();
    expect(sim.snapshot().demand.r).toBeGreaterThan(before);
  });
});

describe('ordures', () => {
  it('la décharge du vendeur reçoit les ordures des voisins', () => {
    const r = region();
    r.deals.push(deal({ resource: 'garbage', seller: 5, buyer: 6, amount: 100, price: 0.5 }));
    const sim = citySim(r);
    sim.engine.setFunds(100_000);
    sim.road({ x: N - 1, y: 8 }, { x: 4, y: 8 });
    sim.place(Structure.CoalPlant, { x: 1, y: 1 });
    sim.place(Structure.Landfill, { x: 5, y: 9 });
    sim.net(Net.PowerLine, { x: 4, y: 2 }, { x: 6, y: 9 });
    const status = sim.status().deals[0];
    expect(status?.active).toBe(true);
    // 75 unités par jour : la décharge se remplit sans aucun habitant en ville.
    const origin = sim.at(5, 9);
    sim.step(300);
    expect(sim.grid('stock')[origin]).toBeGreaterThan(0);
  });
});

describe('sauvegarde d’une ville de région', () => {
  it('garde la région, la case et le nom', () => {
    const r = region();
    const sim = citySim(r);
    expect(sim.save().region).toEqual({ id: 'r1', slot: 5, name: r.cities[5]?.name });
  });

  it('une nouvelle ville prend le terrain de sa case de région', () => {
    const r = createRegion('r2', 'Test', 9, 128);
    const ctx = regionContext(r, 6);
    const sim = new City(Engine.forRegion(JSON.stringify(ctx), 123, 'g'), 128);
    expect([...sim.grid('terrain')]).toEqual([...generateRegionTerrain(9, 2, 1, 128)]);
    expect(sim.save().region?.slot).toBe(6);
  });

  it('la vignette range les cases par genre', () => {
    const sim = citySim(region());
    sim.road({ x: 0, y: 3 }, { x: 5, y: 3 });
    const thumb = sim.engine.regionThumb();
    expect(thumb.length).toBe(N * N);
    expect((thumb[tileIndex(2, 3, N)] ?? 0) & 15).toBe(4);
  });
});

describe('grands projets', () => {
  it('un aéroport terminé relève la demande des villes proches plus que des lointaines', () => {
    const r = region();
    r.projects.push({
      id: 'aeroport',
      type: 'aeroport',
      slot: 6,
      progress: 1,
      contributions: { 6: 80_000 },
    });
    const near = citySim(r, 5);
    const far = citySim(r, 15);
    const none = citySim(region(), 5);
    const c = (s: City) => s.step().demand.c;
    expect(c(near)).toBeGreaterThan(c(far));
    expect(c(far)).toBeGreaterThan(c(none));
  });

  it('un projet lancé sur une case libre se finance par les villes, versements inscrits dans la région', () => {
    const r = region();
    const land = { buildable: 1, water: 0 };
    // Cases 6 et 7 sans ville, case 5 jouée.
    for (const k of [6, 7]) {
      const c = r.cities[k];
      if (c) c.gameId = null;
    }
    // Ni sur une ville, ni deux fois le même genre ; assez d'habitants dans la région.
    expect(siteProblem(r, 'universite', 0, land, 5)).toMatch(/ville/);
    expect(siteProblem(r, 'aeroport', 6, land, 5)).toBeUndefined();
    for (const c of r.cities) if (c.summary) c.summary.population = 100;
    expect(siteProblem(r, 'aeroport', 6, land, 5)).toMatch(/habitants/);
    for (const c of r.cities) if (c.summary) c.summary.population = 1000;
    expect(siteProblem(r, 'universite', 6, land, 5)).toBeUndefined();
    expect(siteProblem(r, 'port', 6, land, 5)).toMatch(/eau/);
    launchProject(r, 'universite', 6);
    expect(siteProblem(r, 'universite', 7, land, 5)).toMatch(/Déjà lancé/);
    expect(projectAt(r, 6)?.type).toBe('universite');

    const sim = citySim(r, 5);
    sim.engine.setGrandPledge(2, 1000);
    for (let d = 0; d < 31; d++) sim.step();
    const report = JSON.parse(sim.engine.regionReport()) as RegionReport;
    mergeProjects(r, 5, report);
    expect(r.projects).toEqual([
      { id: 'universite', type: 'universite', slot: 6, progress: 0.02, contributions: { 5: 1000 } },
    ]);
    // Une autre ville voit le chantier et ce qui a déjà été versé.
    const ctx = regionContext(r, 7);
    expect(ctx.projects[0]).toMatchObject({
      type: 'universite',
      hostName: r.cities[6]?.name,
      distance: 1,
      fundedOthers: 1000,
    });
  });

  it('une ancienne région perd les projets posés dans une ville', () => {
    const r = region();
    const free = r.cities[9];
    if (free) free.gameId = null;
    r.version = 1;
    r.projects.push({
      id: 'port',
      type: 'port',
      slot: 5,
      progress: 0.3,
      contributions: { 5: 18_000 },
    });
    r.projects.push({
      id: 'universite',
      type: 'universite',
      slot: 9,
      progress: 0,
      contributions: {},
    });
    migrateRegion(r);
    expect(r.version).toBe(2);
    expect(r.projects.map((p) => p.type)).toEqual(['universite']);
  });

  it('les bords de carte font la bonne longueur', () => {
    // Une route sur tout le bord est : une seule liaison, sur ce côté-là.
    const sim = City.create(1, N);
    sim.road({ x: N - 1, y: 0 }, { x: N - 1, y: N - 1 });
    const links = sim.status().links;
    expect(links.e.road).toBe(1);
  });
});

describe('rues à la frontière', () => {
  it('une rue qui touche la frontière amène aussi l’électricité achetée', () => {
    const r = region();
    r.deals.push(deal({}));
    const sim = citySim(r);
    sim.road({ x: 8, y: 0 }, { x: 8, y: 6 });
    sim.zone({ x: 9, y: 4 }, { x: 10, y: 6 }, Zone.Residential);
    expect(sim.status().links.n).toEqual({ road: 1, power: true, water: true });
    expect(powered(sim, 9, 5)).toBe(true);
  });

  it('une autoroute ne transporte pas le courant', () => {
    const sim = citySim(region());
    sim.road({ x: 8, y: 0 }, { x: 8, y: 6 }, RoadType.Highway);
    expect(sim.status().links.n.power).toBe(false);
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

describe('raccordement des autoroutes aux frontières', () => {
  it('la voisine voit les points de passage, et l’accès d’un grand projet au milieu', () => {
    const r = region();
    const west = r.cities[4];
    if (west) west.crossings = { n: [], e: [7, 12], s: [], o: [] };
    const east = r.cities[6];
    if (east) east.gameId = null;
    launchProject(r, 'aeroport', 6);
    const ctx = regionContext(r, 5);
    expect(ctx.neighbors.o?.crossings).toEqual([7, 12]);
    expect(ctx.neighbors.e).toMatchObject({ project: 'aeroport', crossings: [N / 2] });
    expect(ctx.neighbors.e?.name).toBe('Grand aéroport');
  });

  it('la ville relève ses autoroutes au bord, et l’autoroute régionale y compte double', () => {
    const sim = citySim(region());
    sim.road({ x: 4, y: 0 }, { x: 4, y: 6 }, RoadType.Regional);
    const report = JSON.parse(sim.engine.regionReport()) as RegionReport;
    expect(report.crossings.n).toEqual([4]);
    expect(report.links.n.road).toBe(3);
  });
});
