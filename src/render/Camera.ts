import { Rectangle, type Container } from 'pixi.js';

/** Paliers de zoom disponibles, du plus éloigné au plus proche. */
export const ZOOM_LEVELS = [0.25, 0.5, 1, 2] as const;

/**
 * Caméra 2D : un point du monde au centre de l'écran et un palier de zoom.
 * Elle applique sa transformation au conteneur du monde.
 *
 * À partir du palier 1, un pixel du monde couvre toujours un nombre entier de pixels
 * physiques de l'écran (1, 2, 3…), même sur un écran à densité 1,25 ou 2 : le pixel
 * art reste net, sans pixels de tailles inégales.
 */
export class Camera {
  /** Point du monde affiché au centre de l'écran. */
  x = 0;
  y = 0;
  zoomIndex = 2;

  constructor(
    private readonly world: Container,
    private screenW: number,
    private screenH: number,
    /** Pixels physiques par pixel CSS (devicePixelRatio). */
    private readonly resolution = 1,
  ) {}

  /** Palier de zoom choisi (0,25 à 2). */
  get level(): number {
    return ZOOM_LEVELS[this.zoomIndex] ?? 1;
  }

  /** Échelle réelle du monde, en pixels CSS par pixel du monde. */
  get zoom(): number {
    const level = this.level;
    const dpr = this.resolution;
    const device =
      level >= 1 ? Math.max(1, Math.round(level * dpr)) : level * Math.max(1, Math.round(dpr));
    return device / dpr;
  }

  resize(w: number, h: number): void {
    this.screenW = w;
    this.screenH = h;
    this.apply();
  }

  /** Déplace la caméra d'un vecteur exprimé en pixels écran. */
  panBy(dxScreen: number, dyScreen: number): void {
    this.x += dxScreen / this.zoom;
    this.y += dyScreen / this.zoom;
    this.apply();
  }

  /** Change de palier en gardant fixe le point du monde sous (sx, sy). */
  zoomAt(direction: 1 | -1, sx: number, sy: number): void {
    const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, this.zoomIndex + direction));
    if (next === this.zoomIndex) return;
    const before = this.screenToWorld(sx, sy);
    this.zoomIndex = next;
    const after = this.screenToWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.apply();
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    return {
      x: (sx - this.screenW / 2) / this.zoom + this.x,
      y: (sy - this.screenH / 2) / this.zoom + this.y,
    };
  }

  /** Point de l'écran (pixels CSS) où s'affiche le point du monde (wx, wy). */
  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return {
      x: (wx - this.x) * this.zoom + this.screenW / 2,
      y: (wy - this.y) * this.zoom + this.screenH / 2,
    };
  }

  /** Rectangle du monde actuellement visible. */
  viewRect(): Rectangle {
    const w = this.screenW / this.zoom;
    const h = this.screenH / this.zoom;
    return new Rectangle(this.x - w / 2, this.y - h / 2, w, h);
  }

  apply(): void {
    this.world.scale.set(this.zoom);
    // Origine du monde calée sur un pixel physique.
    const r = this.resolution;
    this.world.position.set(
      Math.round((this.screenW / 2 - this.x * this.zoom) * r) / r,
      Math.round((this.screenH / 2 - this.y * this.zoom) * r) / r,
    );
  }
}
