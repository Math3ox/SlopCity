import type { Camera } from '../render/Camera';

const KEY_PAN_SPEED = 900; // pixels écran par seconde

/**
 * Commandes de caméra :
 * - clic droit ou molette enfoncée + glisser : déplacer la vue ;
 * - flèches ou ZQSD / WASD : déplacer la vue ;
 * - molette : zoom par paliers, centré sur le curseur.
 * Le clic gauche reste libre pour les outils (routes, zones…).
 */
export class CameraControls {
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private readonly keys = new Set<string>();

  constructor(
    private readonly camera: Camera,
    canvas: HTMLCanvasElement,
  ) {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 1 && e.button !== 2) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.camera.panBy(this.lastX - e.clientX, this.lastY - e.clientY);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    const stop = () => (this.dragging = false);
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (e.deltaY !== 0) this.camera.zoomAt(e.deltaY < 0 ? 1 : -1, e.offsetX, e.offsetY);
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => {
      // Ctrl+Z sert à annuler, pas à déplacer la vue.
      if (!e.ctrlKey && !e.metaKey && !e.altKey) this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** À appeler à chaque image avec le temps écoulé en secondes. */
  update(dt: number): void {
    let dx = 0;
    let dy = 0;
    const k = this.keys;
    if (k.has('arrowleft') || k.has('q') || k.has('a')) dx -= 1;
    if (k.has('arrowright') || k.has('d')) dx += 1;
    if (k.has('arrowup') || k.has('z') || k.has('w')) dy -= 1;
    if (k.has('arrowdown') || k.has('s')) dy += 1;
    if (dx !== 0 || dy !== 0) this.camera.panBy(dx * KEY_PAN_SPEED * dt, dy * KEY_PAN_SPEED * dt);
  }
}
