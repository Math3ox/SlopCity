import { describe, expect, it } from 'vitest';
import { freshRegionName, isEmptyRegion, newRegion } from './homeRegion';

describe('nouvelle partie = nouvelle région', () => {
  it('chaque région neuve a sa propre graine (donc un terrain neuf)', () => {
    const seeds = new Set(Array.from({ length: 20 }, () => newRegion('x').seed));
    expect(seeds.size).toBeGreaterThan(15);
  });

  it('une région sans ville fondée ni projet est vide', () => {
    const r = newRegion('x');
    expect(isEmptyRegion(r)).toBe(true);
    const city = r.cities[5];
    if (city) city.gameId = 'abc';
    expect(isEmptyRegion(r)).toBe(false);
  });

  it('le nom choisi n’est jamais déjà pris', () => {
    const taken: string[] = [];
    for (let k = 0; k < 30; k++) {
      const name = freshRegionName(taken);
      expect(taken).not.toContain(name);
      taken.push(name);
    }
  });
});
