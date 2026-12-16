import { Container, Graphics, type Rectangle } from 'pixi.js';
import { BASE_LAND_VALUE, CIVIC_COUNT, Civic } from '../shared/civic';
import { GARBAGE_VISIBLE, type LifeLayers } from '../shared/life';
import { Net, STRUCTURES, Service, Structure, structureType } from '../shared/utilities';
import { tileIndex } from '../shared/world';
import { CHUNK_SIZE } from './GroundRenderer';
import { LEGACY_SCALE as K, groundToWorld } from './iso';

/**
 * Vue de la carte : normale, réseau électrique ou d'eau, couverture d'un service public,
 * ou valeur du terrain.
 */
export type ServiceView =
  | 'normal'
  | 'power'
  | 'water'
  | 'police'
  | 'fire'
  | 'health'
  | 'school'
  | 'garbage'
  | 'crime'
  | 'pollution'
  | 'value';

/** Vues de couverture, dans l'ordre où la touche U les fait défiler. */
export const COVERAGE_VIEWS = [
  'police',
  'fire',
  'health',
  'school',
  'garbage',
  'crime',
  'pollution',
  'value',
] as const;
export type CoverageView = (typeof COVERAGE_VIEWS)[number];

type ServiceCoverageView = Exclude<CoverageView, 'value' | 'crime' | 'pollution'>;

const COVERAGE_SERVICE: Record<ServiceCoverageView, Civic> = {
  police: Civic.Police,
  fire: Civic.Fire,
  health: Civic.Health,
  school: Civic.School,
  garbage: Civic.Garbage,
};

const COVERAGE_COLOR: Record<ServiceCoverageView, number> = {
  police: 0x5a8ee0,
  fire: 0xf07040,
  health: 0x50d080,
  school: 0xf0c43c,
  garbage: 0x9a7ad0,
};

/** Couleur d'une nuisance (délinquance, pollution) : jaune pâle, orange, rouge, violet. */
export function nuisanceColor(v: number): number {
  const steps = [0xe8d870, 0xe0a040, 0xd86030, 0xb83030, 0x702848];
  return steps[Math.min(steps.length - 1, Math.floor(v / 20))] ?? 0;
}

/** Couleur des sacs-poubelle entassés dans la vue des ordures. */
const GARBAGE_PILE = 0x6b4a2e;

/** Couleur de la valeur du terrain : rouge (faible), jaune, vert (forte). */
export function valueColor(v: number): number {
  const steps = [0xc8413a, 0xd8803a, 0xe0c040, 0x9ccc48, 0x4cbc5a];
  return steps[Math.min(steps.length - 1, Math.floor(v / 20))] ?? 0;
}

const WIRE = 0x2a2522;
const POLE = 0x6b4a2e;
const PIPE = 0x2f8fd8;
const SERVED_POWER = 0xffd84a;
const SERVED_WATER = 0x5cc8ff;
const UNSERVED = 0xe5484d;

/** Centre de la tuile dans le monde. */
function center(x: number, y: number): { x: number; y: number } {
  return groundToWorld(x + 0.5, y + 0.5);
}

/** Losange d'une tuile. */
function diamond(g: Graphics, x: number, y: number): Graphics {
  const t = groundToWorld(x, y);
  const r = groundToWorld(x + 1, y);
  const b = groundToWorld(x + 1, y + 1);
  const l = groundToWorld(x, y + 1);
  return g.poly([t.x, t.y, r.x, r.y, b.x, b.y, l.x, l.y]);
}

/** Bloc isométrique posé sur l'emprise n×n, haut de h pixels. */
function isoBox(
  g: Graphics,
  x: number,
  y: number,
  n: number,
  h: number,
  colors: { top: number; left: number; right: number },
): void {
  const t = groundToWorld(x, y);
  const r = groundToWorld(x + n, y);
  const b = groundToWorld(x + n, y + n);
  const l = groundToWorld(x, y + n);
  h *= K;
  g.poly([l.x, l.y, b.x, b.y, b.x, b.y - h, l.x, l.y - h]).fill(colors.left);
  g.poly([b.x, b.y, r.x, r.y, r.x, r.y - h, b.x, b.y - h]).fill(colors.right);
  g.poly([t.x, t.y - h, r.x, r.y - h, b.x, b.y - h, l.x, l.y - h]).fill(colors.top);
}

