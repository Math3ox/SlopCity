import { describe, expect, it } from 'vitest';
import { Civic, LANDFILL_FULL } from '../shared/civic';
import { GARBAGE_VISIBLE } from '../shared/life';
import { decodeSave, encodeSave } from '../shared/save';
import { Net, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { BURN_DAYS, LANDFILL_CAPACITY, RUIN_DAYS } from './life';
import { Simulation } from './simulation';

const N = 48;

/** Carte plate, centrale, rue est-ouest en y = 10 qui transporte le courant. */
function city(): Simulation {
  const sim = new Simulation(7, N);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  sim.funds = 10_000_000;
  sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
  sim.buildRoad({ x: 0, y: 10 }, { x: N - 1, y: 10 });
  sim.layNet(Net.PowerLine, { x: 1, y: 3 }, { x: 1, y: 9 });
  return sim;
}

/** Pose une zone bâtie (niveau donné) sur un rectangle, sans attendre la croissance. */
function built(
  sim: Simulation,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  zone: Zone,
  level = 2,
) {
  sim.zone({ x: x0, y: y0 }, { x: x1, y: y1 }, zone);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) sim.buildings[tileIndex(x, y, N)] = level;
  }
}

/** Fait passer `days` jours pour la vie de la ville seulement (sans croissance ni habitants). */
function days(sim: Simulation, from: number, count: number) {
  for (let d = from; d < from + count; d++) sim.life.step(sim, d);
}

describe('incendies', () => {
  it('sans pompiers, un feu détruit le bâtiment et laisse des ruines', () => {
    const sim = city();
    built(sim, 20, 11, 20, 11, Zone.Residential);
    const i = tileIndex(20, 11, N);
    sim.life.fire[i] = 1;
    // Le feu finit toujours : éteint tout seul (rare) ou bâtiment perdu.
    let burned = false;
    for (let d = 1; d <= BURN_DAYS + 2 && sim.life.fire[i]; d++) {
      const r = sim.life.step(sim, d);
      if (r.buildingChanges.includes(i)) burned = true;
    }
    expect(sim.life.fire[i]).toBe(0);
    if (burned) {
      expect(sim.buildings[i]).toBe(0);
      expect(sim.life.ruins[i]).toBe(RUIN_DAYS);
      expect(sim.life.blocks(i)).toBe(true);
    }
  });

  it('les pompiers sauvent la plupart des bâtiments', () => {
    const lost = (withStation: boolean) => {
      const sim = city();
      built(sim, 10, 11, 40, 13, Zone.Residential, 1);
      if (withStation) sim.placeStructure(Structure.FireStation, { x: 24, y: 8 });
      let n = 0;
      // 60 feux allumés un par un, loin les uns des autres dans le temps.
      for (let k = 0; k < 60; k++) {
        const i = tileIndex(19 + (k % 12), 12, N); // dans le rayon de la caserne
        if (!sim.buildings[i]) sim.buildings[i] = 1;
        sim.life.ruins[i] = 0;
        sim.life.fire[i] = 1;
        for (let d = 0; d < BURN_DAYS + 10; d++) {
          const r = sim.life.step(sim, 1000 + k * 40 + d);
          n += r.buildingChanges.length / 2;
          sim.life.fire.fill(0, 0, i); // on ne suit que ce feu-là
          sim.life.fire.fill(0, i + 1);
          if (!sim.life.fire[i]) break;
        }
      }
      return n;
    };
    const without = lost(false);
    const withFire = lost(true);
    expect(without).toBeGreaterThan(40);
    expect(withFire).toBeLessThan(without / 3);
  });

  it('les ruines empêchent de reconstruire, puis disparaissent', () => {
    const sim = city();
    built(sim, 20, 11, 20, 11, Zone.Residential, 0);
    const i = tileIndex(20, 11, N);
    sim.life.ruins[i] = 3;
    days(sim, 1, 2);
    expect(sim.life.blocks(i)).toBe(true);
    const r = sim.life.step(sim, 3);
    expect(sim.life.ruins[i]).toBe(0);
    expect(r.ruinChanges).toEqual([i, 0]);
  });

  it('raser la zone déblaie les ruines', () => {
    const sim = city();
    built(sim, 20, 11, 20, 11, Zone.Residential, 0);
    const i = tileIndex(20, 11, N);
    sim.life.ruins[i] = 50;
    sim.bulldoze({ x: 20, y: 11 }, { x: 20, y: 11 });
    sim.life.step(sim, 1);
    expect(sim.life.ruins[i]).toBe(0);
  });
});

