import { describe, expect, it } from 'vitest';
import { THUMB, createRegion, launchProject } from '../shared/region';
import { toBase64 } from '../shared/save';
import { isBuilt, joinRoads, naturalThumb, slotResources, slotThumb } from './regionMap';

describe('carte de la région', () => {
  const region = createRegion('r', 'Test', 1234, 64);

  it('ne compte une ville que si on y a construit quelque chose', () => {
    const t = naturalThumb(region, 5).slice();
    expect(isBuilt(t)).toBe(false);
    t[100] = THUMB.Road;
    expect(isBuilt(t)).toBe(true);
  });

  it('donne les ressources naturelles de chaque carte', () => {
    for (const c of region.cities) {
      const r = slotResources(region, c.slot);
      expect(r.tiles).toBe(64 * 64);
      expect(r.buildable + r.water + r.shore).toBe(r.tiles);
      expect(r.forest).toBeLessThanOrEqual(r.buildable);
      expect(r.lake).toBeLessThanOrEqual(r.water);
    }
    // La rivière traverse la région du nord au sud : une carte de chaque ligne la voit.
    for (let row = 0; row < 4; row++) {
      const seen = [0, 1, 2, 3].some((col) => slotResources(region, row * 4 + col).river);
      expect(seen).toBe(true);
    }
  });

  it('fait entrer les routes des villes dans la case d’un grand projet', () => {
    const r = createRegion('j', 'Jointures', 99, 64);
    const n = 64;
    // Ville en case 5, grand projet à sa droite (case 6), autoroute qui touche le bord est.
    const city = r.cities[5];
    if (!city) throw new Error('case 5');
    city.gameId = 'g5';
    const t = Uint8Array.from(naturalThumb(r, 5));
    for (let x = 40; x < n; x++) t[20 * n + x] = THUMB.Highway;
    city.thumb = toBase64(t);
    launchProject(r, 'universite', 6);
    const thumbs = r.cities.map((c) => slotThumb(r, c.slot));
    const joined = joinRoads(r, thumbs);
    expect(joined[6]?.[20 * n + 0]).toBe(THUMB.Highway);
    expect(joined[6]?.[20 * n + 3]).toBe(THUMB.Highway);
    // La vignette d'origine n'est pas touchée.
    expect(thumbs[6]).not.toBe(joined[6]);
  });
});
