import { describe, expect, it } from 'vitest';
import { Terrain } from '../shared/world';
import { Heightmap, MESH_M, SUB, WATER_LEVEL } from './heightmap';
import { metresToWorld, pickGround } from './iso';

/** Carte de 16 × 16 avec une rivière de 3 cases au milieu. */
function riverMap(size = 16): Uint8Array {
  const t = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 7; x <= 9; x++) t[y * size + x] = Terrain.Water;
  return t;
}

describe('relief', () => {
  const size = 16;
  const h = new Heightmap(riverMap(size), size, 3);

  it('a une maille de 4 m', () => {
    expect(h.verts).toBe(size * SUB + 1);
    expect(MESH_M * SUB).toBe(16);
  });

  it('met le lit de la rivière sous l’eau et la terre au-dessus', () => {
    const mid = 8.5 * SUB; // milieu de la case d'eau x = 8
    expect(h.vertexGround(mid, 20)).toBeLessThan(WATER_LEVEL);
    expect(h.vertexZ(mid, 20)).toBe(WATER_LEVEL);
    // Une case de terre ne passe jamais sous l'eau.
    for (let j = 0; j < h.verts; j++) {
      for (let i = 0; i <= 7 * SUB; i++) expect(h.vertexGround(i, j)).toBeGreaterThan(WATER_LEVEL);
    }
  });

  it('retrouve le point du relief sous un pixel', () => {
    for (const [x, y] of [
      [10, 10],
      [30, 140],
      [200, 60],
    ] as const) {
      const p = metresToWorld(x, y, h.heightAt(x, y));
      const back = pickGround(p.x, p.y, (a, b) => h.heightAt(a, b));
      expect(back.x).toBeCloseTo(x, 1);
      expect(back.y).toBeCloseTo(y, 1);
    }
  });
});
