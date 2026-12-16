import {
  type BorderLinks,
  type CitySummary,
  type Deal,
  type DealStatus,
  type RegionContext,
  type RegionReport,
  type RegionStatus,
  type Resource,
  NO_LINKS,
  RESOURCES,
  RESOURCE_INFO,
  SIDES,
  type Side,
  THUMB,
} from '../shared/region';
import { RoadType, servesBuildings } from '../shared/traffic';
import { type ExtraSupply, Net, STRUCTURES, Structure, structureType } from '../shared/utilities';
import { Terrain } from '../shared/world';
import { Zone } from '../shared/zones';
import { INCINERATOR, civicBuildings, civicProblem } from '../shared/civic';
import { NO_REGIONAL_DEMAND, type RegionalDemand } from './growth';
import { labelComponents } from './traffic';
import type { Simulation } from './simulation';

/** Part des emplois libres d'un voisin que les habitants de la ville jouée peuvent prendre. */
export const NEIGHBOR_JOB_SHARE = 0.6;
/** Part des chômeurs d'un voisin qui viendraient travailler ici. */
export const NEIGHBOR_WORKER_SHARE = 0.5;
/** Commerce apporté par une route qui sort de la carte (rue ou avenue / autoroute). */
const TRADE_STREET = { c: 10, i: 25 };
const TRADE_HIGHWAY = { c: 20, i: 50 };
const TRADE_MAX = { c: 40, i: 100 };
/** Cases qu'une décharge en service peut ramasser pour ses voisins (incinérateur : le double). */
const LANDFILL_SPARE = 300;
/** Ordures apportées chaque jour par case dont on ramasse les ordures pour un voisin. */
export const GARBAGE_PER_TILE_DAY = 0.75;

const emptyBySide = <T>(make: () => T): Record<Side, T> => ({
  n: make(),
  e: make(),
  s: make(),
  o: make(),
});

/** Cases du bord d'un côté de la carte. */
export function borderTiles(side: Side, size: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < size; k++) {
    if (side === 'n') out.push(k);
    else if (side === 's') out.push((size - 1) * size + k);
    else if (side === 'o') out.push(k * size);
    else out.push(k * size + size - 1);
  }
  return out;
}

/**
 * Lien de la ville jouée avec sa région : frontières raccordées, accords d'échange,
 * emplois chez les voisins (des « portes » sur les routes qui franchissent la frontière),
 * commerce avec l'extérieur. Sans région (partie isolée), seules les routes qui sortent
 * de la carte comptent : elles mènent « au reste du pays ».
 */
export class RegionLink {
  ctx: RegionContext | null = null;
  /** Ce qui touche chaque bord de la carte. */
  links: Record<Side, BorderLinks> = emptyBySide(() => ({ ...NO_LINKS }));
  /** Routes au bord de la carte, par côté. */
  private gates: Record<Side, number[]> = emptyBySide(() => []);
  /** Emplois offerts chez le voisin sur chaque case-porte (0 ailleurs). */
  readonly gateJobs: Uint16Array;
  /** Composantes routières reliées à chaque côté (pour le ramassage des ordures chez un voisin). */
  private roadComponents: Int32Array | null = null;
  private readonly size: number;

  constructor(size: number) {
    this.size = size;
    this.gateJobs = new Uint16Array(size * size);
  }

  get isRegional(): boolean {
    return this.ctx !== null;
  }

  /** Accords en cours où la ville vend (true) ou achète (false). */
  private deals(resource: Resource, selling: boolean): Deal[] {
    const ctx = this.ctx;
    if (!ctx) return [];
    return ctx.deals.filter(
      (d) => d.resource === resource && (selling ? d.seller : d.buyer) === ctx.slot,
    );
  }

