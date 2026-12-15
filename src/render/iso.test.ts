import { describe, expect, it } from 'vitest';
import { TILE_H, TILE_W, tileToWorld, worldToTile } from './iso';

describe('projection isométrique', () => {
  it('place la tuile (0,0) à l’origine', () => {
    expect(tileToWorld(0, 0)).toEqual({ x: 0, y: 0 });
  });

  it('retrouve la tuile à partir du centre de son losange', () => {
    for (const [x, y] of [
      [0, 0],
      [5, 3],
      [127, 0],
      [0, 127],
      [64, 64],
    ] as const) {
      const top = tileToWorld(x, y);
      expect(worldToTile(top.x, top.y + TILE_H / 2)).toEqual({ x, y });
    }
  });

  it('change de tuile en franchissant un bord du losange', () => {
    const top = tileToWorld(10, 10);
    // Juste sous le coin droit : on passe sur la tuile (11, 10).
    expect(worldToTile(top.x + TILE_W / 2 - 1, top.y + TILE_H / 2 + 1)).toEqual({ x: 11, y: 10 });
  });
});
