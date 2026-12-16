import * as Comlink from 'comlink';
import { Application, Container } from 'pixi.js';
import { CameraControls } from './input/CameraControls';
import { ToolController, type ToolName } from './input/ToolController';
import { Camera } from './render/Camera';
import { GroundRenderer } from './render/GroundRenderer';
import { Heightmap } from './render/heightmap';
import { setGroundHeight, tileToWorld } from './render/iso';
import { buildTreeTextures } from './render/textures';
import { TreeRenderer } from './render/TreeRenderer';
import {
  BuildingRenderer,
  loadBuildingTextures,
  loadCivicTextures,
} from './render/BuildingRenderer';
import { BridgeRenderer } from './render/BridgeRenderer';
import { CarRenderer, loadCarTextures } from './render/CarRenderer';
import { PedestrianRenderer } from './render/PedestrianRenderer';
import { COVERAGE_VIEWS, type ServiceView, UtilityRenderer } from './render/UtilityRenderer';
import { sound } from './audio/Sound';
import type { SfxName } from './audio/sfx';
import { CivicPanel } from './ui/CivicPanel';
import { initSoundPanel } from './ui/SoundPanel';
import { GameClock, loadPendingSave } from './ui/GameClock';
import { Inspector, moodIcon } from './ui/Inspector';
import { Toolbar } from './ui/Toolbar';
import './ui/style.css';
import { takeLoadRequest } from './ui/saves';
import type { SimApi, SimSnapshot } from './shared/api';
import { MAP_SIZE, Terrain, tileIndex } from './shared/world';
import { ZONE_NAMES, type Zone } from './shared/zones';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

/** Bruitage joué quand une action du joueur aboutit. */
const ACTION_SFX: Partial<Record<string, SfxName>> = {
  road: 'road',
  avenue: 'road',
  highway: 'road',
  ramp: 'road',
  bulldoze: 'bulldoze',
  zoneR: 'zone',
  zoneC: 'zone',
  zoneI: 'zone',
  powerLine: 'power',
  waterPipe: 'water',
  coalPlant: 'build',
  waterPump: 'build',
  policeStation: 'build',
  fireStation: 'build',
  clinic: 'build',
  school: 'build',
  undo: 'undo',
  module: 'module',
  error: 'error',
};

const TERRAIN_NAMES: Record<number, string> = {
  [Terrain.Grass]: 'herbe',
  [Terrain.Water]: 'eau',
  [Terrain.Sand]: 'sable',
};

