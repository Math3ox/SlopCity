/** Types de voies, tels que stockés dans le calque des routes. */
export const RoadType = {
  None: 0,
  Street: 1,
  Avenue: 2,
  Highway: 3,
  Ramp: 4,
  /** Autoroute régionale 2 × 2 voies, pour le trafic entre les villes de la région. */
  Regional: 5,
} as const;
export type RoadType = (typeof RoadType)[keyof typeof RoadType];
export type BuiltRoad = Exclude<RoadType, 0>;

export interface RoadSpec {
  name: string;
  /** Prix de construction par case, en § (pont : × BRIDGE_FACTOR). */
  cost: number;
  /** Entretien par case et par mois, en §. */
  upkeep: number;
  /** Vitesse en circulation fluide, km/h. */
  speedKmh: number;
  /** Actifs qui peuvent passer sur une case pendant l'heure de pointe avant saturation. */
  capacity: number;
  /** Temps perdu à un carrefour (feu, priorité, insertion), en secondes. */
  junctionS: number;
  /** Les bâtiments voisins peuvent-ils s'y raccorder ? */
  servesBuildings: boolean;
  /** Décalage des voitures par rapport à l'axe, en cases (voie de droite). */
  lane: number;
}

export const ROAD_SPECS: Record<BuiltRoad, RoadSpec> = {
  [RoadType.Street]: {
    name: 'Rue',
    cost: 10,
    upkeep: 0.5,
    speedKmh: 40,
    capacity: 400,
    junctionS: 4,
    servesBuildings: true,
    lane: 0.13,
  },
  [RoadType.Avenue]: {
    name: 'Avenue',
    cost: 25,
    upkeep: 1,
    speedKmh: 60,
    capacity: 1200,
    junctionS: 5,
    servesBuildings: true,
    lane: 0.22,
  },
  [RoadType.Highway]: {
    name: 'Autoroute',
    cost: 60,
    upkeep: 2,
    speedKmh: 110,
    capacity: 3000,
    junctionS: 1,
    servesBuildings: false,
    lane: 0.25,
  },
  [RoadType.Ramp]: {
    name: 'Bretelle',
    cost: 40,
    upkeep: 1,
    speedKmh: 50,
    capacity: 900,
    junctionS: 2,
    servesBuildings: false,
    lane: 0.1,
  },
  [RoadType.Regional]: {
    name: 'Autoroute régionale',
    cost: 120,
    upkeep: 3,
    speedKmh: 130,
    capacity: 6000,
    junctionS: 1,
    servesBuildings: false,
    lane: 0.28,
  },
};

/** Autoroute ou autoroute régionale : on ne les quitte que par une bretelle. */
export function isMotorway(type: number): boolean {
  return type === RoadType.Highway || type === RoadType.Regional;
}

/** Sur l'eau, une route devient un pont : prix multiplié. */
export const BRIDGE_FACTOR = 5;

export function roadSpec(type: number): RoadSpec | undefined {
  return ROAD_SPECS[type as BuiltRoad];
}

/** Les bâtiments peuvent-ils se raccorder à cette case de route ? */
export function servesBuildings(type: number): boolean {
  return roadSpec(type)?.servesBuildings ?? false;
}

/**
 * Deux cases de route voisines sont-elles reliées ? Hiérarchie des voies : la rue se
 * branche sur l'avenue, l'avenue (ou une bretelle) sur l'autoroute. Une rue ne touche
 * jamais directement une autoroute.
 */
export function roadsConnect(a: number, b: number): boolean {
  if (!a || !b) return false;
  const ha = isMotorway(a);
  const hb = isMotorway(b);
  if (ha === hb) return true;
  const other = ha ? b : a;
  return other === RoadType.Ramp || other === RoadType.Avenue;
}

/** Niveau de trafic affiché par case, de 0 (vide) à 255 (charge ≥ 2 × capacité). */
export function trafficLevel(load: number, capacity: number): number {
  if (load <= 0) return 0;
  return Math.min(255, Math.max(1, Math.round((load / capacity) * 127.5)));
}

/** Statistiques de circulation envoyées à l'affichage. */
export interface TrafficStats {
  /** Durée moyenne d'un trajet domicile-travail en voiture, en minutes. */
  averageMinutes: number;
  /** Actifs qui ont trouvé un trajet. */
  commuters: number;
  /** Actifs sans route jusqu'à un emploi (logement isolé, réseau coupé). */
  stranded: number;
  /** Actifs sans emploi parce qu'il n'y a plus de poste libre en ville. */
  jobless: number;
  /** Cases de route chargées au-delà de leur capacité. */
  jammedTiles: number;
}

/** Itinéraires échantillonnés pour l'affichage des voitures. */
export interface CarPaths {
  /** Cases de route de chaque itinéraire, du départ à l'arrivée, séparés par -1. */
  tiles: Int32Array;
  /** Actifs représentés par chaque itinéraire. */
  people: Float32Array;
}
