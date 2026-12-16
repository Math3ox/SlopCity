import { MAX_TAX_RATE, MIN_TAX_RATE, TAXED_ZONES, type TaxedZone } from '../shared/budget';
import { DENSE_LAND_VALUE } from '../shared/civic';
import {
  DISTRICT_COLORS,
  DISTRICT_NAMES,
  type District,
  type DistrictInfo,
  type DistrictStats,
  MAX_DISTRICTS,
  POLICIES,
  POLICY_BY_ID,
  type PolicyId,
  cleanName,
} from '../shared/districts';
import { Zone } from '../shared/zones';
import { CAPACITY, MAX_LEVEL } from './growth';
import { TAX_BASE_PER_PERSON } from './budget';
import type { Simulation } from './simulation';

/** Effets cumulés des ordonnances d'un quartier, prêts à être lus tuile par tuile. */
export interface LocalRules {
  crime: number;
  garbage: number;
  fire: number;
  pollution: number;
  landValue: number;
  demand: Record<TaxedZone, number>;
  tax: Record<TaxedZone, number>;
  maxLevel: number;
  denseValue: number;
}

function neutralRules(): LocalRules {
  return {
    crime: 1,
    garbage: 1,
    fire: 1,
    pollution: 1,
    landValue: 0,
    demand: { [Zone.Residential]: 0, [Zone.Commercial]: 0, [Zone.Industrial]: 0 },
    tax: { [Zone.Residential]: 1, [Zone.Commercial]: 1, [Zone.Industrial]: 1 },
    maxLevel: MAX_LEVEL,
    denseValue: DENSE_LAND_VALUE,
  };
}

/** Règles d'une tuile hors quartier. */
export const NEUTRAL_RULES: Readonly<LocalRules> = neutralRules();

/**
 * Écart de demande par point d'impôt d'écart avec le taux de référence (9 %) :
 * un quartier à 5 % attire 0,12 de demande de plus pour les commerces et l'industrie.
 * Le résidentiel passe par le bonheur des habitants (critère « impôts »).
 */
export const TAX_DEMAND_PER_POINT = 0.03;
/** Taux d'impôt autour duquel la demande ne bouge pas. */
export const NEUTRAL_TAX_RATE = 9;

/**
 * Les quartiers de la ville et leurs règles. La carte elle-même (`sim.districts`)
 * est un calque ordinaire de la simulation, pour profiter de l'annulation.
 */
export class DistrictRules {
  list: District[] = [];
  /** Règles cumulées par numéro de quartier (index 0 = hors quartier). */
  private rules: LocalRules[] = [];

  constructor() {
    this.rebuild();
  }

  get(id: number): District | undefined {
    return this.list.find((d) => d.id === id);
  }

  /** Règles locales d'une tuile, d'après la carte des quartiers. */
  at(map: Uint8Array, i: number): LocalRules {
    return this.rules[map[i] ?? 0] ?? NEUTRAL_RULES;
  }

  /** Crée un quartier avec le premier numéro libre. Renvoie undefined s'il y en a trop. */
  create(name?: string): District | undefined {
    if (this.list.length >= MAX_DISTRICTS) return undefined;
    let id = 1;
    while (this.get(id)) id++;
    const used = new Set(this.list.map((d) => d.name));
    const suggestion = DISTRICT_NAMES.find((n) => !used.has(n)) ?? `Quartier ${String(id)}`;
    const usedColors = new Set(this.list.map((d) => d.color));
    const color =
      DISTRICT_COLORS.find((c) => !usedColors.has(c)) ??
      DISTRICT_COLORS[(id - 1) % DISTRICT_COLORS.length] ??
      0xffffff;
    const d: District = {
      id,
      name: cleanName(name ?? '', suggestion),
      color,
      taxRates: {},
      policies: [],
    };
    this.list.push(d);
    this.list.sort((a, b) => a.id - b.id);
    this.rebuild();
    return d;
  }

  /** Supprime un quartier ; ses tuiles sont à effacer par l'appelant. */
  remove(id: number): boolean {
    const k = this.list.findIndex((d) => d.id === id);
    if (k < 0) return false;
    this.list.splice(k, 1);
    this.rebuild();
    return true;
  }

  rename(id: number, name: string): boolean {
    const d = this.get(id);
    if (!d) return false;
    d.name = cleanName(name, d.name);
    return true;
  }

