/**
 * Les dix ponts de SlopCity. Le calque `bridges` de la simulation garde, par case :
 * le style (bits 0 à 3, 0 = choisi d'office) et 128 si le tablier passe au-dessus de la
 * terre ferme (viaduc posé avec l'outil pont).
 */

export const ELEVATED = 128;

export const BridgeStyle = {
  Auto: 0,
  /** Voûtes de pierre en dos d'âne, le pont de village. */
  Stone: 1,
  /** Tablier plat en béton sur piles fines, le moins cher. */
  Beam: 2,
  /** Poutres latérales en treillis d'acier riveté. */
  Truss: 3,
  /** Arc d'acier au-dessus du tablier, suspentes verticales (bowstring). */
  Bowstring: 4,
  /** Deux pylônes de pierre, câbles porteurs en chaînette. */
  Suspension: 5,
  /** Deux pylônes en A, haubans en éventail. */
  CableStayed: 6,
  /** Grand viaduc haubané : tablier très haut, piles effilées et mâts, le plus grand. */
  Viaduct: 7,
  /** Viaduc de pierre à deux étages d'arcades. */
  Arcades: 8,
  /** Pont levant : deux tours et une travée centrale qui se lève pour les bateaux. */
  Lift: 9,
  /** Grande arche de béton sous le tablier, montants verticaux. */
  ConcreteArch: 10,
} as const;
export type BridgeStyle = (typeof BridgeStyle)[keyof typeof BridgeStyle];

export interface BridgeSpec {
  name: string;
  /** Surcoût par rapport à un pont ordinaire (même table en Rust : BRIDGE_STYLE_FACTORS). */
  factor: number;
  /** Longueur conseillée, en cases (au-delà, le pont reste possible mais l'aide le signale). */
  min: number;
  max: number;
  help: string;
}

export const BRIDGE_SPECS: Record<BridgeStyle, BridgeSpec> = {
  [BridgeStyle.Auto]: {
    name: 'Au mieux',
    factor: 1,
    min: 1,
    max: 128,
    help: 'Le pont est choisi selon sa longueur : pierre, arc, suspendu, puis grand viaduc',
  },
  [BridgeStyle.Stone]: {
    name: 'Pont de pierre',
    factor: 1,
    min: 1,
    max: 6,
    help: 'Voûtes de pierre en dos d’âne, le pont des villages',
  },
  [BridgeStyle.Beam]: {
    name: 'Pont à poutres',
    factor: 0.8,
    min: 1,
    max: 20,
    help: 'Tablier de béton sur piles fines, simple et bon marché',
  },
  [BridgeStyle.Truss]: {
    name: 'Pont en treillis',
    factor: 1.2,
    min: 2,
    max: 12,
    help: 'Poutres d’acier riveté en croisillons, à l’ancienne',
  },
  [BridgeStyle.Bowstring]: {
    name: 'Pont en arc d’acier',
    factor: 1.4,
    min: 3,
    max: 10,
    help: 'Arcs d’acier au-dessus de la chaussée, suspentes verticales',
  },
  [BridgeStyle.Suspension]: {
    name: 'Pont suspendu',
    factor: 2,
    min: 6,
    max: 24,
    help: 'Deux pylônes de pierre et de grands câbles porteurs',
  },
  [BridgeStyle.CableStayed]: {
    name: 'Pont à haubans',
    factor: 2.2,
    min: 6,
    max: 24,
    help: 'Deux pylônes en A, haubans en éventail, très moderne',
  },
  [BridgeStyle.Viaduct]: {
    name: 'Grand viaduc',
    factor: 3,
    min: 10,
    max: 128,
    help: 'Tablier très haut sur piles effilées, mâts et haubans : pour les grands lacs et les vallées',
  },
  [BridgeStyle.Arcades]: {
    name: 'Viaduc à arcades',
    factor: 1.6,
    min: 4,
    max: 40,
    help: 'Deux étages d’arcades de pierre, comme un vieil aqueduc',
  },
  [BridgeStyle.Lift]: {
    name: 'Pont levant',
    factor: 1.8,
    min: 3,
    max: 12,
    help: 'Deux tours et une travée centrale qui se lève pour les bateaux',
  },
  [BridgeStyle.ConcreteArch]: {
    name: 'Arche de béton',
    factor: 1.8,
    min: 4,
    max: 16,
    help: 'Une grande arche de béton sous le tablier, portée par des montants',
  },
};

export const BRIDGE_STYLES = Object.keys(BRIDGE_SPECS).map(Number) as BridgeStyle[];

/** Style de pont réellement dessiné : le choix du joueur, ou celui qui va à cette longueur. */
export function resolveStyle(style: number, length: number, elevated: boolean): BridgeStyle {
  const s = style & 15;
  if (s >= 1 && s <= 10) return s as BridgeStyle;
  if (elevated) return length >= 10 ? BridgeStyle.Viaduct : BridgeStyle.Arcades;
  if (length <= 3) return BridgeStyle.Stone;
  if (length <= 6) return BridgeStyle.Bowstring;
  if (length <= 12) return BridgeStyle.Suspension;
  return BridgeStyle.Viaduct;
}
