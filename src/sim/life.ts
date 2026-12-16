import {
  Civic,
  INCINERATOR,
  LANDFILL_FULL,
  civicBuildings,
  civicProblem,
  civicStats,
  computeLandValue,
} from '../shared/civic';
import {
  type CityEvent,
  GARBAGE_VISIBLE,
  type LifeLayers,
  type LifeStats,
  PARKS,
  isPark,
} from '../shared/life';
import { STRUCTURES, Structure, structureType } from '../shared/utilities';
import { inBounds, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { createRng } from './mapgen';
import type { Simulation } from './simulation';

/**
 * Vie de la ville : de vrais incendies que les pompiers éteignent, une délinquance
 * que la police fait baisser, la pollution de l'air, les ordures ramassées par la
 * décharge, et les parcs qui embellissent les quartiers.
 *
 * Tout est en grilles d'un octet par tuile. Les feux et les ordures avancent chaque
 * jour ; la délinquance et la pollution sont recalculées chaque semaine.
 */

/** Jours de feu avant que le bâtiment ne soit perdu (un feu se voit plusieurs secondes). */
export const BURN_DAYS = 20;
/** Jours pendant lesquels les ruines restent avant d'être déblayées. */
export const RUIN_DAYS = 90;
/** Risque qu'un bâtiment de niveau 1 prenne feu un jour donné, sans pompiers. */
export const FIRE_RISK = 1 / 30_000;
/** Contenance d'une décharge, en unités d'ordures (1 unité ≈ un jour de sacs d'un petit immeuble). */
export const LANDFILL_CAPACITY = 1_500_000;
/** Part des ordures qui finit encore à la décharge quand l'incinérateur tourne. */
const INCINERATED_SHARE = 0.15;
/** Délits par jour pour une tuile à 100 de délinquance. */
const CRIME_RATE = 0.003;
/** Jours entre deux recalculs de la délinquance et de la pollution. */
const WEEK = 7;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Décalages (dx, dy, poids) d'un noyau conique de rayon r : 1 au centre, 0 au-delà de r. */
function cone(r: number): Float32Array {
  const out: number[] = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.hypot(dx, dy);
      if (d > r + 0.01) continue;
      out.push(dx, dy, 1 - d / (r + 1));
    }
  }
  return Float32Array.from(out);
}

const KERNELS = new Map<number, Float32Array>();
function kernel(r: number): Float32Array {
  let k = KERNELS.get(r);
  if (!k) KERNELS.set(r, (k = cone(r)));
  return k;
}

const CRIMES: Record<number, readonly string[]> = {
  [Zone.Residential]: ['Cambriolage', 'Voiture fracturée', 'Tags sur la façade'],
  [Zone.Commercial]: ['Vol à l’étalage', 'Vol à l’arraché', 'Braquage de la supérette'],
  [Zone.Industrial]: ['Vol de matériel', 'Vol de câbles de cuivre', 'Vandalisme'],
};

export interface LifeStepResult {
  /** Bâtiments perdus dans les flammes : [index, 0…]. */
  buildingChanges: number[];
  /** Ruines apparues ou déblayées : [index, jours…]. */
  ruinChanges: number[];
  /** Une décharge vient de se remplir : la couverture est à recalculer. */
  coverageChanged: boolean;
  /** Délinquance et pollution recalculées : la valeur du terrain est à recalculer. */
  layersChanged: boolean;
}

export class CityLife {
  /** Jours depuis que le feu a pris (0 = pas de feu). */
  readonly fire: Uint8Array;
  /** Jours avant le déblaiement des ruines (0 = pas de ruines). */
  readonly ruins: Uint8Array;
  /** Ordures entassées, 0 à 255. */
  readonly garbage: Uint8Array;
  /** Remplissage des décharges (0 à 255), sur la tuile d'origine. */
  readonly stock: Uint8Array;
  /** Délinquance, 0 à 100. */
  readonly crime: Uint8Array;
  /** Pollution de l'air, 0 à 100. */
  readonly pollution: Uint8Array;
  /** Agrément des parcs, 0 à 100. */
  readonly parks: Uint8Array;
  /** Monte quand la délinquance, la pollution ou les ordures visibles changent. */
  version = 0;
  stats: LifeStats = { fires: 0, burned: 0, crimes: 0, arrests: 0, garbageTiles: 0, pollution: 0 };
  /** Ce qui s'est passé pendant le dernier jour. */
  events: CityEvent[] = [];
  /** Ordures déposées dans chaque décharge (par tuile d'origine), en unités. */
  private readonly fill = new Map<number, number>();
  private readonly rng: () => number;
  private readonly n: number;

