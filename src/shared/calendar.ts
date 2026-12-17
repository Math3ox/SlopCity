/** Calendrier du jeu : un tick de simulation = un jour. */

/** Année de départ d'une nouvelle partie. */
export const START_YEAR = 2000;

/** Nombre de jours de chaque mois (pas d'années bissextiles, pour rester simple). */
export const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
export const DAYS_PER_YEAR = 365;

const MONTH_NAMES = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
] as const;

export interface GameDate {
  year: number;
  /** Mois de 0 (janvier) à 11 (décembre). */
  month: number;
  /** Jour du mois, à partir de 1. */
  day: number;
}

/** Date correspondant à un nombre de jours écoulés depuis le 1er janvier de l'année de départ. */
export function dateFromDays(days: number): GameDate {
  const d = Math.max(0, Math.floor(days));
  const year = START_YEAR + Math.floor(d / DAYS_PER_YEAR);
  let rest = d % DAYS_PER_YEAR;
  let month = 0;
  for (let len: number = MONTH_DAYS[0]; rest >= len; len = MONTH_DAYS[month] ?? 31) {
    rest -= len;
    month += 1;
  }
  return { year, month, day: rest + 1 };
}

/** Le jour donné est-il le premier d'un mois ? */
export function isMonthStart(days: number): boolean {
  return dateFromDays(days).day === 1;
}

/** Date lisible, par exemple « 3 mars 2004 ». */
export function formatDate(days: number): string {
  const { year, month, day } = dateFromDays(days);
  return `${day === 1 ? '1er' : day} ${MONTH_NAMES[month]} ${year}`;
}

/** Mois lisible, par exemple « mars 2004 ». */
export function formatMonth(days: number): string {
  const { year, month } = dateFromDays(days);
  return `${MONTH_NAMES[month]} ${year}`;
}

/** Vitesses du temps : 0 = pause, puis ×1, ×2, ×3. */
export type Speed = 0 | 1 | 2 | 3;

/**
 * Jours simulés par seconde pour chaque vitesse. À ×1, un jour dure deux secondes : un mois
 * prend une minute et une année douze minutes. Historique : 3/6/12 puis 1/3/8 jours par
 * seconde, encore jugé trop rapide à ×1 ; ×2 et ×3 sont gardés.
 */
export const SPEED_TICKS_PER_SECOND: Record<Speed, number> = { 0: 0, 1: 0.5, 2: 3, 3: 8 };
