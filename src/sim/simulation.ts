import type { ActionResult, SimSnapshot } from '../shared/api';
import type { TileReport } from '../shared/population';
import { isMonthStart } from '../shared/calendar';
import { SAVE_VERSION, type SaveData, newGameId } from '../shared/save';
import { type Tile, bulldozeCost, planLine, planRect, roadPathCost } from '../shared/roads';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from '../shared/world';
import {
  type NetworkStats,
  Net,
  STRUCTURES,
  Structure,
  canLayNet,
  computeServices,
  encodeStructure,
  footprint,
  netCost,
  placementProblem,
  structureOrigin,
  structureType,
} from '../shared/utilities';
import {
  CIVIC,
  type CivicStructure,
  computeCoverage,
  computeLandValue,
  isCivic,
} from '../shared/civic';
import { DEZONE_COST, type Zone, zoneCost, zoneTargets } from '../shared/zones';
import { Budget } from './budget';
import { type CityStats, type Demand, cityStats, computeDemand, growthStep } from './growth';
import { createRng, generateTerrain, generateTrees } from './mapgen';
import { CIVIC_FACTORS } from './civicFactors';
import type { CommuteProvider } from '../shared/commute';
import { FallbackCommutes, Traffic, commuteDemandPenalty } from './traffic';
import { type BuiltRoad, RoadType, servesBuildings } from '../shared/traffic';
import { Population } from './population';
import { CityLife } from './life';
import { LIFE_FACTORS } from './lifeFactors';
import { DistrictRules } from './districts';
import type { DistrictInfo, PolicyId } from '../shared/districts';
import type { TaxedZone } from '../shared/budget';
import { RegionLink } from './region';
import { type RegionContext, type RegionReport, type RegionStatus, slotXY } from '../shared/region';
import { generateRegionTerrain } from './mapgen';

/** Argent au début d'une partie, en §. */
export const START_FUNDS = 20_000;
/** Nombre d'actions qu'on peut annuler. */
const HISTORY_LIMIT = 50;
/** Coût de démolition d'une tuile de ligne ou de tuyau. */
const BULLDOZE_NET_COST = 1;

/** Calques modifiables par le joueur. */
type Layer =
  'roads' | 'trees' | 'zones' | 'nets' | 'structures' | 'buildings' | 'modules' | 'districts';
const LAYERS: readonly Layer[] = [
  'roads',
  'trees',
  'zones',
  'nets',
  'structures',
  'buildings',
  'modules',
  'districts',
];

/** Grilles écrites dans les sauvegardes. Ajouter ici chaque nouveau calque. */
const SAVED_LAYERS = [
  'terrain',
  'roads',
  'trees',
  'zones',
  'nets',
  'structures',
  'buildings',
  'modules',
  'districts',
] as const;

/** Modifications par calque, à plat : [index, valeur, index, valeur…]. */
type Changes = Record<Layer, number[]>;

function emptyChanges(): Changes {
  return {
    roads: [],
    trees: [],
    zones: [],
    nets: [],
    structures: [],
    buildings: [],
    modules: [],
    districts: [],
  };
}

interface HistoryEntry {
  /** Anciennes valeurs, pour pouvoir revenir en arrière. */
  previous: Changes;
  cost: number;
}

/**
 * Cœur de la simulation, sans dépendance au navigateur ni à PixiJS,
 * pour pouvoir le tester avec Vitest.
 */