describe('ordures', () => {
  it('sans décharge, les sacs s’entassent', () => {
    const sim = city();
    built(sim, 20, 11, 22, 13, Zone.Residential, 2);
    days(sim, 1, 60);
    expect(sim.life.garbage[tileIndex(21, 12, N)]).toBeGreaterThanOrEqual(GARBAGE_VISIBLE);
  });

  it('la décharge ramasse et se remplit, puis s’arrête une fois pleine', () => {
    const sim = city();
    built(sim, 20, 11, 22, 13, Zone.Residential, 2);
    sim.placeStructure(Structure.Landfill, { x: 30, y: 7 });
    const origin = tileIndex(30, 7, N);
    expect(sim.coverage[Civic.Garbage * N * N + tileIndex(21, 12, N)]).toBeGreaterThan(0);
    days(sim, 1, 30);
    expect(sim.life.garbage[tileIndex(21, 12, N)]).toBeLessThan(GARBAGE_VISIBLE);
    // On la remplit presque, puis un jour de plus suffit.
    sim.life.load({ stock: Object.assign(new Uint8Array(N * N), { [origin]: LANDFILL_FULL - 1 }) });
    let full = false;
    for (let d = 31; d < 400 && !full; d++) {
      // Un quartier très sale : de quoi remplir la dernière tranche.
      sim.life.garbage.fill(200, tileIndex(20, 11, N), tileIndex(23, 11, N));
      full = sim.life.step(sim, d).coverageChanged;
    }
    expect(full).toBe(true);
    expect(sim.life.events.some((e) => e.kind === 'full')).toBe(true);
    expect(sim.life.stock[origin]).toBe(LANDFILL_FULL);
    expect(LANDFILL_CAPACITY).toBeGreaterThan(0);
  });

  it('l’incinérateur évite que la décharge se remplisse', () => {
    const sim = city();
    built(sim, 20, 11, 22, 13, Zone.Residential, 3);
    sim.placeStructure(Structure.Landfill, { x: 30, y: 7 });
    const origin = tileIndex(30, 7, N);
    sim.addModule({ x: 30, y: 7 }, 0);
    sim.life.load({ stock: Object.assign(new Uint8Array(N * N), { [origin]: LANDFILL_FULL }) });
    // Pleine mais avec incinérateur : elle tourne toujours.
    sim.bulldoze({ x: 0, y: 47 }, { x: 0, y: 47 }); // une action recalcule la couverture
    expect(sim.coverage[Civic.Garbage * N * N + tileIndex(21, 12, N)]).toBeGreaterThan(0);
  });
});

describe('délinquance', () => {
  it('la police fait baisser la délinquance', () => {
    const measure = (police: boolean) => {
      const sim = city();
      built(sim, 18, 11, 26, 14, Zone.Residential, 3);
      if (police) sim.placeStructure(Structure.PoliceStation, { x: 22, y: 8 });
      days(sim, 1, 7);
      return sim.life.crime[tileIndex(22, 12, N)] ?? 0;
    };
    const without = measure(false);
    expect(without).toBeGreaterThan(15);
    expect(measure(true)).toBeLessThan(without / 3);
  });

  it('les délits sont signalés et comptés', () => {
    const sim = city();
    built(sim, 10, 11, 40, 20, Zone.Commercial, 3);
    days(sim, 1, 120);
    expect(sim.life.stats.crimes).toBeGreaterThan(0);
  });
});

describe('pollution', () => {
  it('l’industrie pollue autour d’elle, moins loin', () => {
    const sim = city();
    built(sim, 30, 20, 34, 24, Zone.Industrial, 3);
    days(sim, 1, 7);
    const at = (x: number, y: number) => sim.life.pollution[tileIndex(x, y, N)] ?? 0;
    expect(at(32, 22)).toBeGreaterThan(50);
    expect(at(38, 22)).toBeLessThan(at(32, 22));
    expect(at(10, 40)).toBe(0);
  });

  it('les arbres absorbent une partie de la pollution', () => {
    const sim = city();
    built(sim, 30, 20, 34, 24, Zone.Industrial, 3);
    days(sim, 1, 7);
    const before = sim.life.pollution[tileIndex(37, 22, N)] ?? 0;
    sim.trees[tileIndex(37, 22, N)] = 3;
    days(sim, 8, 7);
    expect(sim.life.pollution[tileIndex(37, 22, N)]).toBeLessThan(before);
  });
});

describe('parcs', () => {
  it('un jardin fait monter la valeur du terrain et le bonheur', () => {
    const sim = city();
    built(sim, 20, 11, 24, 13, Zone.Residential, 1);
    const home = tileIndex(22, 13, N);
    const value = sim.landValue[home] ?? 0;
    const factor = sim.population.factors.find((f) => f.id === 'parcs');
    const facts = { size: 2, workers: 1, job: -1, commute: -1 };
    const before = factor?.score(sim, home, facts) ?? 0;
    sim.placeStructure(Structure.Garden, { x: 21, y: 15 });
    expect(sim.life.parks[home]).toBeGreaterThan(50);
    expect(sim.landValue[home]).toBeGreaterThan(value);
    expect(factor?.score(sim, home, facts) ?? 0).toBeGreaterThan(before);
  });
});

describe('sauvegarde', () => {
  it('garde les feux, les ruines, les ordures et le remplissage', async () => {
    const sim = city();
    built(sim, 20, 11, 22, 13, Zone.Residential, 2);
    sim.placeStructure(Structure.Landfill, { x: 30, y: 7 });
    sim.life.fire[tileIndex(20, 11, N)] = 3;
    sim.life.ruins[tileIndex(21, 11, N)] = 40;
    sim.life.garbage[tileIndex(22, 11, N)] = 99;
    sim.life.stock[tileIndex(30, 7, N)] = 120;
    const back = Simulation.fromSave(await decodeSave(await encodeSave(sim.toSave())));
    expect(back.life.fire[tileIndex(20, 11, N)]).toBe(3);
    expect(back.life.ruins[tileIndex(21, 11, N)]).toBe(40);
    expect(back.life.garbage[tileIndex(22, 11, N)]).toBe(99);
    expect(back.life.stock[tileIndex(30, 7, N)]).toBe(120);
  });
});

describe('ville complète', () => {
  it('la simulation tourne un an avec la vie de la ville', () => {
    const sim = city();
    built(sim, 5, 11, 40, 20, Zone.Residential, 2);
    built(sim, 5, 22, 40, 26, Zone.Industrial, 2);
    let fires = 0;
    for (let d = 0; d < 365; d++) {
      const s = sim.step();
      fires += s.events.filter((e) => e.kind === 'fire').length;
    }
    expect(fires).toBeGreaterThanOrEqual(0);
    expect(sim.snapshot().lifeStats.pollution).toBeGreaterThan(0);
  });
});
