import type { Commute, CommuteProvider } from '../shared/commute';
import {
  type CarPaths,
  type TrafficStats,
  RoadType,
  roadSpec,
  roadsConnect,
  servesBuildings,
  trafficLevel,
} from '../shared/traffic';
import { Zone } from '../shared/zones';
import { CAPACITY, ROAD_REACH } from './growth';

/** Lieu de travail « n'importe quel emploi libre » : le trafic choisit le plus proche. */
export const ANY_JOB = -1;
/** Part des habitants qui vont travailler (même règle que la demande RCI). */
export const WORKER_SHARE = 0.5;

/** Longueur d'une case, en mètres. */
const TILE_M = 16;
/** Temps fixe d'un trajet porte à porte : sortir, se garer, marcher (s). */
const DOOR_S = 180;
/** Congestion : formule BPR, temps × (1 + 0,15 × (charge / capacité)⁴), ratio borné. */
const BPR_ALPHA = 0.15;
const MAX_RATIO = 3;
/**
 * Lissage d'un calcul à l'autre : sans lui, tout le monde change d'itinéraire en même
 * temps et les bouchons sautent d'une rue à l'autre chaque semaine.
 */
const SMOOTHING = 0.5;
/** Points de départ traités à chaque tick au plus : le calcul est étalé sur plusieurs jours. */
export const ORIGINS_PER_TICK = 64;
/** Temps de calcul maximal par tick (ms), pour laisser la main au reste de la simulation. */
export const TICK_BUDGET_MS = 4;
/** Nombre d'itinéraires gardés pour animer les voitures à l'écran. */
export const SAMPLE_PATHS = 256;
/** Un nouveau calcul complet démarre au plus tous les 7 jours. */
export const CYCLE_MIN_TICKS = 7;

/** Trajets de repli tant que la population détaillée n'existe pas : chaque logement envoie ses actifs vers l'emploi libre le plus proche. */
export class FallbackCommutes implements CommuteProvider {
  constructor(
    private readonly zones: Uint8Array,
    private readonly buildings: Uint8Array,
  ) {}

  commutes(): Commute[] {
    const out: Commute[] = [];
    const cap = CAPACITY[Zone.Residential] ?? [];
    for (let i = 0; i < this.zones.length; i++) {
      if (this.zones[i] !== Zone.Residential) continue;
      const people = Math.round((cap[this.buildings[i] ?? 0] ?? 0) * WORKER_SHARE);
      if (people > 0) out.push({ home: i, work: ANY_JOB, people });
    }
    return out;
  }
}

/** Table : la voie de ce type dessert-elle les bâtiments ? (servesBuildings, en accès direct) */
const SERVES = Uint8Array.from({ length: 256 }, (_, t) => (servesBuildings(t) ? 1 : 0));

/** Décalages du carré de desserte, triés par distance croissante (Manhattan). */
const REACH_OFFSETS: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let dy = -ROAD_REACH; dy <= ROAD_REACH; dy++) {
    for (let dx = -ROAD_REACH; dx <= ROAD_REACH; dx++) if (dx || dy) out.push([dx, dy]);
  }
  return out.sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]));
})();

interface Cycle {
  /** Départs (case de route) → destinations (case de route ou ANY_JOB) → actifs. */
  groups: Map<number, Map<number, number>>;
  origins: number[];
  next: number;
  /** Emplois encore libres par case de route d'accès (pour ANY_JOB). */
  jobsLeft: Float32Array;
  /** Total des emplois encore libres : à zéro, inutile de chercher. */
  jobsTotal: number;
  load: Float32Array;
  seconds: number;
  commuters: number;
  stranded: number;
  jobless: number;
  /** Itinéraires tirés au sort, chacun avec sa clé de tirage (échantillon pondéré). */
  samples: { key: number; path: Int32Array; people: number }[];
}

export interface TrafficWorld {
  size: number;
  roads: Uint8Array;
  zones: Uint8Array;
  buildings: Uint8Array;
}

/**
 * Circulation domicile-travail. Chaque actif va de la route la plus proche de son
 * logement à celle de son travail par le chemin le plus rapide (Dijkstra), en tenant
 * compte des bouchons du calcul précédent. On en déduit la charge de chaque case.
 */