export class Simulation {
  /** Jours écoulés depuis le début de la partie (un tick = un jour). */
  private tickCount = 0;
  readonly seed: number;
  readonly size: number;
  readonly terrain: Uint8Array;
  readonly roads: Uint8Array;
  readonly trees: Uint8Array;
  readonly zones: Uint8Array;
  /** Lignes électriques et tuyaux (bits Net). */
  readonly nets: Uint8Array;
  /** Bâtiments de service public (voir encodeStructure). */
  readonly structures: Uint8Array;
  /** Services reçus par chaque tuile (bits Service), recalculés après chaque action. */
  services: Uint8Array;
  /** Niveau du bâtiment poussé sur chaque tuile zonée (0 = terrain vide). */
  readonly buildings: Uint8Array;
  /** Modules installés sur les bâtiments de service (bits, sur la tuile d'origine). */
  readonly modules: Uint8Array;
  /** Carte des quartiers : 0 = hors quartier, sinon numéro du quartier. */
  readonly districts: Uint8Array;
  /** Noms, impôts et ordonnances des quartiers. */
  readonly districtRules = new DistrictRules();
  /** Couverture police, pompiers, santé, écoles (voir computeCoverage). */
  coverage: Uint8Array;
  /** Valeur du terrain de chaque tuile, de 0 à 100. */
  landValue: Uint8Array;
  stats: CityStats = { population: 0, commercialJobs: 0, industrialJobs: 0 };
  demand: Demand = computeDemand(this.stats);
  private readonly rng: () => number;
  power: NetworkStats = { capacity: 0, demand: 0 };
  water: NetworkStats = { capacity: 0, demand: 0 };
  funds = START_FUNDS;
  /** Identifiant de la partie, gardé d'une sauvegarde à l'autre. */
  gameId = newGameId();
  readonly budget = new Budget();
  /** Les habitants, par foyers (voir population.ts). */
  readonly population: Population;
  private readonly history: HistoryEntry[] = [];
  /** Circulation domicile-travail, recalculée par morceaux à chaque tick. */
  readonly traffic: Traffic;
  /** Dernière version du trafic envoyée à l'affichage. */
  private sentTrafficVersion = 0;
  /** Incendies, délinquance, pollution, ordures et parcs (voir life.ts). */
  readonly life: CityLife;
  /** Dernière version de la vie de la ville envoyée à l'affichage. */
  private sentLifeVersion = 0;
  /** Lien avec la région : voisins, accords, routes vers l'extérieur (voir region.ts). */
  readonly region: RegionLink;

  /** `terrain` : terrain imposé (ville de région), sinon tiré de la graine. */
  constructor(seed = 1, size = MAP_SIZE, terrain?: Uint8Array) {
    this.seed = seed;
    this.size = size;
    this.terrain = terrain ?? generateTerrain(seed, size);
    this.roads = new Uint8Array(size * size);
    this.trees = generateTrees(seed, this.terrain, size);
    this.zones = new Uint8Array(size * size);
    this.nets = new Uint8Array(size * size);
    this.structures = new Uint8Array(size * size);
    this.services = new Uint8Array(size * size);
    this.buildings = new Uint8Array(size * size);
    this.modules = new Uint8Array(size * size);
    this.districts = new Uint8Array(size * size);
    this.life = new CityLife(size, seed);
    this.region = new RegionLink(size);
    this.region.netAt = (i) =>
      (this.nets[i] ?? 0) |
      (servesBuildings(this.roads[i] ?? 0) ? Net.PowerLine | Net.WaterPipe : 0);
    this.coverage = computeCoverage(this.structures, this.modules, this.services, this.roads, size);
    this.landValue = computeLandValue(this.coverage, size);
    this.rng = createRng(seed * 7919 + 17);
    this.population = new Population(size, seed);
    for (const f of CIVIC_FACTORS) this.population.addFactor(f);
    for (const f of LIFE_FACTORS) this.population.addFactor(f);
    this.traffic = new Traffic(this, this.population);
    // Les routes qui passent la frontière mènent aux emplois des villes voisines.
    this.traffic.gates = this.region.gateJobs;
  }

  /** Nouvelle ville dans une case de région : le terrain se raccorde à celui des voisines. */
  static forRegion(ctx: RegionContext, seed: number, size = MAP_SIZE): Simulation {
    const { x, y } = slotXY(ctx.slot);
    const sim = new Simulation(seed, size, generateRegionTerrain(ctx.regionSeed, x, y, size));
    sim.setRegion(ctx);
    return sim;
  }

  /** Branche (ou débranche) la ville sur sa région et recalcule ce qui en dépend. */
  setRegion(ctx: RegionContext | null): void {
    this.region.ctx = ctx;
    this.updateServices();
    this.population.markRoadsDirty();
    this.updateStats();
  }

