import { describe, expect, it } from 'vitest';
import { clipUvs, clipVertices, siteState, wallHeight } from './construction';

describe('animation de construction', () => {
  it('monte le bâtiment étage par étage, puis le montre entier et démonte l’échafaudage', () => {
    const height = 120;
    const wall = wallHeight(height, true);
    expect(siteState(0, height, wall, true)).toMatchObject({ cut: 0, site: true, scaffold: 0 });
    let last = 0;
    for (let p = 0.15; p < 0.8; p += 0.05) {
      const s = siteState(p, height, wall, true);
      expect(s.cut % 10 === 0 || s.cut === height).toBe(true);
      expect(s.cut).toBeGreaterThanOrEqual(last);
      expect(s.scaffold).toBeGreaterThan(0);
      last = s.cut;
    }
    const end = siteState(0.85, height, wall, true);
    expect(end.cut).toBe(Infinity);
    expect(end.crane).toBe(false);
    expect(siteState(0.9999, height, wall, true).scaffold).toBeLessThanOrEqual(1);
  });

  it('découpe sous l’arête avant de la case remontée de h pixels', () => {
    const v = new Float32Array(10);
    clipVertices(v, 0, 80, 212);
    // creux du V au coin sud de la case (0, 56), bas du sprite en 68
    expect(Array.from(v)).toEqual([-80, 16, 0, 56, 80, 16, 80, 68, -80, 68]);
    clipVertices(v, 30, 80, 212);
    expect(v[3]).toBe(26);
    const uv = clipUvs(v, 80, 212);
    expect(uv[2]).toBeCloseTo(0.5);
    expect(uv[3]).toBeCloseTo(238 / 280);
  });
});
