import type { NetworkStats } from './utilities';

/**
 * La région : une grille de villes voisines (façon SimCity 4). On joue une ville à la
 * fois ; chacune laisse dans la région un résumé (population, emplois, surplus
 * d'électricité…) que ses voisines lisent quand on les joue. Les échanges passent par
 * des accords (achat ou vente d'électricité, d'eau, de ramassage des ordures) et par les
 * routes qui franchissent la frontière (travailleurs, commerce).
 *
 * Les grands projets partagés (aéroport, port, université) sont dans `RegionData.projects` :
 * une ville les accueille, toutes les financent, et la simulation calcule leurs effets
 * selon la distance (sim-rs/src/grand.rs).
 */

/** Villes par côté de la région (4 × 4 = 16 villes). */
export const REGION_SIZE = 4;
/** Version du fichier de région, à augmenter (avec une conversion) si un champ change de sens. */
export const REGION_VERSION = 1;

/** Côtés d'une carte : n = ligne y = 0, s = dernière ligne, o = colonne x = 0, e = dernière colonne. */
export type Side = 'n' | 'e' | 's' | 'o';
export const SIDES: readonly Side[] = ['n', 'e', 's', 'o'];
export const SIDE_NAMES: Record<Side, string> = { n: 'nord', e: 'est', s: 'sud', o: 'ouest' };
export const OPPOSITE: Record<Side, Side> = { n: 's', s: 'n', e: 'o', o: 'e' };
const STEP: Record<Side, readonly [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  e: [1, 0],
  o: [-1, 0],
};

/** Case de la région (0 à REGION_SIZE² − 1) → colonne et ligne. */
export function slotXY(slot: number): { x: number; y: number } {
  return { x: slot % REGION_SIZE, y: Math.floor(slot / REGION_SIZE) };
}

/** Case voisine d'un côté, ou null au bord de la région. */
export function neighborSlot(slot: number, side: Side): number | null {
  const { x, y } = slotXY(slot);
  const [dx, dy] = STEP[side];
  const nx = x + dx;
  const ny = y + dy;
  if (nx < 0 || ny < 0 || nx >= REGION_SIZE || ny >= REGION_SIZE) return null;
  return ny * REGION_SIZE + nx;
}

/** Côté de `slot` qui fait face à `other`, ou null s'ils ne se touchent pas. */
export function sideToward(slot: number, other: number): Side | null {
  return SIDES.find((s) => neighborSlot(slot, s) === other) ?? null;
}

/** Ce qui traverse une frontière : route (0 aucune, 1 rue ou avenue, 2 autoroute), ligne, tuyau. */
export interface BorderLinks {
  road: 0 | 1 | 2;
  power: boolean;
  water: boolean;
}

export const NO_LINKS: BorderLinks = { road: 0, power: false, water: false };

/** Ce qu'une ville laisse dans la région à chaque sauvegarde. */
export interface CitySummary {
  day: number;
  population: number;
  jobs: number;
  funds: number;
  /** Actifs sans emploi : ils peuvent venir travailler chez les voisins reliés par la route. */
  unemployed: number;
  /** Emplois de la ville que ses propres habitants n'occupent pas. */
  openJobs: number;
  /** Habitants qui travaillent dans la ville voisine de chaque côté. */
  commutersOut: Record<Side, number>;
  /** Électricité et eau, en cases desservies ; la demande compte les ventes aux voisins. */
  power: NetworkStats;
  water: NetworkStats;
  /** Cases dont les décharges de la ville peuvent ramasser les ordures pour ses voisins. */
  garbageCapacity: number;
}

/** Ressources qu'on peut acheter ou vendre à une ville voisine. */
export type Resource = 'power' | 'water' | 'garbage';
export const RESOURCES: readonly Resource[] = ['power', 'water', 'garbage'];

export const RESOURCE_INFO: Record<
  Resource,
  { label: string; unit: string; price: number; link: string }
> = {
  // Une centrale au charbon revient à ~0,31 § par case et par mois : le vendeur y gagne.
  power: {
    label: 'Électricité',
    unit: 'cases',
    price: 0.6,
    link: 'une ligne électrique ou une rue',
  },
  water: { label: 'Eau', unit: 'cases', price: 0.4, link: 'un tuyau ou une rue' },
  // Ramassage des ordures de N cases par la décharge du voisin, par la route.
  garbage: { label: 'Ordures', unit: 'cases', price: 0.5, link: 'une route' },
};

/** Accord entre deux villes voisines : le vendeur fournit `amount` cases par mois à l'acheteur. */
export interface Deal {
  id: string;
  resource: Resource;
  seller: number;
  buyer: number;
  amount: number;
  /** Prix en § par case et par mois, figé à la signature. */
  price: number;
}

