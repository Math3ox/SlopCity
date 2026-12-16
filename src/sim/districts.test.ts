import { describe, expect, it } from 'vitest';
import { MAX_DISTRICTS } from '../shared/districts';
import { decodeSave, encodeSave } from '../shared/save';
import { Net, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { cityStats, growthStep } from './growth';
import { Simulation } from './simulation';

const N = 40;

function city(): Simulation {
  const sim = new Simulation(3, N);
  sim.terrain.fill(Terrain.Grass);
  sim.trees.fill(0);
  sim.funds = 1_000_000;
  return sim;
}

/** Zone déjà bâtie au niveau donné, sans attendre la croissance. */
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

describe('quartiers', () => {
  it('crée des quartiers avec un nom, une couleur et un numéro libre', () => {
    const sim = city();
    const a = sim.createDistrict();
    const b = sim.createDistrict('  Les   Minimes  ');
    expect(a).toBe(1);
    expect(b).toBe(2);
    const info = sim.districtInfo();
    expect(info.districts[0]?.name).toBe('Centre-ville');
    expect(info.districts[1]?.name).toBe('Les Minimes');
    expect(info.districts[0]?.color).not.toBe(info.districts[1]?.color);
    sim.deleteDistrict(1);
    expect(sim.createDistrict()).toBe(1);
    for (let k = 0; k < MAX_DISTRICTS; k++) sim.createDistrict();
    expect(sim.districtInfo().districts.length).toBe(MAX_DISTRICTS);
    expect(sim.createDistrict()).toBeNull();
  });

  it('se peint gratuitement hors de l’eau, s’annule et s’efface à la suppression', () => {
    const sim = city();
    sim.terrain[tileIndex(5, 5, N)] = Terrain.Water;
    const id = sim.createDistrict() ?? 0;
    const funds = sim.funds;
    const r = sim.paintDistrict({ x: 2, y: 2 }, { x: 6, y: 6 }, id);
    expect(r.ok).toBe(true);
    expect(sim.funds).toBe(funds);
    expect(sim.districts[tileIndex(2, 2, N)]).toBe(id);
    expect(sim.districts[tileIndex(5, 5, N)]).toBe(0);
    expect(r.districtChanges.length).toBe(2 * 24);
    expect(sim.districtInfo().stats[0]?.tiles).toBe(24);

    sim.undo();
    expect(sim.districts[tileIndex(2, 2, N)]).toBe(0);

    sim.paintDistrict({ x: 2, y: 2 }, { x: 3, y: 3 }, id);
    const gone = sim.deleteDistrict(id);
    expect(gone.length).toBe(8);
    expect(sim.districts.every((v) => v === 0)).toBe(true);
    // Annuler la peinture d'un quartier supprimé ne le ressuscite pas.
    sim.undo();
    expect(sim.districts.every((v) => v === 0)).toBe(true);
    expect(sim.paintDistrict({ x: 0, y: 0 }, { x: 1, y: 1 }, 9).ok).toBe(false);
  });

  it('applique le taux d’impôt du quartier aux impôts et au bonheur', () => {
    const sim = city();
    built(sim, 0, 0, 9, 9, Zone.Commercial, 2);
    sim.stats = cityStats(sim.zones, sim.buildings);
    sim.budget.setTaxRate(Zone.Commercial, 10);
    const before = sim.budget.report(sim).income.find((l) => l.id === `impots-${Zone.Commercial}`);
    const id = sim.createDistrict() ?? 0;
    // La moitié des commerces passe à 20 % : l'impôt moyen monte à 15 %.
    sim.paintDistrict({ x: 0, y: 0 }, { x: 9, y: 4 }, id);
    sim.setDistrictTax(id, Zone.Commercial, 20);
    const after = sim.budget.report(sim).income.find((l) => l.id === `impots-${Zone.Commercial}`);
    expect(after?.amount).toBe(Math.round((before?.amount ?? 0) * 1.5));
    expect(after?.label).toContain('15 %');
    expect(sim.districtRules.taxRate(sim, tileIndex(0, 0, N), Zone.Commercial)).toBe(20);
    expect(sim.districtRules.taxRate(sim, tileIndex(0, 9, N), Zone.Commercial)).toBe(10);
    // Impôts bas : les commerces du quartier poussent plus volontiers ; hauts : moins.
    expect(sim.districtRules.demandBias(sim, tileIndex(0, 0, N), Zone.Commercial)).toBeLessThan(0);
    sim.setDistrictTax(id, Zone.Commercial, 3);
    expect(sim.districtRules.demandBias(sim, tileIndex(0, 0, N), Zone.Commercial)).toBeGreaterThan(
      0,
    );
    // Retour au taux de la ville.
    sim.setDistrictTax(id, Zone.Commercial, null);
    expect(sim.districtRules.averageRate(sim, Zone.Commercial)).toBeNull();
  });

  it('les ordonnances changent la valeur du terrain, la délinquance et coûtent chaque mois', () => {
    const sim = city();
    built(sim, 0, 0, 9, 9, Zone.Residential, 2);
    const id = sim.createDistrict() ?? 0;
    sim.paintDistrict({ x: 0, y: 0 }, { x: 4, y: 9 }, id);
    const inside = tileIndex(1, 1, N);
    const outside = tileIndex(8, 1, N);
    const v0 = sim.landValue[inside] ?? 0;
    sim.setDistrictPolicy(id, 'ville-fleurie', true);
    expect(sim.landValue[inside]).toBe(v0 + 8);
    expect(sim.landValue[outside]).toBe(v0);
    const cost = sim.budget.report(sim).expenses.find((l) => l.id === 'ordonnances');
    expect(cost?.amount).toBe(50);

    sim.life.computeNow(sim);
    const crimeBefore = sim.life.crime[inside] ?? 0;
    sim.setDistrictPolicy(id, 'police-municipale', true);
    sim.life.computeNow(sim);
    expect(crimeBefore).toBeGreaterThan(0);
    expect(sim.life.crime[inside]).toBeLessThan(crimeBefore);
    expect(sim.districtInfo().districts[0]?.policies).toEqual([
      'police-municipale',
      'ville-fleurie',
    ]);

    // Abrogée puis reprise : la valeur perd puis regagne ses 8 points.
    sim.setDistrictPolicy(id, 'ville-fleurie', false);
    const v1 = sim.landValue[inside] ?? 0;
    sim.setDistrictPolicy(id, 'ville-fleurie', true);
    expect(sim.landValue[inside]).toBe(v1 + 8);
  });

  it('un secteur sauvegardé n’accepte pas de tours', () => {
    const sim = city();
    sim.placeStructure(Structure.CoalPlant, { x: 0, y: 0 });
    sim.layNet(Net.PowerLine, { x: 1, y: 3 }, { x: 1, y: 6 });
    sim.layNet(Net.WaterPipe, { x: 0, y: 7 }, { x: 0, y: 7 });
    const id = sim.createDistrict() ?? 0;
    sim.setDistrictPolicy(id, 'secteur-sauvegarde', true);
    sim.paintDistrict({ x: 0, y: 0 }, { x: N - 1, y: N - 1 }, id);
    const rules = sim.districtRules.at(sim.districts, 0);
    expect(rules.maxLevel).toBe(2);
    // Un immeuble de niveau 3 redescend peu à peu, rien ne remonte au-delà de 2.
    const zones = new Uint8Array(4).fill(Zone.Residential);
    const buildings = Uint8Array.from([3, 2, 2, 2]);
    let k = 0;
    const rng = () => (k = (k * 9301 + 49297) % 233280) / 233280;
    for (let s = 0; s < 400; s++) {
      growthStep(
        {
          size: 2,
          zones,
          roads: Uint8Array.from([1, 1, 1, 1]),
          services: new Uint8Array(4).fill(3),
          buildings,
          trees: new Uint8Array(4),
          landValue: new Uint8Array(4).fill(90),
          maxLevel: () => 2,
        },
        { r: 1, c: 0, i: 0 },
        rng,
        4,
      );
    }
    expect(Math.max(...buildings)).toBe(2);
  });

  it('se retrouvent après enregistrement et chargement', async () => {
    const sim = city();
    const id = sim.createDistrict('La Butte') ?? 0;
    sim.paintDistrict({ x: 3, y: 3 }, { x: 8, y: 5 }, id);
    sim.setDistrictTax(id, Zone.Residential, 4);
    sim.setDistrictPolicy(id, 'tri-selectif', true);
    const copy = Simulation.fromSave(await decodeSave(await encodeSave(sim.toSave())));
    expect(copy.districts).toEqual(sim.districts);
    expect(copy.districtInfo().districts).toEqual(sim.districtInfo().districts);
    // Une sauvegarde d'avant les quartiers se charge sans quartier.
    const old = sim.toSave();
    delete old.districts;
    const legacy = Simulation.fromSave(old);
    expect(legacy.districtInfo().districts).toEqual([]);
    expect(legacy.districts.every((v) => v === 0)).toBe(true);
  });
});
