import * as Comlink from 'comlink';
import type { SimApi, SimSnapshot } from '../shared/api';
import { Simulation } from './simulation';

const DEFAULT_TICKS_PER_SECOND = 4;

let sim = new Simulation();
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
  newGame(seed) {
    sim = new Simulation(seed);
  },
  getTerrain() {
    const copy = sim.terrain.slice();
    // Transfert sans copie supplémentaire vers le fil principal.
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getRoads() {
    const copy = sim.roads.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getTrees() {
    const copy = sim.trees.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getZones() {
    const copy = sim.zones.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getNets() {
    const copy = sim.nets.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getStructures() {
    const copy = sim.structures.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getServices() {
    const copy = sim.services.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getBuildings() {
    const copy = sim.buildings.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getSnapshot() {
    return sim.snapshot();
  },
  buildRoad(from, to) {
    return sim.buildRoad(from, to);
  },
  bulldoze(from, to) {
    return sim.bulldoze(from, to);
  },
  zone(from, to, zone) {
    return sim.zone(from, to, zone);
  },
  layNet(bit, from, to) {
    return sim.layNet(bit, from, to);
  },
  placeStructure(type, at) {
    return sim.placeStructure(type, at);
  },
  undo() {
    return sim.undo();
  },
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
