import { describe, expect, it } from 'vitest';
import { Terrain, tileIndex } from './world';
import {
  BRIDGE_COST,
  BULLDOZE_COST,
  Dir,
  ROAD_COST,
  bulldozeCost,
  planLine,
  planRect,
  roadMask,
  roadPathCost,
} from './roads';

const SIZE = 8;

describe('planLine', () => {
  it('trace une ligne droite', () => {
    expect(planLine({ x: 1, y: 2 }, { x: 4, y: 2 })).toEqual([
      { x: 1, y: 2 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 4, y: 2 },
    ]);
  });

  it('trace un L en suivant d’abord l’axe le plus long', () => {
    const path = planLine({ x: 0, y: 0 }, { x: 3, y: 1 });
    expect(path).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 1 },
    ]);
  });

  it('gère une seule tuile', () => {
    expect(planLine({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual([{ x: 5, y: 5 }]);
  });
});

describe('coûts', () => {
  it('compte les ponts plus cher et ignore les routes existantes', () => {
    const terrain = new Uint8Array(SIZE * SIZE);
    const roads = new Uint8Array(SIZE * SIZE);
    terrain[tileIndex(2, 0, SIZE)] = Terrain.Water;
    roads[tileIndex(3, 0, SIZE)] = 1;
    const path = planLine({ x: 0, y: 0 }, { x: 3, y: 0 });
    expect(roadPathCost(path, terrain, roads, SIZE)).toBe(2 * ROAD_COST + BRIDGE_COST);
  });

  it('ne fait payer le bulldozer que sur les routes', () => {
    const roads = new Uint8Array(SIZE * SIZE);
    roads[tileIndex(1, 1, SIZE)] = 1;
    expect(bulldozeCost(planRect({ x: 0, y: 0 }, { x: 2, y: 2 }), roads, SIZE)).toBe(BULLDOZE_COST);
  });
});

describe('roadMask', () => {
  it('détecte un carrefour', () => {
    const roads = new Uint8Array(SIZE * SIZE);
    for (const [x, y] of [
      [2, 2],
      [2, 1],
      [3, 2],
      [2, 3],
      [1, 2],
    ] as const)
      roads[tileIndex(x, y, SIZE)] = 1;
    expect(roadMask(roads, 2, 2, SIZE)).toBe(Dir.N | Dir.E | Dir.S | Dir.W);
    expect(roadMask(roads, 3, 2, SIZE)).toBe(Dir.W);
  });
});
