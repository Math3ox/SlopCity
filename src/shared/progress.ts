import type { Tile } from './roads';
import { RIVER_PORT, portPlacementProblem } from './freight';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';

/**
 * Progression de la ville : paliers à objectifs, monuments débloqués, journal et conseillers.
 * Les règles sont dans sim-rs/src/progress.rs ; ce fichier garde les types et les copies
 * nécessaires à l'affichage (emprise et prix des monuments).
 *
 * Sur la carte, toutes les tuiles d'un monument valent `encodeLandmark(genre)` dans le calque des
 * bâtiments (type 15 sur les 4 bits hauts, genre sur les 4 bits bas) ; le coin est la première.
 */
export const LANDMARK_STRUCTURE = 15;

export interface LandmarkInfo {
  key: string;
  name: string;
  w: number;
  h: number;
  cost: number;
  /** Phrase de présentation dans le panneau. */
  pitch: string;
}

/** Copie de sim-rs/src/progress.rs (nom, emprise, prix), dans l'ordre des genres. */
export const LANDMARKS: readonly LandmarkInfo[] = [
  {
    key: 'mairie',
    name: 'Hôtel de ville',
    w: 3,
    h: 3,
    cost: 2500,
    pitch: 'Pavillon à campanile et horloge, perron et drapeaux sur une place dallée.',
  },
  {
    key: 'fontaine',
    name: 'Fontaine monumentale',
    w: 2,
    h: 2,
    cost: 1500,
    pitch: 'Bassin rond, vasques étagées et statue dorée : le rendez-vous du quartier.',
  },
  {
    key: 'cathedrale',
    name: 'Cathédrale',
    w: 4,
    h: 4,
    cost: 8000,
    pitch: 'Deux tours, une rose et une flèche : les visiteurs viennent de loin.',
  },
  {
    key: 'opera',
    name: 'Opéra',
    w: 3,
    h: 3,
    cost: 12000,
    pitch: 'Colonnade, statues dorées et dôme de cuivre : le commerce en profite.',
  },
  {
    key: 'arche',
    name: 'Arche monumentale',
    w: 2,
    h: 2,
    cost: 15000,
    pitch: 'Grande arche de pierre au milieu d’une place ronde.',
  },
  {
    key: 'tour',
    name: 'Tour panoramique',
    w: 2,
    h: 2,
    cost: 25000,
    pitch: 'Fût de béton de 75 m et restaurant panoramique : la ville vue d’en haut.',
  },
  {
    key: 'tourisme',
    name: 'Office du tourisme',
    w: 2,
    h: 2,
    cost: 2000,
    pitch: 'Accueille les visiteurs ; s’agrandit en 5 niveaux (hôtels, publicité, festivals…).',
  },
  {
    key: 'port-fluvial',
    name: 'Port fluvial',
    w: 3,
    h: 3,
    cost: 6000,
    pitch:
      'Quai, grue et silos au bord de la rivière : les péniches emportent la production des usines.',
  },
  {
    key: 'gare-fret',
    name: 'Gare de fret',
    w: 4,
    h: 3,
    cost: 8000,
    pitch: 'Voies, portique et entrepôt : les trains emportent la production des usines alentour.',
  },
];

export function encodeLandmark(kind: number): number {
  return (LANDMARK_STRUCTURE << 4) | kind;
}

/** Genre du monument qui occupe la tuile (valeur du calque), ou -1. */
export function landmarkKindOf(value: number): number {
  return value >> 4 === LANDMARK_STRUCTURE ? value & 15 : -1;
}

/** Coin haut du monument de ce genre, s'il est sur la carte. */
export function landmarkOrigin(structures: Uint8Array, kind: number, size = MAP_SIZE): Tile | null {
  const i = structures.indexOf(encodeLandmark(kind));
  return i < 0 ? null : { x: i % size, y: Math.floor(i / size) };
}

export function landmarkFootprint(kind: number, x: number, y: number): Tile[] {
  const l = LANDMARKS[kind];
  if (!l) return [];
  const out: Tile[] = [];
  for (let dy = 0; dy < l.h; dy++)
    for (let dx = 0; dx < l.w; dx++) out.push({ x: x + dx, y: y + dy });
  return out;
}

/** Problème visible sur la carte ; la simulation tranche (palier, un seul par ville). */
export function landmarkPlacementProblem(
  kind: number,
  x: number,
  y: number,
  terrain: Uint8Array,
  roads: Uint8Array,
  structures: Uint8Array,
  size = MAP_SIZE,
): string | undefined {
  for (const t of landmarkFootprint(kind, x, y)) {
    if (!inBounds(t.x, t.y, size)) return 'Hors de la carte';
    const i = tileIndex(t.x, t.y, size);
    if (terrain[i] === Terrain.Water) return 'Impossible sur l’eau';
    if (roads[i]) return 'Une route est sur le passage';
    if (structures[i]) return 'Un bâtiment est déjà là';
  }
  if (kind === RIVER_PORT) return portPlacementProblem(terrain, x, y, size);
  return undefined;
}

/** Article du journal local. */
export interface JournalEntry {
  day: number;
  kind: 'palier' | 'monument' | 'edition' | 'record' | 'incendie' | 'alerte';
  title: string;
  text: string;
}

/** Avis d'un conseiller. */
export interface Advice {
  id: 'finances' | 'urbanisme' | 'energie' | 'securite' | 'sante' | 'environnement' | 'transports';
  name: string;
  role: string;
  /** 0 tout va bien, 1 à surveiller, 2 urgent. */
  level: 0 | 1 | 2;
  title: string;
  text: string;
}

export interface GoalStatus {
  label: string;
  value: string;
  done: boolean;
  progress: number;
}

export interface TierStatus {
  index: number;
  name: string;
  reward: number;
  reached: boolean;
  goals: GoalStatus[];
  unlocks: string[];
}

export interface LandmarkStatus {
  kind: number;
  key: string;
  name: string;
  w: number;
  h: number;
  cost: number;
  upkeep: number;
  tier: number;
  radius: number;
  strength: number;
  r: number;
  c: number;
  tourism: number;
  unlocked: boolean;
  built: boolean;
  at: [number, number, number, number] | null;
  operating: boolean;
}

export interface ProgressStatus {
  /** Palier atteint (0 = hameau). */
  tier: number;
  tiers: TierStatus[];
  landmarks: LandmarkStatus[];
}

/** Nom des paliers, du hameau à la métropole. */
export const TIER_NAMES = [
  'Hameau',
  'Village',
  'Bourg',
  'Petite ville',
  'Ville',
  'Grande ville',
  'Métropole',
];
