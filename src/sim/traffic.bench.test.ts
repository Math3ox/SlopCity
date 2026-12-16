import { it } from 'vitest';
import { Zone } from '../shared/zones';
import { Traffic } from './traffic';

/**
 * Mesure du coût du trafic sur une ville extrême : carte 128×128 entièrement
 * construite au niveau 3 (312 000 actifs). Lancer avec `npm run bench:trafic`.
 */
it.skipIf(!import.meta.env.BENCH)('mesure du trafic sur une grande ville', () => {
  const size = 128;
  const n = size * size;
  const w = {
    size,
    roads: new Uint8Array(n),
    zones: new Uint8Array(n),
    buildings: new Uint8Array(n),
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (x % 5 === 0 || y % 5 === 0) w.roads[i] = 1;
      else {
        w.zones[i] = x < 64 ? Zone.Residential : y < 64 ? Zone.Commercial : Zone.Industrial;
        w.buildings[i] = 3;
      }
    }
  }
  const t = new Traffic(w);
  let t0 = performance.now();
  t.computeNow();
  console.log(`Calcul complet d'un coup : ${(performance.now() - t0).toFixed(0)} ms`);
  console.log(JSON.stringify(t.stats));
  let max = 0;
  let ticks = 0;
  t0 = performance.now();
  while (t.version < 3) {
    const a = performance.now();
    t.tick();
    max = Math.max(max, performance.now() - a);
    ticks++;
  }
  const avg = (performance.now() - t0) / ticks;
  console.log(`Étalé : ${ticks} ticks, moyenne ${avg.toFixed(2)} ms, pire ${max.toFixed(1)} ms`);
});
