import * as Comlink from 'comlink';
import { Application, Container, Graphics } from 'pixi.js';
import { CameraControls } from './input/CameraControls';
import { Camera } from './render/Camera';
import { TILE_H, TILE_W, tileToWorld, worldToTile } from './render/iso';
import { MapRenderer } from './render/MapRenderer';
import type { SimApi } from './shared/api';
import { MAP_SIZE, Terrain, inBounds, tileIndex } from './shared/world';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

const TERRAIN_NAMES: Record<number, string> = {
  [Terrain.Grass]: 'herbe',
  [Terrain.Water]: 'eau',
  [Terrain.Sand]: 'sable',
};

async function boot(): Promise<void> {
  const tickEl = byId('tick');
  const fpsEl = byId('fps');
  const tileEl = byId('tile');

  // La simulation tourne dans son propre fil pour ne jamais bloquer l'affichage.
  const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const sim = Comlink.wrap<SimApi>(worker);
  const seed = Number(new URLSearchParams(location.search).get('graine') ?? 1) || 1;
  await sim.newGame(seed);
  const terrain = await sim.getTerrain();

  const app = new Application();
  await app.init({
    resizeTo: window,
    background: 0x1b2430,
    antialias: false,
    preference: 'webgl',
    powerPreference: 'low-power',
  });
  document.body.appendChild(app.canvas);

  const world = new Container();
  app.stage.addChild(world);

  const map = new MapRenderer(terrain, MAP_SIZE);
  world.addChild(map.container);

  const hover = new Graphics();
  world.addChild(hover);

  const camera = new Camera(world, app.screen.width, app.screen.height);
  const center = tileToWorld(MAP_SIZE / 2, MAP_SIZE / 2);
  camera.x = center.x;
  camera.y = center.y;
  camera.apply();
  app.renderer.on('resize', (w: number, h: number) => camera.resize(w, h));

  const controls = new CameraControls(camera, app.canvas);

  // Tuile sous le curseur.
  let mouseX = -1;
  let mouseY = -1;
  app.canvas.addEventListener('pointermove', (e) => {
    mouseX = e.offsetX;
    mouseY = e.offsetY;
  });
  app.canvas.addEventListener('pointerleave', () => (mouseX = mouseY = -1));
  let hoveredKey = '';
  function updateHover(): void {
    const w = camera.screenToWorld(mouseX, mouseY);
    const t = worldToTile(w.x, w.y);
    const key = mouseX < 0 || !inBounds(t.x, t.y) ? '' : `${t.x},${t.y}`;
    if (key === hoveredKey) return;
    hoveredKey = key;
    hover.clear();
    if (!key) {
      tileEl.textContent = '–';
      return;
    }
    const p = tileToWorld(t.x, t.y);
    hover
      .poly([
        p.x,
        p.y,
        p.x + TILE_W / 2,
        p.y + TILE_H / 2,
        p.x,
        p.y + TILE_H,
        p.x - TILE_W / 2,
        p.y + TILE_H / 2,
      ])
      .fill({ color: 0xffffff, alpha: 0.25 })
      .stroke({ width: 2, color: 0xffffff, alpha: 0.9 });
    const name = TERRAIN_NAMES[terrain[tileIndex(t.x, t.y)] ?? 0] ?? '?';
    tileEl.textContent = `${t.x}, ${t.y} (${name})`;
  }

  void sim.start(
    Comlink.proxy((snapshot) => {
      tickEl.textContent = String(snapshot.tick);
    }),
  );

  // Boucle d'affichage : caméra, découpage de la vue, compteur d'images/s.
  let frames = 0;
  let lastFpsUpdate = performance.now();
  app.ticker.add((ticker) => {
    controls.update(ticker.deltaMS / 1000);
    map.cull(camera.viewRect());
    updateHover();
    frames += 1;
    const now = performance.now();
    if (now - lastFpsUpdate >= 500) {
      fpsEl.textContent = String(Math.round((frames * 1000) / (now - lastFpsUpdate)));
      frames = 0;
      lastFpsUpdate = now;
    }
  });

  // Accès de débogage depuis la console du navigateur.
  Object.assign(window, { slop: { app, camera, map } });
}

void boot();
