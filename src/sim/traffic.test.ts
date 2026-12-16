import { describe, expect, it } from 'vitest';
import type { Commute } from '../shared/commute';
import { ROAD_SPECS, RoadType, trafficLevel } from '../shared/traffic';
import { Zone } from '../shared/zones';
import {
  ANY_JOB,
  FallbackCommutes,
  SAMPLE_PATHS,
  Traffic,
  type TrafficWorld,
  commuteDemandPenalty,
} from './traffic';

const SIZE = 16;
const idx = (x: number, y: number) => y * SIZE + x;

function world(): TrafficWorld {
  const n = SIZE * SIZE;
  return {
    size: SIZE,
    roads: new Uint8Array(n),
    zones: new Uint8Array(n),
    buildings: new Uint8Array(n),
  };
}

function road(w: TrafficWorld, x0: number, y0: number, x1: number, y1: number): void {
  for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) w.roads[idx(x, y)] = 1;
  }
}

function fixed(list: Commute[]) {
  return { commutes: () => list };
}

describe('Traffic', () => {
  it('charge chaque case du chemin le plus court', () => {
    const w = world();
    road(w, 0, 5, 15, 5);
    const t = new Traffic(w, fixed([{ home: idx(1, 4), work: idx(10, 6), people: 30 }]));
    t.computeNow();
    for (let x = 1; x <= 10; x++) expect(t.load[idx(x, 5)]).toBe(30);
    expect(t.load[idx(0, 5)]).toBe(0);
    expect(t.load[idx(11, 5)]).toBe(0);
    expect(t.stats.commuters).toBe(30);
    expect(t.stats.stranded).toBe(0);
    expect(t.stats.averageMinutes).toBeGreaterThan(3);
  });

  it('compte comme bloqués ceux qui n’ont pas de route jusqu’au travail', () => {
    const w = world();
    road(w, 0, 2, 5, 2);
    road(w, 9, 12, 15, 12);
    const t = new Traffic(w, fixed([{ home: idx(1, 1), work: idx(12, 13), people: 7 }]));
    t.computeNow();
    expect(t.stats.stranded).toBe(7);
    expect(t.commuteTime(idx(1, 1), idx(12, 13))).toBe(Infinity);
    // On relie les deux morceaux : le trajet devient possible sans attendre le calcul suivant.
    road(w, 5, 2, 9, 2);
    road(w, 9, 2, 9, 12);
    t.roadsChanged();
    expect(t.commuteTime(idx(1, 1), idx(12, 13))).toBeLessThan(Infinity);
  });

  it('envoie les actifs vers l’emploi libre le plus proche', () => {
    const w = world();
    road(w, 0, 8, 15, 8);
    // Un logement niveau 1 (8 habitants, 4 actifs) au milieu.
    w.zones[idx(7, 7)] = Zone.Residential;
    w.buildings[idx(7, 7)] = 1;
    // Commerce proche à gauche (6 emplois), industrie loin à droite.
    w.zones[idx(4, 9)] = Zone.Commercial;
    w.buildings[idx(4, 9)] = 1;
    w.zones[idx(15, 9)] = Zone.Industrial;
    w.buildings[idx(15, 9)] = 1;
    const t = new Traffic(w);
    t.computeNow();
    expect(t.stats.commuters).toBe(4);
    expect(t.load[idx(4, 8)]).toBe(4);
    expect(t.load[idx(12, 8)]).toBe(0);
  });

  it('contourne un tronçon embouteillé', () => {
    const w = world();
    // Deux itinéraires entre (0,0) et (8,0) : direct sur y=0, ou détour par y=4.
    road(w, 0, 0, 8, 0);
    road(w, 0, 0, 0, 4);
    road(w, 0, 4, 8, 4);
    road(w, 8, 0, 8, 4);
    const big = ROAD_SPECS[RoadType.Street].capacity * 3;
    const t = new Traffic(w, fixed([{ home: idx(1, 1), work: idx(7, 1), people: big }]));
    t.computeNow();
    expect(t.load[idx(4, 0)]).toBe(big);
    expect(t.load[idx(4, 4)]).toBe(0);
    const freeFlow = t.commuteTime(idx(1, 1), idx(7, 1));
    // Aux calculs suivants, la rue directe est lente : une partie passe par le détour.
    for (let k = 0; k < 6; k++) t.computeNow();
    const direct = t.load[idx(4, 0)] ?? 0;
    const detour = t.load[idx(4, 4)] ?? 0;
    expect(direct + detour).toBeCloseTo(big);
    expect(detour).toBeGreaterThan(big * 0.2);
    expect(direct).toBeGreaterThan(big * 0.2);
    // Les bouchons rallongent le trajet, sans dépasser la capacité de bouchon maximale.
    expect(t.commuteTime(idx(1, 1), idx(7, 1))).toBeGreaterThan(freeFlow);
    expect(t.stats.jammedTiles).toBeGreaterThan(0);
  });

  it('étale le calcul sur plusieurs ticks', () => {
    const w = world();
    road(w, 0, 0, 15, 0);
    const list: Commute[] = [];
    for (let x = 0; x < 16; x++) list.push({ home: idx(x, 1), work: idx(15 - x, 1), people: 1 });
    const t = new Traffic(w, fixed(list));
    expect(t.tick()).toBe(true);
    expect(t.version).toBe(1);
    // Pas de nouveau calcul avant une semaine.
    for (let k = 0; k < 5; k++) expect(t.tick()).toBe(false);
  });

  it('le repli fait travailler la moitié des habitants', () => {
    const w = world();
    w.zones[idx(3, 3)] = Zone.Residential;
    w.buildings[idx(3, 3)] = 3;
    expect(new FallbackCommutes(w.zones, w.buildings).commutes()).toEqual([
      { home: idx(3, 3), work: ANY_JOB, people: 60 },
    ]);
  });
});