  regionStatus(): RegionStatus {
    return this.region.status(this);
  }

  regionReport(): RegionReport {
    return this.region.report(this, this.tickCount);
  }

  /** Source des trajets domicile-travail (par défaut : les foyers de la population). */
  get commuteProvider(): CommuteProvider {
    return this.traffic.provider;
  }

  set commuteProvider(p: CommuteProvider) {
    this.traffic.provider = p;
  }

  /**
   * Statistiques de la ville : la demande résidentielle se calcule sur les
   * logements construits, puis baisse si les habitants sont malheureux ;
   * la population affichée et imposée est celle des foyers installés.
   */
  private updateStats(): void {
    const built = cityStats(this.zones, this.buildings);
    this.demand = computeDemand(built, this.region.regionalDemand(this));
    const fx = this.region.effectDemand();
    this.demand.r = Math.max(-1, Math.min(1, this.demand.r + fx.r));
    this.demand.c = Math.max(-1, Math.min(1, this.demand.c + fx.c));
    this.demand.i = Math.max(-1, Math.min(1, this.demand.i + fx.i));
    const mood = this.population.averageHappiness;
    if (mood !== null && this.demand.r > 0) {
      this.demand.r *= Math.min(1, Math.max(0.2, mood / 60));
    }
    this.stats = { ...built, population: this.population.people };
  }

  /** Recalcule l'électricité et l'eau de toute la carte. */
  private updateServices(): void {
    // Les frontières d'abord : les achats d'électricité et d'eau y entrent.
    this.region.scanBorders(this);
    const r = computeServices(
      this.nets,
      this.zones,
      this.structures,
      this.size,
      this.roads,
      this.region.extraSupply(),
    );
    this.services = r.service;
    this.power = r.power;
    this.water = r.water;
    this.life.structuresChanged(this);
    this.updateCoverage();
    // Appelé après chaque action du joueur : le réseau routier a pu changer.
    this.traffic?.roadsChanged();
  }

  /** Couverture des services publics (ils ont besoin de courant) et valeur du terrain. */
  private updateCoverage(): void {
    this.coverage = computeCoverage(
      this.structures,
      this.modules,
      this.services,
      this.roads,
      this.size,
      this.life.stock,
    );
    this.updateLandValue();
  }

  /** Valeur du terrain : services publics, puis parcs, pollution, délinquance et ordures. */
  private updateLandValue(): void {
    this.landValue = computeLandValue(this.coverage, this.size);
    this.life.adjustLandValue(this.landValue);
    this.districtRules.adjustLandValue(this.districts, this.landValue);
  }

  /** Avance la simulation d'un tick et renvoie le nouvel état. */
  step(): SimSnapshot {
    this.tickCount += 1;
    // Chaque tick examine environ 1/16 de la carte : une zone pousse en quelques secondes.
    const growth = growthStep(
      {
        size: this.size,
        zones: this.zones,
        roads: this.roads,
        services: this.services,
        buildings: this.buildings,
        trees: this.trees,
        landValue: this.landValue,
        blocked: (i) => this.life.blocks(i),
        demandBias: (i, zone) => this.districtRules.demandBias(this, i, zone),
        maxLevel: (i) => this.districtRules.at(this.districts, i).maxLevel,
        denseValue: (i) => this.districtRules.at(this.districts, i).denseValue,
      },
      this.demand,
      this.rng,
      Math.ceil((this.size * this.size) / 16),
    );
    const life = this.life.step(this, this.tickCount);
    if (life.coverageChanged) this.updateCoverage();
    else if (life.layersChanged) this.updateLandValue();
    this.population.step(this, this.tickCount);
    this.updateStats();
    this.traffic.tick();
    // Trajets impossibles ou trop longs : moins de monde veut s'installer. Avec la vraie
    // population, c'est la satisfaction des habitants qui s'en charge (pas de double peine).
    if (this.traffic.provider instanceof FallbackCommutes) {
      this.demand.r = Math.max(-1, this.demand.r - commuteDemandPenalty(this.traffic.stats));
    }
    if (isMonthStart(this.tickCount)) this.closeMonth();
    const snap: SimSnapshot = {
      ...this.snapshot(),
      buildingChanges: [...growth.buildingChanges, ...life.buildingChanges],
      treeChanges: growth.treeChanges,
      events: this.life.events,
      ruinChanges: life.ruinChanges,
    };
    if (life.coverageChanged || life.layersChanged) {
      snap.coverage = this.coverage.slice();
      snap.landValue = this.landValue.slice();
    }
    if (this.life.version !== this.sentLifeVersion) {
      this.sentLifeVersion = this.life.version;
      snap.life = this.life.layers();
    }
    if (this.traffic.version !== this.sentTrafficVersion) {
      this.sentTrafficVersion = this.traffic.version;
      snap.trafficLevels = this.traffic.levels.slice();
      snap.carPaths = this.traffic.carPaths;
    }
    return snap;
  }