/** Une ville de la région (fondée ou non). */
export interface RegionCity {
  slot: number;
  name: string;
  /** Identifiant de la partie, ou null tant que personne n'a fondé de ville ici. */
  gameId: string | null;
  summary: CitySummary | null;
  links: Record<Side, BorderLinks> | null;
  /** Vignette de la ville, une valeur par case (voir THUMB), en base64. */
  thumb: string | null;
}

/** Grand projet partagé (aéroport régional…), accueilli par une ville et financé par toutes. */
export interface GrandProject {
  /** Une seule construction de chaque genre par région : l'identifiant est le genre. */
  id: string;
  /** Genre : clé de GRAND_PROJECTS. */
  type: GrandKey;
  /** Ville qui l'accueille. */
  slot: number;
  /** Avancement du chantier, de 0 à 1 (contributions / coût). */
  progress: number;
  /** Ce que chaque ville a versé, en §, par numéro de case. */
  contributions: Record<number, number>;
}

/** Effet d'une source régionale sur une ville (réservé ; les grands projets sont calculés par la simulation). */
export interface RegionEffect {
  label: string;
  /** Ajouté à la demande RCI (de -1 à 1). */
  demand?: { r?: number; c?: number; i?: number };
  /** Recette (positive) ou dépense (négative), en § par mois. */
  monthly?: number;
}

/** Genres de grands projets, dans l'ordre des genres de la simulation (sim-rs/src/grand.rs). */
export type GrandKey = 'aeroport' | 'port' | 'universite';
export const GRAND_KEYS: readonly GrandKey[] = ['aeroport', 'port', 'universite'];

/** Fiche d'un grand projet, pour l'affichage (les règles sont dans sim-rs/src/grand.rs). */
export interface GrandInfo {
  name: string;
  /** Emprise : w tuiles le long de x, h le long de y. */
  w: number;
  h: number;
  /** Ce qu'il apporte, en une phrase. */
  pitch: string;
  /** Condition de pose en plus de la place libre. */
  rule?: string;
}

export const GRAND_PROJECTS: Record<GrandKey, GrandInfo> = {
  aeroport: {
    name: 'Grand aéroport',
    w: 10,
    h: 5,
    pitch: 'Commerce et industrie dans toute la région, redevances pour la ville hôte. Bruyant.',
  },
  port: {
    name: 'Port de commerce',
    w: 6,
    h: 4,
    pitch: 'Forte demande industrielle autour de lui, droits de port pour la ville hôte.',
    rule: 'Doit border l’eau (rivière ou lac).',
  },
  universite: {
    name: 'Université',
    w: 5,
    h: 5,
    pitch: 'Attire des habitants dans la ville hôte et ses voisines, frais d’inscription.',
  },
};

/** Grand projet tel que la simulation de la ville jouée le reçoit. */
export interface ContextProject {
  type: GrandKey;
  slot: number;
  hostName: string;
  /** Distance en villes entre la ville jouée et l'hôte. */
  distance: number;
  /** Ce que les autres villes que la ville jouée ont versé. */
  fundedOthers: number;
}

/** Ce que la simulation dit des grands projets, vus de la ville jouée. */
export interface GrandStatus {
  kind: number;
  type: GrandKey;
  name: string;
  state: 'libre' | 'chantier' | 'termine';
  here: boolean;
  hostName: string;
  distance: number;
  cost: number;
  funded: number;
  progress: number;
  pledge: number;
  paid: number;
  at: [number, number, number, number] | null;
  operating: boolean;
  note: string;
  effect: { r: number; c: number; i: number; monthly: number };
  minPopulation: number;
  regionPopulation: number;
  siteCost: number;
  upkeep: number;
  w: number;
  h: number;
}

/** Contributions mensuelles proposées (§ par mois). */
export const GRAND_PLEDGES = [0, 250, 500, 1000, 2000, 4000];

export interface RegionData {
  version: number;
  id: string;
  name: string;
  /** Graine du terrain : le relief et la rivière se raccordent d'une ville à l'autre. */
  seed: number;
  /** Taille d'une carte de ville, en cases. */
  citySize: number;
  cities: RegionCity[];
  deals: Deal[];
  projects: GrandProject[];
  createdAt: number;
}

/** Crée une région vide, sans ville fondée. */
export function createRegion(id: string, name: string, seed: number, citySize: number): RegionData {
  return {
    version: REGION_VERSION,
    id,
    name,
    seed,
    citySize,
    cities: Array.from({ length: REGION_SIZE * REGION_SIZE }, (_, slot) => ({
      slot,
      name: defaultCityName(seed, slot),
      gameId: null,
      summary: null,
      links: null,
      thumb: null,
    })),
    deals: [],
    projects: [],
    createdAt: Date.now(),
  };
}