describe('avenues et autoroutes', () => {
  it('prend l’autoroute par les bretelles quand c’est plus rapide', () => {
    const w = world();
    // Rue lente sur y=8, coupée de carrefours ; autoroute sur y=2 reliée par deux bretelles.
    road(w, 0, 8, 15, 8);
    for (let x = 3; x <= 12; x += 2) road(w, x, 9, x, 11);
    road(w, 1, 3, 1, 7);
    road(w, 14, 3, 14, 7);
    for (let y = 3; y <= 7; y++) {
      w.roads[idx(1, y)] = RoadType.Ramp;
      w.roads[idx(14, y)] = RoadType.Ramp;
    }
    road(w, 0, 2, 15, 2);
    for (let x = 0; x <= 15; x++) w.roads[idx(x, 2)] = RoadType.Highway;
    const t = new Traffic(w, fixed([{ home: idx(0, 9), work: idx(15, 9), people: 10 }]));
    t.computeNow();
    expect(t.load[idx(8, 2)]).toBe(10);
    expect(t.load[idx(8, 8)]).toBe(0);
  });

  it('ne laisse pas entrer sur l’autoroute sans bretelle', () => {
    const w = world();
    road(w, 0, 8, 15, 8);
    // Autoroute collée à la rue (y=7), sans bretelle : inutilisable.
    for (let x = 0; x <= 15; x++) w.roads[idx(x, 7)] = RoadType.Highway;
    const t = new Traffic(w, fixed([{ home: idx(0, 9), work: idx(15, 9), people: 10 }]));
    t.computeNow();
    expect(t.load[idx(8, 7)]).toBe(0);
    expect(t.load[idx(8, 8)]).toBe(10);
  });

  it('ne raccorde pas un bâtiment à l’autoroute', () => {
    const w = world();
    for (let x = 0; x <= 15; x++) w.roads[idx(x, 5)] = RoadType.Highway;
    const t = new Traffic(w);
    expect(t.accessOf(idx(4, 4))).toBe(-1);
    w.roads[idx(4, 6)] = RoadType.Avenue;
    expect(t.accessOf(idx(4, 4))).toBe(idx(4, 6));
  });

  it('une avenue absorbe trois fois plus de trafic qu’une rue', () => {
    const cap = (type: number) => ROAD_SPECS[type as 1].capacity;
    expect(cap(RoadType.Avenue)).toBe(3 * cap(RoadType.Street));
  });
});

