import { describe, expect, it } from 'vitest';
import { Terrain, tileIndex } from '../shared/world';
import { BANK_CLEARANCE, MAX_RISE, MAX_SPAN, archSpans, deckZ, findBridgeRuns } from './bridges';

const N = 12;

/** Rivière verticale (x = 4 à 7) et rivière horizontale (y = 9 à 10). */
function map() {
  const terrain = new Uint8Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 4; x <= 7; x++) terrain[tileIndex(x, y, N)] = Terrain.Water;
  for (let x = 0; x < N; x++)
    for (let y = 9; y <= 10; y++) terrain[tileIndex(x, y, N)] = Terrain.Water;
  return { terrain, roads: new Uint8Array(N * N) };
}

describe('ponts', () => {
  it('repère un pont le long de x et un pont le long de y', () => {
    const { terrain, roads } = map();
    for (let x = 2; x <= 9; x++) roads[tileIndex(x, 3, N)] = 2; // avenue qui franchit la rivière verticale
    for (let y = 7; y <= 11; y++) roads[tileIndex(1, y, N)] = 1; // rue qui franchit la rivière horizontale
    expect(findBridgeRuns(roads, terrain, N)).toEqual([
      { axis: 'x', x: 4, y: 3, length: 4, type: 2 },
      { axis: 'y', x: 1, y: 9, length: 2, type: 1 },
    ]);
  });

  it('ne fait pas de pont sur la terre ferme', () => {
    const { terrain, roads } = map();
    for (let x = 0; x <= 3; x++) roads[tileIndex(x, 0, N)] = 1;
    expect(findBridgeRuns(roads, terrain, N)).toEqual([]);
  });

  it('monte en dos d’âne au-dessus de l’eau et rejoint les berges', () => {
    const run = { axis: 'x' as const, x: 0, y: 0, length: 4, type: 1 };
    expect(deckZ(run, 0, 1, 2)).toBeCloseTo(1 + BANK_CLEARANCE);
    expect(deckZ(run, 64, 1, 2)).toBeCloseTo(2 + BANK_CLEARANCE);
    const top = deckZ(run, 32, 1, 1);
    expect(top).toBeGreaterThan(1 + BANK_CLEARANCE + 3);
    expect(top).toBeLessThanOrEqual(1 + BANK_CLEARANCE + MAX_RISE);
  });

  it('pose des piles pour qu’aucune arche ne dépasse la portée maximale', () => {
    const run = { axis: 'y' as const, x: 0, y: 0, length: 7, type: 1 };
    const spans = archSpans(run);
    expect(spans[0]?.[0]).toBe(0);
    expect(spans[spans.length - 1]?.[1]).toBe(7 * 16);
    for (const [a, b] of spans) expect(b - a).toBeLessThanOrEqual(MAX_SPAN);
  });
});