  /** Côté de la ville jouée qui fait face à l'autre ville d'un accord. */
  private sideOf(deal: Deal): Side | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const other = deal.seller === ctx.slot ? deal.buyer : deal.seller;
    return SIDES.find((s) => ctx.neighbors[s]?.slot === other) ?? null;
  }

  /** Raccordement nécessaire à un accord, sur le côté donné. */
  private connected(resource: Resource, side: Side): boolean {
    const l = this.links[side];
    return resource === 'power' ? l.power : resource === 'water' ? l.water : l.road > 0;
  }

  /** Relit les bords de la carte. À appeler après chaque action du joueur. */
  scanBorders(sim: Simulation): void {
    const { size } = this;
    for (const side of SIDES) {
      const link: BorderLinks = { road: 0, power: false, water: false };
      const gates: number[] = [];
      for (const i of borderTiles(side, size)) {
        const road = sim.roads[i] ?? 0;
        if (road) {
          gates.push(i);
          const highway = road === RoadType.Highway || road === RoadType.Ramp;
          link.road = Math.max(link.road, highway ? 2 : 1) as 0 | 1 | 2;
        }
        // Câbles et conduites suivent aussi les rues et avenues (pas les autoroutes).
        const net =
          (sim.nets[i] ?? 0) | (servesBuildings(road) ? Net.PowerLine | Net.WaterPipe : 0);
        if (net & Net.PowerLine) link.power = true;
        if (net & Net.WaterPipe) link.water = true;
      }
      this.links[side] = link;
      this.gates[side] = gates;
    }
    this.roadComponents = null;
    this.updateGateJobs();
  }

  /** Répartit les emplois libres de chaque voisin sur les routes qui mènent chez lui. */
  private updateGateJobs(): void {
    this.gateJobs.fill(0);
    const ctx = this.ctx;
    if (!ctx) return;
    for (const side of SIDES) {
      const n = ctx.neighbors[side];
      const gates = this.gates[side];
      if (!n?.summary || !gates.length) continue;
      const total = Math.floor(n.availableJobs * NEIGHBOR_JOB_SHARE);
      const each = Math.min(65535, Math.floor(total / gates.length));
      for (const g of gates) this.gateJobs[g] = each;
    }
  }

  /** Côté de la carte où se trouve une case-porte, ou null. */
  gateSide(tile: number): Side | null {
    return SIDES.find((s) => this.gates[s].includes(tile)) ?? null;
  }

  /** Électricité et eau achetées ou vendues, pour computeServices. */
  extraSupply(): Partial<Record<'power' | 'water', ExtraSupply>> | undefined {
    if (!this.ctx) return undefined;
    const out: Partial<Record<'power' | 'water', ExtraSupply>> = {};
    for (const resource of ['power', 'water'] as const) {
      const bit = resource === 'power' ? Net.PowerLine : Net.WaterPipe;
      const sources: number[] = [];
      let imported = 0;
      for (const d of this.deals(resource, false)) {
        const side = this.sideOf(d);
        if (!side || !this.connected(resource, side)) continue;
        imported += d.amount;
        for (const i of borderTiles(side, this.size)) if (this.netAt(i) & bit) sources.push(i);
      }
      let exported = 0;
      for (const d of this.deals(resource, true)) {
        const side = this.sideOf(d);
        if (side && this.connected(resource, side)) exported += d.amount;
      }
      out[resource] = { sources, imported, exported };
    }
    return out;
  }

  /** Réseaux d'une case pour extraSupply (renseignée par la simulation), rues comprises. */
  netAt: (i: number) => number = () => 0;

  /** Demande apportée par la région et par les routes vers l'extérieur. */
  regionalDemand(sim: Simulation): RegionalDemand {
    const trade = { c: 0, i: 0 };
    for (const side of SIDES) {
      const road = this.links[side].road;
      if (!road) continue;
      const t = road === 2 ? TRADE_HIGHWAY : TRADE_STREET;
      trade.c += t.c;
      trade.i += t.i;
    }
    const out: RegionalDemand = {
      ...NO_REGIONAL_DEMAND,
      tradeC: Math.min(TRADE_MAX.c, trade.c),
      tradeI: Math.min(TRADE_MAX.i, trade.i),
    };
    const ctx = this.ctx;
    if (!ctx) return out;
    for (const side of SIDES) {
      const n = ctx.neighbors[side];
      if (!n?.summary || !this.links[side].road) continue;
      out.workers += n.summary.unemployed * NEIGHBOR_WORKER_SHARE;
    }
    // Emplois des voisins encore libres : ceux que nos habitants n'ont pas déjà pris.
    for (let i = 0; i < this.gateJobs.length; i++) {
      const g = this.gateJobs[i] ?? 0;
      if (g) out.jobs += Math.max(0, g - (sim.population.employees[i] ?? 0));
    }
    return out;
  }

  /** Effets des grands projets sur la demande. */
  effectDemand(): { r: number; c: number; i: number } {
    const d = { r: 0, c: 0, i: 0 };
    for (const e of this.ctx?.effects ?? []) {
      d.r += e.demand?.r ?? 0;
      d.c += e.demand?.c ?? 0;
      d.i += e.demand?.i ?? 0;
    }
    return d;
  }

  /** Recettes (positives) et dépenses (négatives) des grands projets, en § par mois. */
  effectMonthly(): number {
    return (this.ctx?.effects ?? []).reduce((s, e) => s + (e.monthly ?? 0), 0);
  }

  // ------------------------------------------------------------------ ordures

  /** Décharges en service de la ville (pas pleines, ou avec incinérateur). */
  private workingLandfills(sim: Simulation): { origin: number; burns: boolean }[] {
    return civicBuildings(sim.structures, sim.modules, this.size)
      .filter(
        (b) =>
          b.type === Structure.Landfill &&
          !civicProblem(
            b.type,
            b.at,
            sim.services,
            sim.roads,
            this.size,
            sim.life.stock,
            sim.modules,
          ),
      )
      .map((b) => ({
        origin: b.at.y * this.size + b.at.x,
        burns: (b.modules & INCINERATOR) !== 0,
      }));
  }

  /** Cases dont les décharges peuvent ramasser les ordures pour les voisins. */
  garbageCapacity(sim: Simulation): number {
    return this.workingLandfills(sim).reduce(
      (s, d) => s + (d.burns ? LANDFILL_SPARE * 2 : LANDFILL_SPARE),
      0,
    );
  }

  /** Cases dont on peut encore ramasser les ordures pour les voisins. */
  garbageSpare(sim: Simulation): number {
    return Math.max(0, this.garbageCapacity(sim) - this.garbageSold(sim));
  }

  /** Cases vendues (accords actifs) dont la ville ramasse les ordures. */
  private garbageSold(sim: Simulation): number {
    return this.dealStatuses(sim)
      .filter((s) => s.selling && s.active && s.deal.resource === 'garbage')
      .reduce((t, s) => t + s.deal.amount, 0);
  }

  /** Ordures reçues des voisins chaque jour (décharge où les vider), à appeler par life.ts. */
  garbageImports(sim: Simulation): { origin: number; units: number } | null {
    const sold = this.garbageSold(sim);
    if (!sold) return null;
    const dump = this.workingLandfills(sim)[0];
    return dump ? { origin: dump.origin, units: sold * GARBAGE_PER_TILE_DAY } : null;
  }

  /**
   * Cases dont un voisin ramasse les ordures : test d'une case donnée, pour life.ts.
   * Renvoie une fonction qui dit si la case peut encore partir chez le voisin ce jour-là.
   */
  garbageExporter(sim: Simulation): ((tile: number) => boolean) | null {
    const statuses = this.dealStatuses(sim).filter(
      (s) => !s.selling && s.active && s.deal.resource === 'garbage',
    );
    if (!statuses.length) return null;
    this.roadComponents ??= labelComponents(sim.roads, this.size);
    const comps = this.roadComponents;
    // Morceaux du réseau routier qui mènent à une frontière d'un voisin qui ramasse.
    const reach = new Set<number>();
    let quota = 0;
    for (const s of statuses) {
      const side = this.sideOf(s.deal);
      if (!side) continue;
      for (const g of this.gates[side]) reach.add(comps[g] ?? -1);
      quota += s.deal.amount;
    }
    let used = 0;
    return (tile) => {
      if (used >= quota) return false;
      const a = sim.traffic.accessOf(tile);
      if (a < 0 || !reach.has(comps[a] ?? -2)) return false;
      used++;
      return true;
    };
  }

  // ------------------------------------------------------------------ accords et budget

  /** Où en est chaque accord de la ville jouée. */
  dealStatuses(sim: Simulation): DealStatus[] {
    const ctx = this.ctx;
    if (!ctx) return [];
    return ctx.deals.map((deal) => {
      const selling = deal.seller === ctx.slot;
      const side = this.sideOf(deal);
      const info = RESOURCE_INFO[deal.resource];
      const base = { deal, selling, monthly: 0 };
      if (!side) return { ...base, active: false, note: 'Ville voisine introuvable' };
      if (!this.connected(deal.resource, side)) {
        return { ...base, active: false, note: `Il faut ${info.link} jusqu’à la frontière` };
      }
      let amount = deal.amount;
      let note = '';
      if (selling && deal.resource !== 'garbage') {
        // On ne vend que ce qu'on produit (computeServices plafonne les ventes).
        const stats = deal.resource === 'power' ? sim.power : sim.water;
        const exported = stats.exported ?? 0;
        const asked = this.deals(deal.resource, true).reduce((t, d) => t + d.amount, 0);
        if (asked > 0 && exported < asked) {
          amount = Math.floor((deal.amount * exported) / asked);
          note = amount ? 'Production insuffisante : livraison partielle' : 'Aucune production';
        }
      }
      if (selling && deal.resource === 'garbage' && !this.workingLandfills(sim).length) {
        return { ...base, active: false, note: 'Aucune décharge en service' };
      }
      const value = Math.round(amount * deal.price);
      return { ...base, active: amount > 0, note, monthly: selling ? value : -value };
    });
  }

  /** Ce que la ville gagne (ventes) ou paie (achats) chaque mois à ses voisins. */
  monthly(sim: Simulation): { sales: number; purchases: number } {
    let sales = 0;
    let purchases = 0;
    for (const s of this.dealStatuses(sim)) {
      if (s.monthly > 0) sales += s.monthly;
      else purchases -= s.monthly;
    }
    return { sales, purchases };
  }

  /** Habitants qui travaillent chez les voisins, par côté. */
  commutersOut(sim: Simulation): Record<Side, number> {
    const out = emptyBySide(() => 0);
    for (const side of SIDES) {
      for (const g of this.gates[side]) out[side] += sim.population.employees[g] ?? 0;
    }
    return out;
  }

  status(sim: Simulation): RegionStatus {
    const d = this.regionalDemand(sim);
    const spare = (resource: Resource): number => {
      if (resource === 'garbage') return this.garbageSpare(sim);
      const n = resource === 'power' ? sim.power : sim.water;
      return Math.max(0, n.capacity - (n.imported ?? 0) - n.demand);
    };
    return {
      links: structuredClone(this.links),
      trade: { c: d.tradeC, i: d.tradeI },
      regional: { jobs: Math.round(d.jobs), workers: Math.round(d.workers) },
      commutersOut: this.commutersOut(sim),
      deals: this.dealStatuses(sim),
      spare: Object.fromEntries(RESOURCES.map((r) => [r, spare(r)])) as Record<Resource, number>,
    };
  }

  /** Résumé et vignette de la ville, pour le fichier de région. */
  report(sim: Simulation, day: number): RegionReport {
    const jobs = sim.stats.commercialJobs + sim.stats.industrialJobs;
    let localEmployees = 0;
    for (let i = 0; i < sim.population.employees.length; i++) {
      if (!this.gateJobs[i]) localEmployees += sim.population.employees[i] ?? 0;
    }
    const summary: CitySummary = {
      day,
      population: sim.stats.population,
      jobs,
      funds: sim.funds,
      unemployed: sim.population.unemployed,
      openJobs: Math.max(0, jobs - localEmployees),
      commutersOut: this.commutersOut(sim),
      power: { ...sim.power },
      water: { ...sim.water },
      garbageCapacity: this.garbageCapacity(sim),
    };
    return { summary, links: structuredClone(this.links), thumb: cityThumbnail(sim) };
  }
}

