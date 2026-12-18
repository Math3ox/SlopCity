import { describe, expect, it } from 'vitest';
import { GRAND_KEYS, THUMB } from '../shared/region';
import { grandSiteThumb } from './grandSites';

const N = 128;
/** Terrain d'essai : herbe, avec un lac sur la gauche. */
function land(): Uint8Array {
  const t = new Uint8Array(N * N).fill(THUMB.Grass);
  for (let y = 40; y < 90; y++) for (let x = 0; x < 20; x++) t[y * N + x] = THUMB.Water;
  return t;
}

describe('dessin des grands projets sur leur case', () => {
  for (const type of GRAND_KEYS) {
    it(`${type} : le site se dessine sans toucher à l’eau`, () => {
      const natural = land();
      const done = grandSiteThumb(type, natural, N, 1);
      const built = done.filter((v) => (v & 15) === THUMB.Grand || (v & 15) >= THUMB.Road).length;
      expect(built).toBeGreaterThan(200);
      for (let i = 0; i < N * N; i++) {
        if (natural[i] === THUMB.Water) expect(done[i]).toBe(THUMB.Water);
      }
      // En chantier, une partie est encore en terre.
      const site = grandSiteThumb(type, natural, N, 0.2);
      expect(site.filter((v) => v === THUMB.Sand).length).toBeGreaterThan(50);
    });
  }
});
