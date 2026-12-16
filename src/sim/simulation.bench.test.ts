import { it } from 'vitest';
import { encodeSave } from '../shared/save';
import { Net, Structure } from '../shared/utilities';
import { Terrain, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { Simulation } from './simulation';

/** Grande ville 128×128 bâtie de force, pour mesurer chaque partie d'un tick. */
it.skipIf(!import.meta.env.BENCH)(
  'mesure d’un tick sur une grande ville',
  { timeout: 600_000 },
  async () => {
    const size = 128;
    const sim = new Simulation(1, size);
    sim.terrain.fill(Terrain.Grass);
    for (let y = 0; y < size; y++) sim.terrain[tileIndex(0, y, size)] = Terrain.Water;
    sim.funds = 1e9;
    for (let k = 0; k < 33; k++) sim.placeStructure(Structure.WaterPump, { x: 1, y: 2 + k * 3 });
    for (let k = 0; k < 6; k++)
      sim.placeStructure(Structure.NuclearPlant, { x: 1, y: 101 + k * 4 });
    for (let y = 1; y < size; y++) {
      sim.layNet(Net.PowerLine, { x: 4, y }, { x: 4, y });
      sim.layNet(Net.WaterPipe, { x: 3, y }, { x: 4, y });
      sim.layNet(Net.WaterPipe, { x: 4, y }, { x: 4, y });
    }
    for (let y = 1; y < size; y++)
      sim.layNet(Net.PowerLine | Net.WaterPipe, { x: 4, y }, { x: 5, y });
    for (let v = 5; v < size; v += 5) {
      sim.buildRoad({ x: v, y: 1 }, { x: v, y: size - 1 });
      sim.buildRoad({ x: 5, y: v }, { x: size - 1, y: v });
    }
    for (let by = 5; by < size - 5; by += 5) {
      for (let bx = 5; bx < size - 5; bx += 5) {
        const z = bx < 64 ? Zone.Residential : by < 64 ? Zone.Commercial : Zone.Industrial;
        sim.zone({ x: bx + 1, y: by + 1 }, { x: bx + 4, y: by + 4 }, z);
      }
    }
    const s = sim as unknown as Record<string, unknown>;
    const parts: Record<string, number> = {};
    const wrap = (obj: Record<string, unknown>, name: string, label: string) => {
      const f = obj[name] as (...a: unknown[]) => unknown;
      obj[name] = function (this: unknown, ...a: unknown[]) {
        const t = performance.now();
        const r = f.apply(this, a);
        parts[label] = (parts[label] ?? 0) + performance.now() - t;
        return r;
      };
    };
    wrap(sim.life as unknown as Record<string, unknown>, 'step', 'vie (incendies, pollution…)');
    wrap(sim.population as unknown as Record<string, unknown>, 'step', 'population');
    wrap(sim.traffic as unknown as Record<string, unknown>, 'tick', 'trafic');
    wrap(s, 'updateStats', 'stats/demande');
    wrap(s, 'updateCoverage', 'couverture+valeur');
    wrap(s, 'updateLandValue', 'valeur terrain');
    wrap(s, 'closeMonth', 'fin de mois');
    const report = (label: string, ticks: number, total: number, worst: number, clone: number) => {
      console.log(
        `${label} : pop ${sim.population.people}, moyenne ${(total / ticks).toFixed(2)} ms/tick, pire ${worst.toFixed(1)} ms, copie instantané ${(clone / ticks).toFixed(2)} ms`,
      );
      for (const [k, v] of Object.entries(parts).sort((a, b) => b[1] - a[1]))
        console.log(`   ${k.padEnd(30)} ${(v / ticks).toFixed(2)} ms/tick`);
      for (const k of Object.keys(parts)) parts[k] = 0;
    };
    const cnt = (a: Uint8Array) => a.reduce((n, v) => n + (v ? 1 : 0), 0);
    console.log('zones', cnt(sim.zones), 'services', cnt(sim.services), sim.power, sim.water);
    for (const [label, n] of [
      ['Ticks 1-360 (croissance)', 360],
      ['Ticks 361-1080', 720],
      ['Ticks 1081-1800 (ville pleine)', 720],
    ] as const) {
      let total = 0;
      let worst = 0;
      let clone = 0;
      for (let k = 0; k < n; k++) {
        const t = performance.now();
        const snap = sim.step();
        const d = performance.now() - t;
        total += d;
        worst = Math.max(worst, d);
        const c = performance.now();
        structuredClone(snap);
        clone += performance.now() - c;
      }
      report(label, n, total, worst, clone);
    }
    let t = performance.now();
    const save = sim.toSave();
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
    Simulation.fromSave(save);
    console.log(`Chargement sauvegarde : ${(performance.now() - t).toFixed(1)} ms`);
  },
);