  /** Taux propre au quartier, ou null pour suivre la ville. */
  setTaxRate(id: number, zone: TaxedZone, rate: number | null): boolean {
    const d = this.get(id);
    if (!d) return false;
    // Un type de zone qui suit la ville n'a pas de clé du tout.
    const rates: District['taxRates'] = {};
    for (const z of TAXED_ZONES) {
      const own = z === zone ? rate : (d.taxRates[z] ?? null);
      if (own !== null) rates[z] = Math.min(MAX_TAX_RATE, Math.max(MIN_TAX_RATE, Math.round(own)));
    }
    d.taxRates = rates;
    return true;
  }

  setPolicy(id: number, policy: PolicyId, on: boolean): boolean {
    const d = this.get(id);
    if (!d || !POLICY_BY_ID[policy]) return false;
    const has = d.policies.includes(policy);
    if (on && !has) d.policies.push(policy);
    if (!on && has) d.policies = d.policies.filter((p) => p !== policy);
    // Ordre stable, celui de la liste des ordonnances.
    d.policies.sort(
      (a, b) => POLICIES.findIndex((p) => p.id === a) - POLICIES.findIndex((p) => p.id === b),
    );
    this.rebuild();
    return true;
  }

  /** Taux d'impôt qui s'applique sur une tuile : celui du quartier, sinon celui de la ville. */
  taxRate(sim: Simulation, i: number, zone: TaxedZone): number {
    const id = sim.districts[i] ?? 0;
    const own = id ? this.get(id)?.taxRates[zone] : undefined;
    const rate = own ?? sim.budget.taxRates[zone];
    return rate * this.at(sim.districts, i).tax[zone];
  }

  /**
   * Coup de pouce (ou frein) à la demande d'un type de zone sur une tuile : impôts
   * du quartier plus bas ou plus hauts que la normale, et ordonnances.
   */
  demandBias(sim: Simulation, i: number, zone: number): number {
    if (zone !== Zone.Commercial && zone !== Zone.Industrial) {
      return zone === Zone.Residential ? this.at(sim.districts, i).demand[zone] : 0;
    }
    const rules = this.at(sim.districts, i);
    const rate = this.taxRate(sim, i, zone);
    return rules.demand[zone] + (NEUTRAL_TAX_RATE - rate) * TAX_DEMAND_PER_POINT;
  }

  /** Corrige la valeur du terrain selon les ordonnances (ville fleurie, secteur sauvegardé…). */
  adjustLandValue(map: Uint8Array, value: Uint8Array): void {
    if (!this.rules.some((r) => r.landValue !== 0)) return;
    for (let i = 0; i < value.length; i++) {
      const add = this.at(map, i).landValue;
      if (add) value[i] = Math.min(100, Math.max(0, (value[i] ?? 0) + add));
    }
  }

  /**
   * Taux moyen d'un type de zone sur toute la ville, pondéré par l'assiette de chaque
   * tuile (habitants pour R, emplois pour C et I). Renvoie null quand aucun quartier
   * ne change le taux de la ville.
   */
  averageRate(sim: Simulation, zone: TaxedZone): number | null {
    const touches = this.list.some(
      (d) => d.taxRates[zone] !== undefined || this.rules[d.id]?.tax[zone] !== 1,
    );
    if (!touches) return null;
    let weight = 0;
    let sum = 0;
    for (let i = 0; i < sim.districts.length; i++) {
      const w = this.taxWeight(sim, i, zone);
      if (!w) continue;
      weight += w;
      sum += w * this.taxRate(sim, i, zone);
    }
    return weight > 0 ? sum / weight : sim.budget.taxRates[zone];
  }

  /** Assiette d'une tuile pour un type de zone (sans le montant par personne). */
  private taxWeight(sim: Simulation, i: number, zone: TaxedZone): number {
    if (sim.zones[i] !== zone) return 0;
    if (zone === Zone.Residential) return sim.population.residents[i] ?? 0;
    return CAPACITY[zone]?.[sim.buildings[i] ?? 0] ?? 0;
  }

  /** Coût mensuel de toutes les ordonnances. */
  policyCost(sim: Simulation): number {
    if (!this.list.some((d) => d.policies.length)) return 0;
    return this.computeStats(sim).reduce((s, d) => s + d.policyCost, 0);
  }

