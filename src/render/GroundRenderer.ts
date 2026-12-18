import {
  BufferImageSource,
  Container,
  Geometry,
  Mesh,
  Rectangle,
  Shader,
  type UniformGroup,
} from 'pixi.js';
import { roadMask } from '../shared/roads';
import type { Tile } from '../shared/roads';
import { inBounds, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import { groundFragment, groundVertex } from './groundShader';
import { type Heightmap, SUB, MESH_M } from './heightmap';
import { PX_PER_M, TILE_M, pickGround } from './iso';
import { RoadCurves } from './roadCurves';

/** Côté d'un bloc de carte, en tuiles. */
export const CHUNK_SIZE = 32;
/** Profondeur des bords de carte en coupe (m). */
const BASE_Z = -10;
/** En dessous de ce palier de zoom, on affiche le maillage allégé (une maille sur deux). */
const COARSE_BELOW = 1;

/** Couleur de chaque type de zone : vert habitat, bleu commerce, jaune industrie. */
export const ZONE_COLORS: Record<number, number> = {
  [Zone.Residential]: 0x3fbf5f,
  [Zone.Commercial]: 0x3d8bfd,
  [Zone.Industrial]: 0xf0b429,
};

/** Couleurs d'aperçu reconnues par le shader (indice = code envoyé). */
const PREVIEW_CODES: Record<number, number> = {
  0xffffff: 1,
  0x46c46a: 2,
  0xf5a524: 3,
  0xe5484d: 4,
  0x3fbf5f: 5,
  0x3d8bfd: 6,
  0xf0b429: 7,
};

interface Chunk {
  container: Container;
  fine: Mesh<Geometry, Shader>;
  coarse: Mesh<Geometry, Shader>;
  bounds: Rectangle;
}

interface GroundUniforms {
  uLevel: number;
  uGrid: number;
  uTime: number;
  uMapTiles: number;
  uTraffic: number;
  uAmbient: Float32Array;
  uLights: number;
  uSnow: number;
  uGrassTint: Float32Array;
}

/** Lumière et saison peintes par le shader du sol. */
export interface GroundAtmosphere {
  /** Lumière ambiante (r, g, b entre 0 et 1). */
  ambient: readonly [number, number, number];
  /** Réverbères (0 à 1). */
  lights: number;
  /** Neige au sol (0 à 1). */
  snow: number;
  /** Teinte de l'herbe (r, g, b). */
  grass: readonly [number, number, number];
}

/** Calque de données qu'un outil peut modifier : grille + application des changements. */
export interface DataLayer {
  applyChanges(changes: readonly number[]): void;
}

/**
 * Sol de la carte : relief en mailles de 4 m dessiné par un shader au pixel près.
 * Le terrain, les routes, les zones, les forêts lointaines, le quadrillage et l'aperçu
 * des outils sont tous peints par ce même shader à partir de deux petites textures de
 * données (un texel par tuile) : modifier une route ne coûte qu'un envoi de 64 Ko.
 */
export class GroundRenderer {
  readonly container = new Container();
  private readonly chunks: Chunk[] = [];
  private readonly tileData: Uint8Array;
  private readonly tileSource: BufferImageSource;
  private readonly previewData: Uint8Array;
  private readonly previewSource: BufferImageSource;
  private readonly curveData: Uint8Array;
  private readonly curveSource: BufferImageSource;
  /** Par case : une courbe de route passe-t-elle dans le carré 3 × 3 autour ? */
  private readonly nearCurve: Uint8Array;
  /** Axes lissés des routes (routes courbes), partagés avec les véhicules. */
  readonly curves: RoadCurves;
  private readonly uniforms: GroundUniforms;
  private previewTiles: readonly Tile[] = [];
  private previewColor = -1;
  private waterStep = -1;
  /** Vrai si l'image du sol a changé depuis le dernier takeChanged() (hors caméra). */
  private changed = true;

  readonly roadLayer: DataLayer & { roads: Uint8Array };
  readonly zoneLayer: DataLayer & { zones: Uint8Array };

  constructor(
    private readonly terrain: Uint8Array,
    readonly roads: Uint8Array,
    readonly zones: Uint8Array,
    private readonly trees: Uint8Array,
    readonly heights: Heightmap,
    private readonly size: number,
  ) {
    this.tileData = new Uint8Array(size * size * 4);
    this.previewData = new Uint8Array(size * size * 4);
    this.curves = new RoadCurves(size);
    this.curveData = new Uint8Array(size * size * 8);
    this.nearCurve = new Uint8Array(size * size);
    this.computeCurves();
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) this.writeTile(x, y);
    }
    const sourceOptions = {
      width: size,
      height: size,
      format: 'rgba8unorm' as const,
      scaleMode: 'nearest' as const,
      autoGenerateMipmaps: false,
      // Ce sont des données, pas des couleurs : surtout pas de prémultiplication par l'alpha.
      alphaMode: 'no-premultiply-alpha' as const,
    };
    this.tileSource = new BufferImageSource({ resource: this.tileData, ...sourceOptions });
    this.previewSource = new BufferImageSource({ resource: this.previewData, ...sourceOptions });
    this.curveSource = new BufferImageSource({
      resource: this.curveData,
      ...sourceOptions,
      width: size * 2,
    });

    const shader = Shader.from({
      gl: { vertex: groundVertex, fragment: groundFragment, name: 'slop-ground' },
      resources: {
        groundUniforms: {
          uLevel: { value: 1, type: 'f32' },
          uGrid: { value: 0, type: 'f32' },
          uTime: { value: 0, type: 'f32' },
          uMapTiles: { value: size, type: 'f32' },
          uTraffic: { value: 0, type: 'f32' },
          uAmbient: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
          uLights: { value: 0, type: 'f32' },
          uSnow: { value: 0, type: 'f32' },
          uGrassTint: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
        },
        uTiles: this.tileSource,
        uPreview: this.previewSource,
        uCurves: this.curveSource,
      },
    });
    this.uniforms = (shader.resources.groundUniforms as UniformGroup<never>)
      .uniforms as unknown as GroundUniforms;

    const perSide = Math.ceil(size / CHUNK_SIZE);
    for (let cy = 0; cy < perSide; cy++) {
      for (let cx = 0; cx < perSide; cx++) this.chunks.push(this.buildChunk(cx, cy, shader));
    }

    this.roadLayer = {
      roads,
      applyChanges: (changes) => this.applyRoadChanges(changes),
    };
    this.zoneLayer = {
      zones,
      applyChanges: (changes) => this.applyChanges(this.zones, changes, false),
    };
  }

  /** Écrit les données d'une tuile dans la texture : terrain, route, zone, arbres. */
  private writeTile(x: number, y: number): void {
    const i = tileIndex(x, y, this.size);
    // Code de route : 16 × type de voie + connexions (bits Dir).
    const type = this.roads[i] ?? 0;
    const road = type ? 16 * type + roadMask(this.roads, x, y, this.size) : 0;
    // Arbres sur 7 bits ; le bit de poids fort signale une route courbe tout près.
    const trees = ((this.trees[i] ?? 0) & 127) | (this.nearCurve[i] ? 128 : 0);
    this.tileData.set([this.terrain[i] ?? 0, road, this.zones[i] ?? 0, trees], i * 4);
  }

  /**
   * Recalcule les routes courbes et leur texture : par case, deux texels
   * (P0, P1 puis P2, phase des pointillés, longueur), coordonnées en quarts de mètre
   * depuis le coin de la case, décalées de 24 m.
   */
  private computeCurves(): void {
    const n = this.size;
    const c = this.curves;
    c.rebuild(this.roads, this.terrain);
    this.curveData.fill(0);
    this.nearCurve.fill(0);
    const q = (m: number) => Math.max(0, Math.min(255, Math.round((m + 24) * 4)));
    for (let i = 0; i < n * n; i++) {
      if (!c.curved[i]) continue;
      const x0 = (i % n) * TILE_M;
      const y0 = Math.floor(i / n) * TILE_M;
      const p = c.points.subarray(i * 6, i * 6 + 6);
      this.curveData.set(
        [
          q((p[0] ?? 0) - x0),
          q((p[1] ?? 0) - y0),
          q((p[2] ?? 0) - x0),
          q((p[3] ?? 0) - y0),
          q((p[4] ?? 0) - x0),
          q((p[5] ?? 0) - y0),
          Math.round((c.phase[i] ?? 0) * 10),
          Math.max(1, Math.min(255, Math.round((c.length[i] ?? 0) * 8))),
        ],
        i * 8,
      );
      const x = i % n;
      const y = Math.floor(i / n);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (inBounds(x + dx, y + dy, n)) this.nearCurve[(y + dy) * n + x + dx] = 1;
        }
      }
    }
  }

  private applyChanges(target: Uint8Array, changes: readonly number[], neighbours: boolean): void {
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      target[i] = changes[k + 1] ?? 0;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      this.writeTile(x, y);
      if (neighbours) {
        // La forme des routes voisines change aussi.
        for (const [nx, ny] of [
          [x + 1, y],
          [x - 1, y],
          [x, y + 1],
          [x, y - 1],
        ] as const) {
          if (inBounds(nx, ny, this.size)) this.writeTile(nx, ny);
        }
      }
    }
    if (changes.length) {
      this.tileSource.update();
      this.changed = true;
    }
  }

  /** Appelé après chaque modification des routes (les ponts se redessinent). */
  onRoadsChanged: (() => void) | undefined;

  applyRoadChanges(changes: readonly number[]): void {
    this.applyChanges(this.roads, changes, true);
    if (!changes.length) return;
    this.refreshCurves();
    this.onRoadsChanged?.();
  }

  /** Après un changement des routes : courbes lissées et marques « courbe tout près ». */
  refreshCurves(): void {
    this.computeCurves();
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) this.writeTile(x, y);
    }
    this.curveSource.update();
    this.tileSource.update();
    this.changed = true;
  }

  /** Les arbres sont dessinés par TreeRenderer de près, et par le sol de loin. */
  applyTreeChanges(changes: readonly number[]): void {
    this.applyChanges(this.trees, changes, false);
  }

  /** Aperçu des outils : les tuiles visées, dans une des couleurs d'outil. */
  setPreview(tiles: readonly Tile[], color: number): void {
    // La souris bouge souvent sans changer de case : rien à renvoyer au GPU.
    if (color === this.previewColor && sameTiles(tiles, this.previewTiles)) return;
    this.previewColor = color;
    for (const { x, y } of this.previewTiles) {
      if (inBounds(x, y, this.size)) this.previewData[tileIndex(x, y, this.size) * 4] = 0;
    }
    const code = PREVIEW_CODES[color] ?? 1;
    for (const { x, y } of tiles) {
      if (inBounds(x, y, this.size)) this.previewData[tileIndex(x, y, this.size) * 4] = code;
    }
    if (tiles.length || this.previewTiles.length) {
      this.previewSource.update();
      this.changed = true;
    }
    this.previewTiles = tiles;
  }

  /** Niveaux de trafic par case (0 à 255), affichés par la vue trafic. */
  setTrafficLevels(levels: Uint8Array): void {
    for (let i = 0; i < levels.length; i++) this.previewData[i * 4 + 1] = levels[i] ?? 0;
    this.previewSource.update();
    // Les niveaux ne se voient que dans la vue trafic.
    if (this.trafficView) this.changed = true;
  }

  /** Profondeur de la crue par case (0 au sec), dans le canal B de la texture d'aperçu. */
  setFlood(depths: Uint8Array): void {
    let any = false;
    for (let i = 0; i < depths.length; i++) {
      const v = Math.min(4, depths[i] ?? 0) * 60;
      if (this.previewData[i * 4 + 2] !== v) {
        this.previewData[i * 4 + 2] = v;
        any = true;
      }
    }
    if (!any) return;
    this.previewSource.update();
    this.changed = true;
  }

  /** Lumière du moment et saison ; le sol n'est repeint que si quelque chose a changé. */
  setAtmosphere(a: GroundAtmosphere): void {
    const u = this.uniforms;
    const same = (v: Float32Array, w: readonly number[]) =>
      v[0] === w[0] && v[1] === w[1] && v[2] === w[2];
    if (
      same(u.uAmbient, a.ambient) &&
      same(u.uGrassTint, a.grass) &&
      u.uLights === a.lights &&
      u.uSnow === a.snow
    )
      return;
    u.uAmbient.set(a.ambient);
    u.uGrassTint.set(a.grass);
    u.uLights = a.lights;
    u.uSnow = a.snow;
    this.changed = true;
  }

  get trafficView(): boolean {
    return this.uniforms.uTraffic > 0.5;
  }

  set trafficView(v: boolean) {
    this.uniforms.uTraffic = v ? 1 : 0;
    this.changed = true;
  }

  set gridVisible(v: boolean) {
    this.uniforms.uGrid = v ? 1 : 0;
    this.changed = true;
  }

  /** Tuile sous le point du monde (px, py), en tenant compte du relief. */
  pickTile(px: number, py: number): Tile {
    const p = pickGround(px, py, (x, y) => this.heights.heightAt(x, y));
    return { x: Math.floor(p.x / TILE_M), y: Math.floor(p.y / TILE_M) };
  }

  /** Découpe la vue, choisit le niveau de détail et anime l'eau. */
  update(view: Rectangle, level: number, timeSeconds: number): void {
    if (level !== this.uniforms.uLevel) this.changed = true;
    this.uniforms.uLevel = level;
    this.uniforms.uTime = timeSeconds;
    // L'eau n'avance que par pas d'une demi-seconde (int(uTime * 2.0) dans le shader).
    const waterStep = Math.floor(timeSeconds * 2);
    if (waterStep !== this.waterStep) {
      this.waterStep = waterStep;
      this.changed = true;
    }
    const coarse = level < COARSE_BELOW;
    for (const c of this.chunks) {
      c.container.visible = this.intersects(c.bounds, view);
      c.fine.visible = !coarse;
      c.coarse.visible = coarse;
    }
  }

  private intersects(b: Rectangle, v: Rectangle): boolean {
    return (
      b.x <= v.x + v.width && b.x + b.width >= v.x && b.y <= v.y + v.height && b.y + b.height >= v.y
    );
  }

  /** Indique si le sol doit être repeint (données, vue ou eau), et remet l'indicateur à zéro. */
  takeChanged(): boolean {
    const c = this.changed;
    this.changed = false;
    return c;
  }

  isChunkVisible(index: number, view: Rectangle): boolean {
    const c = this.chunks[index];
    // Marge pour les arbres qui dépassent vers le haut.
    return (
      !!c &&
      this.intersects(
        new Rectangle(c.bounds.x, c.bounds.y - 40, c.bounds.width, c.bounds.height + 40),
        view,
      )
    );
  }

  get visibleChunks(): number {
    return this.chunks.filter((c) => c.container.visible).length;
  }

  private buildChunk(cx: number, cy: number, shader: Shader): Chunk {
    const container = new Container();
    const fine = this.buildMesh(cx, cy, 1, shader);
    const coarse = this.buildMesh(cx, cy, 2, shader);
    container.addChild(fine.mesh, coarse.mesh);
    this.container.addChild(container);
    return { container, fine: fine.mesh, coarse: coarse.mesh, bounds: fine.bounds };
  }

  /** Maillage d'un bloc : sommets toutes les `step` mailles, plus les bords de carte en coupe. */
  private buildMesh(
    cx: number,
    cy: number,
    step: number,
    shader: Shader,
  ): { mesh: Mesh<Geometry, Shader>; bounds: Rectangle } {
    const h = this.heights;
    const last = this.size * SUB;
    const i0 = cx * CHUNK_SIZE * SUB;
    const j0 = cy * CHUNK_SIZE * SUB;
    const i1 = Math.min(last, i0 + CHUNK_SIZE * SUB);
    const j1 = Math.min(last, j0 + CHUNK_SIZE * SUB);
    const nu = (i1 - i0) / step + 1;
    const nv = (j1 - j0) / step + 1;

    const pos: number[] = [];
    const meta: number[] = [];
    const idx: number[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const vertex = (i: number, j: number, z: number, ground: number, kind: number) => {
      const x = i * MESH_M;
      const y = j * MESH_M;
      const px = (x - y) * PX_PER_M;
      const py = (x + y) * (PX_PER_M / 2) - z * PX_PER_M;
      pos.push(px, py);
      meta.push(z, ground, kind);
      minX = Math.min(minX, px);
      maxX = Math.max(maxX, px);
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
      return pos.length / 2 - 1;
    };

    for (let b = 0; b < nv; b++) {
      for (let a = 0; a < nu; a++) {
        const i = i0 + a * step;
        const j = j0 + b * step;
        vertex(i, j, h.vertexZ(i, j), h.vertexGround(i, j), 0);
      }
    }
    for (let b = 0; b < nv - 1; b++) {
      for (let a = 0; a < nu - 1; a++) {
        const k00 = b * nu + a;
        const k10 = k00 + 1;
        const k01 = k00 + nu;
        const k11 = k01 + 1;
        const i = i0 + a * step;
        const j = j0 + b * step;
        // Diagonale choisie pour suivre le relief.
        const d1 = Math.abs(h.vertexZ(i, j) - h.vertexZ(i + step, j + step));
        const d2 = Math.abs(h.vertexZ(i + step, j) - h.vertexZ(i, j + step));
        if (d1 > d2) idx.push(k00, k10, k01, k10, k11, k01);
        else idx.push(k00, k10, k11, k00, k11, k01);
      }
    }

    // Bords sud-est et sud-ouest de la carte, vus en coupe.
    if (i1 === last) {
      for (let j = j0; j < j1; j += step) {
        const t0 = vertex(last, j, h.vertexZ(last, j), h.vertexGround(last, j), 1);
        const t1 = vertex(
          last,
          j + step,
          h.vertexZ(last, j + step),
          h.vertexGround(last, j + step),
          1,
        );
        const b0 = vertex(last, j, BASE_Z, h.vertexGround(last, j), 1);
        const b1 = vertex(last, j + step, BASE_Z, h.vertexGround(last, j + step), 1);
        idx.push(t0, t1, b1, t0, b1, b0);
      }
    }
    if (j1 === last) {
      for (let i = i0; i < i1; i += step) {
        const t0 = vertex(i, last, h.vertexZ(i, last), h.vertexGround(i, last), 2);
        const t1 = vertex(
          i + step,
          last,
          h.vertexZ(i + step, last),
          h.vertexGround(i + step, last),
          2,
        );
        const b0 = vertex(i, last, BASE_Z, h.vertexGround(i, last), 2);
        const b1 = vertex(i + step, last, BASE_Z, h.vertexGround(i + step, last), 2);
        idx.push(t0, t1, b1, t0, b1, b0);
      }
    }

    const geometry = new Geometry({
      attributes: {
        aPosition: { buffer: new Float32Array(pos), format: 'float32x2' },
        aMeta: { buffer: new Float32Array(meta), format: 'float32x3' },
      },
      indexBuffer: pos.length / 2 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx),
    });
    const mesh = new Mesh({ geometry, shader });
    return { mesh, bounds: new Rectangle(minX, minY, maxX - minX, maxY - minY) };
  }
}

/** Vrai si les deux listes désignent les mêmes cases, dans le même ordre. */
function sameTiles(a: readonly Tile[], b: readonly Tile[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) {
    const p = a[k];
    const q = b[k];
    if (!p || !q || p.x !== q.x || p.y !== q.y) return false;
  }
  return true;
}
