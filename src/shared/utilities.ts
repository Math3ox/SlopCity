import type { Tile } from './roads';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './world';
import { servesBuildings } from './traffic';

/** Réseaux posés sur une tuile, en bits (une ligne et un tuyau peuvent se croiser). */
export const Net = { PowerLine: 1, WaterPipe: 2 } as const;

/** Services reçus par une tuile, en bits. */
export const Service = { Power: 1, Water: 2 } as const;

/** Bâtiments de service public. */
export const Structure = {
  None: 0,
  CoalPlant: 1,
  WaterPump: 2,
  PoliceStation: 3,
  FireStation: 4,
  Clinic: 5,
  School: 6,
  Landfill: 7,
  Square: 8,
  Garden: 9,
  Boules: 10,
  NuclearPlant: 11,
  WindTurbine: 12,
  Dam: 14,
} as const;
export type Structure = (typeof Structure)[keyof typeof Structure];

export interface StructureSpec {
  name: string;
  /** Côté de l'emprise carrée, en tuiles. */
  size: number;
  cost: number;
  /** Entretien, en § par mois. */
  upkeep: number;
  /** Ce que le bâtiment produit. */
  service: number;
  /** Nombre de tuiles qu'il peut alimenter. */
  capacity: number;
}

export const STRUCTURES: Record<Exclude<Structure, 0>, StructureSpec> = {
  [Structure.CoalPlant]: {
    name: 'Centrale au charbon',
    size: 3,
    cost: 3000,
    upkeep: 250,
    service: Service.Power,
    capacity: 800,
  },
  [Structure.WaterPump]: {
    name: 'Pompe à eau',
    size: 2,
    cost: 1200,
    upkeep: 100,
    service: Service.Water,
    capacity: 500,
  },
  // Services publics : leur rayon et leurs modules sont dans civic.ts.
  [Structure.PoliceStation]: {
    name: 'Commissariat',
    size: 2,
    cost: 1500,
    upkeep: 120,
    service: 0,
    capacity: 0,
  },
  [Structure.FireStation]: {
    name: 'Caserne de pompiers',
    size: 2,
    cost: 1400,
    upkeep: 110,
    service: 0,
    capacity: 0,
  },
  [Structure.Clinic]: {
    name: 'Centre de santé',
    size: 2,
    cost: 2000,
    upkeep: 150,
    service: 0,
    capacity: 0,
  },
  [Structure.School]: {
    name: 'École',
    size: 3,
    cost: 2500,
    upkeep: 160,
    service: 0,
    capacity: 0,
  },
  // Vie de la ville : la décharge est un service public (civic.ts), les parcs sont dans life.ts.
  [Structure.Landfill]: {
    name: 'Décharge',
    size: 3,
    cost: 2000,
    upkeep: 100,
    service: 0,
    capacity: 0,
  },
  [Structure.Square]: {
    name: 'Square',
    size: 1,
    cost: 300,
    upkeep: 10,
    service: 0,
    capacity: 0,
  },
  [Structure.Garden]: {
    name: 'Jardin à la française',
    size: 2,
    cost: 1200,
    upkeep: 40,
    service: 0,
    capacity: 0,
  },
  [Structure.Boules]: {
    name: 'Terrain de pétanque',
    size: 1,
    cost: 250,
    upkeep: 8,
    service: 0,
    capacity: 0,
  },
  // Autres centrales : chères mais propres (nucléaire), ou petites et bon marché (éolienne).
  [Structure.NuclearPlant]: {
    name: 'Centrale nucléaire',
    size: 3,
    cost: 15000,
    upkeep: 700,
    service: Service.Power,
    capacity: 4000,
  },
  [Structure.WindTurbine]: {
    name: 'Éolienne',
    size: 1,
    cost: 900,
    upkeep: 15,
    service: Service.Power,
    capacity: 60,
  },
  // Barrage au fil de l'eau : en travers d'une rivière (règles dans sim-rs/src/utilities.rs).
  [Structure.Dam]: {
    name: 'Barrage hydroélectrique',
    size: 4,
    cost: 10000,
    upkeep: 350,
    service: Service.Power,
    capacity: 2000,
  },
};

/** Coût par tuile, en §. */
export const POWER_LINE_COST = 5;
export const WATER_PIPE_COST = 6;

/**
 * Valeur stockée dans le calque des bâtiments : type sur les 4 bits hauts,
 * position dans l'emprise (dx + 4 dy) sur les 4 bits bas. On retrouve ainsi le coin.
 */
export function encodeStructure(type: Structure, dx: number, dy: number): number {
  return (type << 4) | (dx + 4 * dy);
}

export function structureType(value: number): Structure {
  return (value >> 4) as Structure;
}

