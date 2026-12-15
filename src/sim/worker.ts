import * as Comlink from 'comlink';
import type { SimApi, SimSnapshot } from '../shared/api';
import { Simulation } from './simulation';

const DEFAULT_TICKS_PER_SECOND = 4;

const sim = new Simulation();
let timer: ReturnType<typeof setInterval> | undefined;
let ticksPerSecond = DEFAULT_TICKS_PER_SECOND;
let listener: ((snapshot: SimSnapshot) => void) | undefined;

function restartTimer(): void {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
  if (ticksPerSecond <= 0 || listener === undefined) return;
  const notify = listener;
  timer = setInterval(() => notify(sim.step()), 1000 / ticksPerSecond);
}

const api: SimApi = {
  start(onTick) {
    listener = onTick;
    restartTimer();
  },
  pause() {
    ticksPerSecond = 0;
    restartTimer();
  },
  setSpeed(value) {
    ticksPerSecond = Math.max(0, value);
    restartTimer();
  },
};

Comlink.expose(api);
