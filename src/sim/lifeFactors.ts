import type { HappinessFactor } from './population';

/**
 * Critères de bonheur liés à la vie de la ville. Ils remplacent les anciens critères
 * « police » (couverture seule) et « pollution » (usines à 5 cases) par les vraies grilles :
 * la police compte toujours, puisqu'elle fait baisser la délinquance.
 */
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export const LIFE_FACTORS: readonly HappinessFactor[] = [
  {
    id: 'police',
    label: 'Délinquance',
    weight: 1.2,
    perHome: true,
    score: (sim, home) => clamp01(1 - (sim.life.crime[home] ?? 0) / 60),
    complaint: 'Encore un cambriolage dans l’immeuble, on n’ose plus sortir le soir.',
    praise: 'Le quartier est calme, la patrouille passe souvent.',
  },
  {
    id: 'pollution',
    label: 'Air pollué',
    weight: 1.5,
    perHome: true,
    score: (sim, home) => clamp01(1 - (sim.life.pollution[home] ?? 0) / 70),
    complaint: 'L’air pique les yeux, on ne peut plus ouvrir les fenêtres.',
    praise: 'L’air est bon dans le quartier.',
  },
  {
    id: 'ordures',
    label: 'Ordures pas ramassées',
    weight: 1,
    perHome: true,
    score: (sim, home) => clamp01(1 - ((sim.life.garbage[home] ?? 0) - 20) / 120),
    complaint: 'Les poubelles débordent, les sacs s’entassent sur le trottoir.',
    praise: 'Les éboueurs passent tous les matins, c’est propre.',
  },
  {
    id: 'parcs',
    label: 'Pas de verdure',
    weight: 0.8,
    perHome: true,
    score: (sim, home) => 0.55 + (0.45 * (sim.life.parks[home] ?? 0)) / 100,
    complaint: 'Pas un banc, pas un arbre : les enfants jouent sur le parking.',
    praise: 'Le jardin public est juste en bas, on y passe nos dimanches.',
  },
];
