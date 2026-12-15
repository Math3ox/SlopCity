import * as Comlink from 'comlink';
import type { SimApi } from './shared/api';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

const tickEl = byId('tick');
const fpsEl = byId('fps');

// La simulation tourne dans son propre fil pour ne jamais bloquer l'affichage.
const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
const sim = Comlink.wrap<SimApi>(worker);

void sim.start(
  Comlink.proxy((snapshot) => {
    tickEl.textContent = String(snapshot.tick);
  }),
);

// Compteur d'images par seconde, mis à jour toutes les 500 ms.
let frames = 0;
let lastFpsUpdate = performance.now();
function frame(now: number): void {
  frames += 1;
  if (now - lastFpsUpdate >= 500) {
    fpsEl.textContent = String(Math.round((frames * 1000) / (now - lastFpsUpdate)));
    frames = 0;
    lastFpsUpdate = now;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
