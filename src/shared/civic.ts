import type { Tile } from './roads';
import { servesBuildings } from './traffic';
import { STRUCTURES, Service, Structure, footprint, structureType } from './utilities';
import { MAP_SIZE, inBounds, tileIndex } from './world';

/**
 * Services publics : police, pompiers, santé et écoles.
 *
 * Chaque bâtiment couvre un disque autour de lui. La couverture vaut sa « force » (0 à 100)
 * jusqu'à mi-rayon, puis faiblit jusqu'au bord. Un bâtiment ne fonctionne que s'il a du courant
 * et une route qui le touche. On l'améliore avec des modules : chacun s'achète une fois,
 * coûte un entretien mensuel et augmente le rayon ou la force.
 */

/** Les quatre services, dans l'ordre des calques de couverture. */
export const Civic = { Police: 0, Fire: 1, Health: 2, School: 3, Garbage: 4 } as const;
export type Civic = (typeof Civic)[keyof typeof Civic];
export const CIVIC_COUNT = 5;

/** Bâtiments de service public parmi les Structure. */
export type CivicStructure =
  | typeof Structure.PoliceStation
  | typeof Structure.FireStation
  | typeof Structure.Clinic
  | typeof Structure.School
  | typeof Structure.Landfill;

export interface ModuleSpec {
  name: string;
  /** Phrase courte affichée sous le nom. */
  help: string;
  cost: number;
  /** Entretien en plus, en § par mois. */
  upkeep: number;
  /** Tuiles de rayon en plus. */
  radius: number;
  /** Force en plus (sur 100). */
  strength: number;
}

export interface CivicSpec {
  service: Civic;
  /** Nom du service, pour le budget et les vues. */
  label: string;
  /** Rayon de couverture de base, en tuiles depuis le centre du bâtiment. */
  radius: number;
  /** Force de base, sur 100. */
  strength: number;
  modules: readonly ModuleSpec[];
}

export const CIVIC: Record<CivicStructure, CivicSpec> = {
  [Structure.PoliceStation]: {
    service: Civic.Police,
    label: 'Police',
    radius: 10,
    strength: 60,
    modules: [
      {
        name: 'Voitures de patrouille',
        help: 'Garage et 3 voitures : la police va plus loin',
        cost: 600,
        upkeep: 40,
        radius: 5,
        strength: 0,
      },
      {
        name: 'Salle de vidéosurveillance',
        help: 'Antenne et écrans : la couverture est plus forte',
        cost: 800,
        upkeep: 50,
        radius: 0,
        strength: 35,
      },
    ],
  },
  [Structure.FireStation]: {
    service: Civic.Fire,
    label: 'Pompiers',
    radius: 9,
    strength: 60,
    modules: [
      {
        name: 'Camion grande échelle',
        help: 'Un second camion : les pompiers vont plus loin',
        cost: 700,
        upkeep: 45,
        radius: 5,
        strength: 0,
      },
      {
        name: 'Citerne de réserve',
        help: 'Réserve d’eau sur place : intervention plus efficace',
        cost: 500,
        upkeep: 30,
        radius: 0,
        strength: 35,
      },
    ],
  },
  [Structure.Clinic]: {
    service: Civic.Health,
    label: 'Santé',
    radius: 8,
    strength: 60,
    modules: [
      {
        name: 'Ambulances',
        help: 'Deux ambulances : les soins vont plus loin',
        cost: 700,
        upkeep: 50,
        radius: 5,
        strength: 0,
      },
      {
        name: 'Aile d’hospitalisation',
        help: 'Une aile de lits : la couverture est plus forte',
        cost: 1200,
        upkeep: 80,
        radius: 1,
        strength: 35,
      },
    ],
  },
  [Structure.School]: {
    service: Civic.School,
    label: 'Éducation',
    radius: 9,
    strength: 60,
    modules: [
      {
        name: 'Bus scolaires',
        help: 'Deux cars jaunes : l’école recrute plus loin',
        cost: 600,
        upkeep: 40,
        radius: 5,
        strength: 0,
      },
      {
        name: 'Gymnase',
        help: 'Une salle de sport : l’école est plus attractive',
        cost: 1000,
        upkeep: 60,
        radius: 0,
        strength: 35,
      },
    ],
  },
  // La décharge ramasse les ordures dans son rayon et se remplit (voir sim/life.ts).
  [Structure.Landfill]: {
    service: Civic.Garbage,
    label: 'Ordures',
    radius: 16,
    strength: 70,
    modules: [
      {
        name: 'Incinérateur',
        help: 'Brûle les ordures : la décharge ne se remplit presque plus et produit un peu d’électricité (150 cases), mais pollue',
        cost: 2500,
        upkeep: 120,
        radius: 0,
        strength: 0,
      },
      {
        name: 'Camions-bennes',
        help: 'Trois bennes de plus : le ramassage va plus loin',
        cost: 800,
        upkeep: 50,
        radius: 8,
        strength: 20,
      },
    ],
  },
};

/** Module de la décharge qui brûle les ordures (bit dans `modules`). */
export const INCINERATOR = 1;

export const CIVIC_STRUCTURES = Object.keys(CIVIC).map(Number) as CivicStructure[];

export function isCivic(type: number): type is CivicStructure {
  return type in CIVIC;
}

/** Ce qu'un bâtiment de service donne avec ses modules installés (bits de `modules`). */
export function civicStats(
  type: CivicStructure,
  modules: number,
): { radius: number; strength: number; upkeep: number } {
  const spec = CIVIC[type];
  let radius = spec.radius;
  let strength = spec.strength;
  let upkeep = STRUCTURES[type].upkeep;
  spec.modules.forEach((m, k) => {
    if (!(modules & (1 << k))) return;
    radius += m.radius;
    strength += m.strength;
    upkeep += m.upkeep;
  });
  return { radius, strength: Math.min(100, strength), upkeep };
}

