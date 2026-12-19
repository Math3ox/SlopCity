import { Structure } from './utilities';

/**
 * Vie de la ville : incendies, délinquance, pollution, ordures et parcs.
 * Ce fichier ne contient que ce que la simulation et l'affichage partagent ;
 * les règles sont dans src/sim/life.ts.
 */

/** Parcs posés comme des bâtiments (sans courant ni route). */
export type ParkStructure =
  typeof Structure.Square | typeof Structure.Garden | typeof Structure.Boules;

export interface ParkSpec {
  /** Rayon d'agrément, en tuiles depuis le centre. */
  radius: number;
  /** Force sur 100 au centre. */
  strength: number;
  /** Phrase d'aide de l'outil. */
  help: string;
}

export const PARKS: Record<ParkStructure, ParkSpec> = {
  [Structure.Square]: {
    radius: 4,
    strength: 60,
    help: 'Square : bancs, pelouse et tilleuls',
  },
  [Structure.Garden]: {
    radius: 7,
    strength: 95,
    help: 'Jardin à la française : allées de gravier, buis taillés et bassin',
  },
  [Structure.Boules]: {
    radius: 4,
    strength: 50,
    help: 'Terrain de pétanque sous les platanes',
  },
};

export function isPark(type: number): type is ParkStructure {
  return type in PARKS;
}

/** Ce qui arrive en ville et qu'on signale au joueur. */
export type CityEventKind =
  | 'fire' // un incendie se déclare
  | 'burned' // un bâtiment a brûlé
  | 'out' // les pompiers ont éteint un feu
  | 'crime' // un délit
  | 'arrest' // la police a arrêté l'auteur d'un délit
  | 'full' // une décharge est pleine
  | 'flood' // la rivière déborde
  | 'dry' // fin de la crue
  | 'flooded' // la crue a détruit des bâtiments
  | 'storm' // tempête ou orage violent
  | 'lightning' // la foudre a mis le feu
  | 'heat'; // canicule

export interface CityEvent {
  kind: CityEventKind;
  /** Tuile concernée. */
  tile: number;
  /** Texte court, en français, pour la bulle ou le message. */
  text: string;
}

/** Bilan du mois en cours, affiché dans la barre du bas. */
export interface LifeStats {
  /** Feux en cours. */
  fires: number;
  /** Bâtiments brûlés depuis le début du mois. */
  burned: number;
  crimes: number;
  arrests: number;
  /** Tuiles où les ordures s'entassent (sacs visibles). */
  garbageTiles: number;
  /** Pollution moyenne des logements (0 à 100). */
  pollution: number;
  /** Pollution moyenne des cases d'eau (0 à 100). */
  waterPollution: number;
  /** Pollution de l'eau du robinet (0 à 100), moyenne des pompes. */
  tapWater: number;
  /** Part des eaux usées traitées par les stations d'épuration (%). */
  sewageTreated: number;
  /** Vent de la semaine qui pousse les fumées : vers où (0 nord, 2 est, 4 sud, 6 ouest)… */
  windTo: number;
  /** …et sa force (0 calme à 3 grand vent). */
  windForce: number;
}

/** Grilles de la vie de la ville envoyées à l'affichage quand elles changent. */
export interface LifeLayers {
  /** Délinquance par tuile, 0 à 100. */
  crime: Uint8Array;
  /** Pollution de l'air par tuile, 0 à 100. */
  pollution: Uint8Array;
  /** Pollution de l'eau (cases d'eau seulement), 0 à 100. */
  waterPollution: Uint8Array;
  /** Ordures entassées par tuile (0 à 255) ; des sacs se voient à partir de GARBAGE_VISIBLE. */
  garbage: Uint8Array;
  /** Jours restants avant le déblaiement des ruines (0 = pas de ruines). */
  ruins: Uint8Array;
}

/** Ordures à partir desquelles des sacs s'entassent sur le trottoir. */
export const GARBAGE_VISIBLE = 40;
