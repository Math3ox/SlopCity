import { describe, expect, it } from 'vitest';
import { START_YEAR, dateFromDays, formatDate, isMonthStart } from './calendar';

describe('calendrier', () => {
  it('commence le 1er janvier de l’année de départ', () => {
    expect(dateFromDays(0)).toEqual({ year: START_YEAR, month: 0, day: 1 });
    expect(formatDate(0)).toBe(`1er janv. ${START_YEAR}`);
  });

  it('passe au mois suivant après le dernier jour', () => {
    expect(dateFromDays(30)).toEqual({ year: START_YEAR, month: 0, day: 31 });
    expect(dateFromDays(31)).toEqual({ year: START_YEAR, month: 1, day: 1 });
    expect(dateFromDays(31 + 28)).toEqual({ year: START_YEAR, month: 2, day: 1 });
  });

  it('passe à l’année suivante après 365 jours', () => {
    expect(dateFromDays(364)).toEqual({ year: START_YEAR, month: 11, day: 31 });
    expect(formatDate(365 + 45)).toBe(`15 févr. ${START_YEAR + 1}`);
  });

  it('compte 12 débuts de mois par an', () => {
    let n = 0;
    for (let d = 0; d < 365; d++) if (isMonthStart(d)) n++;
    expect(n).toBe(12);
  });
});
