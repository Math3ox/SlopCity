import type { ActionResult, SimSnapshot } from '../shared/api';
import { type Tile, bulldozeCost, planLine, planRect, roadPathCost } from '../shared/roads';
import { MAP_SIZE, inBounds, tileIndex } from '../shared/world';
import { generateTerrain, generateTrees } from './mapgen';

/** Argent au début d'une partie, en §. */
export const START_FUNDS = 20_000;
/** Nombre d'actions qu'on peut annuler. */
const HISTORY_LIMIT = 50;

interface HistoryEntry {
  /** Routes précédentes : [index, ancienne valeur…]. */
  previous: number[];
  /** Arbres abattus : [index, ancienne densité…]. */
  previousTrees: number[];
  cost: number;
}

/**
 * Cœur de la simulation, sans dépendance au navigateur ni à PixiJS,
 * pour pouvoir le tester avec Vitest.
 */
export class Simulation {
  private tickCount = 0;
  readonly size: number;
  readonly terrain: Uint8Array;
  readonly roads: Uint8Array;
  readonly trees: Uint8Array;
  funds = START_FUNDS;
  private readonly history: HistoryEntry[] = [];

  constructor(seed = 1, size = MAP_SIZE) {
    this.size = size;
    this.terrain = generateTerrain(seed, size);
    this.roads = new Uint8Array(size * size);
    this.trees = generateTrees(seed, this.terrain, size);
  }

  /** Avance la simulation d'un tick et renvoie le nouvel état. */
  step(): SimSnapshot {
    this.tickCount += 1;
    return this.snapshot();
  }

  snapshot(): SimSnapshot {
    return { tick: this.tickCount, funds: this.funds };
  }

  buildRoad(from: Tile, to: Tile): ActionResult {
    const path = planLine(from, to).filter((t) => inBounds(t.x, t.y, this.size));
    const cost = roadPathCost(path, this.terrain, this.roads, this.size);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    return this.apply(path, 1, cost, true);
  }

  bulldoze(from: Tile, to: Tile): ActionResult {
    const area = planRect(from, to).filter((t) => inBounds(t.x, t.y, this.size));
    const cost = bulldozeCost(area, this.roads, this.size);
    if (cost > this.funds) return this.refuse('Pas assez d’argent', cost);
    return this.apply(area, 0, cost);
  }

  undo(): ActionResult {
    const entry = this.history.pop();
    if (!entry) return this.refuse('Rien à annuler', 0);
    const roadChanges: number[] = [];
    for (let k = 0; k < entry.previous.length; k += 2) {
      const i = entry.previous[k] ?? 0;
      const v = entry.previous[k + 1] ?? 0;
      this.roads[i] = v;
      roadChanges.push(i, v);
    }
    const treeChanges: number[] = [];
    for (let k = 0; k < entry.previousTrees.length; k += 2) {
      const i = entry.previousTrees[k] ?? 0;
      const v = entry.previousTrees[k + 1] ?? 0;
      this.trees[i] = v;
      treeChanges.push(i, v);
    }
    this.funds += entry.cost;
    return { ok: true, cost: -entry.cost, funds: this.funds, roadChanges, treeChanges };
  }

  /**
   * Écrit `value` dans le calque des routes sur ces tuiles. Avec `clearTrees`,
   * abat aussi les arbres qui s'y trouvent.
   */
  private apply(
    tiles: readonly Tile[],
    value: number,
    cost: number,
    clearTrees = false,
  ): ActionResult {
    const previous: number[] = [];
    const roadChanges: number[] = [];
    const previousTrees: number[] = [];
    const treeChanges: number[] = [];
    for (const { x, y } of tiles) {
      const i = tileIndex(x, y, this.size);
      const old = this.roads[i] ?? 0;
      if (old === value) continue;
      previous.push(i, old);
      this.roads[i] = value;
      roadChanges.push(i, value);
      const tree = this.trees[i] ?? 0;
      if (clearTrees && tree) {
        previousTrees.push(i, tree);
        this.trees[i] = 0;
        treeChanges.push(i, 0);
      }
    }
    if (roadChanges.length === 0) {
      return { ok: true, cost: 0, funds: this.funds, roadChanges, treeChanges };
    }
    this.funds -= cost;
    this.history.push({ previous, previousTrees, cost });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
    return { ok: true, cost, funds: this.funds, roadChanges, treeChanges };
  }

  private refuse(reason: string, cost: number): ActionResult {
    return { ok: false, reason, cost, funds: this.funds, roadChanges: [], treeChanges: [] };
  }
}
