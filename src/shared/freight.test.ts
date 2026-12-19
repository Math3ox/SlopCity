import { describe, expect, it } from 'vitest';
import { bargeRoutes, portPlacementProblem, quaySide } from './freight';
import { Terrain } from './world';

const SIZE = 32;

/** Carte d'herbe avec une rivière nord-sud (x = 20 à 22) et un étang fermé. */
function map(): Uint8Array {
  const t = new Uint8Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 20; x <= 22; x++) t[y * SIZE + x] = Terrain.Water;
  for (let y = 4; y <= 6; y++) for (let x = 4; x <= 6; x++) t[y * SIZE + x] = Terrain.Water;
  return t;
}

describe('port fluvial', () => {
  it('tourne le quai vers la rivière', () => {
    expect(quaySide(map(), { x: 17, y: 10 }, SIZE)).toBe(1);
    expect(quaySide(map(), { x: 23, y: 10 }, SIZE)).toBe(3);
    expect(quaySide(map(), { x: 10, y: 20 }, SIZE)).toBe(-1);
  });

  it('refuse un étang fermé et accepte la rivière', () => {
    expect(portPlacementProblem(map(), 7, 4, SIZE)).toContain('nulle part');
    expect(portPlacementProblem(map(), 10, 20, SIZE)).toContain('border');
    expect(portPlacementProblem(map(), 17, 10, SIZE)).toBeUndefined();
  });

  it('trace un chemin vers chaque bord atteint, en suivant le milieu de la rivière', () => {
    const routes = bargeRoutes(map(), { x: 17, y: 10 }, 1, SIZE);
    expect(routes).toHaveLength(2);
    for (const r of routes) {
      const first = r[0];
      expect(first?.y === 0 || first?.y === SIZE - 1).toBe(true);
      expect(r.at(-1)).toEqual({ x: 20, y: 11 });
      // Loin du quai, la péniche reste au milieu (x = 21).
      expect(r.filter((t) => Math.abs(t.y - 11) > 2).every((t) => t.x === 21)).toBe(true);
    }
  });
});