describe('voitures et demande', () => {
  it('garde des itinéraires complets pour les voitures', () => {
    const w = world();
    road(w, 0, 5, 15, 5);
    const t = new Traffic(w, fixed([{ home: idx(2, 4), work: idx(9, 6), people: 5 }]));
    t.computeNow();
    expect([...t.carPaths.tiles]).toEqual([
      idx(2, 5),
      idx(3, 5),
      idx(4, 5),
      idx(5, 5),
      idx(6, 5),
      idx(7, 5),
      idx(8, 5),
      idx(9, 5),
      -1,
    ]);
    expect([...t.carPaths.people]).toEqual([5]);
  });

  it('plafonne le nombre d’itinéraires gardés', () => {
    const w = world();
    road(w, 0, 0, 15, 15);
    const list: Commute[] = [];
    for (let a = 0; a < 40; a++) list.push({ home: a, work: 255 - a * 3, people: 1 + a });
    for (let a = 0; a < 200; a++) list.push({ home: 64 + a, work: (a * 7) % 64, people: 1 });
    const t = new Traffic(w, fixed(list));
    t.computeNow();
    expect(t.carPaths.people.length).toBeLessThanOrEqual(SAMPLE_PATHS);
    expect(t.carPaths.people.length).toBeGreaterThan(100);
  });

  it('distingue chômeurs et actifs sans route', () => {
    const w = world();
    road(w, 0, 8, 6, 8);
    road(w, 10, 8, 15, 8);
    w.zones[idx(1, 7)] = Zone.Residential;
    w.buildings[idx(1, 7)] = 3; // 60 actifs
    w.zones[idx(2, 9)] = Zone.Commercial;
    w.buildings[idx(2, 9)] = 2; // 20 emplois de ce côté
    w.zones[idx(12, 9)] = Zone.Industrial;
    w.buildings[idx(12, 9)] = 1; // 10 emplois de l'autre côté de la coupure
    const t = new Traffic(w);
    t.computeNow();
    expect(t.stats).toMatchObject({ commuters: 20, stranded: 40, jobless: 0 });
    // Sans aucun emploi en ville, ce sont des chômeurs, pas un problème de route.
    w.zones[idx(2, 9)] = 0;
    w.zones[idx(12, 9)] = 0;
    t.computeNow();
    expect(t.stats).toMatchObject({ commuters: 0, stranded: 0, jobless: 60 });
  });

  it('pénalise la demande quand les trajets sont impossibles ou longs', () => {
    const base = { commuters: 100, stranded: 0, jobless: 0, jammedTiles: 0 };
    expect(commuteDemandPenalty({ ...base, averageMinutes: 5 })).toBe(0);
    expect(commuteDemandPenalty({ ...base, averageMinutes: 11 })).toBeCloseTo(0.5);
    expect(commuteDemandPenalty({ ...base, averageMinutes: 5, stranded: 100 })).toBeCloseTo(0.3);
    expect(commuteDemandPenalty({ ...base, averageMinutes: 5, jobless: 100 })).toBe(0);
  });
});

describe('trafficLevel', () => {
  it('vaut 0 à vide, 128 à capacité, 255 au double', () => {
    expect(trafficLevel(0, 400)).toBe(0);
    expect(trafficLevel(1, 400)).toBe(1);
    expect(trafficLevel(400, 400)).toBe(128);
    expect(trafficLevel(2000, 400)).toBe(255);
  });
});
