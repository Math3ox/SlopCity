import { Container, Graphics, type Rectangle } from 'pixi.js';
import { type District, cssColor } from '../shared/districts';
import { tileIndex } from '../shared/world';
import { CHUNK_SIZE } from './GroundRenderer';
import { groundToWorld } from './iso';

/** Épaisseur du liseré d'un quartier, en pixels du monde. */
const BORDER = 4;

/**
 * Vue des quartiers : chaque quartier est teinté de sa couleur, cerné d'un liseré,
 * et son nom flotte au-dessus, sur une étiquette de l'interface (pixel net à tout zoom).
 * La teinte se place sous les bâtiments, comme les autres vues.
 */
export class DistrictRenderer {
  readonly container = new Container();
  private readonly chunks: Graphics[] = [];
  private readonly perSide: number;
  private districts: District[] = [];
  private visible = false;
  /** Étiquettes déplacées ou réaffichées depuis le dernier updateLabels. */
  private labelsMoved = true;
  /** Étiquettes HTML, une par quartier, et leur point d'ancrage dans le monde. */
  private readonly labels = new Map<number, { el: HTMLElement; x: number; y: number }>();
  /** Quartier mis en avant (celui qu'on peint ou qu'on regarde). */
  private highlighted = 0;

  constructor(
    readonly map: Uint8Array,
    private readonly size: number,
    private readonly labelLayer: HTMLElement,
  ) {
    this.perSide = Math.ceil(size / CHUNK_SIZE);
    for (let i = 0; i < this.perSide * this.perSide; i++) {
      const g = new Graphics();
      this.chunks.push(g);
      this.container.addChild(g);
    }
    this.container.visible = false;
    this.labelLayer.hidden = true;
  }

