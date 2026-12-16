import { roadSpec } from '../shared/traffic';
import {
  type BudgetLine,
  type BudgetReport,
  MAX_TAX_RATE,
  MIN_TAX_RATE,
  TAXED_ZONES,
  type TaxRates,
  type TaxedZone,
  defaultTaxRates,
  sumLines,
} from '../shared/budget';
import { CIVIC, CIVIC_STRUCTURES, civicBuildings, civicStats } from '../shared/civic';
import { Net, STRUCTURES, Structure, structureType } from '../shared/utilities';
import { ZONE_NAMES, Zone } from '../shared/zones';
import type { Simulation } from './simulation';

/**
 * Un poste du budget qu'on peut brancher : routes, centrales, stations
 * de pompage… Chaque poste calcule son montant mensuel à partir de l'état
 * de la simulation. Renvoyer 0 masque la ligne.
 */
export interface BudgetItem {
  id: string;
  label: string;
  monthly(sim: Simulation): number;
}

/** Entretien d'une tuile de route, en § par mois. */
export const ROAD_UPKEEP = 0.5;
/** Entretien d'une tuile de ligne électrique ou de tuyau, en § par mois. */
export const NET_UPKEEP = 0.2;

/**
 * Valeur imposable mensuelle d'un habitant (zone R) ou d'un emploi (zones C et I), en §.
 * L'impôt du mois vaut assiette × taux : 1 000 habitants à 9 % rapportent 900 § par mois.
 */
export const TAX_BASE_PER_PERSON: Record<TaxedZone, number> = {
  [Zone.Residential]: 10,
  [Zone.Commercial]: 12,
  [Zone.Industrial]: 12,
};

/** Assiette fiscale : habitants pour le résidentiel, emplois pour le commerce et l'industrie. */
export function populationTaxBase(sim: Simulation, zone: TaxedZone): number {
  const s = sim.stats;
  const people =
    zone === Zone.Residential
      ? s.population
      : zone === Zone.Commercial
        ? s.commercialJobs
        : s.industrialJobs;
  return people * TAX_BASE_PER_PERSON[zone];
}

/** Entretien mensuel des voies : chaque type a son prix par case. */
function roadUpkeep(roads: Uint8Array): number {
  let total = 0;
  for (const t of roads) if (t) total += roadSpec(t)?.upkeep ?? ROAD_UPKEEP;
  return total;
}

function countBits(grid: Uint8Array, bit: number): number {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if ((grid[i] ?? 0) & bit) n++;
  return n;
}

/** Entretien total des bâtiments d'un type (compté sur la tuile d'origine de chacun). */
function structureUpkeep(sim: Simulation, type: Exclude<Structure, 0>): number {
  let n = 0;
  for (let i = 0; i < sim.structures.length; i++) {
    const v = sim.structures[i] ?? 0;
    if (structureType(v) === type && (v & 15) === 0) n++;
  }
  return n * STRUCTURES[type].upkeep;
}

/** Postes de dépense présents dès le départ. */
export const DEFAULT_EXPENSES: readonly BudgetItem[] = [
  {
    id: 'entretien-routes',
    label: 'Entretien des routes',
    monthly: (sim) => roadUpkeep(sim.roads),
  },
  {
    id: 'entretien-reseaux',
    label: 'Lignes et tuyaux',
    monthly: (sim) =>
      (countBits(sim.nets, Net.PowerLine) + countBits(sim.nets, Net.WaterPipe)) * NET_UPKEEP,
  },
  {
    id: 'centrales',
    label: 'Centrales électriques',
    monthly: (sim) =>
      structureUpkeep(sim, Structure.CoalPlant) +
      structureUpkeep(sim, Structure.NuclearPlant) +
      structureUpkeep(sim, Structure.WindTurbine),
  },
  {
    id: 'pompes',
    label: 'Pompes à eau',
    monthly: (sim) => structureUpkeep(sim, Structure.WaterPump),
  },
  {
    id: 'parcs',
    label: 'Parcs et jardins',
    monthly: (sim) =>
      structureUpkeep(sim, Structure.Square) +
      structureUpkeep(sim, Structure.Garden) +
      structureUpkeep(sim, Structure.Boules),
  },
  {
    id: 'achats-region',
    label: 'Achats aux villes voisines',
    monthly: (sim) => sim.region.monthly(sim).purchases,
  },
  {
    id: 'ordonnances',
    label: 'Ordonnances des quartiers',
    monthly: (sim) => sim.districtRules.policyCost(sim),
  },
  // Services publics : bâtiment et modules installés.
  ...CIVIC_STRUCTURES.map((type) => ({
    id: `service-${type}`,
    label: CIVIC[type].label,
    monthly: (sim: Simulation) =>
      civicBuildings(sim.structures, sim.modules, sim.size)
        .filter((b) => b.type === type)
        .reduce((sum, b) => sum + civicStats(b.type, b.modules).upkeep, 0),
  })),
];