const PLACES = [
  'Beaumont',
  'Valcourt',
  'Saint-Aubin',
  'Rochefort',
  'Montclair',
  'Bellerive',
  'Fontenay',
  'Villeneuve',
  'Champagnac',
  'Lussac',
  'Marcilly',
  'Pontarlier',
  'Roquebrune',
  'Sauveterre',
  'Vauclair',
  'Longpré',
  'Mirebeau',
  'Clairvaux',
  'Hautefort',
  'Brémont',
];

/** Nom proposé pour la ville d'une case (différent pour chaque case d'une même région). */
export function defaultCityName(seed: number, slot: number): string {
  const offset = Math.abs(Math.floor(seed)) % PLACES.length;
  return PLACES[(offset + slot * 7) % PLACES.length] ?? `Ville ${slot + 1}`;
}

/** Graine de la ville d'une case (arbres, hasard de la simulation). */
export function citySeed(regionSeed: number, slot: number): number {
  return ((regionSeed * 31 + slot * 7919 + 1) >>> 0) % 2_000_000_000 || 1;
}

// ------------------------------------------------------------------ contexte d'une ville

/** Une ville voisine, telle que la ville jouée la voit. */
export interface NeighborInfo {
  slot: number;
  name: string;
  /** Résumé de sa dernière sauvegarde, ou null si elle n'est pas fondée. */
  summary: CitySummary | null;
  /** Ce qui arrive à la frontière commune de son côté, ou null si elle n'est pas fondée. */
  links: BorderLinks | null;
  /** Emplois qu'elle offre encore aux habitants de la ville jouée. */
  availableJobs: number;
}

/** Tout ce qu'une ville a besoin de savoir de sa région pendant qu'on la joue. */
export interface RegionContext {
  regionId: string;
  regionName: string;
  regionSeed: number;
  slot: number;
  cityName: string;
  neighbors: Partial<Record<Side, NeighborInfo>>;
  /** Accords où la ville est vendeuse ou acheteuse. */
  deals: Deal[];
  /** Autres effets régionaux (réservé). */
  effects: RegionEffect[];
  /** Grands projets de la région. */
  projects: ContextProject[];
  /** Habitants des autres villes de la région (conditions des grands projets). */
  regionPopulation: number;
}

/** Distance entre deux cases de la région (en villes, diagonale comprise). */
export function slotDistance(a: number, b: number): number {
  const p = slotXY(a);
  const q = slotXY(b);
  return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
}

/** Prépare le contexte de la ville d'une case à partir du fichier de région. */
export function regionContext(region: RegionData, slot: number): RegionContext {
  const neighbors: Partial<Record<Side, NeighborInfo>> = {};
  for (const side of SIDES) {
    const other = neighborSlot(slot, side);
    if (other === null) continue;
    const city = region.cities[other];
    if (!city) continue;
    const summary = city.gameId ? city.summary : null;
    // Emplois libres du voisin, moins ceux que ses autres voisins occupent déjà.
    let availableJobs = 0;
    if (summary) {
      let taken = 0;
      for (const s2 of SIDES) {
        const third = neighborSlot(other, s2);
        if (third === null || third === slot) continue;
        const t = region.cities[third];
        const toward = OPPOSITE[s2];
        if (t?.gameId && t.summary) taken += t.summary.commutersOut[toward] ?? 0;
      }
      availableJobs = Math.max(0, summary.openJobs - taken);
    }
    neighbors[side] = {
      slot: other,
      name: city.name,
      summary,
      links: city.gameId && city.links ? city.links[OPPOSITE[side]] : null,
      availableJobs,
    };
  }
  const projects: ContextProject[] = region.projects
    .filter((p) => GRAND_KEYS.includes(p.type))
    .map((p) => ({
      type: p.type,
      slot: p.slot,
      hostName: region.cities[p.slot]?.name ?? `Ville ${p.slot + 1}`,
      distance: slotDistance(slot, p.slot),
      fundedOthers: Object.entries(p.contributions)
        .filter(([s]) => Number(s) !== slot)
        .reduce((a, [, v]) => a + v, 0),
    }));
  const regionPopulation = region.cities
    .filter((c) => c.slot !== slot && c.gameId && c.summary)
    .reduce((a, c) => a + (c.summary?.population ?? 0), 0);
  return {
    regionId: region.id,
    regionName: region.name,
    regionSeed: region.seed,
    slot,
    cityName: region.cities[slot]?.name ?? `Ville ${slot + 1}`,
    neighbors,
    deals: region.deals.filter((d) => d.seller === slot || d.buyer === slot),
    effects: [],
    projects,
    regionPopulation,
  };
}

