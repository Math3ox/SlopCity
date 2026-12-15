import type { ActionResult, SimSnapshot } from '../shared/api';
import { isMonthStart } from '../shared/calendar';
import { SAVE_VERSION, type SaveData } from '../shared/save';
import { type Tile, bulldozeCost, planLine, planRect, roadPathCost } from '../shared/roads';
import { MAP_SIZE, inBounds, tileIndex } from '../shared/world';
import { DEZONE_COST, type Zone, zoneCost, zoneTargets } from '../shared/zones';
import { Budget } from './budget';
import { generateTerrain, generateTrees } from './mapgen';

/** Argent au début d'une partie, en §. */
export const START_FUNDS = 20_000;
/** Nombre d'actions qu'on peut annuler. */
const HISTORY_LIMIT = 50;

/** Calques modifiables par le joueur. */
type Layer = 'roads' | 'trees' | 'zones';
const LAYERS: readonly Layer[] = ['roads', 'trees', 'zones'];

/** Grilles écrites dans les sauvegardes. Ajouter ici chaque nouveau calque. */
const SAVED_LAYERS = ['terrain', 'roads', 'trees', 'zones'] as const;

/** Modifications par calque, à plat : [index, valeur, index, valeur…]. */
type Changes = Record<Layer, number[]>;

function emptyChanges(): Changes {
  return { roads: [], trees: [], zones: [] };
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
  funds = START_FUNDS;
  readonly budget = new Budget();
  private readonly history: HistoryEntry[] = [];

  constructor(seed = 1, size = MAP_SIZE) {
    this.seed = seed;
    this.size = size;
    this.terrain = generateTerrain(seed, size);
    this.roads = new Uint8Array(size * size);
    this.trees = generateTrees(seed, this.terrain, size);
    this.zones = new Uint8Array(size * size);
  }

  /** Avance la simulation d'un tick et renvoie le nouvel état. */
  step(): SimSnapshot {
    this.tickCount += 1;
    if (isMonthStart(this.tickCount)) this.closeMonth();
    return this.snapshot();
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
    };
  }

  /** Exporte la partie (copie des grilles). */
  toSave(): SaveData {
    const layers: Record<string, Uint8Array> = {};
    for (const name of SAVED_LAYERS) layers[name] = this[name].slice();
    return {
      version: SAVE_VERSION,
      seed: this.seed,
      size: this.size,
      day: this.tickCount,
      funds: this.funds,
      taxRates: { ...this.budget.taxRates },
      layers,
      savedAt: Date.now(),
    };
  }

  /** Recrée une partie depuis une sauvegarde. L'historique d'annulation repart à zéro. */
  static fromSave(data: SaveData): Simulation {
    const sim = new Simulation(data.seed, data.size);
    sim.tickCount = data.day;
    sim.funds = data.funds;
    for (const [zone, rate] of Object.entries(data.taxRates)) {
      sim.budget.setTaxRate(Number(zone) as keyof typeof data.taxRates, rate);
    }
    for (const name of SAVED_LAYERS) {
      const grid = data.layers[name];
      if (grid && grid.length === sim[name].length) sim[name].set(grid);
    }
    return sim;
  }

  buildRoad(from: Tile, to: Tile): ActionResult {
    const path = planLine(from, to).filter((t) => inBounds(t.x, t.y, this.size));
    const cost = roadPathCost(path, this.terrain, this.roads, this.size);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    // La route abat les arbres et remplace la zone qui se trouvait là.
    const edits = this.edits();
    for (const { x, y } of path) {
      const i = tileIndex(x, y, this.size);
      edits.set('roads', i, 1);
      edits.set('trees', i, 0);
      edits.set('zones', i, 0);
    }
    return this.commit(edits, cost);
  }

  bulldoze(from: Tile, to: Tile): ActionResult {
    const area = planRect(from, to).filter((t) => inBounds(t.x, t.y, this.size));
    const cost = bulldozeCost(area, this.roads, this.size) + this.dezoneCost(area);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    const edits = this.edits();
    for (const { x, y } of area) {
      const i = tileIndex(x, y, this.size);
      edits.set('roads', i, 0);
      edits.set('zones', i, 0);
    }
    return this.commit(edits, cost);
  }

  /** Trace une zone sur le rectangle entre deux tuiles (hors eau et routes). */
  zone(from: Tile, to: Tile, zone: Zone): ActionResult {
    const area = planRect(from, to);
    const targets = zoneTargets(area, zone, this.terrain, this.roads, this.zones, this.size);
    const cost = zoneCost(area, zone, this.terrain, this.roads, this.zones, this.size);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    const edits = this.edits();
    for (const { x, y } of targets) edits.set('zones', tileIndex(x, y, this.size), zone);
    return this.commit(edits, cost);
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
      },
    };
  }

  private commit(edits: { previous: Changes; changes: Changes }, cost: number): ActionResult {
    const changed = LAYERS.some((l) => edits.changes[l].length > 0);
    if (!changed) return this.result(0, edits.changes);
    this.funds -= cost;
    this.history.push({ previous: edits.previous, cost });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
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
    };
  }
}