/** Coin haut de l'emprise du bâtiment qui occupe la tuile (x, y). */
export function structureOrigin(value: number, x: number, y: number): Tile {
  const pos = value & 15;
  return { x: x - (pos % 4), y: y - Math.floor(pos / 4) };
}

/** Tuiles de l'emprise d'un bâtiment posé avec son coin en (x, y). */
export function footprint(type: Exclude<Structure, 0>, x: number, y: number): Tile[] {
  const n = STRUCTURES[type].size;
  const out: Tile[] = [];
  for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) out.push({ x: x + dx, y: y + dy });
  return out;
}

/** Raison pour laquelle on ne peut pas poser ce bâtiment ici, ou undefined si c'est possible. */
export function placementProblem(
  type: Exclude<Structure, 0>,
  x: number,
  y: number,
  terrain: Uint8Array,
  roads: Uint8Array,
  structures: Uint8Array,
  size = MAP_SIZE,
): string | undefined {
  const tiles = footprint(type, x, y);
  let water = 0;
  for (const t of tiles) {
    if (!inBounds(t.x, t.y, size)) return 'Hors de la carte';
    const i = tileIndex(t.x, t.y, size);
    if (terrain[i] === Terrain.Water) {
      water++;
      if (type === Structure.Dam) continue;
      return 'Impossible sur l’eau';
    }
    if (roads[i]) return 'Une route est sur le passage';
    if (structures[i]) return 'Un bâtiment est déjà là';
  }
  if (type === Structure.Dam && water < 6) return 'Le barrage se pose en travers d’une rivière';
  if (type === Structure.Dam && tiles.length - water < 3)
    return 'Le barrage doit s’appuyer sur la berge';
  if (type === Structure.WaterPump) {
    const nearWater = tiles.some(({ x: tx, y: ty }) =>
      [
        [tx + 1, ty],
        [tx - 1, ty],
        [tx, ty + 1],
        [tx, ty - 1],
      ].some(
        ([nx = 0, ny = 0]) =>
          inBounds(nx, ny, size) && terrain[tileIndex(nx, ny, size)] === Terrain.Water,
      ),
    );
    if (!nearWater) return 'La pompe doit toucher l’eau';
  }
  return undefined;
}

/** Une ligne électrique ou un tuyau peut-il passer sur cette tuile ? */
export function canLayNet(
  bit: number,
  x: number,
  y: number,
  terrain: Uint8Array,
  structures: Uint8Array,
  size = MAP_SIZE,
): boolean {
  if (!inBounds(x, y, size)) return false;
  const i = tileIndex(x, y, size);
  if (structures[i]) return false;
  // Les tuyaux sont enterrés et passent sous l'eau ; les lignes non.
  return bit === Net.WaterPipe || terrain[i] !== Terrain.Water;
}

export function netCost(
  bit: number,
  path: readonly Tile[],
  terrain: Uint8Array,
  nets: Uint8Array,
  structures: Uint8Array,
  size = MAP_SIZE,
): number {
  const unit = bit === Net.PowerLine ? POWER_LINE_COST : WATER_PIPE_COST;
  let n = 0;
  for (const { x, y } of path) {
    if (!canLayNet(bit, x, y, terrain, structures, size)) continue;
    if (!((nets[tileIndex(x, y, size)] ?? 0) & bit)) n++;
  }
  return n * unit;
}

/** Bilan d'un réseau : ce que les bâtiments produisent et ce que les tuiles demandent. */
export interface NetworkStats {
  capacity: number;
  demand: number;
  /** Achats aux voisins, compris dans capacity (en ville de région). */
  imported?: number;
  /** Ventes aux voisins, comprises dans demand (en ville de région). */
  exported?: number;
}

/** Électricité ou eau échangée avec les villes voisines (voir sim/region.ts). */
export interface ExtraSupply {
  /** Cases de la frontière par où arrive ce qu'on achète. */
  sources: number[];
  /** Cases achetées aux voisins. */
  imported: number;
  /** Cases vendues aux voisins : prises sur la production avant de servir la ville. */
  exported: number;
}

export interface ServiceResult {
  /** Bits Service par tuile. */
  service: Uint8Array;
  power: NetworkStats;
  water: NetworkStats;
}

/**
 * Propage l'électricité et l'eau depuis les bâtiments producteurs.
 * Le courant passe par les lignes, les zones, les bâtiments et les rues ; l'eau par
 * les tuyaux, les zones, les bâtiments et les rues (câbles et conduites suivent les rues
 * et avenues, pas les autoroutes). Chaque tuile zonée consomme une unité. Quand la
 * production ne suffit pas, les tuiles les plus éloignées restent sans service.
 */
