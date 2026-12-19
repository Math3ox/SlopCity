import {
  Assets,
  Container,
  MeshSimple,
  Rectangle,
  Sprite,
  Texture,
  type Rectangle as Rect,
} from 'pixi.js';
import atlasUrl from '../assets/batiments.png';
import atlas2Url from '../assets/batiments2.png';
import servicesUrl from '../assets/services.png';
import reseauxUrl from '../assets/reseaux.png';
import vieUrl from '../assets/vie.png';
import grandUrl from '../assets/grands-projets.png';
import monumentsUrl from '../assets/monuments.png';
import tourismeUrl from '../assets/tourisme.png';
import hallLevelsUrl from '../assets/mairie-niveaux.png';
import techUrl from '../assets/tech.png';
import { LANDMARKS, landmarkKindOf, landmarkOrigin } from '../shared/progress';
import { TOURISM_OFFICE } from '../shared/tourism';
import { RAIL_STATION, RIVER_PORT, quaySide } from '../shared/freight';
import { PORT_CELL, RAIL_CELL } from './BargeRenderer';
import { Terrain } from '../shared/world';
import { GARBAGE_VISIBLE } from '../shared/life';
import { type CivicStructure, isCivic } from '../shared/civic';
import { STRUCTURES, Structure, structureOrigin, structureType } from '../shared/utilities';
import { tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { CHUNK_SIZE } from './GroundRenderer';
import type { Heightmap } from './heightmap';
import type { NightLights } from './nightLights';
import { TILE_M, TILE_W, metresToWorld, tileToWorld } from './iso';
import { Lod, SHOW_FROM } from './lod';
import { pixelSharp } from './pixelSampling';
import { type StreetProps, signalState } from './streetProps';
import {
  BUILD_SECONDS,
  CLIP_INDICES,
  CRANE_ANCHOR,
  CRANE_FROM_PX,
  CRANE_SPACING,
  type ConstructionTextures,
  MAX_SITES,
  type SiteState,
  UNBUILD_SECONDS,
  clipUvs,
  clipVertices,
  measureHeights,
  siteState,
  wallHeight,
} from './construction';

/**
 * Planches générées par tools/art/batiments.py et tools/art/batiments2.py : 9 colonnes
 * (R, C, I × niveaux 1 à 3) et 12 lignes de variantes chacune (style français), soit 24 variantes
 * par zone et par niveau. Le coin nord de la case de jeu est en (ORIGIN_X, ORIGIN_Y) dans chaque case.
 */
const CELL_W = 160;
const CELL_H = 280;
const ORIGIN_X = 80;
const ORIGIN_Y = 212;
const VARIANTS = 12;
const ATLAS_URLS = [atlasUrl, atlas2Url];
/** Sites high-tech (zone industrielle, niveau 4), planche tools/art/tech.py : une colonne. */
const TECH_VARIANTS = 8;
const ZONE_COLUMN: Partial<Record<number, number>> = {
  [Zone.Residential]: 0,
  [Zone.Commercial]: 3,
  [Zone.Industrial]: 6,
};

/** Textures des bâtiments : [zone][niveau - 1][variante]. */
export type BuildingTextures = Partial<Record<number, Texture[][]>>;

/** Hauteur de chaque bâtiment au-dessus de l'arête avant de sa case (px) : [zone][niveau - 1][variante]. */
export type BuildingHeights = Partial<Record<number, number[][]>>;

/** Mesure la hauteur des bâtiments des planches (pour les faire monter pendant la construction). */
export async function loadBuildingHeights(): Promise<BuildingHeights> {
  const sheets = await Promise.all(
    ATLAS_URLS.map(async (url) => {
      const atlas = await Assets.load<Texture>(url);
      const image = atlas.source.resource as CanvasImageSource;
      return measureHeights(image, 9, VARIANTS, CELL_W, CELL_H, ORIGIN_X, ORIGIN_Y);
    }),
  );
  const out: BuildingHeights = {};
  for (const [zone, col] of Object.entries(ZONE_COLUMN)) {
    if (col === undefined) continue;
    out[Number(zone)] = [0, 1, 2].map((level) => sheets.flatMap((cols) => cols[col + level] ?? []));
  }
  const tech = await Assets.load<Texture>(techUrl);
  const techCols = measureHeights(
    tech.source.resource as CanvasImageSource,
    1,
    TECH_VARIANTS,
    CELL_W,
    CELL_H,
    ORIGIN_X,
    ORIGIN_Y,
  );
  out[Zone.Industrial]?.push(techCols[0] ?? []);
  return out;
}

/** Charge les planches des bâtiments (pixels nets à tous les zooms). */
export async function loadBuildingTextures(): Promise<BuildingTextures> {
  const sources = await Promise.all(
    ATLAS_URLS.map(async (url) => {
      const source = (await Assets.load<Texture>(url)).source;
      pixelSharp(source);
      return source;
    }),
  );
  const out: BuildingTextures = {};
  for (const [zone, col] of Object.entries(ZONE_COLUMN)) {
    if (col === undefined) continue;
    out[Number(zone)] = [0, 1, 2].map((level) =>
      sources.flatMap((source) =>
        Array.from(
          { length: VARIANTS },
          (_, v) =>
            new Texture({
              source,
              frame: new Rectangle((col + level) * CELL_W, v * CELL_H, CELL_W, CELL_H),
            }),
        ),
      ),
    );
  }
  // Niveau 4 de l'industrie : sites high-tech.
  const tech = await Assets.load<Texture>(techUrl);
  pixelSharp(tech.source);
  out[Zone.Industrial]?.push(
    Array.from(
      { length: TECH_VARIANTS },
      (_, v) =>
        new Texture({
          source: tech.source,
          frame: new Rectangle(0, v * CELL_H, CELL_W, CELL_H),
        }),
    ),
  );
  return out;
}

/**
 * Planche des services publics générée par tools/art/services.py : une colonne par bâtiment
 * (Structure 3 à 6) et une ligne par combinaison de modules (bits 0 à 3).
 */
const CIVIC_W = 360;
const CIVIC_H = 320;
const CIVIC_OX = 180;
const CIVIC_OY = 110;
const FIRST_CIVIC = 3;

/** Textures des services publics : [type - 3][modules]. */
export type CivicTextures = Texture[][];

export async function loadCivicTextures(): Promise<CivicTextures> {
  const atlas = await Assets.load<Texture>(servicesUrl);
  const source = atlas.source;
  pixelSharp(source);
  return [0, 1, 2, 3].map((col) =>
    [0, 1, 2, 3].map(
      (row) =>
        new Texture({
          source,
          frame: new Rectangle(col * CIVIC_W, row * CIVIC_H, CIVIC_W, CIVIC_H),
        }),
    ),
  );
}

/**
 * Planche « vie de la ville » générée par tools/art/vie.py (cases de 360 × 320, même origine que
 * les services) : décharge × modules, parcs, ruines, flammes et sacs-poubelle.
 */
export interface LifeTextures {
  /** Décharge, par combinaison de modules. */
  landfill: Texture[];
  /** Parcs par type de Structure (square, jardin, pétanque). */
  parks: Partial<Record<number, Texture>>;
  ruins: Texture;
  bags: Texture;
  /** Images de l'animation des flammes (96 × 160, base au milieu du bas). */
  flames: Texture[];
}

export async function loadLifeTextures(): Promise<LifeTextures> {
  const atlas = await Assets.load<Texture>(vieUrl);
  const source = atlas.source;
  pixelSharp(source);
  const cell = (col: number, row: number) =>
    new Texture({
      source,
      frame: new Rectangle(col * CIVIC_W, row * CIVIC_H, CIVIC_W, CIVIC_H),
    });
  return {
    landfill: [0, 1, 2, 3].map((m) => cell(m, 0)),
    parks: {
      [Structure.Square]: cell(0, 1),
      [Structure.Garden]: cell(1, 1),
      [Structure.Boules]: cell(2, 1),
    },
    ruins: cell(3, 1),
    bags: cell(3, 2),
    flames: [0, 1, 2].map(
      (f) => new Texture({ source, frame: new Rectangle(f * CIVIC_W, 2 * CIVIC_H, 96, 160) }),
    ),
  };
}

/**
 * Planche des réseaux générée par tools/art/reseaux.py (cases de 360 × 320, même origine que les
 * services) : centrale au charbon, station de pompage, centrale nucléaire, éolienne.
 */
export type UtilityTextures = Partial<Record<number, Texture>>;

export async function loadUtilityTextures(): Promise<UtilityTextures> {
  const atlas = await Assets.load<Texture>(reseauxUrl);
  const source = atlas.source;
  pixelSharp(source);
  const cell = (col: number) =>
    new Texture({ source, frame: new Rectangle(col * CIVIC_W, 0, CIVIC_W, CIVIC_H) });
  return {
    [Structure.CoalPlant]: cell(0),
    [Structure.WaterPump]: cell(1),
    [Structure.NuclearPlant]: cell(2),
    [Structure.WindTurbine]: cell(3),
  };
}

/** Images de l'éolienne dont le rotor tourne (deuxième rangée de reseaux.png, 120° en tout). */
export const ROTOR_FRAMES = 8;

export async function loadWindRotor(): Promise<Texture[]> {
  const source = (await Assets.load<Texture>(reseauxUrl)).source;
  return Array.from(
    { length: ROTOR_FRAMES },
    (_, f) => new Texture({ source, frame: new Rectangle(f * CIVIC_W, CIVIC_H, CIVIC_W, CIVIC_H) }),
  );
}

/**
 * Tours de rotor par seconde selon le vent (0 à 1) : lent par temps calme, jamais arrêté.
 * Un tour = 3 × ROTOR_FRAMES images (trois pales identiques).
 */
export function rotorSpeed(wind: number): number {
  return 0.12 + 0.28 * Math.min(1, Math.max(0, wind));
}

/**
 * Planche des grands projets générée par tools/art/grands_projets.py : une ligne par genre,
 * cases de largeur `w` et hauteur `h`, coin nord de l'emprise en (ox, oy) dans chaque case.
 * Aéroport et université : chantier, terminé. Port : chantier et terminé pour l'eau au n, e, s, o.
 */
const GRAND_CELLS = [
  { y: 0, w: 856, h: 568, ox: 288, oy: 140, frames: 2 },
  { y: 568, w: 576, h: 418, ox: 232, oy: 130, frames: 8 },
  { y: 986, w: 576, h: 428, ox: 288, oy: 140, frames: 2 },
  // Barrage hydroélectrique (bâtiment de service 4 × 4) : mur selon x, mur selon y.
  { y: 1414, w: 464, h: 312, ox: 232, oy: 80, frames: 2 },
] as const;
const DAM_ROW = 3;

/** Images des grands projets : [genre][case]. */
export type GrandTextures = Texture[][];

export async function loadGrandTextures(): Promise<GrandTextures> {
  const atlas = await Assets.load<Texture>(grandUrl);
  const source = atlas.source;
  pixelSharp(source);
  return GRAND_CELLS.map((c) =>
    Array.from(
      { length: c.frames },
      (_, f) => new Texture({ source, frame: new Rectangle(f * c.w, c.y, c.w, c.h) }),
    ),
  );
}

/**
 * Planche des monuments générée par tools/art/monuments.py : une ligne par genre (hôtel de ville,
 * fontaine, cathédrale, opéra, arche, tour), une case, coin nord de l'emprise en (ox, oy).
 */
const LANDMARK_CELLS = [
  { y: 0, w: 352, h: 366, ox: 176, oy: 190 },
  { y: 366, w: 240, h: 210, ox: 120, oy: 90 },
  { y: 576, w: 464, h: 482, ox: 232, oy: 250 },
  { y: 1058, w: 352, h: 346, ox: 176, oy: 170 },
  { y: 1404, w: 240, h: 250, ox: 120, oy: 130 },
  { y: 1654, w: 240, h: 420, ox: 120, oy: 300 },
] as const;

/** Cases de tourisme.png : l'office du tourisme à chaque niveau (tools/art/tourisme.py). */
const TOURISM_CELLS = [
  { y: 0, w: 240, h: 270, ox: 120, oy: 150 },
  { y: 270, w: 240, h: 270, ox: 120, oy: 150 },
  { y: 540, w: 240, h: 270, ox: 120, oy: 150 },
  { y: 810, w: 240, h: 280, ox: 120, oy: 160 },
  { y: 1090, w: 240, h: 360, ox: 120, oy: 240 },
] as const;

/** Images des monuments, par genre. */
export type LandmarkTextures = Texture[];

/** Images de l'office du tourisme, par niveau (1 à 5). */
export async function loadTourismTextures(): Promise<Texture[]> {
  const atlas = await Assets.load<Texture>(tourismeUrl);
  const source = atlas.source;
  pixelSharp(source);
  return TOURISM_CELLS.map((c) => new Texture({ source, frame: new Rectangle(0, c.y, c.w, c.h) }));
}

export async function loadLandmarkTextures(): Promise<LandmarkTextures> {
  const atlas = await Assets.load<Texture>(monumentsUrl);
  const source = atlas.source;
  pixelSharp(source);
  return LANDMARK_CELLS.map((c) => new Texture({ source, frame: new Rectangle(0, c.y, c.w, c.h) }));
}

/**
 * Hôtel de ville agrandi (niveaux 2 à 5), planche tools/art/mairie_niveaux.py : une ligne par
 * niveau, toutes de la même taille.
 */
const HALL_CELL = { w: 352, h: 476, ox: 176, oy: 300 } as const;

/** Hôtel de ville des niveaux 2 à 5 (indice 0 = niveau 2). */
export async function loadHallTextures(): Promise<Texture[]> {
  const atlas = await Assets.load<Texture>(hallLevelsUrl);
  const source = atlas.source;
  pixelSharp(source);
  return [0, 1, 2, 3].map(
    (k) =>
      new Texture({
        source,
        frame: new Rectangle(0, k * HALL_CELL.h, HALL_CELL.w, HALL_CELL.h),
      }),
  );
}

/** Hauteur approximative du toit selon le niveau, pour poser les flammes dessus (pixels). */
const ROOF_PX = [0, 26, 56, 104];

/** Bâtiments de service à dessiner avec les bâtiments des zones. */
export interface CivicLayer {
  structures: Uint8Array;
  modules: Uint8Array;
  textures: CivicTextures;
  /** Décharge, parcs, ruines, flammes et sacs (planche vie.png). */
  life?: LifeTextures;
  /** Centrale et pompe à eau (planche reseaux.png). */
  utility?: UtilityTextures;
  /** Rotor de l'éolienne en train de tourner (planche reseaux.png, deuxième rangée). */
  windRotor?: Texture[];
  /** Grands projets (planche grands-projets.png). */
  grand?: GrandTextures;
  /** Monuments débloqués par les paliers (planche monuments.png). */
  landmarks?: LandmarkTextures;
  /** Office du tourisme, un dessin par niveau (planche tourisme.png). */
  tourism?: Texture[];
  /** Hôtel de ville agrandi, niveaux 2 à 5 (planche mairie-niveaux.png). */
  hallLevels?: Texture[];
  /** Terrain, pour tourner le quai du port vers l'eau. */
  terrain?: Uint8Array;
  /** Port fluvial, quai au nord, à l'est, au sud, à l'ouest (planche fret.png). */
  port?: Texture[];
  /** Gare de fret (planche fret.png). */
  railYard?: Texture;
}

/** Une étape de chantier : construction d'un bâtiment, ou sa déconstruction (`reverse`). */
interface Step {
  texture: Texture;
  /** Hauteur de coupe (px) qui découvre tout le bâtiment. */
  height: number;
  /** Hauteur des murs (px), pour l'échafaudage et la grue. */
  wall: number;
  large: boolean;
  crane: boolean;
  reverse: boolean;
  seconds: number;
}

interface Site {
  steps: Step[];
  /** Temps écoulé dans l'étape en cours (s). */
  t: number;
  /** État dessiné, pour ne reconstruire le conteneur qu'aux changements visibles. */
  key: string;
  view?: Container | undefined;
  crane?: Sprite | undefined;
}

/** Petit hachage stable pour varier les bâtiments d'une tuile à l'autre. */
function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Calque des bâtiments des zones : un sprite pixel art par tuile construite, posé sur le relief
 * au pixel entier près, trié de l'arrière vers l'avant. Seuls les blocs modifiés sont reconstruits.
 */
/** Étiquettes des sprites que la nuit traite à part : fenêtres allumées, flammes. */
const LIGHT = 'lumiere';
const GLOW = 'flamme';
const PROP = 'mobilier';

/** Taille maximale de la réserve de sprites (au-delà, ils sont détruits). */
const POOL_MAX = 4096;

export class BuildingRenderer {
  readonly container = new Container();
  private readonly chunks: Container[] = [];
  /** Blocs à reconstruire dès qu'ils sont visibles (voir cull). */
  private readonly dirty = new Set<number>();
  /** Sprites de bloc libérés, réutilisés par la prochaine reconstruction. */
  private readonly pool: Sprite[] = [];
  private readonly perSide: number;
  /** Ruines (jours restants) par tuile. */
  readonly ruins: Uint8Array;
  /** Ordures entassées par tuile (des sacs se voient à partir de GARBAGE_VISIBLE). */
  private garbage: Uint8Array;
  /** Tuiles en feu. */
  private fires = new Set<number>();
  /** Sprites des flammes, animés par `animate`. */
  private readonly flames = new Map<number, Sprite[]>();
  /** Colonnes des éoliennes affichées (tuile → sprites et colonne), animées par `animate`. */
  private readonly rotors = new Map<number, { sprite: Sprite; col: number }[]>();
  /** Vent du moment (0 à 1) : règle la vitesse des pales. */
  wind = 0.4;
  /** Angle du rotor, en images (fractionnaire), et dernier temps vu par `animate`. */
  private rotorPhase = 0;
  private lastAnimate = -1;
  /** Chantiers en cours, par tuile. */
  private readonly sites = new Map<number, Site>();
  /** Têtes de grue, au-dessus de tous les bâtiments. */
  private readonly cranes = new Container();
  /** Fenêtres allumées la nuit (planches « lumières »), si fournies. */
  lights: NightLights | undefined;
  /** Teinte de la lumière ambiante (blanc le jour). */
  private nightTint = 0xffffff;
  /** Opacité des fenêtres allumées (0 le jour). */
  private lightAlpha = 0;
  /** Teinte appliquée à chaque bloc (pour ne reteindre que les blocs en retard). */
  private readonly chunkTint: number[] = [];
  private readonly chunkLight: number[] = [];
  /** Mobilier urbain (lampadaires, bancs…), montré seulement de près. */
  props: StreetProps | undefined;
  /** Palier de détail du moment (voir lod.ts). */
  private lod: Lod = Lod.Normal;
  /** Détails avec lesquels chaque bloc a été construit (voir detailKey). */
  private readonly chunkDetail: number[] = [];
  /** Feux tricolores de chaque bloc, animés par `animate`. */
  private readonly signals = new Map<number, { sprite: Sprite; group: 0 | 1 }[]>();

  constructor(
    readonly buildings: Uint8Array,
    private readonly zones: Uint8Array,
    private readonly size: number,
    private readonly textures: BuildingTextures,
    private readonly heights: Heightmap,
    private readonly civic?: CivicLayer,
    private readonly construction?: { textures: ConstructionTextures; heights: BuildingHeights },
  ) {
    this.perSide = Math.ceil(size / CHUNK_SIZE);
    this.ruins = new Uint8Array(size * size);
    this.garbage = new Uint8Array(size * size);
    const order: number[] = [];
    for (let i = 0; i < this.perSide * this.perSide; i++) {
      order.push(i);
      this.chunks.push(new Container({ isRenderGroup: true }));
    }
    // Blocs empilés dans l'ordre isométrique : un bloc avant passe devant un bloc arrière.
    const diag = (i: number) => (i % this.perSide) + Math.floor(i / this.perSide);
    order.sort((a, b) => diag(a) - diag(b));
    for (const i of order) {
      const c = this.chunks[i];
      if (c) this.container.addChild(c);
      this.dirty.add(i);
    }
    this.container.addChild(this.cranes);
  }

  private chunkOf(i: number): number {
    const x = i % this.size;
    const y = Math.floor(i / this.size);
    return Math.floor(y / CHUNK_SIZE) * this.perSide + Math.floor(x / CHUNK_SIZE);
  }

  /** Ruines apparues ou déblayées : [index, jours…]. */
  applyRuinChanges(changes: readonly number[]): void {
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      this.ruins[i] = changes[k + 1] ?? 0;
      this.dirty.add(this.chunkOf(i));
    }
  }

  /** Nouvelles grilles de ruines et d'ordures (sacs visibles). */
  setLife(ruins: Uint8Array, garbage: Uint8Array): void {
    for (let i = 0; i < ruins.length; i++) {
      const was = (this.garbage[i] ?? 0) >= GARBAGE_VISIBLE;
      const now = (garbage[i] ?? 0) >= GARBAGE_VISIBLE;
      if (was !== now || (this.ruins[i] ?? 0) > 0 !== (ruins[i] ?? 0) > 0)
        this.dirty.add(this.chunkOf(i));
    }
    this.ruins.set(ruins);
    this.garbage = garbage;
  }

  /** Tuiles en feu : seuls les blocs dont l'incendie change sont reconstruits. */
  setFires(tiles: readonly number[]): void {
    const next = new Set(tiles);
    for (const i of next) if (!this.fires.has(i)) this.dirty.add(this.chunkOf(i));
    for (const i of this.fires) if (!next.has(i)) this.dirty.add(this.chunkOf(i));
    this.fires = next;
  }

  /**
   * Change le palier de détail. Seuls les blocs construits avec d'autres détails sont
   * marqués, et ils ne sont reconstruits qu'en entrant à l'écran (voir cull).
   */
  setLod(lod: Lod): void {
    if (lod === this.lod) return;
    this.lod = lod;
    const key = this.detailKey();
    for (let i = 0; i < this.chunks.length; i++) {
      if ((this.chunkDetail[i] ?? -1) !== key) this.dirty.add(i);
    }
  }

  /** Ce qui change le contenu d'un bloc selon le zoom : mobilier (0, 1, 2) et sacs d'ordures. */
  private detailKey(): number {
    const furniture = !this.props
      ? 0
      : this.lod >= SHOW_FROM.fineFurniture
        ? 2
        : this.lod >= SHOW_FROM.streetFurniture
          ? 1
          : 0;
    return furniture * 2 + (this.lod >= SHOW_FROM.litter ? 1 : 0);
  }

  /** Cases dont le voisinage a changé (routes) : le mobilier de leurs trottoirs est à refaire. */
  markAround(changes: readonly number[]): void {
    if (!this.props) return;
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < this.size && ny < this.size)
          this.dirty.add(this.chunkOf(tileIndex(nx, ny, this.size)));
      }
    }
  }

  /** Fait danser les flammes, passer les feux et tourner les éoliennes (temps en secondes). */
  animate(time: number): void {
    const dt = this.lastAnimate < 0 ? 0 : Math.min(0.25, Math.max(0, time - this.lastAnimate));
    this.lastAnimate = time;
    this.turnRotors(dt);
    if (this.signals.size) {
      const heads = this.props?.textures.signal;
      const now = [signalState(0, time), signalState(1, time)];
      for (const list of this.signals.values()) {
        for (const { sprite, group } of list) {
          const tex = heads?.[now[group] ?? 0];
          if (tex && sprite.texture !== tex) sprite.texture = tex;
        }
      }
    }
    const frames = this.civic?.life?.flames;
    if (!frames || this.flames.size === 0) return;
    for (const [i, sprites] of this.flames) {
      sprites.forEach((sp, k) => {
        const f = Math.floor(time * 8 + i * 0.37 + k) % frames.length;
        const tex = frames[f];
        if (tex && sp.texture !== tex) sp.texture = tex;
      });
    }
  }

  /** Avance les rotors : chaque éolienne a son décalage, pour qu'un parc ne tourne pas d'un bloc. */
  private turnRotors(dt: number): void {
    const frames = this.civic?.windRotor;
    if (!frames?.length || this.rotors.size === 0) return;
    this.rotorPhase += dt * rotorSpeed(this.wind) * 3 * frames.length;
    if (this.rotorPhase > 1e6) this.rotorPhase %= frames.length;
    for (const [i, list] of this.rotors) {
      const f = Math.floor(this.rotorPhase + (hash(i, 7) % frames.length)) % frames.length;
      const strips = this.civicStrips(frames[f] as Texture, 1);
      for (const { sprite, col } of list) {
        const tex = strips[col]?.texture;
        if (tex && sprite.texture !== tex) sprite.texture = tex;
      }
    }
  }

  /**
   * Bâtiments apparus, agrandis, réduits ou disparus : [index, niveau…]. Avec `animate`, un nouveau
   * bâtiment sort d'un chantier et un bâtiment qui change de niveau se déconstruit d'abord ; les
   * démolitions et ce que fait le joueur (bulldozer, annuler) restent immédiats.
   */
  applyChanges(changes: readonly number[], animate = false): void {
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      const before = this.buildings[i] ?? 0;
      const after = changes[k + 1] ?? 0;
      this.buildings[i] = after;
      this.dirty.add(this.chunkOf(i));
      // Les bancs et terrasses du trottoir d'en face dépendent du bâtiment.
      if (this.props && this.lod >= SHOW_FROM.streetFurniture) this.markAround([i, 0]);
      const running = this.sites.get(i);
      if (running) this.endSite(i, running);
      if (!animate || !after || !this.construction || this.sites.size >= MAX_SITES) continue;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      const steps: Step[] = [];
      // Un chantier interrompu ne se déconstruit pas : on repart du terrain.
      if (before && !running) {
        const old = this.stepFor(x, y, i, before, true);
        if (old) steps.push(old);
      }
      const next = this.stepFor(x, y, i, after, false);
      if (next) steps.push(next);
      if (steps.length) this.sites.set(i, { steps, t: 0, key: '' });
    }
  }

  private stepFor(x: number, y: number, i: number, level: number, reverse: boolean): Step | null {
    const zone = this.zones[i] ?? 0;
    const variants = this.textures[zone]?.[level - 1];
    if (!variants?.length) return null;
    const v = hash(x, y) % variants.length;
    const texture = variants[v];
    if (!texture) return null;
    const height = this.construction?.heights[zone]?.[level - 1]?.[v] ?? 40;
    const large = !(zone === Zone.Residential && level === 1);
    const wall = wallHeight(height, large);
    const crane = wall >= CRANE_FROM_PX && !this.craneNear(x, y);
    const seconds = reverse ? UNBUILD_SECONDS : BUILD_SECONDS;
    return { texture, height, wall, large, crane, reverse, seconds };
  }

  /** Une grue tourne-t-elle déjà tout près ? (une forêt de grues brouille la ville) */
  private craneNear(x: number, y: number): boolean {
    for (const [j, site] of this.sites) {
      if (!site.steps.some((s) => s.crane)) continue;
      const dx = Math.abs((j % this.size) - x);
      const dy = Math.abs(Math.floor(j / this.size) - y);
      if (dx < CRANE_SPACING && dy < CRANE_SPACING) return true;
    }
    return false;
  }

  /** Fait avancer les chantiers (dt en secondes, 0 en pause). */
  updateSites(dt: number): void {
    if (this.sites.size === 0) return;
    for (const [i, site] of this.sites) {
      site.t += dt;
      let step = site.steps[0];
      while (step && site.t >= step.seconds) {
        site.t -= step.seconds;
        site.steps.shift();
        step = site.steps[0];
      }
      if (!step) {
        this.endSite(i, site);
        this.dirty.add(this.chunkOf(i));
        continue;
      }
      const p = Math.min(1, site.t / step.seconds);
      this.drawSite(
        i,
        site,
        step,
        siteState(step.reverse ? 1 - p : p, step.height, step.wall, step.crane),
      );
    }
  }

  private endSite(i: number, site: Site): void {
    site.view?.destroy({ children: true });
    site.crane?.destroy({ children: true });
    this.sites.delete(i);
  }

  /** Redessine le chantier si son état visible a changé (étage, échafaudage, grue). */
  private drawSite(i: number, site: Site, step: Step, st: SiteState): void {
    const view = site.view;
    const kit = this.construction?.textures;
    if (!view || !kit) return;
    const key = `${step.texture.uid}:${st.cut}:${st.site ? 1 : 0}:${st.scaffold}:${st.crane ? 1 : 0}`;
    if (key === site.key) return;
    site.key = key;
    for (const child of view.removeChildren()) child.destroy();
    const sprite = (tex: Texture, dy = 0): Sprite => {
      const sp = new Sprite(tex);
      sp.anchor.set(ORIGIN_X / CELL_W, ORIGIN_Y / CELL_H);
      sp.y = dy;
      return sp;
    };
    const [back, front] = kit.scaffold[step.large ? 1 : 0] ?? [];
    const levels = Array.from({ length: st.scaffold }, (_, k) => -k * 10);
    // Grue : mât derrière le bâtiment, tête par-dessus tout.
    const mastTop = -(step.wall + 30);
    const segments = Math.ceil(-mastTop / 10);
    if (st.crane) {
      view.addChild(sprite(kit.mastBase));
      for (let k = 1; k < segments; k++) view.addChild(sprite(kit.mast, -k * 10));
    }
    if (st.site) view.addChild(sprite(kit.siteBack));
    if (back) for (const dy of levels) view.addChild(sprite(back, dy));
    if (st.cut === Infinity) view.addChild(sprite(step.texture));
    else if (st.cut > 0) {
      const vertices = new Float32Array(10);
      clipVertices(vertices, st.cut, ORIGIN_X, ORIGIN_Y);
      const mesh = new MeshSimple({
        texture: step.texture,
        vertices,
        uvs: clipUvs(vertices, ORIGIN_X, ORIGIN_Y),
        indices: CLIP_INDICES,
      });
      mesh.autoUpdate = false;
      // Mesh.destroy() ne libère pas la géométrie (tampons GPU) : on s'en charge.
      const geometry = mesh.geometry;
      mesh.once('destroyed', () => geometry.destroy());
      view.addChild(mesh);
    }
    if (front) for (const dy of levels) view.addChild(sprite(front, dy));
    if (st.site) view.addChild(sprite(kit.siteFront));
    // Tête de grue
    if (st.crane && !site.crane) {
      const top = kit.craneTops[hash(i, 7) % kit.craneTops.length];
      if (top) {
        const sp = new Sprite(top);
        sp.anchor.set(CRANE_ANCHOR.x, CRANE_ANCHOR.y);
        sp.position.set(view.x, view.y + 6 - segments * 10);
        site.crane = sp;
        this.cranes.addChild(sp);
      }
    } else if (!st.crane && site.crane) {
      site.crane.destroy();
      site.crane = undefined;
    }
  }

  /**
   * Bâtiments de service posés, démolis ou améliorés : [index, valeur…] pour chaque calque.
   * Un bâtiment est dessiné en tranches avec les tuiles de son bord avant : on marque à redessiner
   * les blocs de toute son emprise.
   */
  applyCivicChanges(structures: readonly number[], modules: readonly number[]): void {
    const civic = this.civic;
    if (!civic) return;
    if (structures.length) {
      this.landmarkAt.clear();
    }
    const mark = (i: number) => {
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      this.dirty.add(Math.floor(y / CHUNK_SIZE) * this.perSide + Math.floor(x / CHUNK_SIZE));
    };
    for (let k = 0; k < structures.length; k += 2) {
      const i = structures[k] ?? 0;
      civic.structures[i] = structures[k + 1] ?? 0;
      mark(i);
    }
    for (let k = 0; k < modules.length; k += 2) {
      const i = modules[k] ?? 0;
      civic.modules[i] = modules[k + 1] ?? 0;
      const type = structureType(civic.structures[i] ?? 0);
      const n = isCivic(type) ? STRUCTURES[type].size : 1;
      for (let d = 0; d < n; d++) {
        mark(i + (n - 1) * this.size + d);
        mark(i + d * this.size + n - 1);
      }
    }
  }

  /**
   * Tranches du bâtiment de service à dessiner avec la tuile (x, y), si elle est sur son bord avant.
   *
   * Un bâtiment de n × n tuiles ne peut pas être trié comme un seul sprite : posé avec sa tuile avant,
   * il recouvrirait les bâtiments placés devant ses côtés gauche et droit (son dallage passait
   * par-dessus leurs pieds). On le découpe donc en 2n colonnes d'une demi-tuile de large, chacune
   * dessinée avec la tuile la plus en avant de l'emprise dans cette colonne.
   */
  private civicSprites(x: number, y: number, i: number): Sprite[] {
    const civic = this.civic;
    if (!civic) return [];
    const v = civic.structures[i] ?? 0;
    const type = structureType(v);
    if (type === Structure.Dam) return this.damSprites(x, y, v);
    const park = civic.life?.parks[type] ?? civic.utility?.[type];
    if (!isCivic(type) && !park) return [];
    const n = STRUCTURES[type as CivicStructure].size;
    const o = structureOrigin(v, x, y);
    const dx = x - o.x;
    const dy = y - o.y;
    // Colonnes de la tuile : bord avant gauche (y = dernière rangée) puis bord avant droit.
    const cols: number[] = [];
    if (dy === n - 1) cols.push(dx);
    if (dx === n - 1) cols.push(2 * n - 1 - dy);
    if (cols.length === 0) return [];
    const mods = (civic.modules[tileIndex(o.x, o.y, this.size)] ?? 0) & 3;
    const tex =
      park ??
      (type === Structure.Landfill
        ? civic.life?.landfill[mods]
        : civic.textures[type - FIRST_CIVIC]?.[mods]);
    if (!tex) return [];
    const z = Math.max(0, this.heights.heightAt((o.x + n / 2) * TILE_M, (o.y + n / 2) * TILE_M));
    const p = tileToWorld(o.x, o.y, z);
    const px = Math.round(p.x);
    const py = Math.round(p.y);
    const strips = this.civicStrips(tex, n);
    const rotor: { sprite: Sprite; col: number }[] | undefined =
      type === Structure.WindTurbine && civic.windRotor ? [] : undefined;
    const sprites = cols.map((c) => {
      const strip = strips[c] as { texture: Texture; left: number };
      const sprite = this.take(strip.texture, 0, 0);
      sprite.position.set(px + strip.left - CIVIC_OX, py - CIVIC_OY);
      rotor?.push({ sprite, col: c });
      return sprite;
    });
    if (rotor) this.rotors.set(i, [...(this.rotors.get(i) ?? []), ...rotor]);
    return sprites;
  }

  /** Barrage : planche des grands projets, mur tourné en travers de la rivière. */
  private damSprites(x: number, y: number, v: number): Sprite[] {
    const civic = this.civic;
    const cell = GRAND_CELLS[DAM_ROW];
    if (!civic?.grand || !cell) return [];
    const n = STRUCTURES[Structure.Dam].size;
    const o = structureOrigin(v, x, y);
    const dx = x - o.x;
    const dy = y - o.y;
    const cols: number[] = [];
    if (dy === n - 1) cols.push(dx);
    if (dx === n - 1) cols.push(2 * n - 1 - dy);
    if (cols.length === 0) return [];
    // Terre sur les bords x = 0 et x = n - 1 : la rivière coule selon y, le mur suit x.
    const t = civic.terrain;
    let landX = 0;
    let landY = 0;
    for (let k = 0; k < n; k++) {
      const land = (tx: number, ty: number) =>
        t && t[tileIndex(tx, ty, this.size)] !== Terrain.Water ? 1 : 0;
      landX += land(o.x, o.y + k) + land(o.x + n - 1, o.y + k);
      landY += land(o.x + k, o.y) + land(o.x + k, o.y + n - 1);
    }
    const tex = civic.grand[DAM_ROW]?.[landX >= landY ? 0 : 1];
    if (!tex) return [];
    const z = Math.max(0, this.heights.heightAt((o.x + n / 2) * TILE_M, (o.y + n / 2) * TILE_M));
    const p = tileToWorld(o.x, o.y, z);
    const strips = this.rectStrips(tex, n, n, cell.ox);
    return cols.map((c) => {
      const strip = strips[c] as { texture: Texture; left: number };
      const sprite = this.take(strip.texture, 0, 0);
      sprite.position.set(Math.round(p.x) + strip.left - cell.ox, Math.round(p.y) - cell.oy);
      return sprite;
    });
  }

  /** Niveau de l'office du tourisme (son dessin grandit avec). */
  private tourismLevel = 1;

  setTourismLevel(level: number): void {
    const l = Math.min(5, Math.max(1, level));
    if (l === this.tourismLevel) return;
    this.tourismLevel = l;
    const civic = this.civic;
    const o = civic && landmarkOrigin(civic.structures, TOURISM_OFFICE, this.size);
    const info = LANDMARKS[TOURISM_OFFICE];
    if (!o || !info) return;
    for (let dy = 0; dy < info.h; dy++)
      for (let dx = 0; dx < info.w; dx++)
        this.dirty.add(this.chunkOf(tileIndex(o.x + dx, o.y + dy, this.size)));
  }

  /** Niveau de l'hôtel de ville (1 à 5), qui choisit son dessin. */
  private hallLevel = 1;

  setHallLevel(level: number): void {
    if (level === this.hallLevel) return;
    this.hallLevel = level;
    const civic = this.civic;
    const o = civic && landmarkOrigin(civic.structures, 0, this.size);
    const info = LANDMARKS[0];
    if (!o || !info) return;
    for (let dy = 0; dy < info.h; dy++)
      for (let dx = 0; dx < info.w; dx++)
        this.dirty.add(this.chunkOf(tileIndex(o.x + dx, o.y + dy, this.size)));
  }

  /** Coin de chaque monument posé (recalculé quand la carte change). */
  private readonly landmarkAt = new Map<number, { x: number; y: number } | null>();

  /** Tranches du monument à dessiner avec la tuile (x, y), si elle est sur son bord avant. */
  private landmarkSprites(x: number, y: number, i: number): Sprite[] {
    const civic = this.civic;
    if (!civic?.landmarks) return [];
    const kind = landmarkKindOf(civic.structures[i] ?? 0);
    const info = LANDMARKS[kind];
    const office = kind === TOURISM_OFFICE;
    const port = kind === RIVER_PORT;
    const rail = kind === RAIL_STATION;
    const cell = office
      ? TOURISM_CELLS[this.tourismLevel - 1]
      : port
        ? PORT_CELL
        : rail
          ? RAIL_CELL
          : LANDMARK_CELLS[kind];
    if (kind < 0 || !info || !cell) return [];
    const { w, h } = info;
    let at = this.landmarkAt.get(kind);
    if (at === undefined) {
      at = landmarkOrigin(civic.structures, kind, this.size);
      this.landmarkAt.set(kind, at);
    }
    if (!at) return [];
    const dx = x - at.x;
    const dy = y - at.y;
    const cols: number[] = [];
    if (dy === h - 1) cols.push(dx);
    if (dx === w - 1) cols.push(w + h - 1 - dy);
    if (cols.length === 0) return [];
    const bigger =
      kind === 0 && this.hallLevel > 1 ? civic.hallLevels?.[this.hallLevel - 2] : undefined;
    const portTex =
      port && civic.terrain
        ? civic.port?.[Math.max(0, quaySide(civic.terrain, at, this.size))]
        : undefined;
    const tex =
      bigger ??
      (office
        ? civic.tourism?.[this.tourismLevel - 1]
        : port
          ? portTex
          : rail
            ? civic.railYard
            : civic.landmarks[kind]);
    const { ox, oy } = bigger ? HALL_CELL : cell;
    if (!tex) return [];
    const z = Math.max(0, this.heights.heightAt((at.x + w / 2) * TILE_M, (at.y + h / 2) * TILE_M));
    const p = tileToWorld(at.x, at.y, z);
    const strips = this.rectStrips(tex, w, h, ox);
    return cols.map((c) => {
      const strip = strips[c] as { texture: Texture; left: number };
      const sprite = this.take(strip.texture, 0, 0);
      sprite.position.set(Math.round(p.x) + strip.left - ox, Math.round(p.y) - oy);
      return sprite;
    });
  }

  /** Comme civicStrips, pour une emprise de w × h tuiles (coin nord à `ox` dans la case). */
  private rectStrips(
    tex: Texture,
    w: number,
    h: number,
    ox: number,
  ): { texture: Texture; left: number }[] {
    const cached = this.stripCache.get(tex);
    if (cached) return cached;
    const f = tex.frame;
    const half = TILE_W / 2;
    const strips: { texture: Texture; left: number }[] = [];
    for (let c = 0; c < w + h; c++) {
      const left = c === 0 ? 0 : ox + (c - h) * half;
      const right = c === w + h - 1 ? f.width : ox + (c + 1 - h) * half;
      const frame = new Rectangle(f.x + left, f.y, right - left, f.height);
      strips.push({ texture: new Texture({ source: tex.source, frame }), left });
    }
    this.stripCache.set(tex, strips);
    return strips;
  }

  /** Découpes en colonnes des textures des bâtiments de service, gardées d'un bloc à l'autre. */
  private readonly stripCache = new Map<Texture, { texture: Texture; left: number }[]>();

  /**
   * Coupe la case d'un bâtiment de n × n tuiles en 2n colonnes d'une demi-tuile (les deux du bord
   * prennent aussi les marges de la case). `left` : bord gauche de la colonne dans la case (px).
   */
  private civicStrips(tex: Texture, n: number): { texture: Texture; left: number }[] {
    const cached = this.stripCache.get(tex);
    if (cached) return cached;
    const f = tex.frame;
    const half = TILE_W / 2;
    const strips: { texture: Texture; left: number }[] = [];
    for (let c = 0; c < 2 * n; c++) {
      const left = c === 0 ? 0 : CIVIC_OX + (c - n) * half;
      const right = c === 2 * n - 1 ? f.width : CIVIC_OX + (c + 1 - n) * half;
      const frame = new Rectangle(f.x + left, f.y, right - left, f.height);
      strips.push({ texture: new Texture({ source: tex.source, frame }), left });
    }
    this.stripCache.set(tex, strips);
    return strips;
  }

  /** Texture du bâtiment de la tuile, ou rien si elle est vide. */
  private textureAt(x: number, y: number, i: number): Texture | undefined {
    const level = this.buildings[i] ?? 0;
    if (!level) return undefined;
    const variants = this.textures[this.zones[i] ?? 0]?.[level - 1];
    return variants?.[hash(x, y) % variants.length];
  }

  /** Sprite posé sur la tuile avec l'origine des cases de la planche vie.png. */
  private lifeSprite(tex: Texture, x: number, y: number): Sprite {
    const z = Math.max(0, this.heights.heightAt((x + 0.5) * TILE_M, (y + 0.5) * TILE_M));
    const p = tileToWorld(x, y, z);
    const sprite = this.take(tex, CIVIC_OX / CIVIC_W, CIVIC_OY / CIVIC_H);
    sprite.position.set(Math.round(p.x), Math.round(p.y));
    return sprite;
  }

  /** Flammes sur le toit du bâtiment en feu (deux foyers décalés). */
  private flameSprites(x: number, y: number, i: number): Sprite[] {
    const frames = this.civic?.life?.flames;
    if (!frames?.[0]) return [];
    const level = this.buildings[i] ?? 0;
    const z = Math.max(0, this.heights.heightAt((x + 0.5) * TILE_M, (y + 0.5) * TILE_M));
    const p = tileToWorld(x + 0.5, y + 0.5, z);
    const roof = ROOF_PX[level] ?? 0;
    return [
      [-14, 0],
      [16, 6],
    ].map(([dx = 0, dy = 0], k) => {
      const sp = this.take(frames[k % frames.length] ?? Texture.EMPTY, 0.5, 1);
      // Les flammes éclairent : la nuit ne les assombrit pas.
      sp.label = GLOW;
      sp.position.set(Math.round(p.x + dx), Math.round(p.y + dy - roof));
      return sp;
    });
  }

  /**
   * Sprite pris dans la réserve (ou créé) : reconstruire un bloc ne recrée pas des
   * centaines d'objets, ce qui évite les pauses du ramasse-miettes.
   */
  private take(texture: Texture, anchorX: number, anchorY: number): Sprite {
    const sprite = this.pool.pop() ?? new Sprite();
    sprite.texture = texture;
    sprite.anchor.set(anchorX, anchorY);
    sprite.label = '';
    sprite.alpha = 1;
    sprite.tint = 0xffffff;
    return sprite;
  }

  /** Mobilier urbain d'une case de rue, posé sur le relief. */
  private addProps(
    chunk: Container,
    index: number,
    props: StreetProps,
    x: number,
    y: number,
  ): void {
    const list = props.at(x, y, this.lod);
    if (!list.length) return;
    const lit = props.textures.lampLit;
    for (const prop of list) {
      const w = prop.texture.frame.width;
      const sprite = this.take(prop.texture, Math.floor(w / 2) / w, 1);
      sprite.label = PROP;
      const z = Math.max(0, this.heights.heightAt(prop.mx, prop.my));
      const p = metresToWorld(prop.mx, prop.my, z);
      sprite.position.set(Math.round(p.x), Math.round(p.y));
      chunk.addChild(sprite);
      if (prop.lamp && this.lightAlpha > 0) {
        const glass = this.take(lit, sprite.anchor.x, 1);
        glass.label = LIGHT;
        glass.position.copyFrom(sprite.position);
        chunk.addChild(glass);
      }
      if (prop.signal !== undefined) {
        let signals = this.signals.get(index);
        if (!signals) this.signals.set(index, (signals = []));
        signals.push({ sprite, group: prop.signal });
      }
    }
  }

  /** Fenêtres allumées par-dessus le sprite (la nuit seulement). */
  private addLight(chunk: Container, base: Sprite): void {
    if (this.lightAlpha <= 0 || !this.lights) return;
    const lit = this.lights.of(base.texture);
    if (!lit) return;
    const sp = this.take(lit, base.anchor.x, base.anchor.y);
    sp.label = LIGHT;
    sp.position.copyFrom(base.position);
    chunk.addChild(sp);
  }

  /**
   * Lumière du moment : teinte des bâtiments et opacité des fenêtres allumées. Les blocs
   * visibles sont reteints au prochain cull ; allumer ou éteindre la ville les reconstruit.
   */
  setNight(tint: number, lights: number): void {
    if (lights > 0 !== this.lightAlpha > 0) {
      for (let i = 0; i < this.chunks.length; i++) this.dirty.add(i);
    }
    this.nightTint = tint;
    this.lightAlpha = lights;
    this.cranes.tint = tint;
  }

  /** Applique la teinte et l'opacité des lumières du moment aux sprites d'un bloc. */
  private retint(index: number): void {
    const chunk = this.chunks[index];
    if (!chunk) return;
    this.chunkTint[index] = this.nightTint;
    this.chunkLight[index] = this.lightAlpha;
    for (const child of chunk.children) {
      if (child.label === LIGHT) child.alpha = this.lightAlpha;
      else if (child.label !== GLOW) child.tint = this.nightTint;
    }
  }

  private rebuild(index: number): void {
    const chunk = this.chunks[index];
    if (!chunk) return;
    // Les sprites simples retournent à la réserve ; le reste (chantiers) est détruit.
    for (const child of chunk.removeChildren()) {
      if (child.constructor === Sprite && this.pool.length < POOL_MAX)
        this.pool.push(child as Sprite);
      else child.destroy({ children: true });
    }
    this.chunkDetail[index] = this.detailKey();
    this.signals.delete(index);
    const props = this.props;
    const litter = this.lod >= SHOW_FROM.litter;
    // Les flammes du bloc sont recréées plus bas.
    for (const i of [...this.flames.keys()]) if (this.chunkOf(i) === index) this.flames.delete(i);
    for (const i of [...this.rotors.keys()]) if (this.chunkOf(i) === index) this.rotors.delete(i);
    const life = this.civic?.life;
    const cx = index % this.perSide;
    const cy = Math.floor(index / this.perSide);
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    const x1 = Math.min(this.size, x0 + CHUNK_SIZE);
    const y1 = Math.min(this.size, y0 + CHUNK_SIZE);
    // Parcours par diagonales (x + y croissant) : l'arrière d'abord.
    for (let s = x0 + y0; s <= x1 + y1 - 2; s++) {
      for (let x = Math.max(x0, s - y1 + 1); x <= Math.min(x1 - 1, s - y0); x++) {
        const y = s - x;
        const i = tileIndex(x, y, this.size);
        if (props) this.addProps(chunk, index, props, x, y);
        for (const strip of this.civicSprites(x, y, i)) {
          chunk.addChild(strip);
          this.addLight(chunk, strip);
        }
        for (const strip of this.landmarkSprites(x, y, i)) {
          chunk.addChild(strip);
          this.addLight(chunk, strip);
        }
        const site = this.sites.get(i);
        if (site) {
          // Chantier : dessiné par updateSites dans son propre conteneur, à la place du bâtiment.
          const z = Math.max(0, this.heights.heightAt((x + 0.5) * TILE_M, (y + 0.5) * TILE_M));
          const p = tileToWorld(x, y, z);
          const view = new Container();
          view.position.set(Math.round(p.x), Math.round(p.y));
          site.view = view;
          site.key = '';
          chunk.addChild(view);
          continue;
        }
        const tex = this.textureAt(x, y, i);
        if (!tex) {
          // Terrain vide : ruines d'un bâtiment brûlé.
          if (life && this.ruins[i] && this.zones[i])
            chunk.addChild(this.lifeSprite(life.ruins, x, y));
          if (litter && life && (this.garbage[i] ?? 0) >= GARBAGE_VISIBLE && this.zones[i]) {
            chunk.addChild(this.lifeSprite(life.bags, x, y));
          }
          continue;
        }
        // Le lot est posé à plat à l'altitude du centre de la tuile.
        const z = Math.max(0, this.heights.heightAt((x + 0.5) * TILE_M, (y + 0.5) * TILE_M));
        const p = tileToWorld(x, y, z);
        const sprite = this.take(tex, ORIGIN_X / CELL_W, ORIGIN_Y / CELL_H);
        sprite.position.set(Math.round(p.x), Math.round(p.y));
        chunk.addChild(sprite);
        this.addLight(chunk, sprite);
        if (litter && life && (this.garbage[i] ?? 0) >= GARBAGE_VISIBLE) {
          chunk.addChild(this.lifeSprite(life.bags, x, y));
        }
        if (this.fires.has(i)) {
          const flames = this.flameSprites(x, y, i);
          for (const f of flames) chunk.addChild(f);
          this.flames.set(i, flames);
        }
      }
    }
  }

  /**
   * Affiche les blocs visibles et reconstruit ceux qui ont changé depuis l'image
   * précédente. Les blocs hors de l'écran attendent d'y revenir.
   */
  cull(view: Rect, isVisible: (index: number, view: Rect) => boolean): void {
    this.chunks.forEach((c, i) => {
      const v = isVisible(i, view);
      if (v && this.dirty.has(i)) {
        this.dirty.delete(i);
        this.rebuild(i);
        this.retint(i);
      } else if (
        v &&
        (this.chunkTint[i] !== this.nightTint || this.chunkLight[i] !== this.lightAlpha)
      ) {
        this.retint(i);
      }
      c.visible = v;
    });
  }
}
