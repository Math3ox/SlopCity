/**
 * Transports en commun : lignes de bus, de tram et de métro (règles dans sim-rs/src/transit.rs ;
 * ici seulement ce que l'affichage et l'interface montrent).
 */

export const TransitMode = { Bus: 0, Tram: 1, Metro: 2 } as const;
export type TransitMode = (typeof TransitMode)[keyof typeof TransitMode];

export interface TransitModeInfo {
  name: string;
  /** Icône dans la planche icones-transports.png. */
  icon: number;
  /** Prix d'un nouvel arrêt et d'une case de rails ou de tunnel (comme dans consts du moteur). */
  stopCost: number;
  tileCost: number;
  /** Distance à pied jusqu'à l'arrêt, en cases. */
  walkTiles: number;
  capacity: number;
  help: string;
}

export const TRANSIT_MODES: readonly TransitModeInfo[] = [
  {
    name: 'Bus',
    icon: 1,
    stopCost: 100,
    tileCost: 0,
    walkTiles: 6,
    capacity: 1500,
    help: 'Pas cher, roule sur les routes et subit les bouchons.',
  },
  {
    name: 'Tram',
    icon: 2,
    stopCost: 400,
    tileCost: 60,
    walkTiles: 7,
    capacity: 4000,
    help: 'Rails posés sur les rues et avenues, ne craint pas les bouchons.',
  },
  {
    name: 'Métro',
    icon: 3,
    stopCost: 2500,
    tileCost: 250,
    walkTiles: 9,
    capacity: 10000,
    help: 'Tunnel droit d’une station à l’autre : rapide, très cher, grande capacité.',
  },
];

/** Une ligne vue par l'affichage. */
export interface TransitLine {
  id: number;
  mode: TransitMode;
  name: string;
  /** Cases des arrêts (y × taille + x), d'un terminus à l'autre. */
  stops: number[];
  /** Tracé complet (cases), vide si la ligne est interrompue. */
  path: number[];
  broken: boolean;
  /** Voyageurs par jour au dernier calcul, et ceux qui voudraient la prendre. */
  riders: number;
  demand: number;
  capacity: number;
  monthlyCost: number;
  /** Durée d'un terminus à l'autre, en minutes. */
  minutes: number;
}

export interface TransitState {
  lines: TransitLine[];
  riders: number;
  /** Recette et entretien par mois (§). */
  fares: number;
  upkeep: number;
  version: number;
}

export interface LineQuote {
  ok: boolean;
  reason?: string;
  cost: number;
  path: number[];
}

/** Couleurs des lignes, comme un plan de réseau. */
const LINE_COLORS = [
  0xe3342f, 0x2f6fd6, 0xf2b52c, 0x3aa65b, 0x9b4dca, 0xf07a2a, 0x1fb3b8, 0xd94c9a, 0x8a6a3f,
  0x6b8e23,
];

export function lineColor(id: number): number {
  return LINE_COLORS[(id - 1) % LINE_COLORS.length] ?? 0xffffff;
}

export function cssHex(c: number): string {
  return `#${c.toString(16).padStart(6, '0')}`;
}
