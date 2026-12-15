/** Types de voies, tels que stockés dans le calque des routes. */
export const RoadType = { None: 0, Street: 1 } as const;
export type RoadType = (typeof RoadType)[keyof typeof RoadType];

export interface RoadSpec {
  name: string;
  /** Vitesse en circulation fluide, km/h. */
  speedKmh: number;
  /** Actifs qui peuvent passer sur une case pendant l'heure de pointe avant saturation. */
  capacity: number;
}

export const ROAD_SPECS: Record<Exclude<RoadType, 0>, RoadSpec> = {
  [RoadType.Street]: { name: 'Rue', speedKmh: 40, capacity: 400 },
};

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
