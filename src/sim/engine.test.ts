import { beforeAll, expect, it } from 'vitest';
import { engineTanh, generateMap, generateRegionMap } from './engine/engine';
import { generateRegionTerrain, generateTerrain, generateTrees } from './mapgen';
import { loadEngine } from './testing';

beforeAll(loadEngine);

// L'écran de la région dessine les cartes avec mapgen.ts : elles doivent rester identiques
// à celles du moteur Rust (sim-rs/src/mapgen.rs), au bit près.
it('le moteur et l’écran de la région génèrent les mêmes cartes', () => {
  for (const seed of [1, 2, 7, 12345, 987654321]) {
    const terrain = generateTerrain(seed, 128);
    const map = generateMap(seed, 128);
    expect(map.subarray(0, 128 * 128)).toEqual(terrain);
    expect(map.subarray(128 * 128)).toEqual(generateTrees(seed, terrain, 128));
    for (const [cx, cy] of [
      [0, 0],
      [1, 2],
      [3, 3],
    ] as const) {
      expect(generateRegionMap(seed, cx, cy, 128)).toEqual(
        generateRegionTerrain(seed, cx, cy, 128),
      );
    }
  }
});

it('calcule tanh exactement comme JavaScript', () => {
  for (let k = 0; k < 20000; k++) {
    const x = (Math.sin(k * 12.9898) - 0.5) * 10 ** ((k % 7) - 3);
    expect(engineTanh(x)).toBe(Math.tanh(x));
  }
});
