import type { TaxRates, TaxedZone } from './budget';
import { Zone } from './zones';

/**
 * Quartiers : le joueur peint des morceaux de carte, leur donne un nom et y applique
 * des règles locales (taux d'impôts propres, ordonnances municipales).
 *
 * La carte des quartiers est un calque d'un octet par tuile : 0 = hors quartier,
 * 1 à MAX_DISTRICTS = numéro du quartier.
 */

/** Nombre maximal de quartiers dans une ville. */
export const MAX_DISTRICTS = 15;

/** Couleurs des quartiers, dans l'ordre de création (teintes franches, lisibles sur l'herbe). */
export const DISTRICT_COLORS: readonly number[] = [
  0xe0503c, 0x3c78d8, 0xf0b428, 0x8c50c8, 0x28b4a0, 0xf07ab4, 0x9cc83c, 0xe08228, 0x5a5ae6,
  0xc83c78, 0x50c8f0, 0xb4783c, 0x3ca050, 0xdc3cdc, 0x787878,
];

/** Noms proposés aux nouveaux quartiers, à la française. */
export const DISTRICT_NAMES: readonly string[] = [
  'Centre-ville',
  'Le Faubourg',
  'Les Tilleuls',
  'La Gare',
  'Le Port',
  'Bellevue',
  'Les Halles',
  'Saint-Roch',
  'La Zone d’activités',
  'Le Vieux Bourg',
  'Les Acacias',
  'Beauséjour',
  'La Croix-Blanche',
  'Les Vignes',
  'Le Moulin',
];

/** Longueur maximale d'un nom de quartier. */
export const DISTRICT_NAME_MAX = 28;

/** Ordonnances qu'un quartier peut prendre. */
export type PolicyId =
  | 'police-municipale'
  | 'tri-selectif'
  | 'detecteurs'
  | 'zone-30'
  | 'ville-fleurie'
  | 'normes-industrie'
  | 'logement-social'
  | 'zone-franche'
  | 'secteur-sauvegarde'
  | 'videoprotection'
  | 'quartier-affaires'
  | 'ecoquartier'
  | 'plan-incendie';

/** Ce que change une ordonnance sur les tuiles du quartier. Absent = sans effet. */
export interface PolicyEffects {
  /** Multiplie la délinquance. */
  crime?: number;
  /** Multiplie les ordures produites. */
  garbage?: number;
  /** Multiplie le risque d'incendie. */
  fire?: number;
  /** Multiplie la pollution émise par les tuiles du quartier. */
  pollution?: number;
  /** Ajoute à la valeur du terrain. */
  landValue?: number;
  /** Ajoute à la demande de chaque type de zone, localement. */
  demand?: Partial<Record<TaxedZone, number>>;
  /** Multiplie le taux d'impôt effectif de chaque type de zone. */
  tax?: Partial<Record<TaxedZone, number>>;
  /** Niveau maximal des bâtiments (1 à 3). */
  maxLevel?: number;
  /** Valeur du terrain qu'il faut pour un grand immeuble (au lieu de 50). */
  denseValue?: number;
}

export interface PolicySpec {
  id: PolicyId;
  label: string;
  /** Une phrase pour le joueur : ce que ça fait, et ce que ça coûte en échange. */
  help: string;
  /** Coût mensuel par bâtiment du quartier (ou par bâtiment de la zone visée), en §. */
  costPerBuilding: number;
  /** Ne compte que les bâtiments de ce type de zone pour le coût. */
  costZone?: TaxedZone;
  effects: PolicyEffects;
  /** Niveau de l'hôtel de ville qui la débloque (ordonnances avancées : 3). */
  hall?: number;
}

