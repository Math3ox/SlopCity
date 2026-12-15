import { describe, expect, it } from 'vitest';
import { Simulation } from './simulation';

describe('Simulation', () => {
  it('commence au tick 0', () => {
    expect(new Simulation().snapshot().tick).toBe(0);
  });

  it('avance d’un tick à chaque step', () => {
    const sim = new Simulation();
    sim.step();
    sim.step();
    expect(sim.step().tick).toBe(3);
  });
});
