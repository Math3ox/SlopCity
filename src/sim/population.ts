import { roadsConnect, servesBuildings } from '../shared/traffic';
import type { Commute, CommuteProvider } from '../shared/commute';
import {
  HOUSEHOLDS_SHOWN,
  type Grievance,
  type HouseholdView,
  type TileReport,
} from '../shared/population';
import { Service } from '../shared/utilities';
import { inBounds, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { CAPACITY, ROAD_REACH } from './growth';
import { createRng } from './mapgen';
import type { Simulation } from './simulation';

/**
 * Les habitants de la ville, simulés par foyers (1 à 5 personnes) plutôt
 * qu'un par un, pour rester léger : 10 000 habitants ≈ 4 000 foyers.
 *
 * Chaque foyer a un logement, un lieu de travail (tous ses actifs y vont),
 * un bonheur de 0 à 100 et une humeur qu'il exprime dans la fiche du bâtiment.
 * Les gens arrivent quand il y a des logements libres et que la ville attire,
 * et repartent quand ils sont malheureux trop longtemps.
 */

/**
 * Un critère du bonheur. Comme les postes du budget, on peut en brancher
 * d'autres (police, écoles, parcs…) avec `population.addFactor`.
 */
export interface HappinessFactor {
  id: string;
  /** Nom court, affiché dans la liste des motifs de mécontentement. */
  label: string;
  /** Poids dans la moyenne. */
  weight: number;
  /**
   * Note de 0 (très mauvais) à 1 (parfait), ou null si le critère ne
   * concerne pas ce foyer (le trajet d'un foyer de retraités, par exemple).
   */
  score(sim: Simulation, home: number, household: HouseholdFacts): number | null;
  /** true si la note ne dépend que du logement : elle est alors calculée une fois par tuile. */
  perHome?: boolean;
  /** Ce que dit un foyer à qui ce critère manque le plus. */
  complaint: string;
  /** Ce que dit un foyer heureux pour qui ce critère est le point fort. */
  praise: string;
}

/** Ce qu'un critère peut savoir d'un foyer. */
export interface HouseholdFacts {
  size: number;
  workers: number;
  /** Tuile du lieu de travail, ou -1. */
  job: number;
  /** Longueur du trajet (voir Population.distance), ou -1 sans emploi. */
  commute: number;
}

/** Sous ce bonheur, un foyer peut décider de partir. */
export const LEAVE_THRESHOLD = 35;
/** Jours pendant lesquels un nouveau foyer ne repart pas (le temps de trouver un emploi). */
export const GRACE_DAYS = 90;
/** Les foyers mettent à jour leur bonheur une fois tous les HAPPINESS_PERIOD jours. */
const HAPPINESS_PERIOD = 7;
/** Foyers sans emploi qui cherchent du travail chaque jour. */
const JOB_SEARCHES_PER_DAY = 1000;
/** Côté des cellules qui rangent les emplois libres pour les trouver vite. */
const JOB_CELL = 8;
/** Part des places libres remplie chaque jour quand la ville attire au maximum. */
const ARRIVAL_RATE = 0.05;

const NEUTRAL = 255;
const PRAISE = 128;

/** Somme des niveaux des bâtiments d'une zone dans le carré de rayon `radius` autour de la tuile. */
function levelsAround(sim: Simulation, home: number, zone: Zone, radius: number): number {
  return sim.population.levelsAround(sim, home, zone, radius);
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Critères présents dès le départ. */
export const DEFAULT_FACTORS: readonly HappinessFactor[] = [
  {
    id: 'electricite',
    label: 'Pas de courant',
    weight: 2,
    perHome: true,
    score: (sim, home) => ((sim.services[home] ?? 0) & Service.Power ? 1 : 0),
    complaint: 'On n’a plus de courant, on dîne à la bougie.',
    praise: 'Tout marche à la maison, rien à redire.',
  },
  {
    id: 'eau',
    label: 'Pas d’eau courante',
    weight: 1.5,
    perHome: true,
    score: (sim, home) => ((sim.services[home] ?? 0) & Service.Water ? 1 : 0.3),
    complaint: 'Pas d’eau au robinet, on se lave à la bassine.',
    praise: 'Bonne pression au robinet, douche chaude tous les matins.',
  },
  {
    id: 'emploi',
    label: 'Pas de travail',
    weight: 3,
    score: (_sim, _home, h) => (h.workers === 0 ? null : h.job >= 0 ? 1 : 0),
    complaint: 'Impossible de trouver du travail dans cette ville.',
    praise: 'Le boulot est stable, on ne se plaint pas.',
  },
  {
    id: 'trajet',
    label: 'Trajet trop long',
    weight: 1.5,
    score: (_sim, _home, h) => (h.job < 0 ? null : clamp01(1 - (h.commute - 8) / 40)),
    complaint: 'Le trajet jusqu’au travail est interminable.',
    praise: 'Le travail est à deux pas, on y va à pied.',
  },
  {
    id: 'pollution',
    label: 'Usines trop proches',
    weight: 1.5,
    perHome: true,
    score: (sim, home) => clamp01(1 - levelsAround(sim, home, Zone.Industrial, 5) / 12),
    complaint: 'Ça sent l’usine jusque dans la cuisine.',
    praise: 'L’air est bon dans le quartier.',
  },
  {
    id: 'commerces',
    label: 'Pas de commerces',
    weight: 1,
    perHome: true,
    score: (sim, home) => clamp01(levelsAround(sim, home, Zone.Commercial, 8) / 6),
    complaint: 'Pas un seul magasin dans le coin, même pas une boulangerie.',
    praise: 'Boulangerie, épicerie, tout est à portée de main.',
  },
  {
    id: 'impots',
    label: 'Impôts trop lourds',
    weight: 1,
    perHome: true,
    // Taux du quartier du logement s'il en a un, sinon celui de la ville.
    score: (sim, home) =>
      clamp01(1 - (sim.districtRules.taxRate(sim, home, Zone.Residential) - 6) / 12),
    complaint: 'Les impôts sont bien trop lourds pour ce qu’on a.',
    praise: 'Les impôts restent raisonnables.',
  },
];

const SURNAMES = [
  'Martin',
  'Bernard',
  'Dubois',
  'Thomas',
  'Robert',
  'Richard',
  'Petit',
  'Durand',
  'Leroy',
  'Moreau',
  'Simon',
  'Laurent',
  'Lefèvre',
  'Michel',
  'Garcia',
  'David',
  'Bertrand',
  'Roux',
  'Vincent',
  'Fournier',
  'Morel',
  'Girard',
  'André',
  'Lefebvre',
  'Mercier',
  'Dupont',
  'Lambert',
  'Bonnet',
  'François',
  'Martinez',
  'Legrand',
  'Garnier',
  'Faure',
  'Rousseau',
  'Blanc',
  'Guerin',
  'Muller',
  'Henry',
  'Roussel',
  'Nicolas',
  'Perrin',
  'Morin',
  'Mathieu',
  'Clément',
  'Gauthier',
  'Dumont',
  'Lopez',
  'Fontaine',
  'Chevalier',
  'Robin',
  'Masson',
  'Sanchez',
  'Gérard',
  'Nguyen',
  'Boyer',
  'Denis',
  'Lemaire',
  'Duval',
  'Joly',
  'Gautier',
  'Roger',
  'Roche',
  'Roy',
  'Noël',
];

export function householdName(seed: number, size: number): string {
  const surname = SURNAMES[seed % SURNAMES.length] ?? 'Martin';
  if (size === 1) return `${(seed >> 8) & 1 ? 'Mme' : 'M.'} ${surname}`;
  if (size === 2) return `Couple ${surname}`;
  return `Famille ${surname}`;
}

/** Champs d'un foyer, rangés en tableaux parallèles (un indice = un foyer). */
const FIELDS = ['home', 'size', 'workers', 'job', 'happy', 'mood', 'since', 'seed'] as const;
type Field = (typeof FIELDS)[number];

export class Population implements CommuteProvider {
  /** Nombre de foyers. */
  count = 0;
  private data: Record<Field, Int32Array>;
  /** Habitants par tuile. */
  readonly residents: Uint16Array;
  /** Actifs employés par tuile de travail. */
  readonly employees: Uint16Array;
  /** Bonheur moyen des habitants (0 à 100), ou null dans une ville vide. */
  averageHappiness: number | null = null;
  /** Total des habitants. */
  people = 0;
  /** Actifs sans emploi. */
  unemployed = 0;
  /** Arrivées et départs depuis le début du mois. */
  arrivals = 0;
  departures = 0;
  readonly factors: HappinessFactor[] = [...DEFAULT_FACTORS];
  /**
   * Longueur d'un trajet entre deux tuiles. Par défaut la distance « à vol de
   * taxi » ; le trafic peut la remplacer par un vrai temps de trajet
   * (Infinity = pas de chemin).
   */
  distance: (home: number, work: number) => number;
  /** Composante routière accessible depuis chaque tuile (-1 = pas de route). */
  private access: Int32Array;
  private accessDirty = true;
  private searchCursor = 0;
  /** Sommes cumulées des niveaux par zone (tables de sommes), recalculées une fois par jour. */
  private sums: Int32Array[] = [];
  private sumsDay = -1;
  private readonly rng: () => number;
  private readonly size: number;

  constructor(size: number, seed: number) {
    this.size = size;
    this.rng = createRng(seed * 104_729 + 3);
    this.data = Population.alloc(64);
    this.residents = new Uint16Array(size * size);
    this.employees = new Uint16Array(size * size);
    this.access = new Int32Array(size * size).fill(-1);
    this.distance = (a, b) =>
      Math.abs((a % size) - (b % size)) + Math.abs(Math.floor(a / size) - Math.floor(b / size));
  }

  private static alloc(capacity: number): Record<Field, Int32Array> {
    const d = {} as Record<Field, Int32Array>;
    for (const f of FIELDS) d[f] = new Int32Array(capacity);
    return d;
  }

  private get(field: Field, k: number): number {
    return this.data[field][k] ?? 0;
  }

  private set(field: Field, k: number, v: number): void {
    this.data[field][k] = v;
  }

  /** Ajoute ou remplace un critère du bonheur. */
  addFactor(factor: HappinessFactor): void {
    const k = this.factors.findIndex((f) => f.id === factor.id);
    if (k >= 0) this.factors[k] = factor;
    else this.factors.push(factor);
  }

  /** À appeler quand les routes ou les zones changent. */
  markRoadsDirty(): void {
    this.accessDirty = true;
  }

  /** Bonheur moyen des habitants d'une tuile, ou null si personne n'y vit. */
  happinessAt(tile: number): number | null {
    let sum = 0;
    let n = 0;
    for (let k = 0; k < this.count; k++) {
      if (this.get('home', k) !== tile) continue;
      const s = this.get('size', k);
      sum += this.get('happy', k) * s;
      n += s;
    }
    return n ? Math.round(sum / n) : null;
  }

  /** Trajets domicile-travail, regroupés par paire logement / lieu de travail. */
  commutes(): Commute[] {
    const pairs = new Map<number, Commute>();
    const n = this.size * this.size;
    for (let k = 0; k < this.count; k++) {
      const work = this.get('job', k);
      if (work < 0) continue;
      const home = this.get('home', k);
      const key = home * n + work;
      const c = pairs.get(key);
      if (c) c.people += this.get('workers', k);
      else pairs.set(key, { home, work, people: this.get('workers', k) });
    }
    return [...pairs.values()];
  }

  /**
   * Somme des niveaux des bâtiments d'une zone autour d'une tuile, en temps
   * constant grâce à une table de sommes cumulées.
   */
  levelsAround(sim: Simulation, tile: number, zone: Zone, radius: number): number {
    const n = this.size;
    if (this.sumsDay !== this.day) {
      this.sumsDay = this.day;
      this.sums = [Zone.Residential, Zone.Commercial, Zone.Industrial].map((z) => {
        const t = new Int32Array((n + 1) * (n + 1));
        for (let y = 0; y < n; y++) {
          let row = 0;
          for (let x = 0; x < n; x++) {
            const i = y * n + x;
            if (sim.zones[i] === z) row += sim.buildings[i] ?? 0;
            t[(y + 1) * (n + 1) + x + 1] = (t[y * (n + 1) + x + 1] ?? 0) + row;
          }
        }
        return t;
      });
    }
    const t = this.sums[zone - 1];
    if (!t) return 0;
    const x = tile % n;
    const y = (tile - x) / n;
    const x0 = Math.max(0, x - radius);
    const y0 = Math.max(0, y - radius);
    const x1 = Math.min(n, x + radius + 1);
    const y1 = Math.min(n, y + radius + 1);
    const w = n + 1;
    return (
      (t[y1 * w + x1] ?? 0) - (t[y0 * w + x1] ?? 0) - (t[y1 * w + x0] ?? 0) + (t[y0 * w + x0] ?? 0)
    );
  }

  /** Places de logement d'une tuile. */
  housing(sim: Simulation, i: number): number {
    if (sim.zones[i] !== Zone.Residential) return 0;
    return CAPACITY[Zone.Residential]?.[sim.buildings[i] ?? 0] ?? 0;
  }

  /** Emplois offerts par une tuile. */
  jobs(sim: Simulation, i: number): number {
    // Route qui passe la frontière : les emplois de la ville voisine.
    const gate = sim.region.gateJobs[i] ?? 0;
    if (gate) return gate;
    const z = sim.zones[i] ?? 0;
    if (z !== Zone.Commercial && z !== Zone.Industrial) return 0;
    return CAPACITY[z]?.[sim.buildings[i] ?? 0] ?? 0;
  }

  /** Jour en cours (sert à savoir quand recalculer les tables de sommes). */
  private day = 0;

  /** Un jour passe. */
  step(sim: Simulation, day: number): void {
    this.day = day;
    if (day % 30 === 1) {
      this.arrivals = 0;
      this.departures = 0;
    }
    if (this.accessDirty) this.computeAccess(sim);
    this.enforceCapacity(sim);
    this.moveIn(sim, day);
    this.findJobs(sim);
    this.updateHappiness(sim, day);
    this.leave(day);
    this.updateTotals();
  }

  /** Relie chaque tuile zonée à la composante routière la plus proche. */
  private computeAccess(sim: Simulation): void {
    this.accessDirty = false;
    const n = this.size;
    const comp = new Int32Array(n * n).fill(-1);
    let next = 0;
    const stack: number[] = [];
    for (let s = 0; s < n * n; s++) {
      if (!sim.roads[s] || comp[s] !== -1) continue;
      comp[s] = next;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop() ?? 0;
        const x = i % n;
        const y = (i - x) / n;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny, n)) continue;
          const j = tileIndex(nx, ny, n);
          if (comp[j] === -1 && roadsConnect(sim.roads[i] ?? 0, sim.roads[j] ?? 0)) {
            comp[j] = next;
            stack.push(j);
          }
        }
      }
      next++;
    }
    this.access.fill(-1);
    for (let i = 0; i < n * n; i++) {
      if (!sim.zones[i]) continue;
      const x = i % n;
      const y = (i - x) / n;
      let best = -1;
      let bestD = Infinity;
      for (let dy = -ROAD_REACH; dy <= ROAD_REACH; dy++) {
        for (let dx = -ROAD_REACH; dx <= ROAD_REACH; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny, n)) continue;
          const j = tileIndex(nx, ny, n);
          // Une autoroute ou une bretelle ne dessert pas les bâtiments.
          const c = servesBuildings(sim.roads[j] ?? 0) ? (comp[j] ?? -1) : -1;
          const d = Math.abs(dx) + Math.abs(dy);
          if (c >= 0 && d < bestD) {
            best = c;
            bestD = d;
          }
        }
      }
      this.access[i] = best;
    }
    // Les portes vers les voisins sont joignables par la route qui y passe.
    for (let i = 0; i < n * n; i++) if (sim.region.gateJobs[i]) this.access[i] = comp[i] ?? -1;
  }

  /** Un logement qui rétrécit ou disparaît met des foyers à la rue ; une usine fermée licencie. */
  private enforceCapacity(sim: Simulation): void {
    const n = this.size * this.size;
    let overHousing = false;
    let overJobs = false;
    for (let i = 0; i < n; i++) {
      if ((this.residents[i] ?? 0) > this.housing(sim, i)) overHousing = true;
      if ((this.employees[i] ?? 0) > this.jobs(sim, i)) overJobs = true;
      if (overHousing && overJobs) break;
    }
    if (overJobs) {
      for (let k = 0; k < this.count; k++) {
        const job = this.get('job', k);
        if (job >= 0 && (this.employees[job] ?? 0) > this.jobs(sim, job)) this.quitJob(k);
      }
    }
    if (overHousing) {
      // De la fin vers le début : le foyer échangé lors d'un retrait a déjà été vu.
      for (let k = this.count - 1; k >= 0; k--) {
        const home = this.get('home', k);
        if ((this.residents[home] ?? 0) > this.housing(sim, home)) this.remove(k);
      }
    }
  }

  /** Attractivité de la ville, de 0 à 1 : demande résidentielle et bonheur de ceux qui y vivent. */
  attractiveness(sim: Simulation): number {
    const fromDemand = clamp01(0.35 + 0.65 * ((sim.demand.r + 1) / 2));
    const fromMood =
      this.averageHappiness === null
        ? 1
        : Math.min(1.2, Math.max(0.15, this.averageHappiness / 65));
    return clamp01(fromDemand * fromMood);
  }

  private moveIn(sim: Simulation, day: number): void {
    const n = this.size * this.size;
    const vacant: number[] = [];
    let free = 0;
    for (let i = 0; i < n; i++) {
      const cap = this.housing(sim, i);
      const left = cap - (this.residents[i] ?? 0);
      if (left <= 0 || (this.access[i] ?? -1) < 0) continue;
      if (!((sim.services[i] ?? 0) & Service.Power)) continue;
      vacant.push(i);
      free += left;
    }
    if (!vacant.length) return;
    // Arrondi au hasard pour que même une petite ville voie arriver du monde.
    const wanted = free * ARRIVAL_RATE * this.attractiveness(sim);
    let people = Math.floor(wanted) + (this.rng() < wanted % 1 ? 1 : 0);
    let tries = 0;
    while (people > 0 && vacant.length && tries++ < 500) {
      const v = Math.floor(this.rng() * vacant.length);
      const home = vacant[v] ?? 0;
      const left = this.housing(sim, home) - (this.residents[home] ?? 0);
      const size = Math.min(this.randomSize(), left, Math.max(1, people));
      this.add(home, size, day);
      people -= size;
      if (left - size <= 0) {
        vacant[v] = vacant[vacant.length - 1] ?? 0;
        vacant.pop();
      }
    }
  }

  private randomSize(): number {
    const r = this.rng();
    return r < 0.28 ? 1 : r < 0.61 ? 2 : r < 0.77 ? 3 : r < 0.92 ? 4 : 5;
  }

  private randomWorkers(size: number): number {
    const r = this.rng();
    if (size === 1) return r < 0.8 ? 1 : 0;
    if (size === 2) return r < 0.6 ? 2 : r < 0.85 ? 1 : 0;
    return r < 0.65 ? 2 : 1;
  }

  /** Installe un foyer. Renvoie son indice. */
  add(home: number, size: number, day: number): number {
    if (this.count === this.data.home.length) {
      const grown = Population.alloc(this.count * 2);
      for (const f of FIELDS) grown[f].set(this.data[f]);
      this.data = grown;
    }
    const k = this.count++;
    this.set('home', k, home);
    this.set('size', k, size);
    this.set('workers', k, this.randomWorkers(size));
    this.set('job', k, -1);
    this.set('happy', k, 60);
    this.set('mood', k, NEUTRAL);
    this.set('since', k, day);
    this.set('seed', k, Math.floor(this.rng() * 0x7fffffff));
    this.residents[home] = (this.residents[home] ?? 0) + size;
    this.arrivals += size;
    return k;
  }

  /** Le foyer quitte la ville. Le dernier foyer prend sa place dans les tableaux. */
  private remove(k: number): void {
    this.quitJob(k);
    const home = this.get('home', k);
    const size = this.get('size', k);
    this.residents[home] = Math.max(0, (this.residents[home] ?? 0) - size);
    this.departures += size;
    const last = --this.count;
    if (k !== last) for (const f of FIELDS) this.data[f][k] = this.data[f][last] ?? 0;
  }

  private quitJob(k: number): void {
    const job = this.get('job', k);
    if (job < 0) return;
    this.employees[job] = Math.max(0, (this.employees[job] ?? 0) - this.get('workers', k));
    this.set('job', k, -1);
  }

  /** Les foyers sans emploi cherchent le lieu de travail libre le plus proche par la route. */
  private findJobs(sim: Simulation): void {
    if (!this.count) return;
    let openings: number[][] | null = null;
    const budget = Math.min(this.count, JOB_SEARCHES_PER_DAY);
    for (let s = 0; s < budget; s++) {
      const k = this.searchCursor++ % this.count;
      const workers = this.get('workers', k);
      if (!workers) continue;
      const home = this.get('home', k);
      const current = this.get('job', k);
      // Les actifs déjà employés cherchent plus près, de temps en temps.
      if (current >= 0 && (this.distance(home, current) < 20 || this.rng() > 0.05)) continue;
      if ((this.access[home] ?? -1) < 0) continue;
      openings ??= this.openings(sim);
      const best = this.nearestOpening(sim, openings, home, workers);
      if (best < 0) continue;
      if (current >= 0 && this.distance(home, best) >= this.distance(home, current) - 4) continue;
      this.quitJob(k);
      this.set('job', k, best);
      this.employees[best] = (this.employees[best] ?? 0) + workers;
    }
  }

  /**
   * Lieu de travail libre le plus proche, joignable par la même route.
   * On fouille les cellules de JOB_CELL cases en anneaux autour du logement
   * et on s'arrête un anneau après la première trouvaille.
   */
  private nearestOpening(
    sim: Simulation,
    cells: readonly number[][],
    home: number,
    workers: number,
  ): number {
    const n = this.size;
    const per = Math.ceil(n / JOB_CELL);
    const area = this.access[home] ?? -1;
    const cx = Math.floor((home % n) / JOB_CELL);
    const cy = Math.floor(Math.floor(home / n) / JOB_CELL);
    let best = -1;
    let bestD = Infinity;
    let stopAt = per;
    for (let ring = 0; ring <= stopAt; ring++) {
      for (let y = cy - ring; y <= cy + ring; y++) {
        for (let x = cx - ring; x <= cx + ring; x++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== ring) continue;
          if (x < 0 || y < 0 || x >= per || y >= per) continue;
          for (const w of cells[y * per + x] ?? []) {
            if ((this.access[w] ?? -1) !== area) continue;
            if (this.jobs(sim, w) - (this.employees[w] ?? 0) < workers) continue;
            const d = this.distance(home, w);
            if (d < bestD) {
              best = w;
              bestD = d;
            }
          }
        }
      }
      if (best >= 0 && stopAt === per) stopAt = ring + 1;
    }
    return best;
  }

  /** Lieux de travail qui embauchent, rangés par cellule de JOB_CELL × JOB_CELL cases. */
  private openings(sim: Simulation): number[][] {
    const n = this.size;
    const per = Math.ceil(n / JOB_CELL);
    const cells: number[][] = Array.from({ length: per * per }, () => []);
    for (let i = 0; i < n * n; i++) {
      if ((this.access[i] ?? -1) < 0 || this.jobs(sim, i) <= (this.employees[i] ?? 0)) continue;
      const x = Math.floor((i % n) / JOB_CELL);
      const y = Math.floor(Math.floor(i / n) / JOB_CELL);
      cells[y * per + x]?.push(i);
    }
    return cells;
  }

  /** Recalcule le bonheur d'un septième des foyers chaque jour. */
  private updateHappiness(sim: Simulation, day: number): void {
    const cache = new Map<number, (number | null)[]>();
    for (let k = 0; k < this.count; k++) {
      const first = this.get('since', k) === day;
      if (!first && k % HAPPINESS_PERIOD !== day % HAPPINESS_PERIOD) continue;
      const home = this.get('home', k);
      let homeScores = cache.get(home);
      if (!homeScores) {
        homeScores = this.factors.map((f) => (f.perHome ? f.score(sim, home, NO_FACTS) : null));
        cache.set(home, homeScores);
      }
      const { score, mood } = this.judge(sim, k, homeScores);
      const old = this.get('happy', k);
      this.set('happy', k, first ? score : Math.round(old * 0.6 + score * 0.4));
      this.set('mood', k, mood);
    }
  }

  /** Note un foyer et choisit ce qu'il dit. */
  private judge(
    sim: Simulation,
    k: number,
    homeScores: readonly (number | null)[],
  ): { score: number; mood: number } {
    const facts = this.facts(k);
    let sum = 0;
    let weights = 0;
    let worst = -1;
    let worstLoss = 0;
    const bad: number[] = [];
    const good: number[] = [];
    this.factors.forEach((f, idx) => {
      const s = f.perHome ? homeScores[idx] : f.score(sim, this.get('home', k), facts);
      if (s === null || s === undefined) return;
      sum += f.weight * s;
      weights += f.weight;
      if (s < 0.6) {
        bad.push(idx);
        if (f.weight * (1 - s) > worstLoss) {
          worst = idx;
          worstLoss = f.weight * (1 - s);
        }
      } else if (s >= 0.8) good.push(idx);
    });
    const score = weights ? Math.round((100 * sum) / weights) : 60;
    const pick = (list: number[]) => list[Math.floor(this.rng() * list.length)] ?? 0;
    // Un foyer malheureux parle surtout de ce qui lui manque le plus ;
    // un foyer content vante un point fort, avec parfois un petit reproche.
    let mood = NEUTRAL;
    if (bad.length && (score < 70 || this.rng() < 0.3)) {
      mood = this.rng() < 0.6 ? worst : pick(bad);
    } else if (good.length && score >= 60) {
      mood = PRAISE + pick(good);
    }
    return { score, mood };
  }

  /** Critères notés sous 0,6 pour un foyer (pour la liste « Ce qui ne va pas »). */
  private badFactors(sim: Simulation, k: number): number[] {
    const facts = this.facts(k);
    const home = this.get('home', k);
    const out: number[] = [];
    this.factors.forEach((f, idx) => {
      const s = f.score(sim, home, facts);
      if (s !== null && s < 0.6) out.push(idx);
    });
    return out;
  }

  private facts(k: number): HouseholdFacts {
    const job = this.get('job', k);
    return {
      size: this.get('size', k),
      workers: this.get('workers', k),
      job,
      commute: job >= 0 ? this.distance(this.get('home', k), job) : -1,
    };
  }

  /** Les foyers malheureux depuis un moment font leurs cartons. */
  private leave(day: number): void {
    for (let k = this.count - 1; k >= 0; k--) {
      const happy = this.get('happy', k);
      if (happy >= LEAVE_THRESHOLD) continue;
      if (day - this.get('since', k) < GRACE_DAYS) continue;
      if (this.rng() < ((LEAVE_THRESHOLD - happy) / LEAVE_THRESHOLD) * 0.03) this.remove(k);
    }
  }

  private updateTotals(): void {
    let people = 0;
    let happy = 0;
    let unemployed = 0;
    for (let k = 0; k < this.count; k++) {
      const s = this.get('size', k);
      people += s;
      happy += this.get('happy', k) * s;
      if (this.get('job', k) < 0) unemployed += this.get('workers', k);
    }
    this.people = people;
    this.unemployed = unemployed;
    this.averageHappiness = people ? Math.round(happy / people) : null;
  }

  /** Fiche d'une tuile pour le joueur, ou null si elle n'a pas de bâtiment. */
  inspect(sim: Simulation, x: number, y: number, day: number): TileReport | null {
    if (!inBounds(x, y, this.size)) return null;
    const i = tileIndex(x, y, this.size);
    const level = sim.buildings[i] ?? 0;
    const zone = (sim.zones[i] ?? 0) as Zone;
    if (!level || !zone) return null;
    if (zone !== Zone.Residential) {
      return {
        kind: 'work',
        x,
        y,
        zone,
        level,
        capacity: this.jobs(sim, i),
        employees: this.employees[i] ?? 0,
      };
    }
    const households: HouseholdView[] = [];
    const complaints = new Map<number, number>();
    let total = 0;
    for (let k = 0; k < this.count; k++) {
      if (this.get('home', k) !== i) continue;
      total++;
      for (const f of this.badFactors(sim, k)) complaints.set(f, (complaints.get(f) ?? 0) + 1);
      if (households.length < HOUSEHOLDS_SHOWN) households.push(this.view(sim, k, day));
    }
    const grievances: Grievance[] = [...complaints.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([f, n]) => ({ label: this.factors[f]?.label ?? '?', households: n }));
    return {
      kind: 'home',
      x,
      y,
      level,
      capacity: this.housing(sim, i),
      residents: this.residents[i] ?? 0,
      happiness: this.happinessAt(i),
      households,
      totalHouseholds: total,
      grievances,
    };
  }

  private view(sim: Simulation, k: number, day: number): HouseholdView {
    const size = this.get('size', k);
    const job = this.get('job', k);
    const mood = this.get('mood', k);
    let opinion = 'Ça va, ça pourrait être mieux.';
    if (mood < PRAISE) opinion = this.factors[mood]?.complaint ?? opinion;
    else if (mood !== NEUTRAL) opinion = this.factors[mood - PRAISE]?.praise ?? opinion;
    if (this.get('workers', k) > 0 && job < 0 && (this.access[this.get('home', k)] ?? -1) < 0) {
      opinion = 'Aucune route ne mène au travail depuis chez nous.';
    }
    return {
      name: householdName(this.get('seed', k), size),
      size,
      workers: this.get('workers', k),
      job:
        job >= 0
          ? {
              x: job % this.size,
              y: Math.floor(job / this.size),
              zone: (sim.zones[job] ?? 0) as Zone,
            }
          : null,
      commute: job >= 0 ? this.distance(this.get('home', k), job) : null,
      happiness: this.get('happy', k),
      opinion,
      daysInCity: day - this.get('since', k),
    };
  }

  /** Foyers en octets, pour la sauvegarde. */
  toBytes(): Uint8Array {
    const packed = new Int32Array(this.count * FIELDS.length);
    for (let k = 0; k < this.count; k++) {
      FIELDS.forEach((f, j) => (packed[k * FIELDS.length + j] = this.get(f, k)));
    }
    return new Uint8Array(packed.buffer);
  }

  /** Relit les foyers sauvegardés (les tuiles inconnues sont ignorées). */
  loadBytes(bytes: Uint8Array): void {
    const ints = new Int32Array(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.byteLength & ~3)),
    );
    const n = Math.floor(ints.length / FIELDS.length);
    this.count = 0;
    this.residents.fill(0);
    this.employees.fill(0);
    this.data = Population.alloc(Math.max(64, n));
    for (let k = 0; k < n; k++) {
      const home = ints[k * FIELDS.length] ?? -1;
      if (home < 0 || home >= this.residents.length) continue;
      const c = this.count++;
      FIELDS.forEach((f, j) => this.set(f, c, ints[k * FIELDS.length + j] ?? 0));
      this.residents[home] = (this.residents[home] ?? 0) + this.get('size', c);
      const job = this.get('job', c);
      if (job >= this.employees.length) this.set('job', c, -1);
      else if (job >= 0) this.employees[job] = (this.employees[job] ?? 0) + this.get('workers', c);
    }
    this.arrivals = 0;
    this.departures = 0;
    this.accessDirty = true;
    this.updateTotals();
  }
}

const NO_FACTS: HouseholdFacts = { size: 0, workers: 0, job: -1, commute: -1 };