/** Vignette de la ville : une valeur par case (genre de case + niveau du bâtiment). */
export function cityThumbnail(sim: Simulation): Uint8Array {
  const n = sim.size * sim.size;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let k: number;
    let level = 0;
    const st = structureType(sim.structures[i] ?? 0);
    const road = sim.roads[i] ?? 0;
    const zone = sim.zones[i] ?? 0;
    if (st !== Structure.None) {
      const spec = STRUCTURES[st];
      if (st === Structure.Square || st === Structure.Garden || st === Structure.Boules) {
        k = THUMB.Park;
      } else if (spec.capacity > 0) {
        k = THUMB.Plant;
        level = 2;
      } else {
        k = THUMB.Civic;
        level = 1;
      }
    } else if (road) {
      k = road === RoadType.Highway || road === RoadType.Ramp ? THUMB.Highway : THUMB.Road;
    } else if (zone) {
      k =
        zone === Zone.Residential
          ? THUMB.Residential
          : zone === Zone.Commercial
            ? THUMB.Commercial
            : THUMB.Industrial;
      level = sim.buildings[i] ?? 0;
    } else {
      const t = sim.terrain[i] ?? 0;
      k =
        t === Terrain.Water
          ? THUMB.Water
          : t === Terrain.Sand
            ? THUMB.Sand
            : (sim.trees[i] ?? 0) >= 2
              ? THUMB.Forest
              : THUMB.Grass;
    }
    out[i] = k | (Math.min(3, level) << 4);
  }
  return out;
}