/** Une route touche-t-elle l'emprise (y compris en diagonale) ? */
export function touchesRoad(
  type: CivicStructure,
  at: Tile,
  roads: Uint8Array,
  size = MAP_SIZE,
): boolean {
  const n = STRUCTURES[type].size;
  for (let y = at.y - 1; y <= at.y + n; y++) {
    for (let x = at.x - 1; x <= at.x + n; x++) {
      // Il faut une rue ou une avenue : l'autoroute et les bretelles ne desservent rien.
      if (inBounds(x, y, size) && servesBuildings(roads[tileIndex(x, y, size)] ?? 0)) {
        return true;
      }
    }
  }
  return false;
}

/** Remplissage (0 à 255) à partir duquel une décharge est pleine. */
export const LANDFILL_FULL = 255;

/**
 * Raison pour laquelle le bâtiment ne fonctionne pas, ou undefined s'il fonctionne.
 * `stock` : remplissage des décharges (calque sur la tuile d'origine), s'il est connu.
 */
export function civicProblem(
  type: CivicStructure,
  at: Tile,
  services: Uint8Array,
  roads: Uint8Array,
  size = MAP_SIZE,
  stock?: Uint8Array,
  modules?: Uint8Array,
): string | undefined {
  if (!((services[tileIndex(at.x, at.y, size)] ?? 0) & Service.Power)) return 'Pas de courant';
  if (!touchesRoad(type, at, roads, size)) return 'Aucune route ne le dessert';
  if (type === Structure.Landfill && stock) {
    const i = tileIndex(at.x, at.y, size);
    const burns = ((modules?.[i] ?? 0) & INCINERATOR) !== 0;
    if (!burns && (stock[i] ?? 0) >= LANDFILL_FULL) return 'Décharge pleine';
  }
  return undefined;
}

/** Bâtiment de service posé sur la carte. */
export interface CivicBuilding {
  type: CivicStructure;
  /** Coin haut de l'emprise. */
  at: Tile;
  modules: number;
}

/** Tous les bâtiments de service, repérés par leur tuile d'origine. */
export function civicBuildings(
  structures: Uint8Array,
  modules: Uint8Array,
  size = MAP_SIZE,
): CivicBuilding[] {
  const out: CivicBuilding[] = [];
  for (let i = 0; i < structures.length; i++) {
    const v = structures[i] ?? 0;
    if (!v || (v & 15) !== 0) continue;
    const type = structureType(v);
    if (!isCivic(type)) continue;
    out.push({ type, at: { x: i % size, y: Math.floor(i / size) }, modules: modules[i] ?? 0 });
  }
  return out;
}

/**
 * Couverture des quatre services : CIVIC_COUNT grilles de size² octets mises bout à bout
 * (service × size² + tuile), valeurs de 0 à 100. Les bâtiments à l'arrêt ne comptent pas.
 */
export function computeCoverage(
  structures: Uint8Array,
  modules: Uint8Array,
  services: Uint8Array,
  roads: Uint8Array,
  size = MAP_SIZE,
  stock?: Uint8Array,
): Uint8Array {
  const n = size * size;
  const out = new Uint8Array(CIVIC_COUNT * n);
  for (const b of civicBuildings(structures, modules, size)) {
    if (civicProblem(b.type, b.at, services, roads, size, stock, modules)) continue;
    const { radius, strength } = civicStats(b.type, b.modules);
    const half = STRUCTURES[b.type].size / 2;
    const cx = b.at.x + half;
    const cy = b.at.y + half;
    const base = CIVIC[b.type].service * n;
    const r = Math.ceil(radius);
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(size, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(size, Math.ceil(cx + r)); x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d > radius) continue;
        // Pleine force jusqu'à mi-rayon, puis 40 % au bord.
        const f = d <= radius / 2 ? 1 : 1 - (0.6 * (d - radius / 2)) / (radius / 2);
        const v = Math.round(strength * f);
        const k = base + y * size + x;
        if (v > (out[k] ?? 0)) out[k] = v;
      }
    }
  }
  return out;
}

/** Poids de chaque service dans la valeur du terrain. */
export const VALUE_WEIGHTS: Record<Civic, number> = {
  [Civic.Police]: 0.2,
  [Civic.Fire]: 0.2,
  [Civic.Health]: 0.2,
  [Civic.School]: 0.2,
  // Le ramassage ne valorise pas le terrain : ce sont les ordures laissées qui le dévalorisent.
  [Civic.Garbage]: 0,
};
/** Valeur d'un terrain sans aucun service. */
export const BASE_LAND_VALUE = 20;
/** Valeur minimale pour qu'un bâtiment atteigne le niveau 3. */
export const DENSE_LAND_VALUE = 50;

/** Valeur du terrain de chaque tuile (0 à 100), d'après la couverture des services. */
export function computeLandValue(coverage: Uint8Array, size = MAP_SIZE): Uint8Array {
  const n = size * size;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let v = BASE_LAND_VALUE;
    for (let s = 0; s < CIVIC_COUNT; s++) {
      v += (coverage[s * n + i] ?? 0) * VALUE_WEIGHTS[s as Civic];
    }
    out[i] = Math.min(100, Math.round(v));
  }
  return out;
}

/** Tuiles de l'emprise d'un bâtiment de service (raccourci). */
export function civicFootprint(b: CivicBuilding): Tile[] {
  return footprint(b.type, b.at.x, b.at.y);
}
