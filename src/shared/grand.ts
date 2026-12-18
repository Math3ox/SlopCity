import type { Tile } from './roads';
import { GRAND_KEYS, type GrandKey } from './region';
import { MAP_SIZE } from './world';

/**
 * Anciens grands projets posés dans une ville : leurs tuiles valaient `encodeGrand(genre)`
 * dans le calque des bâtiments (type 13). Ils occupent désormais une case de la région et la
 * simulation libère ces tuiles au chargement ; le code reste pour lire une vieille carte.
 */
export const GRAND_STRUCTURE = 13;

export function encodeGrand(kind: number): number {
  return (GRAND_STRUCTURE << 4) | kind;
}

/** Genre du grand projet qui occupe la tuile (valeur du calque), ou -1. */
export function grandKindOf(value: number): number {
  return value >> 4 === GRAND_STRUCTURE ? value & 15 : -1;
}

export function grandKey(kind: number): GrandKey | undefined {
  return GRAND_KEYS[kind];
}

/** Coin haut du grand projet de ce genre, s'il est sur la carte. */
export function grandOrigin(structures: Uint8Array, kind: number, size = MAP_SIZE): Tile | null {
  const i = structures.indexOf(encodeGrand(kind));
  return i < 0 ? null : { x: i % size, y: Math.floor(i / size) };
}