  /** Fin du mois : on encaisse les impôts et on paie l'entretien. */
  private closeMonth(): void {
    const report = this.budget.report(this);
    this.funds += report.net;
    this.budget.lastReport = report;
  }

  snapshot(): SimSnapshot {
    return {
      tick: this.tickCount,
      funds: this.funds,
      lastMonthNet: this.budget.lastReport?.net ?? null,
      power: this.power,
      water: this.water,
      population: this.stats.population,
      jobs: this.stats.commercialJobs + this.stats.industrialJobs,
      demand: this.demand,
      traffic: this.traffic.stats,
      happiness: this.population.averageHappiness,
      unemployed: this.population.unemployed,
      buildingChanges: [],
      treeChanges: [],
      fires: this.life.burning(),
      lifeStats: { ...this.life.stats },
      events: [],
      ruinChanges: [],
    };
  }

  /** Fiche d'une tuile pour l'outil de sélection. */
  inspectTile(x: number, y: number): TileReport | null {
    return this.population.inspect(this, x, y, this.tickCount);
  }

  /** Exporte la partie (copie des grilles). */
  toSave(): SaveData {
    const layers: Record<string, Uint8Array> = {};
    for (const name of SAVED_LAYERS) layers[name] = this[name].slice();
    layers.households = this.population.toBytes();
    Object.assign(layers, this.life.saveLayers());
    return {
      version: SAVE_VERSION,
      seed: this.seed,
      size: this.size,
      day: this.tickCount,
      funds: this.funds,
      taxRates: { ...this.budget.taxRates },
      layers,
      districts: this.districtRules.toSave(),
      savedAt: Date.now(),
      gameId: this.gameId,
      summary: { population: this.stats.population },
      ...(this.region.ctx
        ? {
            region: {
              id: this.region.ctx.regionId,
              slot: this.region.ctx.slot,
              name: this.region.ctx.cityName,
            },
          }
        : {}),
    };
  }

  /** Recrée une partie depuis une sauvegarde. L'historique d'annulation repart à zéro. */
  static fromSave(data: SaveData): Simulation {
    const sim = new Simulation(data.seed, data.size);
    sim.gameId = data.gameId;
    sim.tickCount = data.day;
    sim.funds = data.funds;
    for (const [zone, rate] of Object.entries(data.taxRates)) {
      sim.budget.setTaxRate(Number(zone) as keyof typeof data.taxRates, rate);
    }
    for (const name of SAVED_LAYERS) {
      const grid = data.layers[name];
      if (grid && grid.length === sim[name].length) sim[name].set(grid);
    }
    sim.life.load(data.layers);
    sim.districtRules.load(data.districts);
    sim.cleanDistrictMap();
    // Les services se déduisent des réseaux : inutile de les sauvegarder.
    sim.updateServices();
    const households = data.layers.households;
    if (households) sim.population.loadBytes(households);
    sim.updateStats();
    sim.traffic.computeNow();
    sim.life.computeNow(sim);
    sim.updateLandValue();
    return sim;
  }