/** Dessine un bâtiment de service, coin haut en (x, y). */
function drawStructure(g: Graphics, type: Structure, x: number, y: number): void {
  if (type === Structure.CoalPlant) {
    isoBox(g, x, y, 3, 34, { top: 0x6e6a64, left: 0x8a847a, right: 0x5f5a53 });
    // Bandeau de briques et deux cheminées.
    isoBox(g, x + 0.2, y + 0.2, 1.2, 46, { top: 0x7a3a2a, left: 0x9b4a32, right: 0x74331f });
    for (const [dx, dy] of [
      [2.1, 0.3],
      [2.1, 1.3],
    ] as const) {
      isoBox(g, x + dx, y + dy, 0.5, 78, { top: 0x2b2b2b, left: 0xb3ada0, right: 0x8f897d });
    }
  } else if (type === Structure.WaterPump) {
    isoBox(g, x, y, 2, 14, { top: 0x7d8a91, left: 0x9aa7ad, right: 0x66737a });
    const c = center(x + 0.5, y + 0.5);
    g.ellipse(c.x, c.y - 16 * K, 16 * K, 8 * K).fill(0x3d7fb8);
    isoBox(g, x + 1.1, y + 1.1, 0.6, 26, { top: 0xb8c4c9, left: 0xd0d8dc, right: 0x9aa7ad });
  }
}

/**
 * Calque des réseaux : bâtiments de service, lignes électriques, tuyaux (visibles dans la vue eau)
 * et vues « électricité » et « eau » qui colorent les tuiles servies ou non.
 */
export class UtilityRenderer {
  readonly container = new Container();
  /** Teinte des vues, à placer sous les bâtiments pour qu'elle ne les voile pas. */
  readonly overlayContainer = new Container();
  /** Teinte des vues de service, sous les bâtiments. */
  private readonly overlay: Graphics[] = [];
  private readonly chunks: Graphics[] = [];
  private readonly perSide: number;
  private view: ServiceView = 'normal';
  /** Afficher les tuyaux même hors de la vue eau (outil tuyau actif). */
  private showPipes = false;
  /** Couverture des services publics et valeur du terrain, pour les vues de couverture. */
  coverage: Uint8Array;
  landValue: Uint8Array;
  /** Délinquance, pollution et ordures (vie de la ville). */
  private life: LifeLayers | undefined;

  constructor(
    readonly nets: Uint8Array,
    readonly structures: Uint8Array,
    public services: Uint8Array,
    private readonly zones: Uint8Array,
    private readonly size: number,
  ) {
    this.coverage = new Uint8Array(CIVIC_COUNT * size * size);
    this.landValue = new Uint8Array(size * size);
    this.perSide = Math.ceil(size / CHUNK_SIZE);
    const overlayLayer = this.overlayContainer;
    const mainLayer = this.container;
    for (let i = 0; i < this.perSide * this.perSide; i++) {
      const o = new Graphics();
      const g = new Graphics();
      this.overlay.push(o);
      this.chunks.push(g);
      overlayLayer.addChild(o);
      mainLayer.addChild(g);
    }
    this.redrawAll();
  }

  get currentView(): ServiceView {
    return this.view;
  }

  setView(view: ServiceView): void {
    if (view === this.view) return;
    this.view = view;
    this.redrawAll();
  }

  setShowPipes(show: boolean): void {
    if (show === this.showPipes) return;
    this.showPipes = show;
    this.redrawAll();
  }

