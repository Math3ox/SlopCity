import { describe, expect, it } from 'vitest';
import { MAP_SIZE, Terrain } from '../shared/world';
import { generateTerrain } from './mapgen';

describe('generateTerrain', () => {
  it('produit une tuile par case', () => {
    expect(generateTerrain(1).length).toBe(MAP_SIZE * MAP_SIZE);
  });

  it('est reproductible avec la même graine', () => {
    expect(generateTerrain(42)).toEqual(generateTerrain(42));
  });

  it('donne une carte surtout constructible, avec de l’eau', () => {
    const terrain = generateTerrain(7);
    const water = terrain.filter((t) => t === Terrain.Water).length / terrain.length;
    expect(water).toBeGreaterThan(0.02);
    expect(water).toBeLessThan(0.4);
  });
});
