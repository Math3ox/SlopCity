import type { SimSnapshot } from '../shared/api';
import { MAP_SIZE } from '../shared/world';
import { generateTerrain } from './mapgen';

/**
 * Cœur de la simulation, sans dépendance au navigateur ni à PixiJS,
 * pour pouvoir le tester avec Vitest.
 */
export class Simulation {
  private tickCount = 0;
  readonly size: number;
  terrain: Uint8Array;

  constructor(seed = 1, size = MAP_SIZE) {
    this.size = size;
    this.terrain = generateTerrain(seed, size);
  }

  /** Avance la simulation d'un tick et renvoie le nouvel état. */
  step(): SimSnapshot {
    this.tickCount += 1;
    return this.snapshot();
  }

  snapshot(): SimSnapshot {
    return { tick: this.tickCount };
  }
}
