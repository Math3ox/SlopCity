import { describe, expect, it } from 'vitest';
import { Simulation } from '../sim/simulation';
import { Terrain } from './world';
import { Zone } from './zones';
import { decodeSave, encodeSave } from './save';

describe('sauvegarde', () => {
  it('retrouve la même partie après enregistrement et chargement', async () => {
    const sim = new Simulation(7, 32);
    sim.terrain.fill(Terrain.Grass);
    sim.buildRoad({ x: 2, y: 2 }, { x: 20, y: 2 });
    sim.zone({ x: 2, y: 3 }, { x: 10, y: 6 }, Zone.Residential);
    sim.budget.setTaxRate(Zone.Industrial, 14);
    for (let d = 0; d < 40; d++) sim.step();

    const text = await encodeSave(sim.toSave());
    const copy = Simulation.fromSave(await decodeSave(text));

    expect(copy.seed).toBe(7);
    expect(copy.snapshot()).toEqual({ ...sim.snapshot(), lastMonthNet: null });
    expect(copy.terrain).toEqual(sim.terrain);
    expect(copy.roads).toEqual(sim.roads);
    expect(copy.zones).toEqual(sim.zones);
    expect(copy.trees).toEqual(sim.trees);
    expect(copy.budget.taxRates).toEqual(sim.budget.taxRates);
  });

  it('reste compacte (une carte 128×128 tient en quelques ko)', async () => {
    const text = await encodeSave(new Simulation(1).toSave());
    expect(text.length).toBeLessThan(40_000);
  });

  it('refuse un texte abîmé', async () => {
    await expect(decodeSave('pas une sauvegarde')).rejects.toThrow();
  });

  it('garde les valeurs par défaut pour un calque absent (ancienne sauvegarde)', () => {
    const sim = new Simulation(3, 16);
    const data = sim.toSave();
    delete data.layers.zones;
    expect(Simulation.fromSave(data).zones).toEqual(new Uint8Array(16 * 16));
  });
});
