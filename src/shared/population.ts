import type { Zone } from './zones';

/** Un foyer tel qu'on l'affiche dans la fiche d'un bâtiment. */
export interface HouseholdView {
  /** « Famille Moreau », « Couple Lambert », « M. Petit »… */
  name: string;
  /** Nombre de personnes du foyer. */
  size: number;
  /** Nombre d'actifs (les autres sont enfants ou retraités). */
  workers: number;
  /** Lieu de travail, ou null si personne ne travaille. */
  job: { x: number; y: number; zone: Zone } | null;
  /** Longueur du trajet en cases, ou null sans emploi. */
  commute: number | null;
  /** Bonheur, de 0 à 100. */
  happiness: number;
  /** Ce que le foyer dit de sa vie en ville. */
  opinion: string;
  /** Jours passés en ville. */
  daysInCity: number;
}

/** Un motif de mécontentement et le nombre de foyers qui le partagent. */
export interface Grievance {
  label: string;
  households: number;
}

/** Fiche d'un logement. */
export interface HomeReport {
  kind: 'home';
  x: number;
  y: number;
  level: number;
  capacity: number;
  residents: number;
  /** Bonheur moyen des foyers, ou null si le logement est vide. */
  happiness: number | null;
  /** Les premiers foyers (au plus HOUSEHOLDS_SHOWN). */
  households: HouseholdView[];
  totalHouseholds: number;
  /** Ce qui manque le plus, du plus cité au moins cité. */
  grievances: Grievance[];
}

/** Fiche d'un commerce ou d'une usine. */
export interface WorkReport {
  kind: 'work';
  x: number;
  y: number;
  zone: Zone;
  level: number;
  capacity: number;
  employees: number;
  /** Filière d'une usine posée sur une ressource (scieries, agroalimentaire, carrières). */
  sector?: string;
}

export type TileReport = HomeReport | WorkReport;

/** Nombre de foyers listés dans la fiche d'un logement. */
export const HOUSEHOLDS_SHOWN = 8;
