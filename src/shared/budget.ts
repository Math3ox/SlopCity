import { Zone } from './zones';

/** Zones imposables (toutes sauf « aucune »). */
export type TaxedZone = Exclude<Zone, typeof Zone.None>;
export const TAXED_ZONES: readonly TaxedZone[] = [
  Zone.Residential,
  Zone.Commercial,
  Zone.Industrial,
];

/** Taux d'imposition, en pourcentage, par type de zone. */
export type TaxRates = Record<TaxedZone, number>;

export const DEFAULT_TAX_RATE = 9;
export const MIN_TAX_RATE = 0;
export const MAX_TAX_RATE = 20;

export function defaultTaxRates(): TaxRates {
  return {
    [Zone.Residential]: DEFAULT_TAX_RATE,
    [Zone.Commercial]: DEFAULT_TAX_RATE,
    [Zone.Industrial]: DEFAULT_TAX_RATE,
  };
}

/** Une ligne du budget mensuel (recette ou dépense), en § par mois. */
export interface BudgetLine {
  /** Identifiant stable, par exemple « impots-r » ou « entretien-routes ». */
  id: string;
  /** Libellé affiché au joueur. */
  label: string;
  /** Montant positif, en § par mois. */
  amount: number;
}

/** Budget mensuel : recettes, dépenses et solde. */
export interface BudgetReport {
  income: BudgetLine[];
  expenses: BudgetLine[];
  /** Recettes moins dépenses. */
  net: number;
}

export function sumLines(lines: readonly BudgetLine[]): number {
  return lines.reduce((s, l) => s + l.amount, 0);
}