export class Traffic {
  provider: CommuteProvider;
  /** Actifs passés sur chaque case pendant le dernier calcul complet. */
  load: Float32Array;
  /** Niveau de trafic par case, 0 à 255 (voir trafficLevel). */
  levels: Uint8Array;
  /** Multiplicateur de temps de parcours dû aux bouchons, par case. */
  private readonly slowdown: Float32Array;
  /** Temps pour traverser chaque case (s), figé au début de chaque calcul. */
  private readonly cost: Float32Array;
  stats: TrafficStats = {
    averageMinutes: 0,
    commuters: 0,
    stranded: 0,
    jobless: 0,
    jammedTiles: 0,
  };
  /** Augmente à chaque calcul complet terminé. */
  version = 0;
  /** Itinéraires échantillonnés au dernier calcul, pour les voitures. */
  carPaths: CarPaths = { tiles: new Int32Array(0), people: new Float32Array(0) };
  /** Cases-portes vers les villes voisines (non nulles) : des destinations même sur autoroute. */
  gates: Uint16Array | undefined;
  private seed = 12345;
  private components: Int32Array | undefined;
  private cycle: Cycle | undefined;
  private ticksSinceStart = 0;
  /** Durées connues entre deux cases de route (s), issues du dernier calcul. */
  private times = new Map<number, number>();
  private nextTimes = new Map<number, number>();

  // Tampons de Dijkstra, réutilisés d'un départ à l'autre.
  private readonly dist: Float32Array;
  private readonly parent: Int32Array;
  private readonly seen: Uint32Array;
  private readonly done: Uint32Array;
  private gen = 0;
  private heapNodes: Int32Array;
  private heapKeys: Float32Array;

  constructor(
    private readonly w: TrafficWorld,
    provider?: CommuteProvider,
  ) {
    const n = w.size * w.size;
    this.provider = provider ?? new FallbackCommutes(w.zones, w.buildings);
    this.load = new Float32Array(n);
    this.levels = new Uint8Array(n);
    this.slowdown = new Float32Array(n).fill(1);
    this.cost = new Float32Array(n);
    this.dist = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.done = new Uint32Array(n);
    this.heapNodes = new Int32Array(n * 4 + 16);
    this.heapKeys = new Float32Array(n * 4 + 16);
  }

  /** Avance le calcul d'un tick. Renvoie true quand un calcul complet vient de se terminer. */
  tick(): boolean {
    this.ticksSinceStart++;
    if (!this.cycle) {
      if (this.version > 0 && this.ticksSinceStart < CYCLE_MIN_TICKS) return false;
      this.startCycle();
    }
    return this.advance(ORIGINS_PER_TICK);
  }

  /** Calcule tout d'un coup (tests, chargement d'une partie). */
  computeNow(): void {
    this.cycle = undefined;
    this.startCycle();
    this.advance(Infinity);
  }

  /** Durée en minutes d'un trajet porte à porte, ou Infinity s'il n'y a pas de route. */
  commuteTime(home: number, work: number): number {
    const a = this.accessOf(home);
    const b = this.accessOf(work);
    if (a < 0 || b < 0) return Infinity;
    const known = this.times.get(a * this.w.size * this.w.size + b);
    if (known !== undefined) return (known + DOOR_S) / 60;
    // Pas encore calculé : on route ce trajet seul, sans toucher à la charge.
    // Pas sur le même morceau de réseau : inutile de chercher.
    const ca = this.componentOf(a);
    if (ca !== this.componentOf(b)) return Infinity;
    const s = this.route(a, b);
    return s === Infinity ? Infinity : (s + DOOR_S) / 60;
  }

  /** Case de route qui dessert la tuile, la plus proche, ou -1. */
  accessOf(tile: number): number {
    const { size, roads } = this.w;
    if (SERVES[roads[tile] ?? 0] || this.gates?.[tile]) return tile;
    const x = tile % size;
    const y = Math.floor(tile / size);
    // Voisines rangées de la plus proche à la plus lointaine : on s'arrête à la première route.
    for (const [dx, dy] of REACH_OFFSETS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const j = ny * size + nx;
      if (SERVES[roads[j] ?? 0]) return j;
    }
    return -1;
  }

  /**
   * Morceau de réseau routier (composante connexe) de la case de route, renuméroté après
   * chaque changement des routes.
   */
  private componentOf(node: number): number {
    if (!this.components) {
      this.components = labelComponents(this.w.roads, this.w.size);
    }
    return this.components[node] ?? 0;
  }

  /** À appeler quand le joueur modifie les routes. */
  roadsChanged(): void {
    this.components = undefined;
  }

