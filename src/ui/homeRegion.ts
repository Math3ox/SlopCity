import { REGION_SIZE, type RegionData, createRegion, projectAt } from '../shared/region';
import { newGameId } from '../shared/save';
import { MAP_SIZE } from '../shared/world';
import { listRegions, readRegion, writeRegion } from './saves';

/**
 * La région existe d'office : chaque nouvelle partie est une ville de la région « maison »
 * (créée au premier lancement). La ville n'y prend vraiment sa place qu'une fois qu'on y a
 * construit quelque chose ; une partie lancée puis laissée vide ne laisse aucune trace, et
 * la suivante reprend la même case.
 */
const HOME_KEY = 'slopcity:region-maison';

/** Cases proposées pour une nouvelle ville : le centre de la région d'abord. */
const ORDER = [5, 6, 10, 9, 1, 2, 4, 7, 8, 11, 13, 14, 0, 3, 12, 15].filter(
  (s) => s < REGION_SIZE * REGION_SIZE,
);

export function newRegion(name: string): RegionData {
  return createRegion(newGameId(), name, Math.floor(Math.random() * 1e9), MAP_SIZE);
}

/** Retient la région de la ville jouée : les nouvelles parties s'y posent. */
export function rememberHomeRegion(id: string): void {
  try {
    localStorage.setItem(HOME_KEY, id);
  } catch {
    // Stockage indisponible : on reprendra la première région de la liste.
  }
}

/** Case libre de la région maison pour une nouvelle ville (en créant la région au besoin). */
export async function homeCitySlot(): Promise<{ region: RegionData; slot: number }> {
  const list = await listRegions();
  let id: string | null;
  try {
    id = localStorage.getItem(HOME_KEY);
  } catch {
    id = null;
  }
  const ids = [id, ...list.map((r) => r.id)].filter((x): x is string => !!x);
  for (const rid of new Set(ids)) {
    const region = await readRegion(rid).catch(() => null);
    if (!region) continue;
    const slot = ORDER.find((s) => !region.cities[s]?.gameId && !projectAt(region, s));
    if (slot !== undefined) {
      rememberHomeRegion(region.id);
      return { region, slot };
    }
  }
  // Aucune région, ou toutes pleines : une nouvelle.
  const region = newRegion(list.length ? `Val de Slop ${list.length + 1}` : 'Val de Slop');
  await writeRegion(region);
  rememberHomeRegion(region.id);
  return { region, slot: ORDER[0] ?? 0 };
}
