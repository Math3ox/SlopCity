import type { Tile } from './roads';
import type { Zone } from './zones';

/** État que la simulation renvoie à l'affichage à chaque tick. */
export interface SimSnapshot {
  tick: number;
  funds: number;
}

/** Résultat d'une action du joueur (construire, démolir, annuler). */
export interface ActionResult {
  ok: boolean;
  /** Raison du refus, à afficher au joueur. */
  reason?: string;
  cost: number;
  funds: number;
  /** Tuiles de route modifiées, à plat : [index, valeur, index, valeur…]. */
  roadChanges: number[];
  /** Arbres modifiés, même format. */
  treeChanges: number[];
  /** Zones modifiées, même format. */
  zoneChanges: number[];
}

/** Fonctions exposées par le worker de simulation au fil principal. */
export interface SimApi {
  /** Crée une nouvelle carte à partir d'une graine. */
  newGame(seed: number): void;
  /** Renvoie une copie de la grille de terrain (un octet par tuile). */
  getTerrain(): Uint8Array;
  /** Renvoie une copie de la grille des routes (0 = rien). */
  getRoads(): Uint8Array;
  /** Renvoie une copie de la densité d'arbres par tuile (0 à 3). */
  getTrees(): Uint8Array;
  /** Renvoie une copie de la grille des zones (valeurs de Zone). */
  getZones(): Uint8Array;
  getSnapshot(): SimSnapshot;
  /** Construit une route en ligne droite ou en L entre deux tuiles. */
  buildRoad(from: Tile, to: Tile): ActionResult;
  /** Démolit les routes du rectangle entre deux tuiles. */
  bulldoze(from: Tile, to: Tile): ActionResult;
  /** Trace une zone (ou l'efface avec Zone.None) sur le rectangle entre deux tuiles. */
  zone(from: Tile, to: Tile, zone: Zone): ActionResult;
  /** Annule la dernière action de construction ou de démolition. */
  undo(): ActionResult;
  /** Démarre la boucle de ticks. Le callback reçoit un instantané après chaque tick. */
  start(onTick: (snapshot: SimSnapshot) => void): void;
  /** Met la simulation en pause. */
  pause(): void;
  /** Change la vitesse : nombre de ticks par seconde (0 = pause). */
  setSpeed(ticksPerSecond: number): void;
}
