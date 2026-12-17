/**
 * Hôtel de ville améliorable (règles dans sim-rs/src/cityhall.rs) : chaque agrandissement,
 * acheté une fois un nombre d'habitants atteint, débloque des outils de gestion.
 */

export interface HallLevel {
  level: number;
  name: string;
  /** Habitants nécessaires pour l'acheter. */
  population: number;
  cost: number;
  /** Entretien mensuel en plus. */
  upkeep: number;
  unlocks: string[];
}

/** Habitants et impôts du mois d'une classe sociale. */
export interface ClassStats {
  residents: number;
  taxes: number;
  /** Taux moyen payé (quartiers compris). */
  rate: number;
}

export interface ServiceFunding {
  /** Type de bâtiment de service. */
  structure: number;
  label: string;
  /** Financement en % (50 à 150). */
  funding: number;
  /** Entretien du mois au financement choisi. */
  upkeep: number;
}

export interface LoanView {
  kind: number;
  name: string;
  amount: number;
  /** Taux annuel en %. */
  rate: number;
  payment: number;
  monthsLeft: number;
  /** Capital restant dû. */
  remaining: number;
}

export interface LoanOffer {
  kind: number;
  name: string;
  amount: number;
  rate: number;
  years: number;
  needs_trust: boolean;
  payment: number;
  /** Pourquoi on ne peut pas le prendre, ou null. */
  problem: string | null;
}

export interface CityHallStatus {
  built: boolean;
  /** Niveau acheté (1 à 5). */
  level: number;
  /** Niveau en service : 0 sans hôtel de ville sur la carte. */
  active: number;
  levels: HallLevel[];
  upgradeProblem: string | null;
  population: number;
  /** Taux résidentiel de la ville. */
  cityRate: number;
  /** Taux par classe (modestes, moyens, aisés) ; null = taux de la ville. */
  classRates: (number | null)[];
  classes: ClassStats[];
  services: ServiceFunding[];
  loans: LoanView[];
  offers: LoanOffer[];
  debt: number;
  /** 0 aucune, 1 légère, 2 moyenne, 3 forte. */
  pollutionTax: number;
  pollutionIncome: number;
  industrialJobs: number;
}

export type CityHallAction =
  'upgrade' | 'classRate' | 'funding' | 'borrow' | 'repay' | 'pollutionTax';

export interface CityHallResult {
  ok: boolean;
  reason: string | null;
  funds: number;
  status: CityHallStatus;
}

export const CLASS_LABELS = ['Foyers modestes', 'Classes moyennes', 'Foyers aisés'] as const;
export const CLASS_HELP = [
  'Logements où le terrain vaut moins de 35',
  'Terrain entre 35 et 60',
  'Terrain à 60 ou plus',
] as const;
export const POLLUTION_TAX_NAMES = ['Aucune', 'Légère', 'Moyenne', 'Forte'] as const;
export const POLLUTION_TAX_HELP = [
  'Les usines ne paient rien pour leurs fumées.',
  '0,3 § par emploi industriel et par mois. Fumées −10 %, demande industrielle −5 %.',
  '0,6 § par emploi. Fumées −20 %, demande industrielle −10 %.',
  '1 § par emploi. Fumées −30 %, demande industrielle −16 %.',
] as const;
