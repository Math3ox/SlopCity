import { beforeAll, describe, expect, it } from 'vitest';
import { City, loadEngine } from '../sim/testing';
import { Net, Service, Structure } from './utilities';
import { tileIndex } from './world';
import { Zone } from './zones';
import { SAVE_V1, SAVE_V1_EXPECTED } from './fixtures/save-v1';
import { SAVE_VERSION, decodeSave, encodeSave, migrateSave } from './save';

beforeAll(loadEngine);

const LAYERS = ['terrain', 'roads', 'zones', 'trees', 'nets', 'structures', 'buildings'];

describe('sauvegarde', () => {
  it('retrouve la même partie après enregistrement et chargement', async () => {
    const sim = City.create(7, 32);
    sim.road({ x: 2, y: 2 }, { x: 20, y: 2 });
    sim.zone({ x: 2, y: 3 }, { x: 10, y: 6 }, Zone.Residential);
    sim.place(Structure.CoalPlant, { x: 2, y: 10 });
    sim.net(Net.PowerLine, { x: 5, y: 11 }, { x: 8, y: 11 });
    sim.zone({ x: 9, y: 10 }, { x: 12, y: 12 }, Zone.Industrial);
    sim.engine.setTaxRate(Zone.Industrial, 14);
    sim.step(40);

    const text = await encodeSave(sim.save());
    const copy = City.fromSave(await decodeSave(text));

    expect(copy.save().seed).toBe(7);
    expect(copy.snapshot()).toEqual({ ...sim.snapshot(), lastMonthNet: null });
    expect(sim.snapshot().power.demand).toBeGreaterThan(0);
    for (const name of LAYERS) expect(copy.grid(name), name).toEqual(sim.grid(name));
    // Les services sont recalculés au chargement.
    expect(copy.grid('services')).toEqual(sim.grid('services'));
    expect((copy.grid('services')[tileIndex(10, 11, 32)] ?? 0) & Service.Power).toBeTruthy();
    expect(copy.budget().taxRates).toEqual(sim.budget().taxRates);
  });

  it('reste compacte (une carte 128×128 tient en quelques ko)', async () => {
    const text = await encodeSave(City.create(1, 128, false).save());
    expect(text.length).toBeLessThan(40_000);
  });

  it('refuse un texte abîmé', async () => {
    await expect(decodeSave('pas une sauvegarde')).rejects.toThrow();
  });

  it('garde les valeurs par défaut pour un calque absent (ancienne sauvegarde)', () => {
    const data = City.create(3, 16, false).save();
    delete data.layers.zones;
    expect(City.fromSave(data).grid('zones')).toEqual(new Uint8Array(16 * 16));
  });

  it('recharge une vraie sauvegarde de la version 1 (jeu d’avant les versions)', async () => {
    // Écrite par le jeu tel qu'il était au moment de la PR 25 : ville de 1 543 habitants.
    const expected = SAVE_V1_EXPECTED;
    const data = await decodeSave(SAVE_V1);
    expect(data.version).toBe(SAVE_VERSION);
    expect(data.gameId).toMatch(/^v1-7-/);
    const sim = City.fromSave(data);
    const snap = sim.snapshot();
    expect(snap.population).toBe(expected.population);
    expect(snap.jobs).toBe(expected.jobs);
    expect(snap.funds).toBe(expected.funds);
    expect(snap.tick).toBe(expected.tick);
    expect(sim.engine.households()).toBeGreaterThan(0);
    expect(sim.save().districts?.[0]?.name).toBe('Centre');
    // Et elle se réenregistre au nouveau format sans rien perdre.
    const again = City.fromSave(await decodeSave(await encodeSave(sim.save())));
    expect(again.snapshot().population).toBe(expected.population);
    expect(again.save().gameId).toBe(data.gameId);
  });

  it('convertit une version 1 en version actuelle', () => {
    const v1 = { version: 1, seed: 4, savedAt: 9, layers: {} };
    const now = migrateSave(v1);
    expect(now.version).toBe(SAVE_VERSION);
    expect(now.gameId).toBe('v1-4-9');
  });

  it('garde l’identifiant de la partie et écrit le résumé', async () => {
    const sim = City.create(5, 16, false);
    const data = await decodeSave(await encodeSave(sim.save()));
    expect(data.gameId).toBe(sim.save().gameId);
    expect(data.summary).toEqual({ population: 0 });
  });

  it('refuse une sauvegarde d’une version future du jeu, avec un message clair', async () => {
    const text = await encodeSave({ ...City.create(1, 16).save(), version: SAVE_VERSION + 1 });
    await expect(decodeSave(text)).rejects.toThrow(/plus récente/);
  });

  it('ignore un calque inconnu et accepte un fichier avec retours à la ligne', async () => {
    const sim = City.create(2, 16, false);
    const data = sim.save();
    data.layers.calqueDuFutur = new Uint8Array(16 * 16).fill(3);
    const text = (await encodeSave(data)).replace(/(.{76})/g, '$1\r\n') + '\n';
    const back = City.fromSave(await decodeSave(text));
    expect(back.grid('terrain')).toEqual(sim.grid('terrain'));
  });
});
