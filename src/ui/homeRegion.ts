import { REGION_SIZE, type RegionData, createRegion } from '../shared/region';
import { newGameId } from '../shared/save';
import { MAP_SIZE } from '../shared/world';
import { deleteRegion, listRegions, readRegion, writeRegion } from './saves';

/**
 * « Nouvelle ville » = une nouvelle région, avec un terrain neuf (graine au hasard), et la
 * ville au centre. Pour fonder une autre ville dans une région existante, on passe par la
 * carte de la région (case libre → Fonder). Les régions restées vides (partie lancée puis
 * laissée sans rien construire) sont effacées à la création suivante pour ne pas
 * s'accumuler.
 */
const HOME_KEY = 'slopcity:region-maison';

/** Case de la nouvelle ville : au centre de la région. */
const START_SLOT = Math.min(5, REGION_SIZE * REGION_SIZE - 1);

const REGION_NAMES = [
  'Val de Slop',
  'Vallée Verte',
  'Pays des Collines',
  'Plaine du Lac',
  "Val d'Argent",
  'Haut-Pays',
  'Côte des Pins',
  'Terres Basses',
  'Val Fleuri',
  'Pays de la Rivière',
  'Plateau des Vents',
  'Val des Saules',
];

export function newRegion(name: string): RegionData {
  return createRegion(newGameId(), name, Math.floor(Math.random() * 1e9), MAP_SIZE);
}

/** Retient la région de la ville jouée. */
export function rememberHomeRegion(id: string): void {
  try {
    localStorage.setItem(HOME_KEY, id);
  } catch {
    // Stockage indisponible : sans importance.
  }
}

/** Une région où rien n'a été fait : aucune ville fondée, aucun grand projet, aucun accord. */
export function isEmptyRegion(region: RegionData): boolean {
  return (
    region.cities.every((c) => !c.gameId) &&
    region.projects.length === 0 &&
    region.deals.length === 0
  );
}

/** Un nom de région pas encore pris. */
export function freshRegionName(taken: readonly string[]): string {
  const used = new Set(taken);
  const free = REGION_NAMES.filter((n) => !used.has(n));
  if (free.length) return free[Math.floor(Math.random() * free.length)] ?? 'Val de Slop';
  for (let k = 2; ; k++) {
    const name = `Val de Slop ${k}`;
    if (!used.has(name)) return name;
  }
}

/** Crée une région neuve pour une nouvelle partie et renvoie la case de la ville. */
export async function newGameRegion(): Promise<{ region: RegionData; slot: number }> {
  const list = await listRegions();
  // Ménage : les régions vides laissées par des parties abandonnées.
  const kept: string[] = [];
  for (const entry of list) {
    const r = await readRegion(entry.id).catch(() => null);
    if (r && isEmptyRegion(r)) await deleteRegion(r.id).catch(() => undefined);
    else kept.push(entry.name);
  }
  const region = newRegion(freshRegionName(kept));
  await writeRegion(region);
  rememberHomeRegion(region.id);
  return { region, slot: START_SLOT };
}