  private startCycle(): void {
    const { size, zones, buildings } = this.w;
    const n = size * size;
    this.ticksSinceStart = 0;
    this.components = undefined;
    this.updateCosts();
    const groups = new Map<number, Map<number, number>>();
    let stranded = 0;
    let wantsAnyJob = false;
    for (const c of this.provider.commutes()) {
      if (c.people <= 0) continue;
      const from = this.accessOf(c.home);
      const to = c.work === ANY_JOB ? ANY_JOB : this.accessOf(c.work);
      if (from < 0 || (c.work !== ANY_JOB && to < 0)) {
        stranded += c.people;
        continue;
      }
      if (to === ANY_JOB) wantsAnyJob = true;
      let dests = groups.get(from);
      if (!dests) groups.set(from, (dests = new Map()));
      dests.set(to, (dests.get(to) ?? 0) + c.people);
    }
    const jobsLeft = new Float32Array(n);
    let jobsTotal = 0;
    if (wantsAnyJob) {
      for (let i = 0; i < n; i++) {
        const z = zones[i] ?? 0;
        if (z !== Zone.Commercial && z !== Zone.Industrial) continue;
        const jobs = CAPACITY[z]?.[buildings[i] ?? 0] ?? 0;
        if (!jobs) continue;
        const a = this.accessOf(i);
        if (a < 0) continue;
        jobsLeft[a] = (jobsLeft[a] ?? 0) + jobs;
        jobsTotal += jobs;
      }
    }
    this.nextTimes = new Map();
    this.cycle = {
      groups,
      origins: [...groups.keys()].sort((a, b) => a - b),
      next: 0,
      jobsLeft,
      jobsTotal,
      load: new Float32Array(n),
      seconds: 0,
      commuters: 0,
      stranded,
      jobless: 0,
      samples: [],
    };
  }

  private advance(budget: number): boolean {
    const c = this.cycle;
    if (!c) return false;
    const end = Math.min(c.origins.length, c.next + budget);
    const deadline = budget === Infinity ? Infinity : performance.now() + TICK_BUDGET_MS;
    while (c.next < end) {
      const origin = c.origins[c.next++] ?? 0;
      this.routeGroup(origin, c.groups.get(origin) ?? new Map(), c);
      if (performance.now() > deadline) break;
    }
    if (c.next < c.origins.length) return false;
    this.finish(c);
    return true;
  }

  private finish(c: Cycle): void {
    const { roads } = this.w;
    let jammed = 0;
    const blend = this.version > 0 ? SMOOTHING : 1;
    for (let i = 0; i < c.load.length; i++) {
      const spec = roadSpec(roads[i] ?? 0);
      const load = spec ? (this.load[i] ?? 0) * (1 - blend) + (c.load[i] ?? 0) * blend : 0;
      c.load[i] = load;
      if (!spec) {
        this.slowdown[i] = 1;
        this.levels[i] = 0;
        continue;
      }
      const ratio = Math.min(MAX_RATIO, load / spec.capacity);
      this.slowdown[i] = 1 + BPR_ALPHA * ratio ** 4;
      this.levels[i] = trafficLevel(load, spec.capacity);
      if (load > spec.capacity) jammed++;
    }
    this.load = c.load;
    this.times = this.nextTimes;
    this.carPaths = packPaths(c.samples);
    this.stats = {
      averageMinutes: c.commuters ? c.seconds / c.commuters / 60 : 0,
      commuters: Math.round(c.commuters),
      stranded: Math.round(c.stranded),
      jobless: Math.round(c.jobless),
      jammedTiles: jammed,
    };
    this.cycle = undefined;
    this.version++;
  }

  private updateCosts(): void {
    for (let i = 0; i < this.cost.length; i++) this.cost[i] = this.tileSeconds(i);
  }

  /** Temps pour entrer dans la case i (s), bouchons compris, ou Infinity si ce n'est pas une route. */
  private tileSeconds(i: number): number {
    const { roads, size } = this.w;
    const own = roads[i] ?? 0;
    const spec = roadSpec(own);
    if (!spec) return Infinity;
    let base = TILE_M / (spec.speedKmh / 3.6);
    // Carrefour : trois branches ou plus.
    const x = i % size;
    let links = 0;
    if (i >= size && roadsConnect(own, roads[i - size] ?? 0)) links++;
    if (i + size < roads.length && roadsConnect(own, roads[i + size] ?? 0)) links++;
    if (x > 0 && roadsConnect(own, roads[i - 1] ?? 0)) links++;
    if (x < size - 1 && roadsConnect(own, roads[i + 1] ?? 0)) links++;
    if (links >= 3) base += spec.junctionS;
    return base * (this.slowdown[i] ?? 1);
  }