  /** Applique des modifications [index, valeur…] sur un calque et redessine. */
  applyChanges(nets: readonly number[], structures: readonly number[]): void {
    const dirty = new Set<number>();
    const mark = (changes: readonly number[], grid: Uint8Array) => {
      for (let k = 0; k < changes.length; k += 2) {
        const i = changes[k] ?? 0;
        grid[i] = changes[k + 1] ?? 0;
        const x = i % this.size;
        const y = Math.floor(i / this.size);
        // Les fils vont vers les voisines, qui peuvent être dans un autre bloc.
        for (const [nx, ny] of [
          [x, y],
          [x + 1, y],
          [x - 1, y],
          [x, y + 1],
          [x, y - 1],
        ] as const) {
          if (nx < 0 || ny < 0 || nx >= this.size || ny >= this.size) continue;
          dirty.add(Math.floor(ny / CHUNK_SIZE) * this.perSide + Math.floor(nx / CHUNK_SIZE));
        }
      }
    };
    mark(nets, this.nets);
    mark(structures, this.structures);
    for (const c of dirty) this.redrawChunk(c % this.perSide, Math.floor(c / this.perSide));
  }

  /** Nouvelle carte des services : seule la teinte des vues dépend d'elle. */
  setServices(services: Uint8Array): void {
    this.services = services;
    if (this.view !== 'normal') this.redrawAll();
  }

  /** Nouvelle couverture des services publics et valeur du terrain. */
  setCoverage(coverage: Uint8Array, landValue: Uint8Array): void {
    this.coverage = coverage;
    this.landValue = landValue;
    if (this.isCoverageView()) this.redrawAll();
  }

  /** Nouvelles grilles de la vie de la ville. */
  setLife(life: LifeLayers): void {
    this.life = life;
    if (this.isCoverageView()) this.redrawAll();
  }

  private isCoverageView(): boolean {
    return (COVERAGE_VIEWS as readonly string[]).includes(this.view);
  }

  /** À appeler après un changement de zones, pour la teinte des vues. */
  zonesChanged(): void {
    if (this.view !== 'normal') this.redrawAll();
  }

  private redrawAll(): void {
    for (let i = 0; i < this.chunks.length; i++) {
      this.redrawChunk(i % this.perSide, Math.floor(i / this.perSide));
    }
  }

