/** État minimal que la simulation renvoie à l'affichage à chaque tick. */
export interface SimSnapshot {
  tick: number;
}

/** Fonctions exposées par le worker de simulation au fil principal. */
export interface SimApi {
  /** Crée une nouvelle carte à partir d'une graine. */
  newGame(seed: number): void;
  /** Renvoie une copie de la grille de terrain (un octet par tuile). */
  getTerrain(): Uint8Array;
  /** Démarre la boucle de ticks. Le callback reçoit un instantané après chaque tick. */
  start(onTick: (snapshot: SimSnapshot) => void): void;
  /** Met la simulation en pause. */
  pause(): void;
  /** Change la vitesse : nombre de ticks par seconde (0 = pause). */
  setSpeed(ticksPerSecond: number): void;
}
