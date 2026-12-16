import { beforeAll, it } from 'vitest';
import { encodeSave } from '../shared/save';
import { Net, Structure } from '../shared/utilities';
import { Terrain } from '../shared/world';
import { Zone } from '../shared/zones';
import { City, loadEngine } from './testing';

beforeAll(loadEngine);

/**
 * Grande ville 128×128 bâtie par le moteur Rust (WebAssembly, comme dans le jeu), pour mesurer
 * le coût d'un jour simulé. Lancer avec `npm run bench:sim`.
 */
it.skipIf(!import.meta.env.BENCH)(
  'mesure d’un jour simulé sur une grande ville',
  { timeout: 600_000 },
  async () => {
    const size = 128;
    const sim = City.create(1, size);
    sim.paint(
      'terrain',
      Array.from({ length: size }, (_, y) => [0, y, Terrain.Water] as [number, number, number]),
    );
    sim.engine.setFunds(1e9);
    for (let k = 0; k < 33; k++) sim.place(Structure.WaterPump, { x: 1, y: 2 + k * 3 });
    for (let k = 0; k < 6; k++) sim.place(Structure.NuclearPlant, { x: 1, y: 101 + k * 4 });
    for (let y = 1; y < size; y++) {
      sim.net(Net.PowerLine, { x: 4, y }, { x: 4, y });
      sim.net(Net.WaterPipe, { x: 3, y }, { x: 4, y });
      sim.net(Net.WaterPipe, { x: 4, y }, { x: 4, y });
    }
    for (let y = 1; y < size; y++) sim.net(Net.PowerLine | Net.WaterPipe, { x: 4, y }, { x: 5, y });
    for (let v = 5; v < size; v += 5) {
      sim.road({ x: v, y: 1 }, { x: v, y: size - 1 });
      sim.road({ x: 5, y: v }, { x: size - 1, y: v });
    }
    for (let by = 5; by < size - 5; by += 5) {
      for (let bx = 5; bx < size - 5; bx += 5) {
        const z = bx < 64 ? Zone.Residential : by < 64 ? Zone.Commercial : Zone.Industrial;
        sim.zone({ x: bx + 1, y: by + 1 }, { x: bx + 4, y: by + 4 }, z);
      }
    }
    for (const [label, n] of [
      ['Jours 1-360 (croissance)', 360],
      ['Jours 361-1080', 720],
      ['Jours 1081-1800 (ville pleine)', 720],
    ] as const) {
      let total = 0;
      let worst = 0;
      let traffic = 0;
      for (let k = 0; k < n; k++) {
        const t = performance.now();
        const json = sim.engine.step();
        const d = performance.now() - t;
        if (json.includes('"traffic":true')) traffic++;
        total += d;
        worst = Math.max(worst, d);
      }
      console.log(
        `${label} : pop ${sim.snapshot().population}, moyenne ${(total / n).toFixed(2)} ms/jour, pire ${worst.toFixed(1)} ms, ${traffic} calculs du trafic terminés`,
      );
      const parts = ['croissance', 'vie de la ville', 'population', 'stats', 'trafic'];
      sim.engine.profile().forEach((ms, k) => {
        console.log(`   ${(parts[k] ?? '').padEnd(16)} ${(ms / n).toFixed(2)} ms/jour`);
      });
    }
    let t = performance.now();
    const save = sim.save();
    console.log(`Export sauvegarde : ${(performance.now() - t).toFixed(1)} ms`);
    // BENCH_SAVE=fichier : écrit la ville pour la mesurer dans le jeu (sessionStorage slopcity:a-importer).
    const out = import.meta.env.BENCH_SAVE as string | undefined;
    if (out) {
      const fsModule = 'node:fs';
      const fs = (await import(/* @vite-ignore */ fsModule)) as {
        writeFileSync(path: string, data: string): void;
      };
      fs.writeFileSync(out, await encodeSave(save));
    }
    t = performance.now();
    City.fromSave(save);
    console.log(`Chargement sauvegarde : ${(performance.now() - t).toFixed(1)} ms`);
  },
);
