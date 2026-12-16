import type { Camera } from '../render/Camera';

const KEY_PAN_SPEED = 900; // pixels écran par seconde
/** Déplacement de molette qui vaut un palier de zoom (une souris envoie 100 par cran). */
const WHEEL_STEP = 50;
/** Touches de zoom ; e.key vaut « = » pour la touche +/= sans Maj sur un clavier QWERTY. */
export const ZOOM_IN_KEYS = new Set(['+', '=', 'PageUp']);
export const ZOOM_OUT_KEYS = new Set(['-', '_', 'PageDown']);

/**
 * Commandes de caméra :
 * - clic droit ou molette enfoncée + glisser : déplacer la vue ;
 * - flèches ou ZQSD / WASD : déplacer la vue ;
 * - molette : zoom par paliers, centré sur le curseur ;
 * - + / - (ou Page haut / Page bas) : zoom au clavier, centré sur l'écran.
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
    // Molette : écoutée sur toute la fenêtre (un calque posé sur la carte ne la bloque plus)
    // et cumulée jusqu'à un cran entier, car les pavés tactiles de portable envoient
    // une pluie de petits déplacements, en pixels ou en lignes selon le système.
    let wheel = 0;
    let wheelReset: ReturnType<typeof setTimeout> | undefined;
    window.addEventListener(
      'wheel',
      (e) => {
        // Ctrl + molette (ou pincement du pavé tactile) zoomerait toute la page.
        if (e.ctrlKey) e.preventDefault();
        if (e.target !== canvas && !e.ctrlKey) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
        wheel += e.deltaY * unit;
        clearTimeout(wheelReset);
        wheelReset = setTimeout(() => (wheel = 0), 250);
        if (Math.abs(wheel) < WHEEL_STEP) return;
        const r = canvas.getBoundingClientRect();
        this.camera.zoomAt(wheel < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
        wheel = 0;
      },
      { passive: false },
    );
    // Zoom au clavier, centré sur l'écran : + et - (pavé numérique compris), Page haut / bas.
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        // Ctrl + / Ctrl - : zoom du jeu, pas celui de la page.
        if (!ZOOM_IN_KEYS.has(e.key) && !ZOOM_OUT_KEYS.has(e.key)) return;
      }
      if ((e.target as Element | null)?.closest('input, textarea')) return;
      const dir = ZOOM_IN_KEYS.has(e.key) ? 1 : ZOOM_OUT_KEYS.has(e.key) ? -1 : 0;
      if (dir === 0) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      this.camera.zoomAt(dir, r.width / 2, r.height / 2);
    });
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