/**
 * Budget de la ville. Les futurs bâtiments ajoutent leurs coûts avec
 * `addExpense` (ou `addIncome` pour une recette) :
 *
 *   budget.addExpense({ id: 'centrales', label: 'Centrales', monthly: (s) => … });
 */
export class Budget {
  taxRates: TaxRates = defaultTaxRates();
  /** Assiette fiscale mensuelle d'un type de zone, avant application du taux. */
  taxBase: (sim: Simulation, zone: TaxedZone) => number = populationTaxBase;
  private readonly incomes: BudgetItem[] = [
    {
      id: 'ventes-region',
      label: 'Ventes aux villes voisines',
      monthly: (sim) => sim.region.monthly(sim).sales,
    },
    {
      id: 'grands-projets',
      label: 'Grands projets de la région',
      monthly: (sim) => sim.region.effectMonthly(),
    },
  ];
  private readonly expenses: BudgetItem[] = [...DEFAULT_EXPENSES];
  /** Bilan du dernier mois écoulé, pour l'afficher. */
  lastReport: BudgetReport | undefined;

  addIncome(item: BudgetItem): void {
    this.replace(this.incomes, item);
  }

  addExpense(item: BudgetItem): void {
    this.replace(this.expenses, item);
  }

  private replace(list: BudgetItem[], item: BudgetItem): void {
    const k = list.findIndex((x) => x.id === item.id);
    if (k >= 0) list[k] = item;
    else list.push(item);
  }

  setTaxRate(zone: TaxedZone, rate: number): void {
    const r = Math.round(rate);
    this.taxRates[zone] = Math.min(MAX_TAX_RATE, Math.max(MIN_TAX_RATE, r));
  }

  /** Budget prévu pour un mois avec l'état actuel de la ville. */
  report(sim: Simulation): BudgetReport {
    const income: BudgetLine[] = TAXED_ZONES.map((zone) => {
      // Les quartiers peuvent avoir leurs propres taux : on prend la moyenne pondérée.
      const avg = sim.districtRules.averageRate(sim, zone);
      const rate = avg ?? this.taxRates[zone];
      const shown =
        avg === null || Math.abs(avg - this.taxRates[zone]) < 0.05
          ? `${this.taxRates[zone]} %`
          : `${this.taxRates[zone]} %, quartiers compris ${avg.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
      return {
        id: `impots-${zone}`,
        label: `Impôts zone ${ZONE_NAMES[zone]} (${shown})`,
        amount: Math.round((this.taxBase(sim, zone) * rate) / 100),
      };
    });
    const lines = (items: BudgetItem[]): BudgetLine[] =>
      items
        .map((it) => ({ id: it.id, label: it.label, amount: Math.round(it.monthly(sim)) }))
        .filter((l) => l.amount !== 0);
    income.push(...lines(this.incomes));
    const expenses = lines(this.expenses);
    return { income, expenses, net: sumLines(income) - sumLines(expenses) };
  }
}
