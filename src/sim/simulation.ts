import type { SimSnapshot } from '../shared/api';

/**
 * Cœur de la simulation, sans dépendance au navigateur ni à PixiJS,
 * pour pouvoir le tester avec Vitest.
 */
export class Simulation {
  private tickCount = 0;

  /** Avance la simulation d'un tick et renvoie le nouvel état. */
  step(): SimSnapshot {
    this.tickCount += 1;
    return this.snapshot();
  }

  snapshot(): SimSnapshot {
    return { tick: this.tickCount };
  }
}
