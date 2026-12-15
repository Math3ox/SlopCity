/** État minimal que la simulation renvoie à l'affichage à chaque tick. */
export interface SimSnapshot {
  tick: number;
}

/** Fonctions exposées par le worker de simulation au fil principal. */
export interface SimApi {
  /** Démarre la boucle de ticks. Le callback reçoit un instantané après chaque tick. */
  start(onTick: (snapshot: SimSnapshot) => void): void;
  /** Met la simulation en pause. */
  pause(): void;
  /** Change la vitesse : nombre de ticks par seconde (0 = pause). */
  setSpeed(ticksPerSecond: number): void;
}
