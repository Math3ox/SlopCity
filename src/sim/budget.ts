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

/**
 * Valeur imposable d'une tuile de zone, en § par mois.
 * Provisoire : tant que les bâtiments ne poussent pas, on taxe les tuiles
 * zonées. L'étape « croissance » remplacera `taxBase` par la population
 * et les emplois réels.
 */
export const TAX_BASE_PER_TILE: Record<TaxedZone, number> = {
  [Zone.Residential]: 20,
  [Zone.Commercial]: 30,
  [Zone.Industrial]: 25,
};

/** Assiette fiscale par défaut : nombre de tuiles zonées × valeur par tuile. */
export function zonedTilesTaxBase(sim: Simulation, zone: TaxedZone): number {
  let n = 0;
  for (let i = 0; i < sim.zones.length; i++) if (sim.zones[i] === zone) n++;
  return n * TAX_BASE_PER_TILE[zone];
}

function countNonZero(grid: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i]) n++;
  return n;
}

/** Postes de dépense présents dès le départ. */
export const DEFAULT_EXPENSES: readonly BudgetItem[] = [
  {
    id: 'entretien-routes',
    label: 'Entretien des routes',
    monthly: (sim) => countNonZero(sim.roads) * ROAD_UPKEEP,
  },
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
  taxBase: (sim: Simulation, zone: TaxedZone) => number = zonedTilesTaxBase;
  private readonly incomes: BudgetItem[] = [];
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
    const income: BudgetLine[] = TAXED_ZONES.map((zone) => ({
      id: `impots-${zone}`,
      label: `Impôts zone ${ZONE_NAMES[zone]} (${this.taxRates[zone]} %)`,
      amount: Math.round((this.taxBase(sim, zone) * this.taxRates[zone]) / 100),
    }));
    const lines = (items: BudgetItem[]): BudgetLine[] =>
      items
        .map((it) => ({ id: it.id, label: it.label, amount: Math.round(it.monthly(sim)) }))
        .filter((l) => l.amount !== 0);
    income.push(...lines(this.incomes));
    const expenses = lines(this.expenses);
    return { income, expenses, net: sumLines(income) - sumLines(expenses) };
  }
}
