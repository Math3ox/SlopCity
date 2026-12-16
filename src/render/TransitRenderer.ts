import { Assets, Container, Graphics, Rectangle, Sprite, Texture } from 'pixi.js';
import atlasUrl from '../assets/transports.png';
import { TransitMode, type TransitLine, lineColor } from '../shared/transit';
import { groundToWorld } from './iso';

/** Planche générée par tools/art/transports.py (arrêts en haut, véhicules dessous). */
const STOP_W = 48;
const STOP_H = 64;
const STOP_OX = 24;
const STOP_OY = 50;
export const VEH_W = 64;
export const VEH_H = 48;
export const VEH_OX = 32;
export const VEH_OY = 30;

export interface TransitTextures {
  /** Arrêt de bus, station de tram, bouche de métro. */
  stops: Texture[];
  /** [bus, tram][direction +x, -x, +y, -y]. */
  vehicles: Texture[][];
}

export async function loadTransitTextures(): Promise<TransitTextures> {
  const atlas = await Assets.load<Texture>(atlasUrl);
  atlas.source.style.magFilter = 'nearest';
  atlas.source.style.minFilter = 'nearest';
  const cut = (x: number, y: number, w: number, h: number) =>
    new Texture({ source: atlas.source, frame: new Rectangle(x, y, w, h) });
  return {
    stops: [0, 1, 2].map((k) => cut(k * STOP_W, 0, STOP_W, STOP_H)),
    vehicles: [0, 1].map((r) =>
      [0, 1, 2, 3].map((d) => cut(d * VEH_W, STOP_H + r * VEH_H, VEH_W, VEH_H)),
    ),
  };
}

/** Ligne en cours de tracé par le joueur. */
export interface TransitDraft {
  mode: TransitMode;
  stops: { x: number; y: number }[];
  /** Tracé proposé par la simulation (cases), vide s'il n'existe pas. */
  path: number[];
  ok: boolean;
}

/**
 * Arrêts posés sur les trottoirs (toujours visibles) et, en vue des transports, le plan des lignes
 * en couleurs par-dessus la ville, avec la ligne en cours de tracé.
 */
export class TransitRenderer {
  /** Arrêts : sous les bâtiments, comme les voitures. */
  readonly container = new Container();
  /** Plan des lignes : par-dessus tout, visible en vue des transports. */
  readonly overlay = new Container();
  private readonly stopSprites = new Container();
  private readonly plan = new Graphics();
  private readonly draftLayer = new Graphics();
  private lines: TransitLine[] = [];
  private draft: TransitDraft | undefined;
  private highlighted = 0;

  constructor(
    private readonly textures: TransitTextures,
    private readonly roads: Uint8Array,
    private readonly size: number,
  ) {
    this.stopSprites.sortableChildren = true;
    this.container.addChild(this.stopSprites);
    this.overlay.addChild(this.plan, this.draftLayer);
    this.overlay.visible = false;
  }

  get shown(): boolean {
    return this.overlay.visible;
  }

  setVisible(on: boolean): void {
    this.overlay.visible = on;
  }

  setLines(lines: readonly TransitLine[]): void {
    this.lines = [...lines];
    this.rebuildStops();
    this.drawPlan();
  }

  /** Les routes ont changé : les arrêts se recalent sur le bon trottoir. */
  roadsChanged(): void {
    this.rebuildStops();
  }

  highlight(id: number): void {
    if (id === this.highlighted) return;
    this.highlighted = id;
    this.drawPlan();
  }

  setDraft(draft: TransitDraft | undefined): void {
    this.draft = draft;
    this.drawDraft();
  }

  /** Arrêts sur le trottoir, du côté +x ou +y de la chaussée selon le sens de la rue. */
  private rebuildStops(): void {
    for (const c of this.stopSprites.removeChildren()) c.destroy();
    const seen = new Map<number, number>();
    for (const line of this.lines) {
      for (const tile of line.stops) {
        const key = tile * 4 + line.mode;
        if (seen.has(key)) continue;
        // Plusieurs modes sur une même case : on les décale le long du trottoir.
        const rank = [0, 1, 2].filter((m) => seen.has(tile * 4 + m)).length;
        seen.set(key, rank);
        const x = tile % this.size;
        const y = Math.floor(tile / this.size);
        const alongX = this.runsAlongX(x, y);
        const slide = 0.5 + (rank - 0.5) * 0.35;
        const px = alongX ? x + slide : x + 0.9;
        const py = alongX ? y + 0.9 : y + slide;
        const p = groundToWorld(px, py);
        const s = new Sprite(this.textures.stops[line.mode]);
        s.x = Math.round(p.x - STOP_OX);
        s.y = Math.round(p.y - STOP_OY);
        s.zIndex = px + py;
        this.stopSprites.addChild(s);
      }
    }
  }

  private runsAlongX(x: number, y: number): boolean {
    const n = this.size;
    const r = (xx: number, yy: number) =>
      xx >= 0 && yy >= 0 && xx < n && yy < n ? (this.roads[yy * n + xx] ?? 0) : 0;
    const ex = (r(x - 1, y) ? 1 : 0) + (r(x + 1, y) ? 1 : 0);
    const ey = (r(x, y - 1) ? 1 : 0) + (r(x, y + 1) ? 1 : 0);
    return ex >= ey;
  }

  private centre(tile: number): { x: number; y: number } {
    return groundToWorld((tile % this.size) + 0.5, Math.floor(tile / this.size) + 0.5);
  }

  private drawPlan(): void {
    const g = this.plan;
    g.clear();
    // Lignes côte à côte quand elles partagent une rue : décalage selon leur rang.
    const count = this.lines.length;
    this.lines.forEach((line, k) => {
      if (line.path.length < 2) return;
      const color = line.broken ? 0x8a8a8a : lineColor(line.id);
      const off = (k - (count - 1) / 2) * 5;
      const width = this.highlighted === line.id ? 9 : line.mode === TransitMode.Metro ? 7 : 5;
      const pts = line.path.map((t) => this.centre(t));
      const trace = () => pts.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p.x + off, p.y));
      trace();
      g.stroke({ width: width + 4, color: 0x1c1a1e, alpha: 0.85, join: 'round', cap: 'round' });
      trace();
      g.stroke({ width, color, join: 'round', cap: 'round' });
      for (const s of line.stops) {
        const p = this.centre(s);
        g.circle(p.x + off, p.y, 7)
          .fill(0xffffff)
          .stroke({ width: 3, color });
      }
    });
  }

  private drawDraft(): void {
    const g = this.draftLayer;
    g.clear();
    const d = this.draft;
    if (!d || d.stops.length === 0) return;
    const color = d.ok ? 0xffffff : 0xe5484d;
    if (d.path.length >= 2) {
      d.path.forEach((t, i) => {
        const p = this.centre(t);
        if (i) g.lineTo(p.x, p.y);
        else g.moveTo(p.x, p.y);
      });
      g.stroke({ width: 6, color, alpha: 0.9, join: 'round', cap: 'round' });
    }
    for (const s of d.stops) {
      const p = groundToWorld(s.x + 0.5, s.y + 0.5);
      g.circle(p.x, p.y, 9).fill(0x1c1a1e).stroke({ width: 3, color });
    }
  }
}
