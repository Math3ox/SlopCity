import * as Comlink from 'comlink';
import type { ActionResult, BudgetInfo, SimApi, SimSnapshot } from '../shared/api';
import { SPEED_TICKS_PER_SECOND } from '../shared/calendar';
import type { DistrictInfo } from '../shared/districts';
import type { LifeLayers } from '../shared/life';
import type { GrandStatus, RegionReport, RegionStatus } from '../shared/region';
import type { LineQuote, TransitState } from '../shared/transit';
import { newGameId } from '../shared/save';
import type { CarPaths } from '../shared/traffic';
import type { TileReport } from '../shared/population';
import type { WeatherInfo } from '../shared/weather';
import type { Advice, JournalEntry, ProgressStatus } from '../shared/progress';
import type { TourismResult, TourismStatus } from '../shared/tourism';
import type { CityHallResult, CityHallStatus } from '../shared/cityhall';
import init, { Engine } from './engine/engine';
import { engineFromSave, saveOf } from './engineSave';

/**
 * Fil de la simulation. Tout le calcul est fait par le moteur Rust (sim-rs, compilé en
 * WebAssembly) ; ce fichier ne fait que traduire ses réponses pour le fil principal.
 */

const DEFAULT_TICKS_PER_SECOND = SPEED_TICKS_PER_SECOND[1];
const ready = init();

let engine: Engine | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let ticksPerSecond = DEFAULT_TICKS_PER_SECOND;
let listener: ((snapshot: SimSnapshot) => void) | undefined;

function sim(): Engine {
  if (!engine) throw new Error('Simulation pas encore créée (newGame ou loadGame d’abord)');
  return engine;
}

function grid(name: string): Uint8Array {
  return sim().layer(name) ?? new Uint8Array(0);
}

/** Copie d'une grille, transférée sans recopie vers le fil principal. */
function sendGrid(name: string): Uint8Array {
  const g = grid(name);
  return Comlink.transfer(g, [g.buffer]);
}

function carPaths(): CarPaths {
  return { tiles: sim().carPathTiles(), people: sim().carPathPeople() };
}

function transit(): TransitState {
  return JSON.parse(sim().transitState()) as TransitState;
}

function flatStops(stops: readonly { x: number; y: number }[]): Int32Array {
  return Int32Array.from(stops.flatMap((t) => [t.x, t.y]));
}

function lifeLayers(): LifeLayers {
  return {
    crime: grid('crime'),
    pollution: grid('pollution'),
    waterPollution: grid('waterPollution'),
    garbage: grid('garbage'),
    ruins: grid('ruins'),
  };
}

function buf(v: ArrayBufferView): ArrayBuffer {
  return v.buffer as ArrayBuffer;
}

function buffersOf(o: Record<string, unknown>): ArrayBuffer[] {
  return Object.values(o)
    .filter((v): v is ArrayBufferView => ArrayBuffer.isView(v))
    .map(buf);
}

function budgetInfo(): BudgetInfo {
  return JSON.parse(sim().budget()) as BudgetInfo;
}

function districtInfo(): DistrictInfo {
  return JSON.parse(sim().districtInfo()) as DistrictInfo;
}

/** Résultat d'une action : on y joint les grilles recalculées quand elle a réussi. */
function action(json: string): ActionResult {
  const r = JSON.parse(json) as ActionResult;
  if (!r.ok) return r;
  r.services = grid('services');
  r.coverage = grid('coverage');
  r.landValue = grid('landValue');
  return Comlink.transfer(r, [r.services.buffer, r.coverage.buffer, r.landValue.buffer]);
}

interface StepJson extends SimSnapshot {
  extras: { coverage: boolean; life: boolean; traffic: boolean; flood: boolean; services: boolean };
}

