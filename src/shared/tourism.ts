/**
 * Tourisme : types du panneau de l'office du tourisme. Les règles sont dans sim-rs/src/tourism.rs.
 * L'office est le monument de genre 6 ; son niveau (1 à 5) débloque hôtels et taxe de séjour,
 * campagnes de publicité, festivals puis circuits régionaux.
 */
export const TOURISM_OFFICE = 6;

export interface TourismLine {
  label: string;
  value: number;
}

export interface TourismVisitors {
  /** Visiteurs par mois. */
  total: number;
  sources: TourismLine[];
  /** Multiplicateurs (0,2 = +20 %). */
  factors: TourismLine[];
  spending: number;
  taxIncome: number;
  upkeep: number;
  demandC: number;
  demandR: number;
}

export interface TourismLevel {
  level: number;
  name: string;
  cost: number;
  population: number;
  features: string[];
  reached: boolean;
}

export interface TourismCampaign {
  id: number;
  name: string;
  monthly: number;
  boost: number;
}

export interface TourismFestival {
  kind: number;
  name: string;
  cost: number;
  days: number;
  boost: number;
  when: string;
  problem?: string;
}

export interface TourismStatus {
  built: boolean;
  operating: boolean;
  at?: [number, number, number, number];
  unlocked: boolean;
  level: number;
  levels: TourismLevel[];
  upgradeProblem?: string;
  visitors: TourismVisitors;
  tax: number;
  taxSteps: number[];
  campaign: number;
  campaigns: TourismCampaign[];
  festivals: TourismFestival[];
  /** Festival en cours : [genre, jours restants]. */
  festival?: [number, number];
}

export interface TourismResult {
  ok: boolean;
  reason?: string;
  funds: number;
}