  /** Dijkstra depuis `origin` ; `visit` est appelé à chaque case fixée, et arrête la recherche en renvoyant false. */
  private search(origin: number, visit: (node: number, seconds: number) => boolean): void {
    const { size, roads } = this.w;
    const gen = ++this.gen;
    const { dist, parent, seen, done, cost } = this;
    let heapSize = 0;
    const push = (node: number, key: number) => {
      if (heapSize >= this.heapNodes.length) this.growHeap();
      let k = heapSize++;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if ((this.heapKeys[p] ?? 0) <= key) break;
        this.heapNodes[k] = this.heapNodes[p] ?? 0;
        this.heapKeys[k] = this.heapKeys[p] ?? 0;
        k = p;
      }
      this.heapNodes[k] = node;
      this.heapKeys[k] = key;
    };
    const pop = (): number => {
      const top = this.heapNodes[0] ?? 0;
      heapSize--;
      const node = this.heapNodes[heapSize] ?? 0;
      const key = this.heapKeys[heapSize] ?? 0;
      let k = 0;
      for (;;) {
        let ch = 2 * k + 1;
        if (ch >= heapSize) break;
        if (ch + 1 < heapSize && (this.heapKeys[ch + 1] ?? 0) < (this.heapKeys[ch] ?? 0)) ch++;
        if ((this.heapKeys[ch] ?? 0) >= key) break;
        this.heapNodes[k] = this.heapNodes[ch] ?? 0;
        this.heapKeys[k] = this.heapKeys[ch] ?? 0;
        k = ch;
      }
      this.heapNodes[k] = node;
      this.heapKeys[k] = key;
      return top;
    };

    dist[origin] = 0;
    parent[origin] = -1;
    seen[origin] = gen;
    push(origin, 0);
    const n = size * size;
    while (heapSize > 0) {
      const u = pop();
      if (done[u] === gen) continue;
      done[u] = gen;
      const du = dist[u] ?? 0;
      if (!visit(u, du)) return;
      const x = u % size;
      const ru = roads[u] ?? 0;
      const uHighway = ru === RoadType.Highway;
      for (let k = 0; k < 4; k++) {
        const v = k === 0 ? u - size : k === 1 ? u + size : k === 2 ? u - 1 : u + 1;
        if (v < 0 || v >= n) continue;
        if ((k === 2 && x === 0) || (k === 3 && x === size - 1)) continue;
        if (done[v] === gen) continue;
        // Même règle que roadsConnect, écrite à plat : c'est la boucle la plus chaude du jeu.
        const rv = roads[v] ?? 0;
        if (!rv) continue;
        if (uHighway !== (rv === RoadType.Highway) && (uHighway ? rv : ru) !== RoadType.Ramp) {
          continue;
        }
        // Une route posée depuis le début du calcul n'a pas encore de coût.
        let cv = cost[v] ?? Infinity;
        if (cv === Infinity) cv = cost[v] = this.tileSeconds(v);
        const nd = du + cv;
        if (seen[v] !== gen || nd < (dist[v] ?? 0)) {
          seen[v] = gen;
          dist[v] = nd;
          parent[v] = u;
          push(v, nd);
        }
      }
    }
  }

  private growHeap(): void {
    const nodes = new Int32Array(this.heapNodes.length * 2);
    nodes.set(this.heapNodes);
    const keys = new Float32Array(this.heapKeys.length * 2);
    keys.set(this.heapKeys);
    this.heapNodes = nodes;
    this.heapKeys = keys;
  }

  /** Ajoute `people` sur chaque case du chemin trouvé jusqu'à `node`. */
  private addPath(node: number, people: number, load: Float32Array): void {
    for (let v = node; v >= 0; v = this.parent[v] ?? -1) load[v] = (load[v] ?? 0) + people;
  }

  private routeGroup(origin: number, dests: Map<number, number>, c: Cycle): void {
    const n = this.w.size * this.w.size;
    const wanted = dests.get(ANY_JOB) ?? 0;
    // Plus aucun emploi libre en ville : ceux-là restent chez eux sans chercher.
    const hopeless = c.jobsTotal <= 0 ? wanted : 0;
    c.jobless += hopeless;
    let anyJob = wanted - hopeless;
    let pending = dests.size - (wanted > 0 ? 1 : 0);
    if (pending <= 0 && anyJob <= 0) return;
    const record = (node: number, seconds: number, people: number) => {
      this.addPath(node, people, c.load);
      if (node !== origin) this.sample(node, people, c);
      c.seconds += (seconds + DOOR_S) * people;
      c.commuters += people;
      this.nextTimes.set(origin * n + node, seconds);
    };
    this.search(origin, (node, seconds) => {
      const people = dests.get(node);
      if (people !== undefined && node !== ANY_JOB) {
        record(node, seconds, people);
        pending--;
      }
      if (anyJob > 0) {
        const free = c.jobsLeft[node] ?? 0;
        if (free > 0) {
          const take = Math.min(free, anyJob);
          c.jobsLeft[node] = free - take;
          c.jobsTotal -= take;
          anyJob -= take;
          record(node, seconds, take);
        }
      }
      return pending > 0 || anyJob > 0;
    });
    // Ceux qui n'ont pas trouvé d'emploi libre restent chez eux : faute de route
    // s'il reste des postes ailleurs, faute de postes sinon.
    if (c.jobsTotal > 0) c.stranded += anyJob;
    else c.jobless += anyJob;
    if (pending > 0) {
      for (const [node, people] of dests) {
        if (node !== ANY_JOB && !this.nextTimes.has(origin * n + node)) c.stranded += people;
      }
    }
  }

  /** Tirage pondéré (algorithme A-Res) : garde SAMPLE_PATHS itinéraires, plus souvent les plus fréquentés. */
  private sample(node: number, people: number, c: Cycle): void {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) >>> 0;
    const key = ((this.seed >>> 8) / 16777216 + 1e-9) ** (1 / people);
    const s = c.samples;
    let min = 0;
    if (s.length >= SAMPLE_PATHS) {
      for (let k = 1; k < s.length; k++) if ((s[k]?.key ?? 0) < (s[min]?.key ?? 0)) min = k;
      if (key <= (s[min]?.key ?? 0)) return;
    }
    const tiles: number[] = [];
    for (let v = node; v >= 0; v = this.parent[v] ?? -1) tiles.push(v);
    tiles.reverse();
    const entry = { key, path: Int32Array.from(tiles), people };
    if (s.length < SAMPLE_PATHS) s.push(entry);
    else s[min] = entry;
  }

  /** Durée d'un seul trajet entre deux cases de route (s), sans toucher à la charge. */
  private route(from: number, to: number): number {
    let found = Infinity;
    this.search(from, (node, seconds) => {
      if (node !== to) return true;
      found = seconds;
      return false;
    });
    if (found !== Infinity) this.times.set(from * this.w.size * this.w.size + to, found);
    return found;
  }
}

