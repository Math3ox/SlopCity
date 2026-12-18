/**
 * Niveau de détail selon le zoom : plus on s'approche, plus la ville se remplit de petits
 * détails (pavés, plaques d'égout, fleurs, lampadaires, bancs, terrasses) ; plus on recule,
 * plus elle se simplifie (sol lissé sans trame, plus de marquages, plus de piétons ni de voitures).
 *
 * Tous les seuils sont ici, pour régler l'ensemble d'un seul coup d'œil.
 */

/** Paliers de zoom disponibles, du plus éloigné au plus proche. Au-dessus de 1, entiers seulement (pixel net). */
export const ZOOM_LEVELS = [0.25, 0.35, 0.5, 0.7, 1, 2, 3] as const;
/** Palier de départ (taille réelle). */
export const DEFAULT_ZOOM_INDEX = ZOOM_LEVELS.indexOf(1);

/** Paliers de détail, du plus simple au plus riche. */
export const Lod = {
  /** 0,25 et 0,35 : vue d'ensemble. Sol à plat, rues sans trottoirs ni marquages, forêts en taches. */
  Plan: 0,
  /** 0,5 : quartier. Arbres et véhicules, sol encore lissé. */
  Far: 1,
  /** 0,7 : rue vue de haut. Trottoirs, marquages, piétons. */
  Mid: 2,
  /** 1 : taille réelle, le style de référence. */
  Normal: 3,
  /** 2 : de près. Pavés, bordures, plaques d'égout, fleurs ; lampadaires, bancs, poubelles. */
  Near: 4,
  /** 3 : tout près. Herbes hautes, grilles d'égout ; terrasses de café, vélos, jardinières. */
  Close: 5,
} as const;
export type Lod = (typeof Lod)[keyof typeof Lod];

/** Palier de détail d'un palier de zoom. */
export function lodOf(level: number): Lod {
  if (level >= 3) return Lod.Close;
  if (level >= 2) return Lod.Near;
  if (level >= 1) return Lod.Normal;
  if (level >= 0.7) return Lod.Mid;
  if (level >= 0.5) return Lod.Far;
  return Lod.Plan;
}

/** À partir de quel palier chaque élément se montre. */
export const SHOW_FROM = {
  /** Arbres en sprites (sinon taches de feuillage peintes par le sol). */
  trees: Lod.Far,
  /** Voitures, bus, trams, véhicules de secours. */
  vehicles: Lod.Far,
  /** Piétons (3 × 7 px : en dessous, une poussière). */
  pedestrians: Lod.Mid,
  /** Sacs d'ordures et petits détails posés sur les lots. */
  litter: Lod.Mid,
  /** Mobilier urbain : lampadaires, bancs, poubelles, feux. */
  streetFurniture: Lod.Near,
  /** Mobilier fin : terrasses de café, vélos, jardinières, bornes à incendie. */
  fineFurniture: Lod.Close,
} as const;

/** Les piétons sont plus nombreux de près : la rue a l'air vivante quand on la regarde. */
export function pedestrianDensity(lod: Lod): number {
  return lod >= Lod.Close ? 2.2 : lod >= Lod.Near ? 1.6 : 1;
}