async function boot(): Promise<void> {
  const fpsEl = byId('fps');
  const tileEl = byId('tile');
  const fundsEl = byId('funds');
  const powerEl = byId('power');
  const popEl = byId('population');
  const jobsEl = byId('jobs');
  const demandR = byId('demand-r');
  const demandC = byId('demand-c');
  const demandI = byId('demand-i');
  const waterEl = byId('water');
  const commuteEl = byId('commute');
  const happinessEl = byId('happiness');
  const moodEl = byId('mood-icon');
  const showServices = (s: SimSnapshot) => {
    const fmt = (n: { capacity: number; demand: number }) =>
      n.capacity === 0 ? 'aucune' : `${n.demand}/${n.capacity}`;
    powerEl.textContent = fmt(s.power);
    waterEl.textContent = fmt(s.water);
    powerEl.classList.toggle('short', s.power.demand > s.power.capacity);
    popEl.textContent = s.population.toLocaleString('fr-FR');
    jobsEl.textContent = s.jobs.toLocaleString('fr-FR');
    happinessEl.textContent = s.happiness === null ? '–' : `${s.happiness} %`;
    moodEl.style.setProperty('--i', String(moodIcon(s.happiness)));
    happinessEl.parentElement?.setAttribute(
      'title',
      `Bonheur moyen des habitants${s.unemployed ? ` · ${s.unemployed.toLocaleString('fr-FR')} sans emploi` : ''}`,
    );
    for (const [key, el] of [
      ['r', demandR],
      ['c', demandC],
      ['i', demandI],
    ] as const) {
      const v = s.demand[key];
      // Barre vers la droite si la demande est positive, vers la gauche sinon (pixels pairs).
      el.style.width = `${2 * Math.round(Math.abs(v) * 10)}px`;
      el.style.transform = v >= 0 ? 'none' : 'translateX(-100%)';
    }
    waterEl.classList.toggle('short', s.water.demand > s.water.capacity);
    const t = s.traffic;
    commuteEl.textContent = t.commuters
      ? `${Math.round(t.averageMinutes)} min` + (t.stranded ? ` (${t.stranded} sans)` : '')
      : '–';
    commuteEl.classList.toggle('short', t.stranded > 0 || t.jammedTiles > 0);
  };
  const costEl = byId('cost');
  const toastEl = byId('toast');

  // La simulation tourne dans son propre fil pour ne jamais bloquer l'affichage.
  const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const sim = Comlink.wrap<SimApi>(worker);
  const seed = Number(new URLSearchParams(location.search).get('graine') ?? 1) || 1;
  // Après « Charger », la page est rechargée et reprend la dernière sauvegarde.
  let loaded = false;
  let loadMessage = '';
  if (takeLoadRequest()) {
    try {
      loaded = await loadPendingSave(sim);
      loadMessage = loaded ? 'Partie chargée' : 'Aucune sauvegarde trouvée';
    } catch (err) {
      console.error(err);
      loadMessage = 'Sauvegarde illisible, nouvelle partie';
    }
  }
  if (!loaded) await sim.newGame(seed);
  const [
    terrain,
    roads,
    trees,
    zones,
    nets,
    structures,
    services,
    buildings,
    snapshot,
    modules,
    coverage,
    landValue,
    trafficLevels,
    carPaths,
  ] = await Promise.all([
    sim.getTerrain(),
    sim.getRoads(),
    sim.getTrees(),
    sim.getZones(),
    sim.getNets(),
    sim.getStructures(),
    sim.getServices(),
    sim.getBuildings(),
    sim.getSnapshot(),
    sim.getModules(),
    sim.getCoverage(),
    sim.getLandValue(),
    sim.getTrafficLevels(),
    sim.getCarPaths(),
  ]);

  const app = new Application();
  const dpr = window.devicePixelRatio || 1;
  await app.init({
    resizeTo: window,
    resolution: dpr,
    autoDensity: true,
    roundPixels: true,
    background: 0x1b2430,
    antialias: false,
    preference: 'webgl',
    powerPreference: 'low-power',
  });
  document.body.appendChild(app.canvas);

  const world = new Container();
  app.stage.addChild(world);

  // Le sol (relief, eau, routes, zones, aperçu) est peint par un seul shader au pixel près.
  const heights = new Heightmap(terrain, MAP_SIZE, seed);
  setGroundHeight((x, y) => heights.heightAt(x, y));
  const ground = new GroundRenderer(terrain, roads, zones, trees.slice(), heights, MAP_SIZE);
  ground.setTrafficLevels(trafficLevels);
  const treeLayer = new TreeRenderer(trees, MAP_SIZE, buildTreeTextures(), ground);
  const utilityLayer = new UtilityRenderer(nets, structures, services, zones, MAP_SIZE);
  utilityLayer.setCoverage(coverage, landValue);
  const buildingLayer = new BuildingRenderer(
    buildings,
    zones,
    MAP_SIZE,
    await loadBuildingTextures(),
    heights,
    { structures, modules, textures: await loadCivicTextures() },
  );
  // Les voitures passent sous les arbres et les bâtiments qui sont devant elles.
  const carLayer = new CarRenderer(
    await loadCarTextures(),
    trafficLevels,
    roads,
    MAP_SIZE,
    heights,
  );
  carLayer.setPaths(carPaths, snapshot.traffic.commuters);
  // Ponts en arc, redessinés à chaque changement de route ; les voitures montent dessus.
  const bridges = new BridgeRenderer(roads, terrain, heights, MAP_SIZE);
  ground.onRoadsChanged = () => bridges.rebuild();
  carLayer.deckAt = (x, y) => bridges.deckAt(x, y);
  // Piétons décoratifs sur les trottoirs, sous les bâtiments.
  const pedestrians = new PedestrianRenderer(
    ground.roadLayer.roads,
    ground.zoneLayer.zones,
    buildingLayer.buildings,
    terrain,
    heights,
    MAP_SIZE,
  );
  world.addChild(
    ground.container,
    bridges.container,
    carLayer.container,
    treeLayer.container,
    utilityLayer.overlayContainer,
    pedestrians.container,
    buildingLayer.container,
    utilityLayer.container,
  );

  const camera = new Camera(world, app.screen.width, app.screen.height, dpr);
  const center = tileToWorld(MAP_SIZE / 2, MAP_SIZE / 2);
  camera.x = center.x;
  camera.y = center.y;
  camera.apply();
  app.renderer.on('resize', (w: number, h: number) => camera.resize(w, h));

  const controls = new CameraControls(camera, app.canvas);

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const toast = (message: string): void => {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), 2400);
  };
  const toolbar = new Toolbar();
  const toolButtons = document.querySelectorAll<HTMLButtonElement>('#tools button[data-tool]');
  const viewButtons = document.querySelectorAll<HTMLButtonElement>('#tools button[data-view]');
  const viewsGroup = document.querySelector<HTMLButtonElement>('#tools [data-group="views"]');
  let funds = snapshot.funds;
  // Fiche des services publics ; `tools` n'est appelé qu'au clic, une fois créé.
  const civicPanel = new CivicPanel(
    {
      structures,
      modules,
      roads: ground.roadLayer.roads,
      services: () => utilityLayer.services,
      funds: () => funds,
    },
    (at, m) => tools.addModule(at, m),
  );
  const tools = new ToolController(
    sim,
    camera,
    app.canvas,
    ground,
    terrain,
    ground.roadLayer,
    treeLayer,
    ground.zoneLayer,
    utilityLayer,
    buildingLayer,
    {
      costLabel: costEl,
      toast,
      setFunds(f) {
        fundsEl.textContent = `${f.toLocaleString('fr-FR')} §`;
        funds = f;
        civicPanel.refresh();
      },
      setActiveTool(tool) {
        toolButtons.forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
        toolbar.setActiveTool(tool);
        app.canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair';
        ground.gridVisible = tool !== 'select';
      },
      setView(view) {
        // Les vues électricité/eau et la vue trafic s'excluent.
        if (view !== 'normal') ground.trafficView = false;
        viewButtons.forEach((b) => b.classList.toggle('active', b.dataset.view === view));
        viewsGroup?.classList.toggle(
          'active',
          (COVERAGE_VIEWS as readonly string[]).includes(view),
        );
      },
      inspect(tile) {
        civicPanel.show(tile);
      },
      feedback(action) {
        const name = ACTION_SFX[action];
        if (name) sound.sfx(name);
      },
    },
  );
  tools.setFunds(snapshot.funds);
  toolButtons.forEach((b) =>
    b.addEventListener('click', () => tools.setTool((b.dataset.tool ?? 'select') as ToolName)),
  );
  byId('undo').addEventListener('click', () => void tools.undo());
  const toggleTraffic = () => {
    const on = !ground.trafficView;
    if (on && utilityLayer.currentView !== 'normal') tools.toggleView(utilityLayer.currentView);
    ground.trafficView = on;
    viewButtons.forEach((b) => b.classList.toggle('active', on && b.dataset.view === 'traffic'));
  };
  viewButtons.forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.view === 'traffic') toggleTraffic();
      else tools.toggleView((b.dataset.view ?? 'power') as Exclude<ServiceView, 'normal'>);
    }),
  );
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.toLowerCase() === 'v') toggleTraffic();
  });
  showServices(snapshot);

  // Outil Sélection : un clic sur un bâtiment ouvre sa fiche (habitants, avis, employés).
  const inspector = new Inspector(sim);
  app.canvas.addEventListener('click', () => {
    if (tools.tool !== 'select') return;
    const t = tools.hovered();
    if (t) void inspector.open(t);
    else inspector.close();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inspector.isOpen) inspector.close();
  });

  const clock = new GameClock(sim, {
    toast,
    setFunds: (f) => tools.setFunds(f),
    sfx: (name) => sound.sfx(name),
  });
  clock.onTick(snapshot);
  if (loadMessage) toast(loadMessage);
  void sim.start(
    Comlink.proxy((s) => {
      clock.onTick(s);
      showServices(s);
      if (s.funds !== funds) {
        funds = s.funds;
        civicPanel.refresh();
      }
      // Un chantier qui avance quelque part en ville (pas plus d'un coup par tick).
      if (s.buildingChanges.length && clock.running) sound.sfx('grow');
      buildingLayer.applyChanges(s.buildingChanges);
      population = s.population;
      commuters = s.traffic.commuters;
      if (s.trafficLevels) {
        ground.setTrafficLevels(s.trafficLevels);
        carLayer.levels = s.trafficLevels;
      }
      if (s.carPaths) carLayer.setPaths(s.carPaths, s.traffic.commuters);
      treeLayer.applyChanges(s.treeChanges);
    }),
  );

  // Son : réglages du menu, clic des boutons, ambiance qui suit la ville et la caméra.
  initSoundPanel(sound);
  document.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest('button');
    if (!b || b.id === 'sound-toggle') return;
    sound.sfx(b.dataset.group ? 'open' : 'click');
  });
  let population = snapshot.population;
  let commuters = snapshot.traffic.commuters;
  setInterval(
    () =>
      sound.updateAmbience({
        population,
        commuters,
        zoom: camera.level,
        paused: !clock.running,
      }),
    500,
  );
  // Plein écran (F11), dans le navigateur comme dans l'exe.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'F11') return;
    e.preventDefault();
    void toggleFullscreen();
  });

  // Boucle d'affichage : caméra, découpage de la vue, outils, compteur d'images/s.
  let frames = 0;
  let lastFpsUpdate = performance.now();
  let lastCam = '';
  app.ticker.add((ticker) => {
    controls.update(ticker.deltaMS / 1000);
    carLayer.update(clock.running ? ticker.deltaMS / 1000 : 0, camera.level);
    // En vue trafic, la charge des ponts se lit sur la chaussée peinte à plat.
    bridges.container.visible = !ground.trafficView;
    const view = camera.viewRect();
    ground.update(view, camera.level, performance.now() / 1000);
    const visible = (i: number, v: typeof view) => ground.isChunkVisible(i, v);
    treeLayer.cull(view, visible);
    utilityLayer.cull(view, visible);
    buildingLayer.cull(view, visible);
    // Les piétons s'arrêtent quand le temps est en pause.
    const paused = document.body.classList.contains('paused');
    pedestrians.update(paused ? 0 : ticker.deltaMS / 1000, view, camera.level);
    treeLayer.setZoom(camera.level);
    const cam = `${camera.x},${camera.y},${camera.zoom}`;
    if (cam !== lastCam) {
      lastCam = cam;
      tools.refresh();
    }
    const t = tools.hovered();
    if (t) {
      const i = tileIndex(t.x, t.y);
      const z = (zones[i] ?? 0) as Zone;
      const zoneText = z ? `, zone ${ZONE_NAMES[z]}` : '';
      const value = utilityLayer.landValue[i] ?? 0;
      tileEl.textContent = `${t.x}, ${t.y} (${TERRAIN_NAMES[terrain[i] ?? 0] ?? '?'}${zoneText}, valeur ${value})`;
    } else {
      tileEl.textContent = '–';
    }
    frames += 1;
    const now = performance.now();
    if (now - lastFpsUpdate >= 500) {
      fpsEl.textContent = String(Math.round((frames * 1000) / (now - lastFpsUpdate)));
      frames = 0;
      lastFpsUpdate = now;
    }
  });

  // Accès de débogage depuis la console du navigateur.
  Object.assign(window, {
    slop: {
      app,
      camera,
      ground,
      cars: carLayer,
      bridges,
      trees: treeLayer,
      buildings: buildingLayer,
      tools,
      sim,
      clock,
      inspector,
      pedestrians,
      sound,
    },
  });
}

/** Bascule le plein écran : fenêtre native dans l'exe, API du navigateur sinon. */
async function toggleFullscreen(): Promise<void> {
  if ('__TAURI_INTERNALS__' in window) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  } else if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
}

void boot();