function packPaths(samples: readonly { path: Int32Array; people: number }[]): CarPaths {
  let len = 0;
  for (const s of samples) len += s.path.length + 1;
  const tiles = new Int32Array(len);
  const people = new Float32Array(samples.length);
  let k = 0;
  samples.forEach((s, j) => {
    tiles.set(s.path, k);
    k += s.path.length;
    tiles[k++] = -1;
    people[j] = s.people;
  });
  return { tiles, people };
}

/**
 * Effet de la circulation sur l'envie d'habiter la ville (à retrancher à la demande R) :
 * actifs sans trajet possible, et trajets moyens au-delà de 6 minutes.
 */
export function commuteDemandPenalty(stats: TrafficStats): number {
  const workers = stats.commuters + stats.stranded;
  const strandedShare = workers > 0 ? stats.stranded / workers : 0;
  const slow = Math.min(0.5, Math.max(0, (stats.averageMinutes - 6) / 10));
  return 0.6 * strandedShare + slow;
}

/** Numérote les morceaux de réseau routier (0 = pas de route). */
export function labelComponents(roads: Uint8Array, size: number): Int32Array {
  const label = new Int32Array(roads.length);
  const stack: number[] = [];
  let next = 0;
  for (let s = 0; s < roads.length; s++) {
    if (!roads[s] || label[s]) continue;
    label[s] = ++next;
    stack.push(s);
    while (stack.length) {
      const u = stack.pop() ?? 0;
      const x = u % size;
      const near = [u - size, u + size, x > 0 ? u - 1 : -1, x < size - 1 ? u + 1 : -1];
      for (const v of near) {
        if (v >= 0 && v < roads.length && !label[v] && roadsConnect(roads[u] ?? 0, roads[v] ?? 0)) {
          label[v] = next;
          stack.push(v);
        }
      }
    }
  }
  return label;
}
