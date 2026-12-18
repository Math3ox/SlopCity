import { describe, expect, it } from 'vitest';
import { planCurve } from '../shared/roads';
import { tileIndex } from '../shared/world';
import { MAX_SHIFT, RoadCurves } from './roadCurves';

const N = 24;

function lay(tiles: { x: number; y: number }[], type = 1) {
  const roads = new Uint8Array(N * N);
  for (const t of tiles) roads[tileIndex(t.x, t.y, N)] = type;
  return roads;
}

function curvesOf(roads: Uint8Array) {
  const c = new RoadCurves(N);
  c.rebuild(roads, new Uint8Array(N * N));
  return c;
}

/** Distance (m) du point de contrôle P1 d'une case à la droite passant par a et b (m). */
function offLine(c: RoadCurves, i: number, a: [number, number], b: [number, number]) {
  const px = c.points[i * 6 + 2] as number;
  const py = c.points[i * 6 + 3] as number;
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  return Math.abs((px - a[0]) * dy - (py - a[1]) * dx) / Math.hypot(dx, dy);
}

describe('routes courbes', () => {
  it('trace une courbe en cases voisines, sans pas en diagonale', () => {
    const path = planCurve({ x: 2, y: 2 }, { x: 14, y: 2 }, { x: 14, y: 14 });
    expect(path[0]).toEqual({ x: 2, y: 2 });
    expect(path[path.length - 1]).toEqual({ x: 14, y: 14 });
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1] ?? { x: 0, y: 0 };
      const b = path[k] ?? { x: 0, y: 0 };
      expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBe(1);
    }
    expect(new Set(path.map((t) => `${t.x},${t.y}`)).size).toBe(path.length);
  });

  it('laisse droite une rue droite et ne courbe pas un carrefour', () => {
    const tiles = [];
    for (let x = 2; x <= 20; x++) tiles.push({ x, y: 10 });
    for (let y = 2; y <= 20; y++) tiles.push({ x: 10, y });
    const c = curvesOf(lay(tiles));
    expect(c.curved.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('arrondit un virage isolé dans sa case', () => {
    const tiles = [];
    for (let x = 2; x <= 10; x++) tiles.push({ x, y: 10 });
    for (let y = 11; y <= 18; y++) tiles.push({ x: 10, y });
    const c = curvesOf(lay(tiles));
    const corner = tileIndex(10, 10, N);
    expect(c.curved[corner]).toBe(1);
    expect(c.curved[tileIndex(6, 10, N)]).toBe(0);
    // P0 et P2 au milieu des bords d'entrée et de sortie.
    const pts = [...c.points.subarray(corner * 6, corner * 6 + 6)];
    const ends = [pts.slice(0, 2), pts.slice(4, 6)].map((p) => p.join(',')).sort();
    expect(ends).toEqual(['160,168', '168,176']);
    expect(pts.slice(2, 4)).toEqual([168, 168]);
  });

  it('redresse l’escalier d’une diagonale en une ligne droite', () => {
    const path = planCurve({ x: 2, y: 2 }, { x: 10, y: 10 }, { x: 18, y: 18 });
    const c = curvesOf(lay(path));
    // Au milieu de la diagonale, chaque point de contrôle est sur la droite à 45°.
    // Les centres des marches sont de part et d'autre de la droite x - y = ± 8 m.
    const d = (i: number) =>
      Math.min(offLine(c, i, [44, 36], [300, 292]), offLine(c, i, [36, 44], [292, 300]));
    for (const t of path.slice(8, -8)) {
      const i = tileIndex(t.x, t.y, N);
      expect(c.curved[i]).toBe(1);
      expect(d(i)).toBeLessThan(0.5);
    }
    expect(MAX_SHIFT).toBeGreaterThan(8 / Math.SQRT2);
  });

  it('fait rouler une voiture le long de la courbe, d’un centre de case au suivant', () => {
    const path = planCurve({ x: 2, y: 2 }, { x: 10, y: 10 }, { x: 18, y: 18 });
    const c = curvesOf(lay(path));
    const [ta, tb] = [path[9] ?? { x: 0, y: 0 }, path[10] ?? { x: 0, y: 0 }];
    const a = tileIndex(ta.x, ta.y, N);
    const b = tileIndex(tb.x, tb.y, N);
    const p0 = c.travel(a, b, 0.49, 0);
    const p1 = c.travel(a, b, 0.51, 0);
    expect(Math.hypot(p1.x - p0.x, p1.y - p0.y)).toBeLessThan(0.1);
    expect(Math.abs(p0.dx)).toBeGreaterThan(0.4);
    expect(Math.abs(p0.dy)).toBeGreaterThan(0.4);
  });
});
