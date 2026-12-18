import { GRAND_STRUCTURE } from '../shared/grand';
import { LANDMARK_STRUCTURE } from '../shared/progress';
import { RoadType } from '../shared/traffic';
import { Net, Service, Structure, structureType } from '../shared/utilities';
import { MAP_SIZE, Terrain } from '../shared/world';
import { Zone } from '../shared/zones';

/** Grilles de la ville lues pour dessiner la carte en texte (un octet par case). */
export interface MapLayers {
  terrain: Uint8Array;
  roads: Uint8Array;
  trees: Uint8Array;
  zones: Uint8Array;
  nets: Uint8Array;
  structures: Uint8Array;
  buildings: Uint8Array;
  services: Uint8Array;
  landValue: Uint8Array;
  crime: Uint8Array;
  pollution: Uint8Array;
  /** Pollution de l'eau (cases d'eau), 0 à 100. */
  waterPollution?: Uint8Array;
  traffic: Uint8Array;
  ruins: Uint8Array;
  fires: readonly number[];
}

/** Vues qu'on peut demander : la carte, ou une valeur par case en chiffres de 0 à 9. */
export const MAP_VIEWS = [
  'carte',
  'valeur',
  'pollution',
  'eau-polluee',
  'delinquance',
  'trafic',
  'electricite',
  'eau',
] as const;
export type MapView = (typeof MAP_VIEWS)[number];

/** Plus grande fenêtre de carte renvoyée en une fois (64 × 64 = 4 096 cases). */
export const MAX_MAP_SIDE = 64;

const STRUCTURE_CHARS: Partial<Record<number, string>> = {
  [Structure.CoalPlant]: 'K',
  [Structure.NuclearPlant]: 'N',
  [Structure.WindTurbine]: 'Y',
  [Structure.Dam]: 'D',
  [Structure.WaterPump]: 'W',
  [Structure.PoliceStation]: 'p',
  [Structure.FireStation]: 'f',
  [Structure.Clinic]: 'h',
  [Structure.School]: 'e',
  [Structure.Landfill]: 'x',
  [Structure.Square]: '*',
  [Structure.Garden]: '*',
  [Structure.Boules]: '*',
  [GRAND_STRUCTURE]: 'G',
  [LANDMARK_STRUCTURE]: 'M',
};

const ROAD_CHARS: Record<number, string> = {
  [RoadType.Street]: '=',
  [RoadType.Avenue]: '#',
  [RoadType.Highway]: 'H',
  [RoadType.Ramp]: 'b',
  [RoadType.Regional]: 'A',
};

/** Légende de la vue « carte », dans l'ordre où la case est lue. */
export const MAP_LEGEND = [
  '& feu en cours, ` ruines',
  'K centrale charbon, N nucléaire, Y éolienne, D barrage, W pompe à eau',
  'p police, f pompiers, h santé, e école, x décharge, * parc, G grand projet, M monument',
  '= rue, # avenue, H autoroute, A autoroute régionale, b bretelle',
  'R C I : zone résidentielle / commerciale / industrielle bâtie ; r c i : zone vide',
  '! ligne électrique, | tuyau d’eau (posés seuls sur la case)',
  '~ eau, _ sable, , arbres, . herbe',
].join('\n');

function mapChar(l: MapLayers, i: number, fires: ReadonlySet<number>): string {
  if (fires.has(i)) return '&';
  if (l.ruins[i]) return '`';
  const s = l.structures[i] ?? 0;
  if (s) return STRUCTURE_CHARS[structureType(s)] ?? 'S';
  const road = l.roads[i] ?? 0;
  if (road) return ROAD_CHARS[road] ?? '=';
  const zone = l.zones[i] ?? 0;
  if (zone) {
    const c = zone === Zone.Residential ? 'r' : zone === Zone.Commercial ? 'c' : 'i';
    return l.buildings[i] ? c.toUpperCase() : c;
  }
  const net = l.nets[i] ?? 0;
  if (net & Net.PowerLine) return '!';
  if (net & Net.WaterPipe) return '|';
  const t = l.terrain[i] ?? 0;
  if (t === Terrain.Water) return '~';
  if (t === Terrain.Sand) return '_';
  return (l.trees[i] ?? 0) >= 2 ? ',' : '.';
}

/** Valeur 0 à 9 d'une grille (0 à `max`), ou « . » à zéro. */
function digit(v: number, max: number): string {
  if (v <= 0) return '.';
  return String(Math.min(9, Math.max(1, Math.round((v / max) * 9))));
}

function viewChar(view: MapView, l: MapLayers, i: number, fires: ReadonlySet<number>): string {
  switch (view) {
    case 'carte':
      return mapChar(l, i, fires);
    case 'valeur':
      return digit(l.landValue[i] ?? 0, 255);
    case 'pollution':
      return digit(l.pollution[i] ?? 0, 100);
    case 'eau-polluee':
      return l.terrain[i] === 1 ? digit(l.waterPollution?.[i] ?? 0, 100) : ' ';
    case 'delinquance':
      return digit(l.crime[i] ?? 0, 100);
    case 'trafic':
      return l.roads[i] ? digit(l.traffic[i] ?? 0, 255) : ' ';
    case 'electricite':
    case 'eau': {
      // Seules les cases qui consomment comptent : zones et bâtiments de service.
      if (!l.zones[i] && !l.structures[i]) return ' ';
      const bit = view === 'eau' ? Service.Water : Service.Power;
      return (l.services[i] ?? 0) & bit ? '+' : '-';
    }
  }
}

export interface MapWindow {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Ramène une fenêtre demandée dans la carte et sous la taille maximale. */
export function clampWindow(win: MapWindow, size = MAP_SIZE): MapWindow {
  const x = Math.max(0, Math.min(size - 1, Math.floor(win.x)));
  const y = Math.max(0, Math.min(size - 1, Math.floor(win.y)));
  const w = Math.max(1, Math.min(MAX_MAP_SIDE, size - x, Math.floor(win.w)));
  const h = Math.max(1, Math.min(MAX_MAP_SIDE, size - y, Math.floor(win.h)));
  return { x, y, w, h };
}

/**
 * Carte en texte : une ligne par rangée y, une colonne par x, avec les coordonnées en marge
 * (dizaines puis unités en tête, numéro de rangée à gauche).
 */
export function renderMap(
  layers: MapLayers,
  win: MapWindow,
  view: MapView = 'carte',
  size = MAP_SIZE,
): string {
  const { x, y, w, h } = clampWindow(win, size);
  const fires = new Set(layers.fires);
  const xs = Array.from({ length: w }, (_, k) => x + k);
  const pad = '    ';
  const lines = [
    pad + xs.map((v) => (v >= 100 ? String(Math.floor(v / 100)) : ' ')).join(''),
    pad + xs.map((v) => String(Math.floor(v / 10) % 10)).join(''),
    pad + xs.map((v) => String(v % 10)).join(''),
  ];
  for (let row = y; row < y + h; row++) {
    let line = String(row).padStart(3, ' ') + ' ';
    for (const col of xs) line += viewChar(view, layers, row * size + col, fires);
    lines.push(line);
  }
  return lines.join('\n');
}
