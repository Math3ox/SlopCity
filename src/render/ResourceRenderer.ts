import { Container, Graphics } from 'pixi.js';
import { groundToWorld } from './iso';

/**
 * Ressources des filières industrielles (sim-rs/src/industry.rs), teintées au sol pendant qu'on
 * zone de l'industrie ou qu'on pose le port : forêts à exploiter (vert sombre), terres agricoles
 * (blé), gisements de pierre et de sable (gris-mauve). Une usine sur une ressource, ou juste à
 * côté, en prend la filière.
 */
export const RESOURCE_COLORS: Record<number, number> = {
  1: 0x2e7d32,
  2: 0xe0c040,
  3: 0xa58fc0,
};

export const RESOURCE_NAMES: Record<number, string> = {
  1: 'Forêt : scieries et bois',
  2: 'Terres : agroalimentaire',
  3: 'Gisement : carrières et matériaux',
};

export class ResourceRenderer {
  readonly container = new Container();
  private readonly g = new Graphics();
  private drawn = false;

  constructor(
    private resources: Uint8Array,
    private readonly size: number,
  ) {
    this.container.addChild(this.g);
    this.container.visible = false;
  }

  setResources(resources: Uint8Array): void {
    this.resources = resources;
    this.drawn = false;
    if (this.container.visible) this.draw();
  }

  setVisible(visible: boolean): void {
    this.container.visible = visible;
    if (visible && !this.drawn) this.draw();
  }

  private draw(): void {
    const g = this.g;
    g.clear();
    const size = this.size;
    for (const kind of [1, 2, 3]) {
      let any = false;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (this.resources[y * size + x] !== kind) continue;
          const a = groundToWorld(x, y);
          const b = groundToWorld(x + 1, y);
          const c = groundToWorld(x + 1, y + 1);
          const d = groundToWorld(x, y + 1);
          g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]);
          any = true;
        }
      }
      if (any) g.fill({ color: RESOURCE_COLORS[kind] ?? 0xffffff, alpha: 0.38 });
    }
    this.drawn = true;
  }
}