function step(): SimSnapshot {
  const { extras, ...snap }: StepJson = JSON.parse(sim().step()) as StepJson;
  const transfers: ArrayBuffer[] = [];
  if (extras.coverage) {
    snap.coverage = grid('coverage');
    snap.landValue = grid('landValue');
    transfers.push(buf(snap.coverage), buf(snap.landValue));
  }
  if (extras.life) {
    snap.life = lifeLayers();
    transfers.push(...buffersOf({ ...snap.life }));
  }
  if (extras.traffic) {
    snap.trafficLevels = grid('trafficLevels');
    snap.carPaths = carPaths();
    transfers.push(buf(snap.trafficLevels), buf(snap.carPaths.tiles), buf(snap.carPaths.people));
  }
  if (extras.services) {
    snap.services = grid('services');
    transfers.push(buf(snap.services));
  }
  if (extras.flood) {
    snap.flood = grid('flood');
    transfers.push(buf(snap.flood));
  }
  return Comlink.transfer(snap, transfers);
}

function restartTimer(): void {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
  if (ticksPerSecond <= 0 || listener === undefined) return;
  const notify = listener;
  timer = setInterval(() => {
    if (engine) notify(step());
  }, 1000 / ticksPerSecond);
}

const api: SimApi = {
  async newGame(seed, region) {
    await ready;
    engine?.free();
    engine = region
      ? Engine.forRegion(JSON.stringify(region), seed, newGameId())
      : new Engine(seed, newGameId());
  },
  setRegion(region) {
    sim().setRegion(region ? JSON.stringify(region) : '');
    return {
      services: sendGrid('services'),
      snapshot: JSON.parse(sim().snapshot()) as SimSnapshot,
    };
  },
  getRegionStatus() {
    return JSON.parse(sim().regionStatus()) as RegionStatus;
  },
  getRegionReport() {
    const r = JSON.parse(sim().regionReport()) as RegionReport;
    r.thumb = sim().regionThumb();
    return Comlink.transfer(r, [r.thumb.buffer]);
  },
  getTerrain: () => sendGrid('terrain'),
  getResources: () => sendGrid('resources'),
  getRoads: () => sendGrid('roads'),
  getBridges: () => sendGrid('bridges'),
  getTrees: () => sendGrid('trees'),
  getZones: () => sendGrid('zones'),
  getNets: () => sendGrid('nets'),
  getStructures: () => sendGrid('structures'),
  getServices: () => sendGrid('services'),
  getBuildings: () => sendGrid('buildings'),
  getModules: () => sendGrid('modules'),
  getCoverage: () => sendGrid('coverage'),
  getLandValue: () => sendGrid('landValue'),
  getTrafficLevels: () => sendGrid('trafficLevels'),
  getCarPaths() {
    const p = carPaths();
    return Comlink.transfer(p, [p.tiles.buffer, p.people.buffer]);
  },
  getSnapshot() {
    return JSON.parse(sim().snapshot()) as SimSnapshot;
  },
  getLife() {
    const l = lifeLayers();
    return Comlink.transfer(l, buffersOf({ ...l }));
  },
  getFlood: () => sendGrid('flood'),
  setDisasters(on) {
    sim().setDisasters(on);
    return JSON.parse(sim().weather()) as WeatherInfo;
  },
  triggerDisaster(kind) {
    return sim().triggerDisaster(kind);
  },
  ignite(tile) {
    return sim().ignite(tile);
  },
  getStock: () => sendGrid('stock'),
  inspectTile(tile) {
    return JSON.parse(sim().inspect(tile.x, tile.y)) as TileReport | null;
  },
  buildRoad(from, to, type = 1) {
    return action(sim().buildRoad(from.x, from.y, to.x, to.y, type));
  },
  buildRoadPath(path, type = 1, style = 0, elevated = false) {
    const xy = new Int32Array(path.length * 2);
    path.forEach((t, k) => xy.set([t.x, t.y], k * 2));
    return action(sim().buildRoadPath(xy, type, style, elevated));
  },
  bulldoze(from, to) {
    return action(sim().bulldoze(from.x, from.y, to.x, to.y));
  },
  zone(from, to, zone) {
    return action(sim().zone(from.x, from.y, to.x, to.y, zone));
  },
  layNet(bit, from, to) {
    return action(sim().layNet(bit, from.x, from.y, to.x, to.y));
  },
  placeStructure(type, at) {
    return action(sim().placeStructure(type, at.x, at.y));
  },
  addModule(at, module) {
    return action(sim().addModule(at.x, at.y, module));
  },
  undo() {
    return action(sim().undo());
  },
  setGrandPledge(kind, amount) {
    sim().setGrandPledge(kind, amount);
    return JSON.parse(sim().grandStatus()) as GrandStatus[];
  },
  quoteLine(mode, stops) {
    return JSON.parse(sim().quoteLine(mode, flatStops(stops))) as LineQuote;
  },
  createLine(mode, stops, name) {
    return action(sim().createLine(mode, flatStops(stops), name));
  },
  deleteLine(id) {
    sim().deleteLine(id);
    return transit();
  },
  renameLine(id, name) {
    sim().renameLine(id, name);
    return transit();
  },
  getTransit: () => transit(),
  getGrand() {
    return JSON.parse(sim().grandStatus()) as GrandStatus[];
  },
  placeLandmark(kind, at) {
    return action(sim().placeLandmark(kind, at.x, at.y));
  },
  getProgress() {
    return JSON.parse(sim().progressStatus()) as ProgressStatus;
  },
  getCityHall() {
    return JSON.parse(sim().cityHallStatus()) as CityHallStatus;
  },
  cityHallAction(action, a = 0, b = null) {
    return JSON.parse(sim().cityHallAction(action, a, b)) as CityHallResult;
  },
  getJournal() {
    return JSON.parse(sim().journal()) as JournalEntry[];
  },
  getAdvice() {
    return JSON.parse(sim().advice()) as Advice[];
  },
  getTourism() {
    return JSON.parse(sim().tourismStatus()) as TourismStatus;
  },
  upgradeTourism() {
    return JSON.parse(sim().upgradeTourism()) as TourismResult;
  },
  setTourismTax(tax) {
    return JSON.parse(sim().setTourismTax(tax)) as TourismResult;
  },
  setTourismCampaign(id) {
    return JSON.parse(sim().setTourismCampaign(id)) as TourismResult;
  },
  startFestival(kind) {
    return JSON.parse(sim().startFestival(kind)) as TourismResult;
  },
  getDistrictMap: () => sendGrid('districts'),
  getDistricts: districtInfo,
  createDistrict(name) {
    return sim().createDistrict(name) ?? null;
  },
  deleteDistrict(id) {
    const changes = Array.from(sim().deleteDistrict(id));
    return { districtChanges: changes, landValue: sendGrid('landValue') };
  },
  renameDistrict(id, name) {
    sim().renameDistrict(id, name);
    return districtInfo();
  },
  setDistrictTax(id, zone, rate) {
    sim().setDistrictTax(id, zone, rate ?? undefined);
    return districtInfo();
  },
  setDistrictPolicy(id, policy, on) {
    sim().setDistrictPolicy(id, policy, on);
    return { info: districtInfo(), landValue: sendGrid('landValue') };
  },
  paintDistrict(from, to, id) {
    return action(sim().paintDistrict(from.x, from.y, to.x, to.y, id));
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
  getBudget: budgetInfo,
  setTaxRate(zone, rate) {
    sim().setTaxRate(zone, rate);
    return budgetInfo();
  },
  exportSave() {
    const data = saveOf(sim());
    return Comlink.transfer(data, buffersOf(data.layers));
  },
  async loadGame(data) {
    await ready;
    const next = engineFromSave(data);
    engine?.free();
    engine = next;
  },
};

Comlink.expose(api);
