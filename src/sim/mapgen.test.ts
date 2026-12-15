import { describe, expect, it } from 'vitest';
import { MAP_SIZE, Terrain } from '../shared/world';
import { generateTerrain, generateTrees } from './mapgen';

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

describe('generateTrees', () => {
  it('ne plante que sur l’herbe, en bosquets', () => {
    const terrain = generateTerrain(7);
    const trees = generateTrees(7, terrain);
    let wooded = 0;
    for (let i = 0; i < trees.length; i++) {
      if (trees[i]) {
        wooded++;
        expect(terrain[i]).toBe(Terrain.Grass);
      }
    }
    expect(wooded / trees.length).toBeGreaterThan(0.05);
    expect(wooded / trees.length).toBeLessThan(0.5);
  });
});