export function computeServices(
  nets: Uint8Array,
  zones: Uint8Array,
  structures: Uint8Array,
  size = MAP_SIZE,
  roads?: Uint8Array,
  extra?: Partial<Record<'power' | 'water', ExtraSupply>>,
): ServiceResult {
  const service = new Uint8Array(size * size);
  const one = (svc: number, lineBit: number, ext: ExtraSupply | undefined): NetworkStats => {
    const sources: number[] = [];
    let capacity = 0;
    for (let i = 0; i < structures.length; i++) {
      const v = structures[i] ?? 0;
      if (!v || (v & 15) !== 0) continue; // on ne compte que le coin de chaque bâtiment
      const type = structureType(v);
      if (type === Structure.None) continue;
      const spec = STRUCTURES[type];
      if (spec.service !== svc) continue;
      capacity += spec.capacity;
      sources.push(i);
    }
    // On ne vend pas plus que ce qu'on produit soi-même.
    const exported = Math.min(ext?.exported ?? 0, capacity);
    let demand = exported;
    for (let i = 0; i < zones.length; i++) if (zones[i]) demand++;

    const conducts = (i: number) =>
      ((nets[i] ?? 0) & lineBit) !== 0 ||
      (zones[i] ?? 0) !== 0 ||
      (structures[i] ?? 0) !== 0 ||
      (roads !== undefined && servesBuildings(roads[i] ?? 0));
    const seen = new Uint8Array(size * size);
    const queue: number[] = [];
    // Les sources : toutes les tuiles des bâtiments producteurs.
    for (const s of sources) {
      const origin = { x: s % size, y: Math.floor(s / size) };
      const type = structureType(structures[s] ?? 0);
      if (type === Structure.None) continue;
      for (const t of footprint(type, origin.x, origin.y)) {
        const i = tileIndex(t.x, t.y, size);
        if (!seen[i]) {
          seen[i] = 1;
          queue.push(i);
        }
      }
    }
    // Ce qui arrive des voisins entre par les cases de la frontière.
    if (ext && ext.imported > 0) {
      capacity += ext.imported;
      for (const i of ext.sources) {
        if (!seen[i]) {
          seen[i] = 1;
          queue.push(i);
        }
      }
    }
    let budget = capacity - exported;
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head] ?? 0;
      if (zones[i]) {
        if (budget <= 0) continue; // plus de courant : la tuile reste dans le noir et ne transmet pas
        budget--;
      }
      service[i] = (service[i] ?? 0) | svc;
      const x = i % size;
      const y = Math.floor(i / size);
      for (const [nx, ny] of [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ] as const) {
        if (!inBounds(nx, ny, size)) continue;
        const j = tileIndex(nx, ny, size);
        if (seen[j] || !conducts(j)) continue;
        seen[j] = 1;
        queue.push(j);
      }
    }
    return ext ? { capacity, demand, imported: ext.imported, exported } : { capacity, demand };
  };
  const power = one(Service.Power, Net.PowerLine, extra?.power);
  const water = one(Service.Water, Net.WaterPipe, extra?.water);
  return { service, power, water };
}

/** Module d'une pompe ou d'une centrale au charbon (bits dans `modules`, comme les services). */
export interface UtilityModule {
  name: string;
  /** Phrase courte affichée sous le nom. */
  help: string;
  cost: number;
  /** Entretien en plus, en § par mois. */
  upkeep: number;
}

/** Pompe : usine de potabilisation (bit 1), station d'épuration (bit 2). */
export const DRINKING_PLANT = 1;
export const SEWAGE_PLANT = 2;
/** Centrale au charbon : électrofiltres (bit 1). */
export const ELECTROSTATIC = 1;
/** Eaux usées traitées par une station d'épuration (somme des niveaux des bâtiments). */
export const SEWAGE_CAPACITY = 1500;

/** Modules des pompes et des centrales au charbon (mêmes valeurs que `utility_modules` en Rust). */
export const UTILITY_MODULES: Partial<Record<Structure, readonly UtilityModule[]>> = {
  [Structure.WaterPump]: [
    {
      name: 'Usine de potabilisation',
      help: 'Filtre l’eau puisée : l’eau du robinet reste bonne même si la rivière est sale',
      cost: 2000,
      upkeep: 80,
    },
    {
      name: 'Station d’épuration',
      help: `Traite les eaux usées de ${SEWAGE_CAPACITY.toLocaleString('fr-FR')} niveaux de logements et commerces avant de les rendre à la rivière`,
      cost: 4000,
      upkeep: 150,
    },
  ],
  [Structure.CoalPlant]: [
    {
      name: 'Électrofiltres',
      help: 'Retiennent les poussières des cheminées : 60 % de fumée en moins',
      cost: 3500,
      upkeep: 120,
    },
  ],
};

/** Modules qu'on peut ajouter à ce bâtiment de réseau (aucun pour les autres). */
export function utilityModules(type: number): readonly UtilityModule[] {
  return UTILITY_MODULES[type as Structure] ?? [];
}