export const POLICIES: readonly PolicySpec[] = [
  {
    id: 'police-municipale',
    label: 'Police municipale',
    help: 'Des agents à pied et à vélo patrouillent : délinquance −30 %.',
    costPerBuilding: 1,
    effects: { crime: 0.7 },
  },
  {
    id: 'tri-selectif',
    label: 'Tri sélectif',
    help: 'Bacs jaunes et composteurs : 40 % d’ordures en moins à ramasser.',
    costPerBuilding: 0.5,
    effects: { garbage: 0.6 },
  },
  {
    id: 'detecteurs',
    label: 'Détecteurs de fumée obligatoires',
    help: 'Moitié moins de départs de feu.',
    costPerBuilding: 0.3,
    effects: { fire: 0.5 },
  },
  {
    id: 'zone-30',
    label: 'Zone 30',
    help: 'Rues apaisées : pollution −20 %, valeur du terrain +5.',
    costPerBuilding: 0.4,
    effects: { pollution: 0.8, landValue: 5 },
  },
  {
    id: 'ville-fleurie',
    label: 'Ville fleurie',
    help: 'Massifs, jardinières et ronds-points fleuris : valeur du terrain +8.',
    costPerBuilding: 1,
    effects: { landValue: 8 },
  },
  {
    id: 'normes-industrie',
    label: 'Normes antipollution',
    help: 'Filtres imposés aux usines : pollution −40 %, mais les industriels hésitent à venir.',
    costPerBuilding: 1.5,
    costZone: Zone.Industrial,
    effects: { pollution: 0.6, demand: { [Zone.Industrial]: -0.15 } },
  },
  {
    id: 'logement-social',
    label: 'Logement social',
    help: 'Des HLM poussent même là où le terrain vaut peu. Loyers modérés : valeur du terrain −4.',
    costPerBuilding: 1.2,
    costZone: Zone.Residential,
    effects: { denseValue: 20, landValue: -4 },
  },
  {
    id: 'zone-franche',
    label: 'Zone franche urbaine',
    help: 'Impôts des commerces et des usines divisés par deux, qui viennent plus volontiers.',
    costPerBuilding: 0,
    effects: {
      tax: { [Zone.Commercial]: 0.5, [Zone.Industrial]: 0.5 },
      demand: { [Zone.Commercial]: 0.2, [Zone.Industrial]: 0.2 },
    },
  },
  {
    id: 'secteur-sauvegarde',
    label: 'Secteur sauvegardé',
    help: 'Patrimoine protégé par l’architecte des Bâtiments de France : pas de tours, valeur du terrain +12.',
    costPerBuilding: 0.5,
    effects: { maxLevel: 2, landValue: 12 },
  },
  {
    id: 'videoprotection',
    label: 'Vidéoprotection',
    help: 'Caméras et centre de supervision : délinquance −45 %, mais valeur du terrain −2.',
    costPerBuilding: 2.5,
    effects: { crime: 0.55, landValue: -2 },
    hall: 3,
  },
  {
    id: 'quartier-affaires',
    label: 'Quartier d’affaires',
    help: 'Bureaux et sièges sociaux : demande commerciale +25 %, valeur du terrain +6, tours plus tôt.',
    costPerBuilding: 2,
    costZone: Zone.Commercial,
    effects: {
      demand: { [Zone.Residential]: -0.05, [Zone.Commercial]: 0.25 },
      landValue: 6,
      denseValue: 35,
    },
    hall: 3,
  },
  {
    id: 'ecoquartier',
    label: 'Écoquartier',
    help: 'Pollution −40 %, ordures −30 %, valeur du terrain +6. Les habitants aiment, les usines fuient.',
    costPerBuilding: 2,
    effects: {
      pollution: 0.6,
      garbage: 0.7,
      landValue: 6,
      demand: { [Zone.Residential]: 0.08, [Zone.Industrial]: -0.2 },
    },
    hall: 3,
  },
  {
    id: 'plan-incendie',
    label: 'Sapeurs volontaires',
    help: 'Un centre de volontaires dans le quartier : quatre fois moins de départs de feu.',
    costPerBuilding: 1.5,
    effects: { fire: 0.25 },
    hall: 3,
  },
];

export const POLICY_BY_ID: Record<PolicyId, PolicySpec> = Object.fromEntries(
  POLICIES.map((p) => [p.id, p]),
) as Record<PolicyId, PolicySpec>;

/** Un quartier, tel qu'il est sauvegardé. */
export interface District {
  /** Numéro sur la carte des quartiers (1 à MAX_DISTRICTS). */
  id: number;
  name: string;
  /** Couleur 0xRRGGBB. */
  color: number;
  /** Taux propres au quartier ; un type de zone absent suit le taux de la ville. */
  taxRates: Partial<TaxRates>;
  policies: PolicyId[];
}

/** Statistiques d'un quartier, pour le panneau. */
export interface DistrictStats {
  id: number;
  /** Cases peintes. */
  tiles: number;
  /** Cases bâties. */
  buildings: number;
  /** Bâtiments par type de zone (R, C, I). */
  buildingsByZone: Record<TaxedZone, number>;
  residents: number;
  jobs: number;
  /** Bonheur moyen des habitants, ou null sans habitants. */
  happiness: number | null;
  /** Moyennes sur les cases bâties (0 si aucune). */
  landValue: number;
  crime: number;
  pollution: number;
  /** Impôts perçus dans le quartier par mois, au taux du quartier. */
  taxes: number;
  /** Coût mensuel des ordonnances. */
  policyCost: number;
}

/** Ce que le panneau des quartiers reçoit de la simulation. */
export interface DistrictInfo {
  districts: District[];
  stats: DistrictStats[];
  /** Taux de la ville, pour les zones qui le suivent. */
  cityRates: TaxRates;
  /** Niveau de l'hôtel de ville en service (0 sans hôtel de ville). */
  hallLevel: number;
}

/** Couleur CSS d'un quartier. */
export function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** Nom nettoyé : espaces en trop retirés, longueur bornée, jamais vide. */
export function cleanName(name: string, fallback: string): string {
  const s = name.replace(/\s+/g, ' ').trim().slice(0, DISTRICT_NAME_MAX);
  return s || fallback;
}
