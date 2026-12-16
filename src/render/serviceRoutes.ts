import { type CivicBuilding, civicStats } from '../shared/civic';
import { roadsConnect, servesBuildings } from '../shared/traffic';
import { STRUCTURES } from '../shared/utilities';

/**
 * Itinéraires des véhicules de service (pompiers, police, ambulances, bennes) : parcours en
 * largeur sur les routes, depuis la tuile visée jusqu'à la route qui dessert un bâtiment de
 * service. Calcul fait seulement au départ d'un véhicule, donc rare et bon marché.
 */

/** Longueur maximale d'un trajet, en cases. */
export const MAX_ROUTE = 90;

/** Cases de route (rue ou avenue) qui touchent l'emprise d'un bâtiment, diagonales comprises. */
export function accessRoads(
  roads: Uint8Array,
  size: number,
  x0: number,
  y0: number,
  n: number,
): number[] {
  const out: number[] = [];
  for (let y = y0 - 1; y <= y0 + n; y++) {
    for (let x = x0 - 1; x <= x0 + n; x++) {
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const inside = x >= x0 && x < x0 + n && y >= y0 && y < y0 + n;
      if (inside) continue;
      const i = y * size + x;
      if (servesBuildings(roads[i] ?? 0)) out.push(i);
    }
  }
  return out;
}

/** Le bâtiment de service couvre-t-il cette tuile (rayon de couverture, modules compris) ? */
export function covers(b: CivicBuilding, tile: number, size: number, margin = 1): boolean {
  const half = STRUCTURES[b.type].size / 2;
  const tx = (tile % size) + 0.5;
  const ty = Math.floor(tile / size) + 0.5;
  const { radius } = civicStats(b.type, b.modules);
  return Math.hypot(tx - (b.at.x + half), ty - (b.at.y + half)) <= radius + margin;
}

export interface Route {
  /** Bâtiment de départ (indice dans la liste donnée). */
  from: number;
  /** Cases de route, du bâtiment de service vers la destination. */
  path: Int32Array;
}

/** Tampons réutilisés d'un parcours à l'autre. */
export class RoutePlanner {
  private readonly seen: Uint32Array;
  private readonly prev: Int32Array;
  private readonly dist: Uint16Array;
  private readonly queue: Int32Array;
  private stamp = 0;

  constructor(
    private readonly roads: Uint8Array,
    private readonly size: number,
  ) {
    const n = size * size;
    this.seen = new Uint32Array(n);
    this.prev = new Int32Array(n);
    this.dist = new Uint16Array(n);
    this.queue = new Int32Array(n);
  }

  /**
   * Itinéraire le plus court depuis l'un des bâtiments `stations` (dont `accept` dit s'il peut
   * partir) jusqu'à une route qui dessert la tuile `target`. Undefined si aucun n'y arrive.
   */
  fromNearest(
    target: number,
    stations: readonly CivicBuilding[],
    accept: (k: number) => boolean,
  ): Route | undefined {
    const { roads, size } = this;
    // Route d'accès de chaque bâtiment candidat.
    const owner = new Map<number, number>();
    stations.forEach((b, k) => {
      if (!accept(k)) return;
      for (const r of accessRoads(roads, size, b.at.x, b.at.y, STRUCTURES[b.type].size)) {
        if (!owner.has(r)) owner.set(r, k);
      }
    });
    if (owner.size === 0) return undefined;
    const tx = target % size;
    const ty = Math.floor(target / size);
    const starts = accessRoads(roads, size, tx, ty, 1);
    const end = this.search(starts, (i) => owner.has(i));
    if (end === undefined) return undefined;
    return { from: owner.get(end) ?? 0, path: this.trace(end) };
  }

  /** Itinéraire d'une route de départ quelconque vers la route desservant `target`. */
  between(fromRoads: readonly number[], target: number): Int32Array | undefined {
    const size = this.size;
    const starts = accessRoads(this.roads, size, target % size, Math.floor(target / size), 1);
    const goal = new Set(fromRoads);
    const end = this.search(starts, (i) => goal.has(i));
    return end === undefined ? undefined : this.trace(end);
  }

  /** Parcours en largeur depuis `starts` ; renvoie la première case qui satisfait `done`. */
  private search(starts: readonly number[], done: (i: number) => boolean): number | undefined {
    const { roads, size, seen, prev, dist, queue } = this;
    this.stamp += 1;
    const s = this.stamp;
    let head = 0;
    let tail = 0;
    for (const i of starts) {
      if (seen[i] === s) continue;
      seen[i] = s;
      prev[i] = -1;
      dist[i] = 0;
      queue[tail++] = i;
    }
    while (head < tail) {
      const i = queue[head++] ?? 0;
      if (done(i)) return i;
      const d = dist[i] ?? 0;
      if (d >= MAX_ROUTE) continue;
      const x = i % size;
      const here = roads[i] ?? 0;
      const next = [x + 1 < size ? i + 1 : -1, x > 0 ? i - 1 : -1, i + size, i - size];
      for (const j of next) {
        if (j < 0 || j >= roads.length || seen[j] === s) continue;
        if (!roadsConnect(here, roads[j] ?? 0)) continue;
        seen[j] = s;
        prev[j] = i;
        dist[j] = d + 1;
        queue[tail++] = j;
      }
    }
    return undefined;
  }

  /** Chemin de `end` (côté bâtiment de service) jusqu'au point de départ de la recherche. */
  private trace(end: number): Int32Array {
    const out: number[] = [];
    for (let i = end; i !== -1; i = this.prev[i] ?? -1) out.push(i);
    return Int32Array.from(out);
  }
}