  constructor(
    private readonly size: number,
    seed: number,
  ) {
    this.n = size * size;
    this.fire = new Uint8Array(this.n);
    this.ruins = new Uint8Array(this.n);
    this.garbage = new Uint8Array(this.n);
    this.stock = new Uint8Array(this.n);
    this.crime = new Uint8Array(this.n);
    this.pollution = new Uint8Array(this.n);
    this.parks = new Uint8Array(this.n);
    this.rng = createRng(seed * 31_337 + 11);
  }

  /** Tuiles en feu en ce moment. */
  burning(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.n; i++) if (this.fire[i]) out.push(i);
    return out;
  }

  /** Une tuile en feu ou en ruines ne peut pas construire. */
  blocks(i: number): boolean {
    return (this.fire[i] ?? 0) > 0 || (this.ruins[i] ?? 0) > 0;
  }

  /** Copie des grilles pour l'affichage. */
  layers(): LifeLayers {
    return {
      crime: this.crime.slice(),
      pollution: this.pollution.slice(),
      garbage: this.garbage.slice(),
      ruins: this.ruins.slice(),
    };
  }

  /** Bâtiments posés, démolis ou améliorés : parcs et décharges. */
  structuresChanged(sim: Simulation): void {
    this.computeParks(sim);
    // Une décharge démolie oublie son remplissage.
    for (const origin of [...this.fill.keys()]) {
      if (structureType(sim.structures[origin] ?? 0) !== Structure.Landfill) {
        this.fill.delete(origin);
        this.stock[origin] = 0;
      }
    }
  }

  /** Recalcule tout ce qui ne dépend que de l'état de la carte (après un chargement). */
  computeNow(sim: Simulation): void {
    this.computeParks(sim);
    this.computeCrime(sim);
    this.computePollution(sim);
    this.updateStats(sim);
    this.version++;
  }

  /** Relit les grilles d'une sauvegarde. */
  load(layers: Record<string, Uint8Array | undefined>): void {
    for (const name of ['fire', 'ruins', 'garbage', 'stock'] as const) {
      const g = layers[name];
      if (g && g.length === this.n) this[name].set(g);
    }
    this.fill.clear();
    for (let i = 0; i < this.n; i++) {
      const s = this.stock[i] ?? 0;
      if (s) this.fill.set(i, (s / LANDFILL_FULL) * LANDFILL_CAPACITY);
    }
  }

  /** Grilles à écrire dans une sauvegarde. */
  saveLayers(): Record<string, Uint8Array> {
    return {
      fire: this.fire.slice(),
      ruins: this.ruins.slice(),
      garbage: this.garbage.slice(),
      stock: this.stock.slice(),
    };
  }

  /** Corrige la valeur du terrain : parcs (+), pollution, délinquance et ordures (−). */
  adjustLandValue(value: Uint8Array): void {
    for (let i = 0; i < this.n; i++) {
      let v = value[i] ?? 0;
      v += (this.parks[i] ?? 0) * 0.25;
      v -= (this.pollution[i] ?? 0) * 0.35;
      v -= (this.crime[i] ?? 0) * 0.2;
      if ((this.garbage[i] ?? 0) >= GARBAGE_VISIBLE) v -= 12;
      value[i] = clamp(Math.round(v), 0, 100);
    }
  }

  /** Un jour passe. */
  step(sim: Simulation, day: number): LifeStepResult {
    this.events = [];
    if (day % 30 === 1) {
      this.stats.burned = 0;
      this.stats.crimes = 0;
      this.stats.arrests = 0;
    }
    const out: LifeStepResult = {
      buildingChanges: [],
      ruinChanges: [],
      coverageChanged: false,
      layersChanged: false,
    };
    this.clearRuins(sim, out);
    this.fires(sim, out);
    out.coverageChanged = this.collectGarbage(sim, day);
    this.crimes(sim);
    if (day % WEEK === 0) {
      this.computeCrime(sim);
      this.computePollution(sim);
      this.updateStats(sim);
      this.version++;
      out.layersChanged = true;
    }
    this.stats.fires = 0;
    for (let i = 0; i < this.n; i++) if (this.fire[i]) this.stats.fires++;
    return out;
  }

  // ---------------------------------------------------------------- incendies

  private coverage(sim: Simulation, service: Civic, i: number): number {
    return sim.coverage[service * this.n + i] ?? 0;
  }

  private fires(sim: Simulation, out: LifeStepResult): void {
    const burning = this.burning();
    // Feux en cours : les pompiers les éteignent, sinon ils gagnent les voisins puis détruisent.
    for (const i of burning) {
      const c = this.coverage(sim, Civic.Fire, i) / 100;
      // Une caserne proche éteint un feu en quatre ou cinq jours ; seul, il s'éteint rarement.
      if (this.rng() < 0.012 + 0.22 * c) {
        this.fire[i] = 0;
        if (c > 0)
          this.events.push({ kind: 'out', tile: i, text: 'Les pompiers ont éteint le feu' });
        continue;
      }
      const days = (this.fire[i] ?? 0) + 1;
      const x = i % this.size;
      const y = (i - x) / this.size;
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (!inBounds(nx, ny, this.size)) continue;
        const j = tileIndex(nx, ny, this.size);
        if (!sim.buildings[j] || this.fire[j] || this.ruins[j]) continue;
        const cj = this.coverage(sim, Civic.Fire, j) / 100;
        if (this.rng() < 0.012 * (1 - 0.8 * cj)) this.fire[j] = 1;
      }
      if (days > BURN_DAYS) {
        this.fire[i] = 0;
        sim.buildings[i] = 0;
        this.ruins[i] = RUIN_DAYS;
        out.buildingChanges.push(i, 0);
        out.ruinChanges.push(i, RUIN_DAYS);
        this.stats.burned++;
        this.events.push({ kind: 'burned', tile: i, text: 'Un bâtiment a brûlé' });
      } else {
        this.fire[i] = days;
      }
    }
    // Départs de feu : l'industrie et les grands immeubles brûlent plus souvent.
    for (let i = 0; i < this.n; i++) {
      const level = sim.buildings[i] ?? 0;
      if (!level || this.fire[i]) continue;
      const zone = sim.zones[i] ?? 0;
      const kind = zone === Zone.Industrial ? 2.5 : 1;
      const c = this.coverage(sim, Civic.Fire, i) / 100;
      const rules = sim.districtRules.at(sim.districts, i);
      const risk = FIRE_RISK * kind * (1 + 0.3 * (level - 1)) * (1 - 0.8 * c) * rules.fire;
      if (this.rng() < risk) {
        this.fire[i] = 1;
        this.events.push({ kind: 'fire', tile: i, text: 'Incendie !' });
      }
    }
  }

  /** Les ruines disparaissent avec le temps, ou tout de suite si la zone a été rasée. */
  private clearRuins(sim: Simulation, out: LifeStepResult): void {
    for (let i = 0; i < this.n; i++) {
      const r = this.ruins[i] ?? 0;
      if (!r) continue;
      const next = sim.zones[i] ? r - 1 : 0;
      this.ruins[i] = next;
      if (next === 0) out.ruinChanges.push(i, 0);
    }
    // Plus de bâtiment, plus de feu (démoli, ou zone effacée pendant l'incendie).
    for (let i = 0; i < this.n; i++) if (this.fire[i] && !sim.buildings[i]) this.fire[i] = 0;
  }

  // ---------------------------------------------------------------- ordures

  /** Décharges en service et leur centre. Renvoie true si l'une vient de se remplir. */
  private collectGarbage(sim: Simulation, day: number): boolean {
    const dumps = civicBuildings(sim.structures, sim.modules, this.size).filter(
      (b) =>
        b.type === Structure.Landfill &&
        !civicProblem(b.type, b.at, sim.services, sim.roads, this.size, this.stock, sim.modules),
    );
    const centers = dumps.map((b) => {
      const half = STRUCTURES[b.type].size / 2;
      return {
        origin: tileIndex(b.at.x, b.at.y, this.size),
        x: b.at.x + half,
        y: b.at.y + half,
        burns: (b.modules & INCINERATOR) !== 0,
        r: civicStats(b.type, b.modules).radius,
      };
    });
    // Accord avec un voisin : ses bennes passent la frontière prendre une partie des sacs.
    const exporter = sim.region.garbageExporter(sim);
    for (let i = 0; i < this.n; i++) {
      let g = this.garbage[i] ?? 0;
      const level = sim.buildings[i] ?? 0;
      if (!sim.zones[i]) {
        if (g) this.garbage[i] = 0;
        continue;
      }
      // Un sac par niveau tous les deux jours (l'industrie un de plus).
      if (level && day % 2 === 0) {
        let bags = level + (sim.zones[i] === Zone.Industrial ? 1 : 0);
        // Tri sélectif : une partie des sacs ne part plus à la décharge.
        const sorting = sim.districtRules.at(sim.districts, i).garbage;
        if (sorting < 1) bags = Math.floor(bags * sorting + this.rng());
        g = Math.min(255, g + bags);
      }
      const c = this.coverage(sim, Civic.Garbage, i);
      if (c > 0 && g > 0 && centers.length) {
        const take = Math.min(g, 2 + Math.floor(c / 8));
        g -= take;
        // Les bennes vident leur chargement à la décharge la plus proche.
        const x = (i % this.size) + 0.5;
        const y = Math.floor(i / this.size) + 0.5;
        let best = centers[0];
        let bestD = Infinity;
        for (const d of centers) {
          const dist = Math.hypot(d.x - x, d.y - y);
          if (dist < bestD && dist <= d.r) {
            best = d;
            bestD = dist;
          }
        }
        if (best) {
          const added = take * (best.burns ? INCINERATED_SHARE : 1);
          this.fill.set(best.origin, (this.fill.get(best.origin) ?? 0) + added);
        }
      } else if (g > 0 && exporter?.(i)) {
        g -= Math.min(g, 3);
      }
      this.garbage[i] = g;
    }
    // Ordures des voisins dont on a accepté le ramassage.
    const imported = sim.region.garbageImports(sim);
    const dump = imported && centers.find((d) => d.origin === imported.origin);
    if (imported && dump) {
      const units = imported.units * (dump.burns ? INCINERATED_SHARE : 1);
      this.fill.set(dump.origin, (this.fill.get(dump.origin) ?? 0) + units);
    }
    let filled = false;
    for (const d of centers) {
      const units = this.fill.get(d.origin) ?? 0;
      const s = Math.min(LANDFILL_FULL, Math.floor((units / LANDFILL_CAPACITY) * LANDFILL_FULL));
      if (s >= LANDFILL_FULL && (this.stock[d.origin] ?? 0) < LANDFILL_FULL && !d.burns) {
        filled = true;
        this.events.push({
          kind: 'full',
          tile: d.origin,
          text: 'La décharge est pleine : construisez-en une autre ou un incinérateur',
        });
      }
      this.stock[d.origin] = s;
    }
    return filled;
  }

  // ---------------------------------------------------------------- délinquance

  /**
   * Délinquance : plus forte là où c'est dense, pauvre (terrain sans valeur), où le
   * chômage monte et où les ordures traînent. Elle déborde sur les tuiles voisines,
   * puis la police la fait baisser dans son rayon.
   */
  private computeCrime(sim: Simulation): void {
    const n = this.n;
    const size = this.size;
    const base = computeLandValue(sim.coverage, size);
    const actives = sim.stats.population * 0.5;
    const jobless = actives > 0 ? clamp(sim.population.unemployed / actives, 0, 1) : 0;
    const raw = new Float32Array(n);
    const built = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const level = sim.buildings[i] ?? 0;
      if (!level) continue;
      const zone = sim.zones[i] ?? 0;
      const density = zone === Zone.Commercial ? 7 : zone === Zone.Industrial ? 4 : 5;
      let v = density * level;
      v += Math.max(0, 55 - (base[i] ?? 0)) * 0.6;
      v += jobless * 40;
      if ((this.garbage[i] ?? 0) >= GARBAGE_VISIBLE) v += 8;
      raw[i] = v;
      built[i] = 1;
    }
    const r = 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (!built[i]) {
          this.crime[i] = 0;
          continue;
        }
        let sum = 0;
        let count = 0;
        for (let dy = -r; dy <= r; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= size) continue;
          for (let dx = -r; dx <= r; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= size) continue;
            const j = yy * size + xx;
            if (!built[j]) continue;
            sum += raw[j] ?? 0;
            count++;
          }
        }
        const v = 0.5 * (raw[i] ?? 0) + (0.5 * sum) / Math.max(1, count);
        const police = this.coverage(sim, Civic.Police, i);
        const local = sim.districtRules.at(sim.districts, i).crime;
        this.crime[i] = clamp(Math.round((v - police * 0.85) * local), 0, 100);
      }
    }
  }

  /** Délits du jour : tirés au hasard selon la délinquance ; la police en arrête une partie. */
  private crimes(sim: Simulation): void {
    for (let i = 0; i < this.n; i++) {
      const c = this.crime[i] ?? 0;
      if (!c || !sim.buildings[i]) continue;
      if (this.rng() >= (c / 100) * CRIME_RATE) continue;
      const list = CRIMES[sim.zones[i] ?? 0] ?? CRIMES[Zone.Residential] ?? [];
      const what = list[Math.floor(this.rng() * list.length)] ?? 'Délit';
      this.stats.crimes++;
      const police = this.coverage(sim, Civic.Police, i) / 100;
      if (this.rng() < police) {
        this.stats.arrests++;
        this.events.push({ kind: 'arrest', tile: i, text: `${what} : suspect arrêté` });
      } else {
        this.events.push({ kind: 'crime', tile: i, text: what });
      }
    }
  }

  // ---------------------------------------------------------------- pollution

  /**
   * Pollution de l'air : chaque source répand un cône autour d'elle (usines, centrale,
   * décharge, routes chargées, ordures). Les arbres et les parcs en absorbent une partie.
   */
  private computePollution(sim: Simulation): void {
    const size = this.size;
    const acc = new Float32Array(this.n);
    const emit = (x: number, y: number, s: number, r: number) => {
      // Normes antipollution, zone 30 : la source émet moins.
      s *= sim.districtRules.at(sim.districts, y * size + x).pollution;
      const k = kernel(r);
      for (let m = 0; m < k.length; m += 3) {
        const xx = x + (k[m] ?? 0);
        const yy = y + (k[m + 1] ?? 0);
        if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const j = yy * size + xx;
        acc[j] = (acc[j] ?? 0) + s * (k[m + 2] ?? 0);
      }
    };
    const traffic = sim.traffic.levels;
    for (let i = 0; i < this.n; i++) {
      const x = i % size;
      const y = (i - x) / size;
      const level = sim.buildings[i] ?? 0;
      const zone = sim.zones[i] ?? 0;
      if (level && zone === Zone.Industrial) emit(x, y, 7 * level, 4);
      else if (level && zone === Zone.Commercial) emit(x, y, 0.6 * level, 1);
      const t = sim.roads[i] ? (traffic[i] ?? 0) : 0;
      if (t > 40) emit(x, y, (t / 255) * 8, 1);
      if ((this.garbage[i] ?? 0) >= GARBAGE_VISIBLE) emit(x, y, 4, 1);
      const v = sim.structures[i] ?? 0;
      if (!v) continue;
      const type = structureType(v);
      if (type === Structure.CoalPlant) emit(x, y, 12, 7);
      else if (type === Structure.Landfill) {
        // Le remplissage et l'incinérateur sont notés sur la tuile d'origine du bâtiment.
        const ox = x - ((v & 15) % 4);
        const oy = y - Math.floor((v & 15) / 4);
        const burns = ((sim.modules[tileIndex(ox, oy, size)] ?? 0) & INCINERATOR) !== 0;
        emit(x, y, burns ? 9 : 4, burns ? 6 : 3);
      }
    }
    for (let i = 0; i < this.n; i++) {
      let v = acc[i] ?? 0;
      v -= (sim.trees[i] ?? 0) * 4;
      v -= (this.parks[i] ?? 0) * 0.25;
      this.pollution[i] = clamp(Math.round(v), 0, 100);
    }
  }

  // ---------------------------------------------------------------- parcs

  private computeParks(sim: Simulation): void {
    const size = this.size;
    this.parks.fill(0);
    for (let o = 0; o < this.n; o++) {
      const v = sim.structures[o] ?? 0;
      if (!v || (v & 15) !== 0) continue;
      const type = structureType(v);
      if (!isPark(type)) continue;
      const spec = PARKS[type];
      const ox = o % size;
      const oy = (o - ox) / size;
      const half = STRUCTURES[type].size / 2;
      const cx = ox + half;
      const cy = oy + half;
      const r = spec.radius;
      for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(size, Math.ceil(cy + r)); y++) {
        for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(size, Math.ceil(cx + r)); x++) {
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (d > r) continue;
          const f = d <= r / 2 ? 1 : 1 - (0.6 * (d - r / 2)) / (r / 2);
          const k = y * size + x;
          // Deux parcs proches se cumulent un peu, sans dépasser 100.
          const add = spec.strength * f;
          const cur = this.parks[k] ?? 0;
          this.parks[k] = clamp(Math.round(Math.max(cur, add) + Math.min(cur, add) * 0.3), 0, 100);
        }
      }
    }
  }

  // ---------------------------------------------------------------- bilan

  private updateStats(sim: Simulation): void {
    let garbageTiles = 0;
    let sum = 0;
    let homes = 0;
    for (let i = 0; i < this.n; i++) {
      if ((this.garbage[i] ?? 0) >= GARBAGE_VISIBLE) garbageTiles++;
      if (sim.zones[i] === Zone.Residential && sim.buildings[i]) {
        sum += this.pollution[i] ?? 0;
        homes++;
      }
    }
    this.stats.garbageTiles = garbageTiles;
    this.stats.pollution = homes ? Math.round(sum / homes) : 0;
  }
}