  /** Statistiques de chaque quartier, en un passage sur la carte. */
  computeStats(sim: Simulation): DistrictStats[] {
    const byId = new Map<number, DistrictStats & { happySum: number; happyN: number }>();
    for (const d of this.list) {
      byId.set(d.id, {
        id: d.id,
        tiles: 0,
        buildings: 0,
        buildingsByZone: { [Zone.Residential]: 0, [Zone.Commercial]: 0, [Zone.Industrial]: 0 },
        residents: 0,
        jobs: 0,
        happiness: null,
        landValue: 0,
        crime: 0,
        pollution: 0,
        taxes: 0,
        policyCost: 0,
        happySum: 0,
        happyN: 0,
      });
    }
    if (byId.size === 0) return [];
    const map = sim.districts;
    for (let i = 0; i < map.length; i++) {
      const s = byId.get(map[i] ?? 0);
      if (!s) continue;
      s.tiles++;
      const level = sim.buildings[i] ?? 0;
      const zone = (sim.zones[i] ?? 0) as Zone;
      if (!level || zone === Zone.None) continue;
      s.buildings++;
      s.buildingsByZone[zone]++;
      s.landValue += sim.landValue[i] ?? 0;
      s.crime += sim.life.crime[i] ?? 0;
      s.pollution += sim.life.pollution[i] ?? 0;
      const rate = this.taxRate(sim, i, zone) / 100;
      if (zone === Zone.Residential) {
        const people = sim.population.residents[i] ?? 0;
        s.residents += people;
        s.taxes += people * TAX_BASE_PER_PERSON[zone] * rate;
        const h = people ? sim.population.happinessAt(i) : null;
        if (h !== null) {
          s.happySum += h * people;
          s.happyN += people;
        }
      } else {
        const jobs = CAPACITY[zone]?.[level] ?? 0;
        s.jobs += jobs;
        s.taxes += jobs * TAX_BASE_PER_PERSON[zone] * rate;
      }
    }
    const out: DistrictStats[] = [];
    for (const d of this.list) {
      const s = byId.get(d.id);
      if (!s) continue;
      const n = Math.max(1, s.buildings);
      let cost = 0;
      for (const p of d.policies) {
        const spec = POLICY_BY_ID[p];
        const count = spec.costZone ? s.buildingsByZone[spec.costZone] : s.buildings;
        cost += spec.costPerBuilding * count;
      }
      const { happySum, happyN, ...stats } = s;
      out.push({
        ...stats,
        happiness: happyN ? Math.round(happySum / happyN) : null,
        landValue: Math.round(s.landValue / n),
        crime: Math.round(s.crime / n),
        pollution: Math.round(s.pollution / n),
        taxes: Math.round(s.taxes),
        policyCost: Math.round(cost),
      });
    }
    return out;
  }

  info(sim: Simulation): DistrictInfo {
    return {
      districts: structuredClone(this.list),
      stats: this.computeStats(sim),
      cityRates: { ...sim.budget.taxRates },
    };
  }

  toSave(): District[] {
    return structuredClone(this.list);
  }

  /** Relit les quartiers d'une sauvegarde, en ignorant ce qui est abîmé. */
  load(list: readonly District[] | undefined): void {
    this.list = [];
    for (const raw of list ?? []) {
      if (!Number.isInteger(raw.id) || raw.id < 1 || raw.id > MAX_DISTRICTS) continue;
      if (this.get(raw.id)) continue;
      const taxRates: District['taxRates'] = {};
      for (const z of TAXED_ZONES) {
        const r = raw.taxRates?.[z];
        if (typeof r === 'number') taxRates[z] = Math.min(MAX_TAX_RATE, Math.max(MIN_TAX_RATE, r));
      }
      this.list.push({
        id: raw.id,
        name: cleanName(String(raw.name ?? ''), `Quartier ${String(raw.id)}`),
        color:
          typeof raw.color === 'number' ? raw.color : (DISTRICT_COLORS[raw.id - 1] ?? 0xffffff),
        taxRates,
        policies: (raw.policies ?? []).filter((p) => POLICY_BY_ID[p]),
      });
    }
    this.list.sort((a, b) => a.id - b.id);
    this.rebuild();
  }

  /** Recalcule les effets cumulés de chaque quartier. */
  private rebuild(): void {
    this.rules = [];
    for (let id = 0; id <= MAX_DISTRICTS; id++) this.rules.push(NEUTRAL_RULES);
    for (const d of this.list) {
      if (!d.policies.length) continue;
      const r = neutralRules();
      for (const p of d.policies) {
        const e = POLICY_BY_ID[p].effects;
        r.crime *= e.crime ?? 1;
        r.garbage *= e.garbage ?? 1;
        r.fire *= e.fire ?? 1;
        r.pollution *= e.pollution ?? 1;
        r.landValue += e.landValue ?? 0;
        for (const z of TAXED_ZONES) {
          r.demand[z] += e.demand?.[z] ?? 0;
          r.tax[z] *= e.tax?.[z] ?? 1;
        }
        if (e.maxLevel !== undefined) r.maxLevel = Math.min(r.maxLevel, e.maxLevel);
        if (e.denseValue !== undefined) r.denseValue = Math.min(r.denseValue, e.denseValue);
      }
      this.rules[d.id] = r;
    }
  }
}
