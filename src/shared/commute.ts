/** Un trajet domicile-travail agrégé. */
export interface Commute {
  /** Index de tuile du logement. */
  home: number;
  /** Index de tuile du lieu de travail. */
  work: number;
  /** Nombre de personnes qui font ce trajet. */
  people: number;
}

/** Source des trajets domicile-travail (la population, ou un modèle de repli). */
export interface CommuteProvider {
  commutes(): readonly Commute[];
}
