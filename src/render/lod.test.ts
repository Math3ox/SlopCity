import { describe, expect, it } from 'vitest';
import { DEFAULT_ZOOM_INDEX, Lod, SHOW_FROM, ZOOM_LEVELS, lodOf } from './lod';

describe('niveau de détail', () => {
  it('commence à taille réelle', () => {
    expect(ZOOM_LEVELS[DEFAULT_ZOOM_INDEX]).toBe(1);
  });

  it('ne garde que des zooms entiers au-dessus de 1 (pixel net)', () => {
    for (const z of ZOOM_LEVELS) if (z > 1) expect(Number.isInteger(z)).toBe(true);
  });

  it('ajoute des détails en zoomant, jamais en reculant', () => {
    const lods = ZOOM_LEVELS.map(lodOf);
    for (let k = 1; k < lods.length; k++) expect(lods[k]).toBeGreaterThanOrEqual(lods[k - 1] ?? 0);
    expect(lodOf(0.25)).toBe(Lod.Plan);
    expect(lodOf(1)).toBe(Lod.Normal);
    expect(lodOf(3)).toBe(Lod.Close);
  });

  it('montre le mobilier seulement de près', () => {
    expect(lodOf(1) >= SHOW_FROM.streetFurniture).toBe(false);
    expect(lodOf(2) >= SHOW_FROM.streetFurniture).toBe(true);
    expect(lodOf(2) >= SHOW_FROM.fineFurniture).toBe(false);
    expect(lodOf(3) >= SHOW_FROM.fineFurniture).toBe(true);
  });
});
