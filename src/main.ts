import * as Comlink from 'comlink';
import { Application, Container } from 'pixi.js';
import { CameraControls } from './input/CameraControls';
import { DISTRICT_TOOLS, ToolController, type ToolName } from './input/ToolController';
import { Camera } from './render/Camera';
import { GroundCache } from './render/GroundCache';
import { GroundRenderer } from './render/GroundRenderer';
import { Heightmap } from './render/heightmap';
import { TILE_H, TILE_W, setGroundHeight, tileToWorld } from './render/iso';
import { buildTreeTextures } from './render/textures';
import { TreeRenderer } from './render/TreeRenderer';
import {
  BuildingRenderer,
  loadBuildingHeights,
  loadBuildingTextures,
  loadCivicTextures,
  loadLifeTextures,
  loadUtilityTextures,
  loadWindRotor,
  loadGrandTextures,
  loadHallTextures,
  loadLandmarkTextures,
  loadTourismTextures,
} from './render/BuildingRenderer';
import { EventBubbles } from './render/EventBubbles';
import { Atmosphere } from './render/Atmosphere';
import { NightLights } from './render/nightLights';
import { WeatherUi } from './ui/WeatherUi';
import { loadConstructionTextures } from './render/construction';
import type { CityEvent, LifeStats } from './shared/life';
import { BridgeRenderer } from './render/BridgeRenderer';
import { CarRenderer, loadCarTextures } from './render/CarRenderer';
import { ServiceVehicles, loadVehicleTextures } from './render/ServiceVehicles';
import { BargeRenderer, loadFreightTextures } from './render/BargeRenderer';
import { TruckRenderer, loadTruckTextures } from './render/TruckRenderer';
import { ResourceRenderer } from './render/ResourceRenderer';
import { PedestrianRenderer } from './render/PedestrianRenderer';
import { COVERAGE_VIEWS, type ServiceView, UtilityRenderer } from './render/UtilityRenderer';
import { CivicPanel } from './ui/CivicPanel';
import { DistrictPanel } from './ui/DistrictPanel';
import { GrandPanel } from './ui/GrandPanel';
import { BorderMarkers } from './render/BorderMarkers';
import { TransitPanel } from './ui/TransitPanel';
import { TransitRenderer, loadTransitTextures } from './render/TransitRenderer';
import { CityPanel } from './ui/CityPanel';
import { TourismPanel } from './ui/TourismPanel';
import { TOURISM_OFFICE } from './shared/tourism';
import { DistrictRenderer } from './render/DistrictRenderer';
import { RangeRenderer } from './render/RangeRenderer';
import type { District } from './shared/districts';
import { GameClock } from './ui/GameClock';
import { SavePanel } from './ui/SavePanel';
import { Inspector, moodIcon } from './ui/Inspector';
import { Toolbar } from './ui/Toolbar';
import { BRIDGE_SPECS, BRIDGE_STYLES, BridgeStyle } from './shared/bridges';
import './ui/style.css';
import { installHudFont } from './ui/hudFont';
import { MainMenu, mainMenuNeeded, toggleFullscreen } from './ui/MainMenu';
import { readRegion, readRegionCity, takePendingRegionCity, takePendingSave } from './ui/saves';
import { type PlayedCity, RegionScreen } from './ui/RegionScreen';
import { newGameRegion } from './ui/homeRegion';
import { citySeed, regionContext } from './shared/region';
import type { SimApi, SimSnapshot } from './shared/api';
import { MAP_SIZE, Terrain, tileIndex } from './shared/world';
import { ZONE_NAMES, type Zone } from './shared/zones';
import { checkForUpdate } from './ui/updater';
import { connectAi } from './ai/link';
import { handleMcpMessage } from './ai/mcp';
import { AI_INSTRUCTIONS, gameTools } from './ai/tools';
import { ZOOM_LEVELS } from './render/Camera';
import { lodOf } from './render/lod';
import { StreetProps } from './render/streetProps';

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
  const lifeEl = byId('life');
  const showLife = (l: LifeStats) => {
    const parts = [
      l.fires ? `${l.fires} feu${l.fires > 1 ? 'x' : ''}` : '',
      `${l.crimes} délit${l.crimes > 1 ? 's' : ''}` + (l.arrests ? ` (${l.arrests} arrêtés)` : ''),
      l.garbageTiles ? `ordures ${l.garbageTiles}` : '',
      `pollution ${l.pollution}`,
      l.tapWater >= 10 ? `eau du robinet ${l.tapWater}` : '',
    ].filter(Boolean);
    lifeEl.textContent = parts.join(' · ');
    lifeEl.title = `Pollution de l’air des logements : ${l.pollution} / 100 · eau des rivières : ${l.waterPollution} / 100 · eau du robinet : ${l.tapWater} / 100 · eaux usées traitées : ${l.sewageTreated} %`;
    utilityLayer.setWind(l.windTo, l.windForce);
    lifeEl.classList.toggle('short', l.fires > 0 || l.garbageTiles > 0);
  };
  const costEl = byId('cost');
  const toastEl = byId('toast');

  // La simulation tourne dans son propre fil pour ne jamais bloquer l'affichage.
  const worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  const sim = Comlink.wrap<SimApi>(worker);
  let seed = Number(new URLSearchParams(location.search).get('graine') ?? 1) || 1;
  // Après « Charger », la page est rechargée et reprend la dernière sauvegarde.
  let loaded = false;
  let loadMessage = '';
  // Ville de région en cours (null : partie isolée) ; `founded` si on vient de la fonder.
  let played: PlayedCity | null = null;
  let founded = false;
  try {
    const regionCity = takePendingRegionCity();
    if (regionCity) {
      // Ouvrir (ou fonder) une ville de région, choisie sur l'écran de la région.
      const region = await readRegion(regionCity.regionId);
      if (!region) throw new Error('région introuvable');
      const ctx = regionContext(region, regionCity.slot);
      const save = await readRegionCity(region.id, regionCity.slot);
      seed = citySeed(region.seed, regionCity.slot);
      if (save) {
        await sim.loadGame(save);
        await sim.setRegion(ctx);
        loadMessage = `Bienvenue à ${ctx.cityName}`;
      } else {
        await sim.newGame(seed, ctx);
        founded = true;
        loadMessage = `${ctx.cityName} est fondée : tracez une route depuis le bord de la carte`;
      }
      played = { region, slot: regionCity.slot };
      loaded = true;
    } else {
      const pending = await takePendingSave();
      if (pending !== 'rien') {
        if (pending) {
          await sim.loadGame(pending);
          // Sauvegarde d'une ville de région : on la rebranche sur sa région.
          const r = pending.region && (await readRegion(pending.region.id).catch(() => null));
          if (r && pending.region) {
            await sim.setRegion(regionContext(r, pending.region.slot));
            played = { region: r, slot: pending.region.slot };
            seed = citySeed(r.seed, pending.region.slot);
          }
        }
        loaded = pending !== null;
        loadMessage = loaded ? 'Partie chargée' : 'Aucune sauvegarde trouvée';
      }
    }
  } catch (err) {
    console.error(err);
    loadMessage = `Sauvegarde illisible, nouvelle partie (${err instanceof Error ? err.message : String(err)})`;
  }
  if (!loaded) {
    // Nouvelle partie = nouvelle région, terrain neuf, ville au centre
    // (sauf graine forcée dans l'adresse, pour les essais).
    const home = new URLSearchParams(location.search).has('graine')
      ? null
      : await newGameRegion().catch((err: unknown) => {
          console.error(err);
          return null;
        });
    if (home) {
      const ctx = regionContext(home.region, home.slot);
      seed = citySeed(home.region.seed, home.slot);
      await sim.newGame(seed, ctx);
      played = home;
      founded = true;
      if (!loadMessage) loadMessage = `Nouvelle ville : ${ctx.cityName}, dans ${ctx.regionName}`;
    } else await sim.newGame(seed);
  }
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
    life,
    stock,
    districtMap,
    districtInfo,
    flood,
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
    sim.getLife(),
    sim.getStock(),
    sim.getDistrictMap(),
    sim.getDistricts(),
    sim.getFlood(),
  ]);
  const bridgeGrid = await sim.getBridges();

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
  const ground = new GroundRenderer(
    terrain,
    roads,
    zones,
    trees.slice(),
    heights,
    MAP_SIZE,
    bridgeGrid,
  );
  ground.setTrafficLevels(trafficLevels);
  const treeLayer = new TreeRenderer(trees, MAP_SIZE, buildTreeTextures(), ground);
  const utilityLayer = new UtilityRenderer(nets, structures, services, zones, MAP_SIZE);
  utilityLayer.setCoverage(coverage, landValue);
  utilityLayer.setLife(life);
  utilityLayer.terrain = terrain;
  const freightTextures = await loadFreightTextures();
  const buildingLayer = new BuildingRenderer(
    buildings,
    zones,
    MAP_SIZE,
    await loadBuildingTextures(),
    heights,
    {
      structures,
      modules,
      textures: await loadCivicTextures(),
      life: await loadLifeTextures(),
      utility: await loadUtilityTextures(),
      windRotor: await loadWindRotor(),
      grand: await loadGrandTextures(),
      landmarks: await loadLandmarkTextures(),
      tourism: await loadTourismTextures(),
      hallLevels: await loadHallTextures(),
      terrain,
      port: freightTextures.port,
      railYard: freightTextures.railYard,
    },
    { textures: await loadConstructionTextures(), heights: await loadBuildingHeights() },
  );
  buildingLayer.setLife(life.ruins, life.garbage);
  buildingLayer.setHallLevel(snapshot.hallLevel);
  // Fenêtres allumées la nuit : planches « lumières » tirées des planches de bâtiments.
  buildingLayer.lights = new NightLights();
  // Mobilier urbain (lampadaires, bancs, feux, terrasses) : seulement de près (voir lod.ts).
  buildingLayer.props = new StreetProps(roads, zones, buildings, terrain, MAP_SIZE);
  ground.setFlood(flood);
  buildingLayer.setFires(snapshot.fires);
  // Bulles au-dessus des bâtiments : délits, arrestations, feux éteints.
  const bubbles = await EventBubbles.create(MAP_SIZE, heights);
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
  const bridges = new BridgeRenderer(roads, terrain, heights, MAP_SIZE, ground.bridges);
  // Transports en commun : arrêts sur les trottoirs, plan des lignes en vue des transports.
  const transitLayer = new TransitRenderer(
    await loadTransitTextures(),
    ground.roadLayer.roads,
    MAP_SIZE,
    heights,
  );
  transitLayer.deckAt = (x, y) => bridges.deckAt(x, y);
  ground.onRoadsChanged = (changes) => {
    buildingLayer.markAround(changes);
    bridges.rebuild();
    borderLayer.draw();
    transitLayer.roadsChanged();
    void transitPanel.refresh();
  };
  carLayer.deckAt = (x, y) => bridges.deckAt(x, y);
  // Péniches du port fluvial, sur la rivière.
  const barges = new BargeRenderer(freightTextures, terrain, structures, MAP_SIZE);
  barges.setFreight(snapshot.freight);
  // Camions de marchandises : des usines vers le port, la gare de fret, les commerces ou le bord.
  const trucks = new TruckRenderer(
    await loadTruckTextures(),
    {
      roads: ground.roadLayer.roads,
      zones: ground.zoneLayer.zones,
      buildings: buildingLayer.buildings,
      structures,
    },
    MAP_SIZE,
    heights,
  );
  trucks.setHubs(snapshot.freight, snapshot.rail);
  trucks.deckAt = (x, y) => bridges.deckAt(x, y);
  // Pompiers, police, ambulances et bennes, partis des bâtiments de service.
  const vehicles = new ServiceVehicles(
    await loadVehicleTextures(),
    {
      structures,
      modules,
      roads: ground.roadLayer.roads,
      services: () => utilityLayer.services,
      stock,
      buildings: buildingLayer.buildings,
    },
    MAP_SIZE,
    heights,
  );
  vehicles.deckAt = carLayer.deckAt;
  // Piétons décoratifs sur les trottoirs, sous les bâtiments.
  const pedestrians = new PedestrianRenderer(
    ground.roadLayer.roads,
    ground.zoneLayer.zones,
    buildingLayer.buildings,
    terrain,
    heights,
    MAP_SIZE,
  );
  // Quartiers : teinte, liseré et noms, visibles quand on les peint ou que le panneau est ouvert.
  const districtLayer = new DistrictRenderer(districtMap, MAP_SIZE, byId('district-labels'));
  districtLayer.setDistricts(districtInfo.districts);
  let districtList: District[] = districtInfo.districts;
  // Le sol est peint dans une image à la taille de l'écran, sous le monde (voir GroundCache).
  // Rayon d'action des services, parcs et réseaux pendant la pose.
  const rangeLayer = new RangeRenderer(structures, modules, MAP_SIZE);
  // Ressources des filières industrielles, teintées au sol quand on zone de l'industrie.
  const resourceLayer = new ResourceRenderer(await sim.getResources(), MAP_SIZE);
  // Flèches au bord de la carte : où raccorder les autoroutes aux voisines et aux grands projets.
  const borderLayer = new BorderMarkers(ground.roadLayer.roads, MAP_SIZE);
  borderLayer.setContext(played ? regionContext(played.region, played.slot) : null);
  const groundCache = new GroundCache(app.renderer, ground.container);
  app.stage.addChildAt(groundCache.sprite, 0);
  world.addChild(
    resourceLayer.container,
    barges.container,
    bridges.container,
    carLayer.container,
    trucks.container,
    transitLayer.container,
    vehicles.container,
    treeLayer.container,
    utilityLayer.overlayContainer,
    districtLayer.container,
    rangeLayer.container,
    borderLayer.container,
    pedestrians.container,
    buildingLayer.container,
    vehicles.jets,
    utilityLayer.container,
    bubbles.container,
    transitLayer.overlay,
  );

  // Jour et nuit, saisons, pluie, neige et éclairs (par-dessus le monde, en coordonnées d'écran).
  const atmosphere = new Atmosphere(app.screen);
  app.stage.addChild(atmosphere.overlay);
  atmosphere.setWeather(snapshot.weather, snapshot.tick);
  buildingLayer.wind = snapshot.weather.wind;
  const atmosphereTargets = {
    ground,
    buildings: buildingLayer,
    trees: treeLayer.container,
    others: [bridges.container, carLayer.container, pedestrians.container, utilityLayer.container],
  };

  const camera = new Camera(world, app.screen.width, app.screen.height, dpr);
  const center = tileToWorld(MAP_SIZE / 2, MAP_SIZE / 2);
  camera.x = center.x;
  camera.y = center.y;
  camera.apply();
  app.renderer.on('resize', (w: number, h: number) => camera.resize(w, h));

  const controls = new CameraControls(camera, app.canvas, {
    // Dézoom continu : au palier le plus éloigné, la carte de la région prend le relais.
    onZoomOutLimit(sx, sy) {
      const w = camera.screenToWorld(sx, sy);
      const a = w.x / (TILE_W / 2);
      const b = w.y / (TILE_H / 2);
      void regionScreen.openFromCity((a + b) / 2, (b - a) / 2);
    },
    blocked: () => regionScreen.isOpen,
  });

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
      stock,
      terrain,
      waterPollution: () => lifeGrids.waterPollution,
    },
    (at, m) => tools.addModule(at, m),
  );
  // Panneau des quartiers ; la vue des quartiers s'affiche avec lui ou avec leurs outils.
  let districtPanelOpen = false;
  const updateDistrictView = () =>
    districtLayer.setVisible(districtPanelOpen || DISTRICT_TOOLS.includes(tools.tool));
  const districtPanel = new DistrictPanel(sim, {
    onInfo(info) {
      districtList = info.districts;
      districtLayer.setDistricts(info.districts);
    },
    onDistrictChanges: (c) => districtLayer.applyChanges(c),
    onLandValue: (lv) => utilityLayer.setCoverage(utilityLayer.coverage, lv),
    onSelect: (id) => districtLayer.setHighlight(id),
    setTool: (tool) => tools.setTool(tool),
    onOpen(open) {
      districtPanelOpen = open;
      // Le panneau prend la place des finances et des grands projets.
      if (open && !byId('budget').hidden) byId('budget-close').click();
      if (open && grandPanel.isOpen) void grandPanel.toggle(false);
      if (open && transitPanel.isOpen) void transitPanel.toggle(false);
      if (open && cityPanel.isOpen) cityPanel.toggle(false);
      if (open && tourismPanel.isOpen) void tourismPanel.toggle(false);
      updateDistrictView();
    },
    toast: (m) => toast(m),
  });
  byId('district-open').addEventListener('click', () => districtPanel.toggle(true));
  // Grands projets de la région : même place que les quartiers et les finances.
  const grandPanel = new GrandPanel(sim, {
    toast: (m) => toast(m),
    openRegion(slot) {
      void grandPanel.toggle(false);
      void regionScreen.openAt(slot);
    },
    onOpen(open) {
      if (!open) return;
      if (!byId('budget').hidden) byId('budget-close').click();
      if (districtPanel.isOpen) void districtPanel.toggle(false);
      if (transitPanel.isOpen) void transitPanel.toggle(false);
      if (cityPanel.isOpen) cityPanel.toggle(false);
      if (tourismPanel.isOpen) void tourismPanel.toggle(false);
    },
  });
  // Transports en commun : même place que les autres panneaux ; le tracé passe par l'outil 'transit'.
  const transitPanel = new TransitPanel(sim, transitLayer, app.canvas, {
    toast: (m) => toast(m),
    hovered: () => tools.hovered(),
    beginDrawing: () => tools.setTool('transit'),
    endDrawing() {
      if (tools.tool === 'transit') tools.setTool('select');
    },
    applied(r) {
      tools.setFunds(r.funds);
      if (r.coverage && r.landValue) utilityLayer.setCoverage(r.coverage, r.landValue);
    },
    onOpen(open) {
      if (!open) return;
      if (!byId('budget').hidden) byId('budget-close').click();
      if (districtPanel.isOpen) void districtPanel.toggle(false);
      if (grandPanel.isOpen) void grandPanel.toggle(false);
      if (cityPanel.isOpen) cityPanel.toggle(false);
      if (tourismPanel.isOpen) void tourismPanel.toggle(false);
    },
  });
  // Mairie : conseillers, journal local, objectifs à paliers et monuments.
  const cityPanel = new CityPanel(sim, {
    toast: (m) => toast(m),
    place: (kind) => tools.placeLandmark(kind),
    focus([x, y, w, h]) {
      const p = tileToWorld(x + w / 2, y + h / 2);
      camera.x = p.x;
      camera.y = p.y;
      camera.apply();
    },
    onOpen(open) {
      if (!open) return;
      if (!byId('budget').hidden) byId('budget-close').click();
      if (districtPanel.isOpen) void districtPanel.toggle(false);
      if (grandPanel.isOpen) void grandPanel.toggle(false);
      if (transitPanel.isOpen) void transitPanel.toggle(false);
      if (tourismPanel.isOpen) void tourismPanel.toggle(false);
    },
    cityName: () => byId('city-name').textContent?.replace(/^Région$/, 'la ville') ?? 'la ville',
    setFunds: (f) => tools.setFunds(f),
    hallChanged(level, coverage) {
      buildingLayer.setHallLevel(level);
      if (coverage) {
        void Promise.all([sim.getCoverage(), sim.getLandValue()]).then(([c, v]) =>
          utilityLayer.setCoverage(c, v),
        );
      }
    },
  });
  await cityPanel.load();
  // Office du tourisme : même place que les autres panneaux.
  const tourismPanel = new TourismPanel(sim, {
    toast: (m) => toast(m),
    place: (kind) => tools.placeLandmark(kind),
    focus([x, y, w, h]) {
      const p = tileToWorld(x + w / 2, y + h / 2);
      camera.x = p.x;
      camera.y = p.y;
      camera.apply();
    },
    setFunds: (f) => tools.setFunds(f),
    onLevel: (level) => buildingLayer.setTourismLevel(level),
    onOpen(open) {
      if (!open) return;
      if (!byId('budget').hidden) byId('budget-close').click();
      if (districtPanel.isOpen) void districtPanel.toggle(false);
      if (grandPanel.isOpen) void grandPanel.toggle(false);
      if (transitPanel.isOpen) void transitPanel.toggle(false);
      if (cityPanel.isOpen) cityPanel.toggle(false);
    },
  });
  buildingLayer.setTourismLevel(snapshot.tourismLevel);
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
        resourceLayer.setVisible(
          tool === 'zoneI' || tool === 'riverPort' || tool === 'railFreight',
        );
        districtPanelOpen = districtPanel.isOpen;
        districtLayer.setVisible(districtPanelOpen || DISTRICT_TOOLS.includes(tool));
        if (tool !== 'transit' && transitPanel.isDrawing) transitPanel.stopDrawing();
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
      districtBrush: () => districtPanel.brush(),
      districtColor: () =>
        districtList.find((d) => d.id === districtPanel.selected)?.color ?? 0xf0f0f0,
      districtChanges(changes) {
        districtLayer.applyChanges(changes);
        if (districtPanel.isOpen) void districtPanel.refresh();
      },
      inspectGrand: () => void grandPanel.toggle(true),
      inspectLandmark: (kind) =>
        kind === TOURISM_OFFICE
          ? void tourismPanel.toggle(true)
          : cityPanel.toggle(true, kind === 0 ? 'mairie' : 'objectifs'),
      structuresChanged: () => {
        void grandPanel.refresh();
        void cityPanel.refreshProgress();
        void tourismPanel.refresh();
      },
    },
  );
  tools.range = rangeLayer;
  tools.bridgeLayer = ground.bridgeLayer;
  // Choix du style des ponts : « au mieux » ou l'un des dix ponts.
  const bridgeSelect = byId('bridge-style') as HTMLSelectElement;
  for (const style of BRIDGE_STYLES) {
    const spec = BRIDGE_SPECS[style];
    const o = document.createElement('option');
    o.value = String(style);
    o.textContent =
      style === BridgeStyle.Auto
        ? spec.name
        : `${spec.name} (×${spec.factor.toLocaleString('fr-FR')})`;
    o.title = spec.help;
    bridgeSelect.append(o);
  }
  bridgeSelect.addEventListener('change', () => {
    tools.bridgeStyle = Number(bridgeSelect.value);
  });
  // Le volet ne doit pas se refermer quand on ouvre la liste.
  bridgeSelect.addEventListener('click', (e) => e.stopPropagation());
  tools.borders = borderLayer;
  tools.setFunds(snapshot.funds);
  void grandPanel.refresh();
  void transitPanel.refresh();
  let transitVersion = snapshot.transitVersion;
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
    // Tab : la carte de la région d'un coup (et retour en ville).
    if (e.key === 'Tab' && !(e.target as Element | null)?.closest('input, textarea, select')) {
      e.preventDefault();
      void regionScreen.toggleOverview();
    }
  });
  showServices(snapshot);

  // Outil Sélection : un clic sur un bâtiment ouvre sa fiche (habitants, avis, employés).
  const inspector = new Inspector(sim);
  app.canvas.addEventListener('click', () => {
    if (tools.tool !== 'select') return;
    const t = tools.hovered();
    // Panneau des quartiers ouvert : un clic sur un quartier le choisit.
    if (t && districtPanel.isOpen) {
      const id = districtLayer.idAt(tileIndex(t.x, t.y));
      if (id) {
        districtPanel.select(id);
        return;
      }
    }
    if (t) void inspector.open(t);
    else inspector.close();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && inspector.isOpen) inspector.close();
  });

  // Un clic sur le message d'un incendie amène la caméra sur place.
  let alertTile: number | undefined;
  toastEl.addEventListener('click', () => {
    if (alertTile === undefined) return;
    const p = tileToWorld((alertTile % MAP_SIZE) + 0.5, Math.floor(alertTile / MAP_SIZE) + 0.5);
    camera.x = p.x;
    camera.y = p.y;
    camera.apply();
  });
  const announce = (events: readonly CityEvent[]) => {
    bubbles.add(events);
    const big = events.find((e) =>
      ['fire', 'burned', 'full', 'flood', 'flooded', 'storm', 'lightning', 'heat', 'dry'].includes(
        e.kind,
      ),
    );
    if (!big) return;
    alertTile = big.tile;
    const x = big.tile % MAP_SIZE;
    const y = Math.floor(big.tile / MAP_SIZE);
    const global = big.kind === 'storm' || big.kind === 'heat' || big.kind === 'dry';
    toast(global ? big.text : `${big.text} (case ${x}, ${y}) · cliquer pour y aller`);
  };
  showLife(snapshot.lifeStats);
  const weatherUi = new WeatherUi(sim, atmosphere, (m) => toast(m));
  weatherUi.show(snapshot.weather);

  const clock = new GameClock(sim, {
    toast,
    setFunds: (f) => tools.setFunds(f),
    // Ville de région : chaque sauvegarde met aussi sa fiche à jour dans la région.
    onSaved: async () => {
      await regionScreen.sync();
    },
  });
  new SavePanel({ toast, save: (slot) => clock.save(slot) });
  // Retour au menu principal : la partie part dans l'autosauvegarde (« Continuer » la reprend).
  byId('main-menu-open').addEventListener('click', () => {
    void clock.save('auto').then((ok) => {
      if (ok) location.reload();
    });
  });
  let speedBeforeRegion = clock.running;
  const regionScreen = new RegionScreen(
    sim,
    {
      toast,
      pause(paused) {
        if (paused) {
          speedBeforeRegion = clock.running;
          clock.setSpeed(0);
          // L'écran de région cache toute la ville : inutile de la redessiner.
          app.stop();
        } else {
          app.start();
          if (speedBeforeRegion) clock.setSpeed(1);
        }
      },
      saveCurrent: () => clock.save('auto'),
      onServices: (s) => utilityLayer.setServices(s),
      onProjects: () => void grandPanel.refresh(),
      onContext: (ctx) => borderLayer.setContext(ctx),
      enterCity(tx, ty) {
        // Retour de la carte de la région : la ville au zoom le plus éloigné, sur cette case.
        const p = tileToWorld(tx, ty);
        camera.zoomIndex = 0;
        camera.x = p.x;
        camera.y = p.y;
        camera.apply();
      },
    },
    played,
  );
  // Une ville tout juste fondée prend sa place dans la région tout de suite.
  if (founded) void regionScreen.sync();
  clock.onTick(snapshot);
  if (loadMessage) toast(loadMessage);
  let lifeGrids = life;
  // Le remplissage des décharges change lentement : on le relit chaque mois pour la fiche.
  let stockDay = 0;
  void sim.start(
    Comlink.proxy((s) => {
      clock.onTick(s);
      if (s.transitVersion !== transitVersion) {
        transitVersion = s.transitVersion;
        void transitPanel.refresh();
      }
      cityPanel.onTick(s);
      buildingLayer.setTourismLevel(s.tourismLevel);
      barges.setFreight(s.freight);
      trucks.setHubs(s.freight, s.rail);
      if (s.tick % 7 === 0) void tourismPanel.refresh();
      buildingLayer.setHallLevel(s.hallLevel);
      if (s.tick - stockDay >= 30) {
        stockDay = s.tick;
        void grandPanel.refresh();
        void sim.getStock().then((g) => {
          stock.set(g);
          civicPanel.refresh();
        });
      }
      showServices(s);
      if (s.funds !== funds) {
        funds = s.funds;
        civicPanel.refresh();
      }
      buildingLayer.applyChanges(s.buildingChanges, true);
      if (s.trafficLevels) {
        ground.setTrafficLevels(s.trafficLevels);
        carLayer.levels = s.trafficLevels;
      }
      if (s.carPaths) carLayer.setPaths(s.carPaths, s.traffic.commuters);
      treeLayer.applyChanges(s.treeChanges);
      buildingLayer.applyRuinChanges(s.ruinChanges);
      vehicles.onTick(s.fires, s.events);
      buildingLayer.setFires(vehicles.visibleFires(s.fires));
      if (s.life) {
        buildingLayer.setLife(s.life.ruins, s.life.garbage);
        utilityLayer.setLife(s.life);
        lifeGrids = s.life;
      }
      if (s.services) {
        utilityLayer.setServices(s.services);
        civicPanel.refresh();
      }
      if (s.coverage && s.landValue) utilityLayer.setCoverage(s.coverage, s.landValue);
      announce(s.events);
      showLife(s.lifeStats);
      atmosphere.setWeather(s.weather, s.tick);
      buildingLayer.wind = s.weather.wind;
      weatherUi.show(s.weather);
      if (s.flood) ground.setFlood(s.flood);
    }),
  );

  // Plein écran (F11), dans le navigateur comme dans l'exe.
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'F11') return;
    e.preventDefault();
    void toggleFullscreen();
  });
  byId('fullscreen-toggle').addEventListener('click', () => void toggleFullscreen());

  // Boucle d'affichage : caméra, découpage de la vue, outils, compteur d'images/s.
  let frames = 0;
  let lastFpsUpdate = performance.now();
  let lastCam = '';
  // Le DOM n'est touché que si le texte change : sinon le navigateur refait le HUD à chaque image.
  const setTileText = (text: string) => {
    if (tileEl.textContent !== text) tileEl.textContent = text;
  };
  app.ticker.add((ticker) => {
    controls.update(ticker.deltaMS / 1000);
    carLayer.update(clock.running ? ticker.deltaMS / 1000 : 0, camera.level);
    transitLayer.update(clock.running ? ticker.deltaMS / 1000 : 0, camera.level, carLayer.levels);
    vehicles.daysPerSecond = clock.daysPerSecond;
    barges.daysPerSecond = clock.daysPerSecond;
    barges.update(clock.running ? ticker.deltaMS / 1000 : 0, camera.level);
    trucks.daysPerSecond = clock.daysPerSecond;
    trucks.update(clock.running ? ticker.deltaMS / 1000 : 0, camera.level);
    vehicles.update(clock.running ? ticker.deltaMS / 1000 : 0, camera.level, lifeGrids.garbage);
    buildingLayer.animate(performance.now() / 1000);
    buildingLayer.updateSites(clock.running ? ticker.deltaMS / 1000 : 0);
    bubbles.update(ticker.deltaMS / 1000);
    // En vue trafic, la charge des ponts se lit sur la chaussée peinte à plat.
    bridges.container.visible = !ground.trafficView;
    const view = camera.viewRect();
    ground.update(view, camera.level, performance.now() / 1000);
    const visible = (i: number, v: typeof view) => ground.isChunkVisible(i, v);
    treeLayer.cull(view, visible);
    utilityLayer.cull(view, visible);
    districtLayer.cull(view, visible);
    buildingLayer.setLod(lodOf(camera.level));
    buildingLayer.cull(view, visible);
    // Les piétons s'arrêtent quand le temps est en pause.
    const paused = document.body.classList.contains('paused');
    pedestrians.update(paused ? 0 : ticker.deltaMS / 1000, view, camera.level);
    treeLayer.setZoom(camera.level);
    const cam = `${camera.x},${camera.y},${camera.zoom}`;
    const camMoved = cam !== lastCam;
    if (camMoved) {
      lastCam = cam;
      tools.refresh();
    }
    districtLayer.updateLabels((x, y) => camera.worldToScreen(x, y), camMoved);
    const t = tools.hovered();
    if (t) {
      const i = tileIndex(t.x, t.y);
      const z = (zones[i] ?? 0) as Zone;
      const zoneText = z ? `, zone ${ZONE_NAMES[z]}` : '';
      const quarter = districtLayer.nameOf(districtLayer.idAt(i));
      const value = utilityLayer.landValue[i] ?? 0;
      const crime = lifeGrids.crime[i] ?? 0;
      const smog = lifeGrids.pollution[i] ?? 0;
      const dirty = lifeGrids.waterPollution[i] ?? 0;
      const nuisances = `${crime ? `, délinquance ${crime}` : ''}${smog ? `, pollution ${smog}` : ''}${dirty ? `, eau polluée ${dirty}` : ''}`;
      setTileText(
        `${t.x}, ${t.y} (${quarter ? `${quarter}, ` : ''}${TERRAIN_NAMES[terrain[i] ?? 0] ?? '?'}${zoneText}, valeur ${value}${nuisances})`,
      );
    } else {
      setTileText('–');
    }
    // Lumière du moment : ne repeint le sol et ne reteint les sprites que par paliers.
    const plain = ground.trafficView || utilityLayer.currentView !== 'normal';
    const atmo = atmosphere.update(ticker.deltaMS / 1000, clock.running, plain);
    if (atmo.changed) {
      atmosphere.apply(atmo.state, atmosphereTargets);
      weatherUi.setNight(atmo.state.night);
    }
    // En dernier : la caméra et l'aperçu des outils sont à jour pour cette image.
    groundCache.update(world, ground.takeChanged());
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
      groundCache,
      cars: carLayer,
      vehicles,
      barges,
      trucks,
      bridges,
      trees: treeLayer,
      buildings: buildingLayer,
      tools,
      sim,
      clock,
      inspector,
      pedestrians,
      districts: districtLayer,
      districtPanel,
      grandPanel,
      transit: transitPanel,
      transitLayer,
      cityPanel,
      tourismPanel,
      region: regionScreen,
      atmosphere,
    },
  });

  // Une IA (Claude…) peut piloter la partie par MCP : outils dans src/ai, relais dans
  // src-tauri/mcp (exe) ou vite.config.ts (dev). Le joueur voit chaque action en direct.
  const aiTools = gameTools({
    sim,
    applied(result, what) {
      tools.applyResult(result);
      toast(`IA : ${what}`);
    },
    async transitChanged(r) {
      if (r) {
        tools.setFunds(r.funds);
        if (r.coverage && r.landValue) utilityLayer.setCoverage(r.coverage, r.landValue);
      }
      await transitPanel.refresh();
    },
    speed: () => clock.currentSpeed,
    setSpeed: (s) => clock.setSpeed(s),
    save: (slot) => clock.save(slot),
    region: {
      info: () => regionScreen.aiInfo(),
      async launch(type, slot) {
        const message = await regionScreen.launchGrandProject(type, slot);
        toast(`IA : ${message}`);
        return message;
      },
      async remove(slot) {
        const message = await regionScreen.removeGrandProject(slot);
        toast(`IA : ${message}`);
        return message;
      },
    },
    async grandChanged() {
      await grandPanel.refresh();
    },
    lookAt(x, y, zoomIndex) {
      if (zoomIndex !== undefined) {
        camera.zoomIndex = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, zoomIndex));
      }
      if (x >= 0 && y >= 0) {
        const p = tileToWorld(x + 0.5, y + 0.5);
        camera.x = p.x;
        camera.y = p.y;
      }
      camera.apply();
    },
    async screenshot(maxWidth) {
      // Deux images pour que le sol (peint en cache) suive la caméra, puis lecture de l'écran
      // juste après un rendu (le tampon WebGL est encore plein).
      for (let k = 0; k < 2; k++) await new Promise((r) => requestAnimationFrame(r));
      app.render();
      const src = app.canvas;
      const scale = Math.min(1, maxWidth / src.width);
      const out = document.createElement('canvas');
      out.width = Math.round(src.width * scale);
      out.height = Math.round(src.height * scale);
      const ctx = out.getContext('2d');
      if (!ctx) throw new Error('Pas de contexte 2D');
      ctx.imageSmoothingEnabled = scale < 1;
      ctx.drawImage(src, 0, 0, out.width, out.height);
      return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    },
  });
  void connectAi((message) =>
    handleMcpMessage(message, aiTools, {
      name: 'slopcity',
      version: '1.0.0',
      instructions: AI_INSTRUCTIONS,
    }),
  ).then((url) => {
    if (url) console.info(`SlopCity : serveur MCP pour une IA sur ${url}`);
  });
}

installHudFont();
void start();
void checkForUpdate();

/** Menu principal d'abord (sauf rechargement voulu par le jeu), puis la ville. */
async function start(): Promise<void> {
  const menu = mainMenuNeeded() ? new MainMenu() : null;
  if (menu) await menu.run();
  try {
    await boot();
  } finally {
    menu?.close();
  }
}