  buildRoad(from: Tile, to: Tile, type: BuiltRoad = RoadType.Street): ActionResult {
    const path = planLine(from, to).filter((t) => inBounds(t.x, t.y, this.size));
    if (path.some(({ x, y }) => this.structures[tileIndex(x, y, this.size)])) {
      return this.refuse('Un bâtiment est sur le passage', 0);
    }
    const cost = roadPathCost(path, this.terrain, this.roads, this.size, type);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    // La route abat les arbres et remplace la zone qui se trouvait là.
    const edits = this.edits();
    for (const { x, y } of path) {
      const i = tileIndex(x, y, this.size);
      edits.set('roads', i, type);
      edits.set('trees', i, 0);
      edits.set('zones', i, 0);
    }
    return this.commit(edits, cost);
  }

  bulldoze(from: Tile, to: Tile): ActionResult {
    const area = planRect(from, to).filter((t) => inBounds(t.x, t.y, this.size));
    // Un bâtiment touché est démoli en entier.
    const buildings = new Map<number, Tile[]>();
    for (const { x, y } of area) {
      const v = this.structures[tileIndex(x, y, this.size)] ?? 0;
      const type = structureType(v);
      if (type === Structure.None) continue;
      const o = structureOrigin(v, x, y);
      buildings.set(tileIndex(o.x, o.y, this.size), footprint(type, o.x, o.y));
    }
    let netTiles = 0;
    for (const { x, y } of area) if (this.nets[tileIndex(x, y, this.size)]) netTiles++;
    let demolish = 0;
    for (const [i] of buildings) {
      const type = structureType(this.structures[i] ?? 0);
      if (type !== Structure.None) demolish += STRUCTURES[type].cost / 10;
    }
    const cost =
      bulldozeCost(area, this.roads, this.size) +
      this.dezoneCost(area) +
      netTiles * BULLDOZE_NET_COST +
      demolish;
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    const edits = this.edits();
    for (const { x, y } of area) {
      const i = tileIndex(x, y, this.size);
      edits.set('roads', i, 0);
      edits.set('zones', i, 0);
      edits.set('nets', i, 0);
    }
    for (const [origin, tiles] of buildings) {
      edits.set('modules', origin, 0);
      for (const { x, y } of tiles) edits.set('structures', tileIndex(x, y, this.size), 0);
    }
    return this.commit(edits, cost);
  }

  /** Trace une zone sur le rectangle entre deux tuiles (hors eau et routes). */
  zone(from: Tile, to: Tile, zone: Zone): ActionResult {
    const area = planRect(from, to).filter(({ x, y }) => {
      if (!inBounds(x, y, this.size)) return false;
      const i = tileIndex(x, y, this.size);
      return !this.structures[i] && !((this.nets[i] ?? 0) & Net.PowerLine);
    });
    const targets = zoneTargets(area, zone, this.terrain, this.roads, this.zones, this.size);
    const cost = zoneCost(area, zone, this.terrain, this.roads, this.zones, this.size);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    const edits = this.edits();
    for (const { x, y } of targets) edits.set('zones', tileIndex(x, y, this.size), zone);
    return this.commit(edits, cost);
  }

  /** Pose une ligne électrique (Net.PowerLine) ou un tuyau (Net.WaterPipe) en ligne ou en L. */
  layNet(bit: number, from: Tile, to: Tile): ActionResult {
    const path = planLine(from, to).filter(({ x, y }) =>
      canLayNet(bit, x, y, this.terrain, this.structures, this.size),
    );
    const cost = netCost(bit, path, this.terrain, this.nets, this.structures, this.size);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    const edits = this.edits();
    for (const { x, y } of path) {
      const i = tileIndex(x, y, this.size);
      edits.set('nets', i, (this.nets[i] ?? 0) | bit);
      if (bit === Net.PowerLine) {
        // Les pylônes prennent la place de la zone et des arbres.
        edits.set('zones', i, 0);
        edits.set('trees', i, 0);
      }
    }
    return this.commit(edits, cost);
  }

