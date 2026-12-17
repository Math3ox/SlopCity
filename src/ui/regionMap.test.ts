import { describe, expect, it } from 'vitest';
import { THUMB, createRegion } from '../shared/region';
import { isBuilt, naturalThumb, slotResources } from './regionMap';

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
});
