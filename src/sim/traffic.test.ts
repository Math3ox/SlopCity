import { describe, expect, it } from 'vitest';
import type { Commute } from '../shared/commute';
import { ROAD_SPECS, RoadType, trafficLevel } from '../shared/traffic';
import { Zone } from '../shared/zones';
import { ANY_JOB, FallbackCommutes, Traffic, type TrafficWorld } from './traffic';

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

describe('trafficLevel', () => {
  it('vaut 0 à vide, 128 à capacité, 255 au double', () => {
    expect(trafficLevel(0, 400)).toBe(0);
    expect(trafficLevel(1, 400)).toBe(1);
    expect(trafficLevel(400, 400)).toBe(128);
    expect(trafficLevel(2000, 400)).toBe(255);
  });
});