  /** Construit une centrale ou une pompe avec son coin haut en `at`. */
  placeStructure(type: Exclude<Structure, 0>, at: Tile): ActionResult {
    const problem = placementProblem(
      type,
      at.x,
      at.y,
      this.terrain,
      this.roads,
      this.structures,
      this.size,
    );
    if (problem) return this.refuse(problem, 0);
    const cost = STRUCTURES[type].cost;
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    const edits = this.edits();
    // Le chantier dégage aussi une tuile d'arbres tout autour.
    const n = STRUCTURES[type].size;
    for (let y = at.y - 1; y <= at.y + n; y++) {
      for (let x = at.x - 1; x <= at.x + n; x++) {
        if (inBounds(x, y, this.size)) edits.set('trees', tileIndex(x, y, this.size), 0);
      }
    }
    for (const { x, y } of footprint(type, at.x, at.y)) {
      const i = tileIndex(x, y, this.size);
      edits.set('structures', i, encodeStructure(type, x - at.x, y - at.y));
      edits.set('zones', i, 0);
      edits.set('nets', i, 0);
      edits.set('trees', i, 0);
    }
    return this.commit(edits, cost);
  }

  /** Installe un module sur le bâtiment de service qui occupe la tuile `at`. */
  addModule(at: Tile, module: number): ActionResult {
    if (!inBounds(at.x, at.y, this.size)) return this.refuse('Hors de la carte', 0);
    const v = this.structures[tileIndex(at.x, at.y, this.size)] ?? 0;
    const type = structureType(v);
    if (!isCivic(type)) return this.refuse('Pas de bâtiment de service ici', 0);
    const spec = CIVIC[type as CivicStructure].modules[module];
    if (!spec) return this.refuse('Module inconnu', 0);
    const o = structureOrigin(v, at.x, at.y);
    const i = tileIndex(o.x, o.y, this.size);
    const bits = this.modules[i] ?? 0;
    if (bits & (1 << module)) return this.refuse('Module déjà installé', 0);
    if (spec.cost > this.funds) return this.refuse('Pas assez d’argent', spec.cost);
    const edits = this.edits();
    edits.set('modules', i, bits | (1 << module));
    return this.commit(edits, spec.cost);
  }

  // ---------------------------------------------------------------- quartiers

  /** Peint le quartier `id` (0 = retirer du quartier) sur le rectangle, hors de l'eau. Gratuit. */
  paintDistrict(from: Tile, to: Tile, id: number): ActionResult {
    if (id !== 0 && !this.districtRules.get(id)) return this.refuse('Quartier inconnu', 0);
    const edits = this.edits();
    for (const { x, y } of planRect(from, to)) {
      if (!inBounds(x, y, this.size)) continue;
      const i = tileIndex(x, y, this.size);
      if (id !== 0 && this.terrain[i] === Terrain.Water) continue;
      edits.set('districts', i, id);
    }
    return this.commit(edits, 0, true);
  }

  /** Crée un quartier vide. */
  createDistrict(name?: string): number | null {
    return this.districtRules.create(name)?.id ?? null;
  }

  /** Supprime un quartier et efface ses tuiles. Renvoie les tuiles effacées [index, 0…]. */
  deleteDistrict(id: number): number[] {
    if (!this.districtRules.remove(id)) return [];
    const changes: number[] = [];
    for (let i = 0; i < this.districts.length; i++) {
      if (this.districts[i] === id) {
        this.districts[i] = 0;
        changes.push(i, 0);
      }
    }
    this.updateLandValue();
    return changes;
  }

  renameDistrict(id: number, name: string): boolean {
    return this.districtRules.rename(id, name);
  }

  setDistrictTax(id: number, zone: TaxedZone, rate: number | null): boolean {
    return this.districtRules.setTaxRate(id, zone, rate);
  }

  /** Prend ou abroge une ordonnance ; la valeur du terrain est recalculée. */
  setDistrictPolicy(id: number, policy: PolicyId, on: boolean): boolean {
    const ok = this.districtRules.setPolicy(id, policy, on);
    if (ok) this.updateLandValue();
    return ok;
  }

