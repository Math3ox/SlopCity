import * as Comlink from 'comlink';
import type { BudgetInfo, SimApi, SimSnapshot } from '../shared/api';
import { SPEED_TICKS_PER_SECOND } from '../shared/calendar';
import { Simulation } from './simulation';

const DEFAULT_TICKS_PER_SECOND = SPEED_TICKS_PER_SECOND[1];

function budgetInfo(): BudgetInfo {
  return {
    forecast: sim.budget.report(sim),
    last: sim.budget.lastReport ?? null,
    taxRates: { ...sim.budget.taxRates },
  };
}

let sim = new Simulation();
let timer: ReturnType<typeof setInterval> | undefined;
let ticksPerSecond = DEFAULT_TICKS_PER_SECOND;
let listener: ((snapshot: SimSnapshot) => void) | undefined;

function restartTimer(): void {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
  if (ticksPerSecond <= 0 || listener === undefined) return;
  const notify = listener;
  timer = setInterval(() => {
    const snap = sim.step();
    notify(snap.trafficLevels ? Comlink.transfer(snap, [snap.trafficLevels.buffer]) : snap);
  }, 1000 / ticksPerSecond);
}

const api: SimApi = {
  newGame(seed, region) {
    sim = region ? Simulation.forRegion(region, seed) : new Simulation(seed);
  },
  setRegion(region) {
    sim.setRegion(region);
    return { services: sim.services.slice(), snapshot: sim.snapshot() };
  },
  getRegionStatus() {
    return sim.regionStatus();
  },
  getRegionReport() {
    const r = sim.regionReport();
    return Comlink.transfer(r, [r.thumb.buffer]);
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
  getModules() {
    const copy = sim.modules.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getCoverage() {
    const copy = sim.coverage.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getLandValue() {
    const copy = sim.landValue.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getTrafficLevels() {
    const copy = sim.traffic.levels.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getCarPaths() {
    return sim.traffic.carPaths;
  },
  getSnapshot() {
    return sim.snapshot();
  },
  getLife() {
    return sim.life.layers();
  },
  ignite(tile) {
    if (!sim.buildings[tile]) return false;
    sim.life.fire[tile] = 1;
    return true;
  },
  getStock() {
    return sim.life.stock.slice();
  },
  inspectTile(tile) {
    return sim.inspectTile(tile.x, tile.y);
  },
  buildRoad(from, to, type) {
    return sim.buildRoad(from, to, type);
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
  addModule(at, module) {
    return sim.addModule(at, module);
  },
  undo() {
    return sim.undo();
  },
  getDistrictMap() {
    const copy = sim.districts.slice();
    return Comlink.transfer(copy, [copy.buffer]);
  },
  getDistricts() {
    return sim.districtInfo();
  },
  createDistrict(name) {
    return sim.createDistrict(name);
  },
  deleteDistrict(id) {
    return { districtChanges: sim.deleteDistrict(id), landValue: sim.landValue.slice() };
  },
  renameDistrict(id, name) {
    sim.renameDistrict(id, name);
    return sim.districtInfo();
  },
  setDistrictTax(id, zone, rate) {
    sim.setDistrictTax(id, zone, rate);
    return sim.districtInfo();
  },
  setDistrictPolicy(id, policy, on) {
    sim.setDistrictPolicy(id, policy, on);
    return { info: sim.districtInfo(), landValue: sim.landValue.slice() };
  },
  paintDistrict(from, to, id) {
    return sim.paintDistrict(from, to, id);
  },
  start(onTick) {
    listener = onTick;
    restartTimer();
  },
  pause() {
    ticksPerSecond = 0;
    restartTimer();
  },
  setSpeed(speed) {
    ticksPerSecond = SPEED_TICKS_PER_SECOND[speed] ?? 0;
    restartTimer();
  },
  getBudget() {
    return budgetInfo();
  },
  setTaxRate(zone, rate) {
    sim.budget.setTaxRate(zone, rate);
    return budgetInfo();
  },
  exportSave() {
    const data = sim.toSave();
    return Comlink.transfer(
      data,
      Object.values(data.layers).map((g) => g.buffer),
    );
  },
  loadGame(data) {
    sim = Simulation.fromSave(data);
  },
};

Comlink.expose(api);