/** Ce qu'une ville a déjà vendu d'une ressource, en cases par mois. */
export function soldBy(deals: readonly Deal[], slot: number, resource: Resource): number {
  return deals
    .filter((d) => d.seller === slot && d.resource === resource)
    .reduce((s, d) => s + d.amount, 0);
}

/**
 * Ce qu'une ville peut encore vendre d'une ressource : sa production (sans ses achats),
 * moins sa propre consommation au moment de son dernier résumé, moins les accords en cours.
 */
export function spareOf(
  summary: CitySummary,
  resource: Resource,
  deals: readonly Deal[],
  slot: number,
): number {
  const sold = soldBy(deals, slot, resource);
  if (resource === 'garbage') return Math.max(0, summary.garbageCapacity - sold);
  const n = summary[resource];
  const own = n.capacity - (n.imported ?? 0);
  const local = n.demand - (n.exported ?? 0);
  return Math.max(0, own - local - sold);
}

// ------------------------------------------------------------------ rapport de la ville jouée

/** Ce que la simulation renvoie pour mettre la région à jour (à chaque sauvegarde). */
export interface RegionReport {
  summary: CitySummary;
  links: Record<Side, BorderLinks>;
  /** Grands projets accueillis ou financés par la ville. */
  projects: { type: GrandKey; here: boolean; paid: number }[];
  /** Vignette : une valeur par case (voir THUMB). */
  thumb: Uint8Array;
}

/** État d'un accord vu de la ville jouée. */
export interface DealStatus {
  deal: Deal;
  /** Vrai si la ville jouée vend. */
  selling: boolean;
  /** Vrai si l'accord s'applique (frontière raccordée, décharge en service…). */
  active: boolean;
  /** Pourquoi il ne s'applique pas, ou précision. */
  note: string;
  /** Montant mensuel (positif = recette). */
  monthly: number;
}

/** Ce que la ville jouée sait de ses frontières, pour le panneau de la région. */
export interface RegionStatus {
  links: Record<Side, BorderLinks>;
  /** Liaisons vers l'extérieur et ce qu'elles apportent à la demande. */
  trade: { c: number; i: number };
  /** Demande apportée par les voisins (emplois chez eux, travailleurs disponibles). */
  regional: { jobs: number; workers: number };
  /** Habitants qui travaillent chez les voisins, par côté. */
  commutersOut: Record<Side, number>;
  /** Travailleurs des villes voisines qui viennent travailler ici (voitures comprises). */
  commutersIn: number;
  deals: DealStatus[];
  /** Surplus actuel de la ville jouée, en cases. */
  spare: Record<Resource, number>;
}

/**
 * Classes de la vignette : 4 bits bas = genre de case, 2 bits suivants = niveau du bâtiment.
 * Lu par l'écran de la région pour dessiner chaque ville.
 */
export const THUMB = {
  Grass: 0,
  Water: 1,
  Sand: 2,
  Forest: 3,
  Road: 4,
  Highway: 5,
  Residential: 6,
  Commercial: 7,
  Industrial: 8,
  Civic: 9,
  Plant: 10,
  Park: 11,
  /** Grand projet : le niveau (bits 4-5) donne son genre. */
  Grand: 12,
} as const;

/** Coûts des grands projets (copie de sim-rs/src/grand.rs, pour l'écran de la région). */
export const GRAND_COSTS: Record<GrandKey, number> = {
  aeroport: 80_000,
  port: 60_000,
  universite: 50_000,
};

/**
 * Met à jour les grands projets du fichier de région avec le rapport de la ville jouée :
 * projets qu'elle accueille (ajoutés, ou retirés s'ils ont disparu de sa carte) et ses
 * contributions. Renvoie les projets qui viennent de se terminer.
 */
export function mergeProjects(region: RegionData, slot: number, report: RegionReport): GrandKey[] {
  const before = new Map(region.projects.map((p) => [p.type, p.progress]));
  const hosted = new Set(report.projects.filter((p) => p.here).map((p) => p.type));
  region.projects = region.projects.filter((p) => p.slot !== slot || hosted.has(p.type));
  for (const type of hosted) {
    if (!region.projects.some((p) => p.type === type)) {
      region.projects.push({ id: type, type, slot, progress: 0, contributions: {} });
    }
  }
  for (const p of region.projects) {
    const mine = report.projects.find((r) => r.type === p.type);
    if (mine && mine.paid > 0) p.contributions[slot] = mine.paid;
    const total = Object.values(p.contributions).reduce((a, v) => a + v, 0);
    p.progress = Math.min(1, total / GRAND_COSTS[p.type]);
  }
  return region.projects
    .filter((p) => p.progress >= 1 && (before.get(p.type) ?? 0) < 1)
    .map((p) => p.type);
}
