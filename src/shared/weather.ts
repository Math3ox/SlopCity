/**
 * Météo et saisons : ce que la simulation (sim-rs/src/weather.rs) envoie à l'affichage.
 * Les règles (épisodes de trois jours, crues, foudre) sont dans le moteur Rust.
 */

/** Types de temps (mêmes valeurs que `weather::kind` côté Rust). */
export const WeatherKind = {
  Clear: 0,
  Cloudy: 1,
  Rain: 2,
  Storm: 3,
  Snow: 4,
  Heat: 5,
} as const;
export type WeatherKind = (typeof WeatherKind)[keyof typeof WeatherKind];

/** Saisons : 0 hiver, 1 printemps, 2 été, 3 automne. */
export const Season = { Winter: 0, Spring: 1, Summer: 2, Autumn: 3 } as const;
export type Season = (typeof Season)[keyof typeof Season];

export const SEASON_NAMES: Record<Season, string> = {
  [Season.Winter]: 'Hiver',
  [Season.Spring]: 'Printemps',
  [Season.Summer]: 'Été',
  [Season.Autumn]: 'Automne',
};

export interface WeatherInfo {
  kind: WeatherKind;
  season: Season;
  /** Température (°C). */
  temp: number;
  /** Pluie (0 à 1,5). */
  rain: number;
  /** Vent (0 à 1). */
  wind: number;
  /** Neige au sol (0 à 1). */
  snow: number;
  /** Hauteur de la crue en cours, en cases depuis la berge (0 = pas de crue). */
  flood: number;
  floodTiles: number;
  /** Catastrophes naturelles activées. */
  disasters: boolean;
}

/** Catastrophes qu'on peut déclencher depuis le menu. */
export type DisasterKind = 'flood' | 'storm';

/** Nom du temps, pour le HUD. */
export function weatherName(w: Pick<WeatherInfo, 'kind' | 'season'>): string {
  switch (w.kind) {
    case WeatherKind.Cloudy:
      return 'Nuageux';
    case WeatherKind.Rain:
      return 'Pluie';
    case WeatherKind.Storm:
      return w.season === Season.Summer ? 'Orage' : 'Tempête';
    case WeatherKind.Snow:
      return 'Neige';
    case WeatherKind.Heat:
      return 'Canicule';
    default:
      return 'Ensoleillé';
  }
}

/** Météo par défaut avant la première réponse du moteur. */
export const CLEAR_WEATHER: WeatherInfo = {
  kind: WeatherKind.Clear,
  season: Season.Winter,
  temp: 5,
  rain: 0,
  wind: 0,
  snow: 0,
  flood: 0,
  floodTiles: 0,
  disasters: true,
};