  get shown(): boolean {
    return this.visible;
  }

  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    this.container.visible = on;
    this.labelLayer.hidden = !on;
    this.labelsMoved = true;
    if (on) this.redrawAll();
  }

  /** Nouvelle liste des quartiers (noms, couleurs). */
  setDistricts(list: readonly District[]): void {
    const colorsChanged =
      list.length !== this.districts.length ||
      list.some((d, k) => this.districts[k]?.id !== d.id || this.districts[k]?.color !== d.color);
    const namesChanged = list.some((d, k) => this.districts[k]?.name !== d.name);
    this.districts = list.map((d) => ({ ...d }));
    if (colorsChanged && this.visible) this.redrawAll();
    // Le panneau renvoie la liste chaque seconde : on ne replace les étiquettes
    // (deux parcours de toute la carte) que si elle a vraiment changé.
    if (colorsChanged || namesChanged) this.placeLabels();
  }

  setHighlight(id: number): void {
    if (id === this.highlighted) return;
    this.highlighted = id;
    for (const [k, l] of this.labels) l.el.classList.toggle('current', k === id);
    if (this.visible) this.redrawAll();
  }

  /** Applique des modifications [index, numéro…] et redessine les blocs touchés. */
  applyChanges(changes: readonly number[]): void {
    if (!changes.length) return;
    const dirty = new Set<number>();
    for (let k = 0; k < changes.length; k += 2) {
      const i = changes[k] ?? 0;
      this.map[i] = changes[k + 1] ?? 0;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      // Le liseré dépend des voisines, qui peuvent être dans le bloc d'à côté.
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
    if (this.visible) {
      for (const c of dirty) this.redrawChunk(c % this.perSide, Math.floor(c / this.perSide));
    }
    this.placeLabels();
  }

  /** Numéro du quartier d'une tuile (0 = aucun). */
  idAt(i: number): number {
    return this.map[i] ?? 0;
  }

  nameOf(id: number): string | undefined {
    return this.districts.find((d) => d.id === id)?.name;
  }

  private colorOf(id: number): number {
    return this.districts.find((d) => d.id === id)?.color ?? 0xffffff;
  }

  private redrawAll(): void {
    for (let i = 0; i < this.chunks.length; i++) {
      this.redrawChunk(i % this.perSide, Math.floor(i / this.perSide));
    }
  }

  private redrawChunk(cx: number, cy: number): void {
    const g = this.chunks[cy * this.perSide + cx];
    if (!g) return;
    g.clear();
    const x0 = cx * CHUNK_SIZE;
    const y0 = cy * CHUNK_SIZE;
    const x1 = Math.min(this.size, x0 + CHUNK_SIZE);
    const y1 = Math.min(this.size, y0 + CHUNK_SIZE);
    const at = (x: number, y: number) =>
      x < 0 || y < 0 || x >= this.size || y >= this.size
        ? 0
        : (this.map[tileIndex(x, y, this.size)] ?? 0);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const id = at(x, y);
        if (!id) continue;
        const color = this.colorOf(id);
        const strong = id === this.highlighted;
        const t = groundToWorld(x, y);
        const r = groundToWorld(x + 1, y);
        const b = groundToWorld(x + 1, y + 1);
        const l = groundToWorld(x, y + 1);
        g.poly([t.x, t.y, r.x, r.y, b.x, b.y, l.x, l.y]).fill({
          color,
          alpha: strong ? 0.42 : 0.28,
        });
        // Liseré le long des bords qui touchent un autre quartier (ou rien).
        const edges: [{ x: number; y: number }, { x: number; y: number }, number, number][] = [
          [t, r, x, y - 1],
          [r, b, x + 1, y],
          [b, l, x, y + 1],
          [l, t, x - 1, y],
        ];
        for (const [p, q, nx, ny] of edges) {
          if (at(nx, ny) === id) continue;
          // Le liseré est tracé à l'intérieur de la case, vers son centre.
          const c = groundToWorld(x + 0.5, y + 0.5);
          const k = BORDER / Math.hypot(c.x - (p.x + q.x) / 2, c.y - (p.y + q.y) / 2);
          const pi = { x: p.x + (c.x - p.x) * k, y: p.y + (c.y - p.y) * k };
          const qi = { x: q.x + (c.x - q.x) * k, y: q.y + (c.y - q.y) * k };
          g.poly([p.x, p.y, q.x, q.y, qi.x, qi.y, pi.x, pi.y]).fill({
            color,
            alpha: strong ? 1 : 0.85,
          });
        }
      }
    }
  }

  /**
   * Place chaque étiquette sur la case du quartier la plus proche de son centre
   * (un quartier en L a son centre hors de ses cases).
   */
  private placeLabels(): void {
    this.labelsMoved = true;
    const sums = new Map<number, { x: number; y: number; n: number }>();
    for (let i = 0; i < this.map.length; i++) {
      const id = this.map[i] ?? 0;
      if (!id) continue;
      const s = sums.get(id) ?? { x: 0, y: 0, n: 0 };
      s.x += i % this.size;
      s.y += Math.floor(i / this.size);
      s.n++;
      sums.set(id, s);
    }
    const anchors = new Map<number, { x: number; y: number }>();
    for (const [id, s] of sums) anchors.set(id, { x: s.x / s.n, y: s.y / s.n });
    const best = new Map<number, { d: number; x: number; y: number }>();
    for (let i = 0; i < this.map.length; i++) {
      const id = this.map[i] ?? 0;
      const a = anchors.get(id);
      if (!a) continue;
      const x = i % this.size;
      const y = Math.floor(i / this.size);
      const d = (x - a.x) ** 2 + (y - a.y) ** 2;
      const cur = best.get(id);
      if (!cur || d < cur.d) best.set(id, { d, x, y });
    }
    for (const [id, l] of this.labels) {
      if (!best.has(id) || !this.districts.some((d) => d.id === id)) {
        l.el.remove();
        this.labels.delete(id);
      }
    }
    for (const d of this.districts) {
      const spot = best.get(d.id);
      if (!spot) continue;
      let l = this.labels.get(d.id);
      if (!l) {
        const el = document.createElement('div');
        el.className = 'district-label panel';
        this.labelLayer.append(el);
        l = { el, x: 0, y: 0 };
        this.labels.set(d.id, l);
      }
      const p = groundToWorld(spot.x + 0.5, spot.y + 0.5);
      l.x = p.x;
      l.y = p.y;
      l.el.textContent = d.name;
      l.el.style.setProperty('--d', cssColor(d.color));
      l.el.classList.toggle('current', d.id === this.highlighted);
    }
  }

  /** Recale les étiquettes sur l'écran, si la caméra ou les étiquettes ont bougé. */
  updateLabels(
    toScreen: (x: number, y: number) => { x: number; y: number },
    cameraMoved: boolean,
  ): void {
    if (!this.visible || (!cameraMoved && !this.labelsMoved)) return;
    this.labelsMoved = false;
    for (const l of this.labels.values()) {
      const p = toScreen(l.x, l.y);
      l.el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -50%)`;
    }
  }

  cull(view: Rectangle, isVisible: (index: number, view: Rectangle) => boolean): void {
    if (!this.visible) return;
    this.chunks.forEach((g, i) => (g.visible = isVisible(i, view)));
  }
}