  districtInfo(): DistrictInfo {
    return this.districtRules.info(this);
  }

  /** Efface de la carte les numéros qui ne correspondent à aucun quartier. */
  private cleanDistrictMap(): void {
    for (let i = 0; i < this.districts.length; i++) {
      const id = this.districts[i] ?? 0;
      if (id && !this.districtRules.get(id)) this.districts[i] = 0;
    }
  }

  /** Coût pour effacer les zones présentes dans la zone. */
  private dezoneCost(area: readonly Tile[]): number {
    let n = 0;
    for (const { x, y } of area) if (this.zones[tileIndex(x, y, this.size)]) n++;
    return n * DEZONE_COST;
  }

  undo(): ActionResult {
    const entry = this.history.pop();
    if (!entry) return this.refuse('Rien à annuler', 0);
    const changes = emptyChanges();
    for (const layer of LAYERS) {
      const prev = entry.previous[layer];
      // On restaure dans l'ordre inverse pour retrouver la toute première valeur.
      for (let k = prev.length - 2; k >= 0; k -= 2) {
        const i = prev[k] ?? 0;
        const v = prev[k + 1] ?? 0;
        this[layer][i] = v;
        changes[layer].push(i, v);
      }
    }
    this.funds += entry.cost;
    // Un quartier supprimé depuis ne revient pas avec l'annulation.
    for (let k = 0; k < changes.districts.length; k += 2) {
      const i = changes.districts[k] ?? 0;
      if (!this.districtRules.get(this.districts[i] ?? 0)) {
        this.districts[i] = 0;
        changes.districts[k + 1] = 0;
      }
    }
    this.updateServices();
    this.population.markRoadsDirty();
    return this.result(-entry.cost, changes);
  }

  /** Prépare un lot de modifications, appliquées et mémorisées ensemble. */
  private edits() {
    const previous = emptyChanges();
    const changes = emptyChanges();
    return {
      previous,
      changes,
      set: (layer: Layer, i: number, value: number) => {
        const grid = this[layer];
        const old = grid[i] ?? 0;
        if (old === value) return;
        previous[layer].push(i, old);
        grid[i] = value;
        changes[layer].push(i, value);
        // Changer ou effacer la zone rase le bâtiment qui y avait poussé.
        if (layer === 'zones') {
          const b = this.buildings[i] ?? 0;
          if (b) {
            previous.buildings.push(i, b);
            this.buildings[i] = 0;
            changes.buildings.push(i, 0);
          }
        }
      },
    };
  }

  /**
   * Applique un lot de modifications. `light` : seule la carte des quartiers a changé,
   * inutile de recalculer réseaux, couverture et trafic (seulement la valeur du terrain).
   */
  private commit(
    edits: { previous: Changes; changes: Changes },
    cost: number,
    light = false,
  ): ActionResult {
    const changed = LAYERS.some((l) => edits.changes[l].length > 0);
    if (!changed) return this.result(0, edits.changes);
    this.funds -= cost;
    this.history.push({ previous: edits.previous, cost });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
    if (light) {
      this.updateLandValue();
      return this.result(cost, edits.changes);
    }
    this.updateServices();
    this.population.markRoadsDirty();
    return this.result(cost, edits.changes);
  }

  private result(cost: number, changes: Changes): ActionResult {
    return {
      ok: true,
      cost,
      funds: this.funds,
      roadChanges: changes.roads,
      treeChanges: changes.trees,
      zoneChanges: changes.zones,
      netChanges: changes.nets,
      structureChanges: changes.structures,
      buildingChanges: changes.buildings,
      moduleChanges: changes.modules,
      districtChanges: changes.districts,
      services: this.services,
      coverage: this.coverage,
      landValue: this.landValue,
    };
  }

  private refuse(reason: string, cost: number): ActionResult {
    return {
      ok: false,
      reason,
      cost,
      funds: this.funds,
      roadChanges: [],
      treeChanges: [],
      zoneChanges: [],
      netChanges: [],
      structureChanges: [],
      buildingChanges: [],
      moduleChanges: [],
      districtChanges: [],
    };
  }
}