  private redrawChunk(cx: number, cy: number): void {
    const k = cy * this.perSide + cx;
    const g = this.chunks[k];
    const o = this.overlay[k];
    if (!g || !o) return;
    g.clear();
    o.clear();
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    const x1 = Math.min(this.size, x0 + CHUNK_SIZE);
    const y1 = Math.min(this.size, y0 + CHUNK_SIZE);
    const pipes = this.view === 'water' || this.showPipes;
    const bit = this.view === 'water' ? Service.Water : Service.Power;
    const served = this.view === 'water' ? SERVED_WATER : SERVED_POWER;
    if (this.view !== 'normal') {
      // Assombrit la carte pour faire ressortir les tuiles servies ou non.
      const a = groundToWorld(x0, y0);
      const b = groundToWorld(x1, y0);
      const c = groundToWorld(x1, y1);
      const d = groundToWorld(x0, y1);
      o.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill({ color: 0x0b1020, alpha: 0.45 });
    }

    const coverageView = this.isCoverageView();
    const area = this.size * this.size;
    const svc = this.view in COVERAGE_SERVICE ? COVERAGE_SERVICE[this.view as 'police'] : -1;
    const svcColor = svc >= 0 ? COVERAGE_COLOR[this.view as 'police'] : 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = tileIndex(x, y, this.size);
        if (coverageView) {
          // Couverture : plus la teinte est opaque, mieux la tuile est servie.
          if (svc >= 0) {
            const c = this.coverage[svc * area + i] ?? 0;
            if (c > 0) {
              const a = 0.2 + 0.55 * Math.ceil((c / 100) * 4) * 0.25;
              diamond(o, x, y).fill({ color: svcColor, alpha: a });
            }
            // Ordures : les tuiles où les sacs s'entassent ressortent.
            if (this.view === 'garbage' && (this.life?.garbage[i] ?? 0) >= GARBAGE_VISIBLE) {
              diamond(o, x, y).fill({ color: GARBAGE_PILE, alpha: 0.85 });
            }
          } else if (this.view === 'crime' || this.view === 'pollution') {
            const grid = this.view === 'crime' ? this.life?.crime : this.life?.pollution;
            let v = grid?.[i] ?? 0;
            // La délinquance n'existe que sur les bâtiments, qui cachent leur tuile :
            // on la montre aussi sur les rues et cases voisines.
            if (this.view === 'crime' && grid && v === 0) {
              for (const j of [i - 1, i + 1, i - this.size, i + this.size]) {
                v = Math.max(v, Math.round((grid[j] ?? 0) * 0.8));
              }
            }
            if (v >= 5) diamond(o, x, y).fill({ color: nuisanceColor(v), alpha: 0.35 + v / 200 });
          } else {
            // Valeur : sur les zones, et partout où un service la fait monter.
            const v = this.landValue[i] ?? 0;
            if (this.zones[i] || v > BASE_LAND_VALUE) {
              diamond(o, x, y).fill({ color: valueColor(v), alpha: 0.55 });
            }
          }
        } else if (this.view !== 'normal' && (this.zones[i] || this.structures[i])) {
          // Teinte des vues : tuiles qui consomment (zones) ou qui produisent (bâtiments).
          const ok = ((this.services[i] ?? 0) & bit) !== 0;
          diamond(o, x, y).fill({ color: ok ? served : UNSERVED, alpha: 0.6 });
        }
        const n = this.nets[i] ?? 0;
        if (pipes && n & Net.WaterPipe) this.drawLink(g, x, y, Net.WaterPipe, PIPE, 4);
      }
    }
    // Lignes électriques puis bâtiments, du fond vers l'avant.
    for (let s = x0 + y0; s <= x1 + y1 - 2; s++) {
      for (let x = Math.max(x0, s - y1 + 1); x <= Math.min(x1 - 1, s - y0); x++) {
        const y = s - x;
        const i = tileIndex(x, y, this.size);
        if ((this.nets[i] ?? 0) & Net.PowerLine) {
          this.drawLink(g, x, y, Net.PowerLine, WIRE, 1);
          const c = center(x, y);
          g.rect(c.x - 1, c.y - 18 * K, 2, 18 * K).fill(POLE);
          g.rect(c.x - 5 * K, c.y - 18 * K, 10 * K, 2).fill(POLE);
        }
        const v = this.structures[i] ?? 0;
        if (v && (v & 15) === 0) drawStructure(g, structureType(v), x, y);
      }
    }
  }

  /** Relie le centre de la tuile à ses voisines du même réseau (fil ou tuyau). */
  private drawLink(g: Graphics, x: number, y: number, bit: number, color: number, w: number) {
    const c = center(x, y);
    const lift = bit === Net.PowerLine ? 17 * K : 0;
    let any = false;
    for (const [nx, ny] of [
      [x + 1, y],
      [x, y + 1],
    ] as const) {
      if (nx >= this.size || ny >= this.size) continue;
      if (!((this.nets[tileIndex(nx, ny, this.size)] ?? 0) & bit)) continue;
      const d = center(nx, ny);
      g.moveTo(c.x, c.y - lift).lineTo(d.x, d.y - lift);
      any = true;
    }
    if (any) g.stroke({ width: w, color });
    if (bit === Net.WaterPipe) g.circle(c.x, c.y, w * 0.8).fill(color);
  }

  cull(view: Rectangle, isVisible: (index: number, view: Rectangle) => boolean): void {
    this.chunks.forEach((g, i) => {
      const v = isVisible(i, view);
      g.visible = v;
      const o = this.overlay[i];
      if (o) o.visible = v;
    });
  }
}

/** Nom affiché d'un bâtiment de service. */
export function structureName(type: Exclude<Structure, 0>): string {
  return STRUCTURES[type].name;
}
