import { CIVIC_COUNT, Civic } from '../shared/civic';
import type { HappinessFactor } from './population';
import type { Simulation } from './simulation';

/**
 * Critères de bonheur liés aux services publics. Sans service, la note reste à 0,4 :
 * c'est un manque, pas un drame, pour qu'une jeune ville ne se vide pas.
 */
function covered(sim: Simulation, service: Civic, home: number): number {
  const n = sim.coverage.length / CIVIC_COUNT;
  return 0.4 + (0.6 * (sim.coverage[service * n + home] ?? 0)) / 100;
}

export const CIVIC_FACTORS: readonly HappinessFactor[] = [
  {
    id: 'police',
    label: 'Quartier peu sûr',
    weight: 1,
    perHome: true,
    score: (sim, home) => covered(sim, Civic.Police, home),
    complaint: 'On ne voit jamais de police, on ferme tout à double tour.',
    praise: 'Le quartier est calme, la patrouille passe souvent.',
  },
  {
    id: 'pompiers',
    label: 'Pompiers trop loin',
    weight: 0.5,
    perHome: true,
    score: (sim, home) => covered(sim, Civic.Fire, home),
    complaint: 'S’il y a le feu, les pompiers mettront une heure à venir.',
    praise: 'La caserne est tout près, on dort tranquilles.',
  },
  {
    id: 'sante',
    label: 'Pas de médecin',
    weight: 1,
    perHome: true,
    score: (sim, home) => covered(sim, Civic.Health, home),
    complaint: 'Pas un médecin à des kilomètres à la ronde.',
    praise: 'Le centre de santé est à côté, on est bien soignés.',
  },
  {
    id: 'ecole',
    label: 'Pas d’école',
    weight: 1,
    // Seuls les foyers d'actifs avec des enfants (des membres non actifs) s'en soucient.
    score: (sim, home, h) =>
      h.workers > 0 && h.size > h.workers ? covered(sim, Civic.School, home) : null,
    complaint: 'Les enfants font une heure de car pour aller à l’école.',
    praise: 'L’école du quartier est excellente.',
  },
];
