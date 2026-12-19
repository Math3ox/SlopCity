import { type BuiltRoad, RoadType, isMotorway, servesBuildings } from '../shared/traffic';
import type { RangeRenderer } from '../render/RangeRenderer';
import type { Remote } from 'comlink';
import type { Camera } from '../render/Camera';
import { type DataLayer, ZONE_COLORS } from '../render/GroundRenderer';
import type { BuildingRenderer } from '../render/BuildingRenderer';
import { COVERAGE_VIEWS, type ServiceView, type UtilityRenderer } from '../render/UtilityRenderer';
import { isCivic } from '../shared/civic';
import { isPark } from '../shared/life';
import type { ActionResult, SimApi } from '../shared/api';
import {
  type Tile,
  bulldozeCost,
  planLine,
  planRect,
  roadPathCost,
  widenPath,
} from '../shared/roads';
import { inBounds, tileIndex } from '../shared/world';
import {
  Net,
  STRUCTURES,
  Service,
  Structure,
  canLayNet,
  footprint,
  netCost,
  placementProblem,
  structureOrigin,
  structureType,
  utilityModules,
} from '../shared/utilities';
import { DEZONE_COST, Zone, zoneCost } from '../shared/zones';
import { grandKindOf } from '../shared/grand';
import type { BorderMarkers } from '../render/BorderMarkers';
import {
  LANDMARKS,
  landmarkFootprint,
  landmarkKindOf,
  landmarkPlacementProblem,
} from '../shared/progress';
import { RAIL_STATION, RIVER_PORT } from '../shared/freight';

export type ToolName =
  | 'select'
  | 'road'
  | 'avenue'
  | 'highway'
  | 'ramp'
  | 'regional'
  /** Pont ou viaduc en ligne droite, au-dessus de l'eau comme de la terre. */
  | 'bridge'
  | 'bulldoze'
  | 'zoneR'
  | 'zoneC'
  | 'zoneI'
  | 'powerLine'
  | 'waterPipe'
  | 'coalPlant'
  | 'windTurbine'
  | 'dam'
  | 'waterPump'
  | 'policeStation'
  | 'fireStation'
  | 'clinic'
  | 'school'
  | 'landfill'
  | 'square'
  | 'garden'
  | 'boules'
  | 'district'
  | 'undistrict'
  /** Tracé d'une ligne de transports en commun : les clics vont au panneau des transports. */
  | 'transit'
  | 'landmark'
  /** Port fluvial : le monument de genre RIVER_PORT, posé depuis le volet des zones. */
  | 'riverPort'
  /** Gare de fret : le monument de genre RAIL_STATION, idem. */
  | 'railFreight';

/** Outils des quartiers : pinceau et gomme. */
export const DISTRICT_TOOLS: readonly ToolName[] = ['district', 'undistrict'];

/** Type de voie posé par chaque outil de route. */
const ROAD_TOOLS: Partial<Record<ToolName, BuiltRoad>> = {
  road: RoadType.Street,
  avenue: RoadType.Avenue,
  highway: RoadType.Highway,
  ramp: RoadType.Ramp,
  regional: RoadType.Regional,
};

/** Réseau posé par les outils de ligne et de tuyau. */
const NET_TOOLS: Partial<Record<ToolName, number>> = {
  powerLine: Net.PowerLine,
  waterPipe: Net.WaterPipe,
};

/** Bâtiment posé par les outils de centrale et de pompe. */
const STRUCTURE_TOOLS: Partial<Record<ToolName, Exclude<Structure, 0>>> = {
  coalPlant: Structure.CoalPlant,
  windTurbine: Structure.WindTurbine,
  dam: Structure.Dam,
  waterPump: Structure.WaterPump,
  policeStation: Structure.PoliceStation,
  fireStation: Structure.FireStation,
  clinic: Structure.Clinic,
  school: Structure.School,
  landfill: Structure.Landfill,
  square: Structure.Square,
  garden: Structure.Garden,
  boules: Structure.Boules,
};

/** Vue ouverte d'office quand on prend l'outil. */
const TOOL_VIEWS: Partial<Record<ToolName, 'power' | 'water'>> = {
  powerLine: 'power',
  coalPlant: 'power',
  windTurbine: 'power',
  dam: 'power',
  waterPipe: 'water',
  waterPump: 'water',
};

/** Type de zone tracé par chaque outil de zonage. */
const ZONE_TOOLS: Partial<Record<ToolName, Zone>> = {
  zoneR: Zone.Residential,
  zoneC: Zone.Commercial,
  zoneI: Zone.Industrial,
};

/** Ce qui affiche l'aperçu des tuiles visées et retrouve la tuile sous un point. */
interface TilePicker {
  setPreview(tiles: readonly Tile[], color: number): void;
  pickTile(worldX: number, worldY: number): Tile;
}

interface ToolUi {
  /** Bulle de coût qui suit le curseur. */
  costLabel: HTMLElement;
  /** Message temporaire (erreur, annulation…). */
  toast(message: string): void;
  /** Mise à jour de l'argent affiché. */
  setFunds(funds: number): void;
  /** Mise à jour du bouton d'outil actif. */
  setActiveTool(tool: ToolName): void;
  /** Mise à jour des boutons de vue. */
  setView?(view: ServiceView): void;

  /** Clic avec l'outil de sélection sur un bâtiment de service (ou ailleurs : undefined). */
  inspect?(tile: Tile | undefined): void;
  /** Quartier que peint le pinceau (créé au besoin), ou 0 si impossible. */
  districtBrush?(): Promise<number>;
  /** Couleur de l'aperçu du pinceau des quartiers. */
  districtColor?(): number;
  /** Quartiers peints ou effacés : [index, numéro…]. */
  districtChanges?(changes: readonly number[]): void;
  /** Clic avec l'outil de sélection sur un grand projet. */
  inspectGrand?(kind: number): void;
  /** Clic avec l'outil de sélection sur un monument. */
  inspectLandmark?(kind: number): void;
  /** Un bâtiment a été posé, démoli ou rendu (les grands projets ont pu changer). */
  structuresChanged?(): void;
}

/**
 * Outils du joueur au clic gauche : route (ligne droite ou en L) et bulldozer (rectangle).
 * Affiche un aperçu et le coût pendant le glisser, puis envoie l'action à la simulation.
 */
export class ToolController {
  tool: ToolName = 'select';
  private start: Tile | undefined;
  private current: Tile | undefined;
  private mouseX = -1;
  private mouseY = -1;
  private funds = 0;
  private busy = false;
  /** Rayon d'action dessiné au sol pendant la pose (branché par main). */
  range: RangeRenderer | undefined;
  /** Vue ouverte d'office par l'outil courant, à refermer en changeant d'outil. */
  private autoView: 'power' | 'water' | undefined;
  /** Style des ponts posés (0 : choisi selon la longueur), voir shared/bridges. */
  bridgeStyle = 0;
  /** Type de voie du dernier outil de route : c'est celle que porte l'outil pont. */
  private bridgeRoad: BuiltRoad = RoadType.Street;
  /** Calque des ponts de l'affichage (branché par main). */
  bridgeLayer: DataLayer | undefined;

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly camera: Camera,
    canvas: HTMLCanvasElement,
    private readonly preview: TilePicker,
    private readonly terrain: Uint8Array,
    private readonly roads: DataLayer & { roads: Uint8Array },
    private readonly trees: DataLayer,
    private readonly zones: DataLayer & { zones: Uint8Array },
    private readonly utilities: UtilityRenderer,
    private readonly buildings: BuildingRenderer,
    private readonly ui: ToolUi,
  ) {
    canvas.addEventListener('pointermove', (e) => {
      this.mouseX = e.offsetX;
      this.mouseY = e.offsetY;
      this.refresh();
    });
    canvas.addEventListener('pointerleave', () => {
      this.mouseX = this.mouseY = -1;
      this.refresh();
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (this.tool === 'select') {
        this.inspectHovered();
        return;
      }
      if (this.tool === 'transit') return;
      const h = this.hovered();
      if (!h) return;
      const t = this.aim(h);
      this.start = t;
      this.current = t;
      canvas.setPointerCapture(e.pointerId);
      this.refresh();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      void this.commit();
    });
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void this.undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'w') {
        this.setTool('bridge');
        return;
      }
      if (key === 'r') this.setTool('road');
      else if (key === 'a') this.setTool('avenue');
      else if (key === 'h') this.setTool('highway');
      else if (key === 'j') this.setTool('ramp');
      else if (key === 'n') this.setTool('regional');
      else if (key === 'b') this.setTool('bulldoze');
      else if (key === '1') this.setTool('zoneR');
      else if (key === '2') this.setTool('zoneC');
      else if (key === '3') this.setTool('zoneI');
      else if (key === 'l') this.setTool('powerLine');
      else if (key === 't') this.setTool('waterPipe');
      else if (key === 'c') this.setTool('coalPlant');
      else if (key === 'p') this.setTool('waterPump');
      else if (key === 'y') this.setTool('windTurbine');
      else if (key === 'e') this.toggleView('power');
      else if (key === 'o') this.toggleView('water');
      else if (key === 'u') this.nextCoverageView();
      else if (key === '4') this.setTool('policeStation');
      else if (key === '5') this.setTool('fireStation');
      else if (key === '6') this.setTool('clinic');
      else if (key === '7') this.setTool('school');
      else if (key === '8') this.setTool('landfill');
      else if (key === '9') this.setTool('square');
      else if (key === '0') this.setTool('garden');
      else if (key === 'k') this.setTool('boules');
      else if (key === 'g') this.setTool('district');
      else if (key === 'x') this.setTool('undistrict');
      else if (key === 'escape') {
        if (this.start) this.cancel();
        else this.setTool('select');
      }
    });
  }

  setFunds(funds: number): void {
    this.funds = funds;
    this.ui.setFunds(funds);
  }

  /** Genre du monument posé par l'outil 'landmark'. */
  landmarkKind = 0;

  /** Prend l'outil de pose du monument de ce genre. */
  placeLandmark(kind: number): void {
    this.landmarkKind = kind;
    this.setTool('landmark');
  }

  /** Emprise d'un bâtiment de l'outil courant posé avec son coin en `at`, ou null. */
  private toolFootprint(at: Tile): Tile[] | null {
    if (this.landmarkTool) return landmarkFootprint(this.landmarkKind, at.x, at.y);
    const structure = STRUCTURE_TOOLS[this.tool];
    return structure !== undefined ? footprint(structure, at.x, at.y) : null;
  }

  /** L'outil courant pose-t-il un monument (port fluvial compris) ? */
  private get landmarkTool(): boolean {
    return this.tool === 'landmark' || this.tool === 'riverPort' || this.tool === 'railFreight';
  }

  setTool(tool: ToolName): void {
    if (tool === 'riverPort') this.landmarkKind = RIVER_PORT;
    if (tool === 'railFreight') this.landmarkKind = RAIL_STATION;
    const road = ROAD_TOOLS[tool];
    if (road !== undefined) this.bridgeRoad = road;
    this.tool = tool;
    this.utilities.setShowPipes(tool === 'waterPipe' || tool === 'waterPump');
    this.followToolView(tool);
    this.cancel();
    this.ui.setActiveTool(tool);
  }

  /**
   * Les outils du réseau électrique ouvrent la vue « électricité », ceux de l'eau la vue « eau ».
   * En reprenant un autre outil, on revient à la vue normale, sauf si le joueur a changé de vue
   * entre-temps.
   */
  private followToolView(tool: ToolName): void {
    const wanted = TOOL_VIEWS[tool];
    const current = this.utilities.currentView;
    if (wanted) {
      if (current !== wanted) {
        this.utilities.setView(wanted);
        this.ui.setView?.(wanted);
      }
      this.autoView = wanted;
    } else if (this.autoView) {
      if (current === this.autoView) {
        this.utilities.setView('normal');
        this.ui.setView?.('normal');
      }
      this.autoView = undefined;
    }
  }

  /** Ouvre la fiche du bâtiment de service sous le curseur, ou la ferme. */
  private inspectHovered(): void {
    const t = this.hovered();
    const v = t ? (this.utilities.structures[tileIndex(t.x, t.y)] ?? 0) : 0;
    const grand = grandKindOf(v);
    if (grand >= 0) {
      this.ui.inspect?.(undefined);
      this.ui.inspectGrand?.(grand);
      return;
    }
    const landmark = landmarkKindOf(v);
    if (landmark >= 0) {
      this.ui.inspect?.(undefined);
      this.ui.inspectLandmark?.(landmark);
      return;
    }
    const type = structureType(v);
    // Services publics, et pompes ou centrales au charbon qu'on peut équiper.
    const panel = isCivic(type) || utilityModules(type).length > 0;
    this.ui.inspect?.(t && panel ? t : undefined);
  }

  /** Fait défiler les vues de couverture (touche U), puis revient à la vue normale. */
  nextCoverageView(): void {
    const k = (COVERAGE_VIEWS as readonly string[]).indexOf(this.utilities.currentView);
    const next = COVERAGE_VIEWS[k + 1] ?? 'normal';
    this.utilities.setView(next);
    this.ui.setView?.(next);
  }

  /** Installe un module sur le bâtiment de service qui occupe `at`. */
  async addModule(at: Tile, module: number): Promise<boolean> {
    const result = await this.sim.addModule(at, module);
    this.handle(result, result.ok ? 'Module installé' : undefined);
    return result.ok;
  }

  /** Bascule entre la vue normale et une vue de service. */
  toggleView(view: Exclude<ServiceView, 'normal'>): void {
    const next = this.utilities.currentView === view ? 'normal' : view;
    this.utilities.setView(next);
    this.ui.setView?.(next);
  }

  async undo(): Promise<void> {
    this.handle(await this.sim.undo(), 'Action annulée');
  }

  /** Tuile sous le curseur, ou undefined hors de la carte. */
  hovered(): Tile | undefined {
    if (this.mouseX < 0) return undefined;
    const w = this.camera.screenToWorld(this.mouseX, this.mouseY);
    const t = this.preview.pickTile(w.x, w.y);
    return inBounds(t.x, t.y) ? t : undefined;
  }

  /** Flèches de raccordement au bord de la carte (l'outil autoroute s'y aimante). */
  borders?: BorderMarkers;

  /** Case visée : les autoroutes s'aimantent aux points de raccordement du bord. */
  private aim(t: Tile): Tile {
    const road = ROAD_TOOLS[this.tool];
    if (road === undefined || !isMotorway(road)) return t;
    return this.borders?.snap(t) ?? t;
  }

  /** À appeler quand la caméra bouge, pour garder l'aperçu sous le curseur. */
  refresh(): void {
    const t = this.hovered();
    if (this.start && t) this.current = this.aim(t);
    this.drawPreview(t);
  }

  private plannedTiles(): Tile[] {
    if (!this.start || !this.current) return [];
    const placed = this.toolFootprint(this.start);
    if (placed) return placed;
    if (this.tool === 'bridge') {
      // Le pont reste droit : on suit l'axe où la souris s'est le plus éloignée.
      const { start, current } = this;
      const alongX = Math.abs(current.x - start.x) >= Math.abs(current.y - start.y);
      return planLine(start, alongX ? { x: current.x, y: start.y } : { x: start.x, y: current.y });
    }
    if (ROAD_TOOLS[this.tool] === RoadType.Regional) {
      // Deux cases de large (une chaussée par sens) : la simulation élargit de la même façon.
      return widenPath(planLine(this.start, this.current));
    }
    return ROAD_TOOLS[this.tool] !== undefined || NET_TOOLS[this.tool] !== undefined
      ? planLine(this.start, this.current)
      : planRect(this.start, this.current);
  }

  private plannedCost(tiles: Tile[]): number {
    if (this.landmarkTool) return LANDMARKS[this.landmarkKind]?.cost ?? 0;
    const structure = STRUCTURE_TOOLS[this.tool];
    if (structure !== undefined) return STRUCTURES[structure].cost;
    const net = NET_TOOLS[this.tool];
    if (net !== undefined) {
      const path = tiles.filter(({ x, y }) =>
        canLayNet(net, x, y, this.terrain, this.utilities.structures),
      );
      return netCost(net, path, this.terrain, this.utilities.nets, this.utilities.structures);
    }
    const zone = ZONE_TOOLS[this.tool];
    if (zone !== undefined) {
      return zoneCost(tiles, zone, this.terrain, this.roads.roads, this.zones.zones);
    }
    const road = this.tool === 'bridge' ? this.bridgeRoad : ROAD_TOOLS[this.tool];
    if (road !== undefined) {
      return roadPathCost(
        tiles,
        this.terrain,
        this.roads.roads,
        undefined,
        road,
        this.bridgeStyle,
        this.tool === 'bridge',
      );
    }
    if (DISTRICT_TOOLS.includes(this.tool)) return 0;
    // Même calcul que la simulation : zones, lignes et tuyaux, bâtiments touchés.
    let zoned = 0;
    let nets = 0;
    const buildings = new Map<string, number>();
    for (const { x, y } of tiles) {
      if (!inBounds(x, y)) continue;
      const i = tileIndex(x, y);
      if (this.zones.zones[i]) zoned++;
      if (this.utilities.nets[i]) nets++;
      const v = this.utilities.structures[i] ?? 0;
      const landmark = landmarkKindOf(v);
      if (landmark >= 0) {
        buildings.set(`monument-${landmark}`, (LANDMARKS[landmark]?.cost ?? 0) / 10);
        continue;
      }
      const type = structureType(v);
      if (type === Structure.None) continue;
      const o = structureOrigin(v, x, y);
      buildings.set(`${o.x},${o.y}`, STRUCTURES[type].cost / 10);
    }
    let demolish = 0;
    for (const c of buildings.values()) demolish += c;
    return bulldozeCost(tiles, this.roads.roads) + zoned * DEZONE_COST + nets + demolish;
  }

  /** Couleur de l'aperçu pour l'outil courant. */
  private toolColor(): number {
    const zone = ZONE_TOOLS[this.tool];
    if (zone !== undefined) return ZONE_COLORS[zone] ?? 0xffffff;
    if (
      this.tool === 'powerLine' ||
      this.tool === 'coalPlant' ||
      this.tool === 'windTurbine' ||
      this.tool === 'dam'
    )
      return 0xffd84a;
    if (this.tool === 'waterPipe' || this.tool === 'waterPump') return 0x5cc8ff;
    const structure = STRUCTURE_TOOLS[this.tool];
    if (structure !== undefined && isPark(structure)) return 0x6ccf5a;
    if (structure !== undefined && isCivic(structure)) return 0x8fb0ff;
    if (this.tool === 'district') return this.ui.districtColor?.() ?? 0xffffff;
    if (this.tool === 'undistrict') return 0xd0c8b8;
    if (this.tool === 'transit') {
      const t = this.hovered();
      const road = t ? (this.roads.roads[tileIndex(t.x, t.y)] ?? 0) : 0;
      return road === RoadType.Street || road === RoadType.Avenue ? 0x5cc8ff : 0xe5484d;
    }
    if (this.landmarkTool) return 0xf0c850;
    return this.tool === 'bulldoze' ? 0xf5a524 : 0x46c46a;
  }

  private drawPreview(hovered: Tile | undefined): void {
    const label = this.ui.costLabel;
    const structure = STRUCTURE_TOOLS[this.tool];
    const tiles = this.start
      ? this.plannedTiles()
      : hovered
        ? (this.toolFootprint(hovered) ?? [hovered])
        : [];
    this.drawRange(hovered, structure, tiles);
    if (tiles.length === 0) {
      label.hidden = true;
      this.preview.setPreview([], 0);
      return;
    }
    let color = 0xffffff;
    if (structure !== undefined && hovered && !this.start) {
      const anchor = hovered;
      const blocked = placementProblem(
        structure,
        anchor.x,
        anchor.y,
        this.terrain,
        this.roads.roads,
        this.utilities.structures,
      );
      color = blocked ? 0xe5484d : this.toolColor();
    }
    if (this.landmarkTool && hovered && !this.start) {
      const blocked = landmarkPlacementProblem(
        this.landmarkKind,
        hovered.x,
        hovered.y,
        this.terrain,
        this.roads.roads,
        this.utilities.structures,
      );
      color = blocked ? 0xe5484d : this.toolColor();
    }
    if (this.start) {
      const cost = this.plannedCost(tiles);
      const affordable = cost <= this.funds;
      color = !affordable ? 0xe5484d : this.toolColor();
      label.hidden = false;
      label.textContent = `${cost.toLocaleString('fr-FR')} §`;
      label.classList.toggle('too-expensive', !affordable);
      label.style.transform = `translate(${this.mouseX + 16}px, ${this.mouseY + 16}px)`;
    } else {
      label.hidden = true;
    }
    // Peindre un quartier est gratuit : pas de bulle de prix.
    if (DISTRICT_TOOLS.includes(this.tool)) label.hidden = true;
    this.preview.setPreview(tiles, color);
  }

  /**
   * Rayon d'action au sol : disque des services et des parcs à poser (ou survolés avec la
   * sélection), cases voisines alimentées par une ligne, un tuyau, une centrale ou une pompe.
   */
  private drawRange(
    hovered: Tile | undefined,
    structure: Exclude<Structure, 0> | undefined,
    tiles: Tile[],
  ): void {
    const range = this.range;
    if (!range) return;
    if (this.tool === 'select') {
      range.showExisting(hovered);
      return;
    }
    if (!tiles.length) {
      range.clear();
      return;
    }
    const net = NET_TOOLS[this.tool];
    const service = structure !== undefined ? STRUCTURES[structure].service : 0;
    const lineBit =
      net ??
      (service & Service.Power ? Net.PowerLine : service & Service.Water ? Net.WaterPipe : 0);
    if (lineBit) {
      const { nets, structures } = this.utilities;
      const zones = this.zones.zones;
      const roads = this.roads.roads;
      range.showNeighbours(tiles, lineBit === Net.PowerLine ? 0xffd84a : 0x5cc8ff, (i) =>
        Boolean(
          (nets[i] ?? 0) & lineBit || zones[i] || structures[i] || servesBuildings(roads[i] ?? 0),
        ),
      );
      return;
    }
    const at = this.start ?? hovered;
    if (structure !== undefined && at) {
      const blocked = placementProblem(
        structure,
        at.x,
        at.y,
        this.terrain,
        this.roads.roads,
        this.utilities.structures,
      );
      range.showPlacement(structure, at, Boolean(blocked));
      return;
    }
    range.clear();
  }

  private cancel(): void {
    this.start = undefined;
    this.current = undefined;
    this.refresh();
  }

  private async commit(): Promise<void> {
    const { start, current } = this;
    if (!start || !current || this.busy) return;
    this.busy = true;
    try {
      const zone = ZONE_TOOLS[this.tool];
      const net = NET_TOOLS[this.tool];
      const structure = STRUCTURE_TOOLS[this.tool];
      let result: ActionResult;
      if (zone !== undefined) result = await this.sim.zone(start, current, zone);
      else if (net !== undefined) result = await this.sim.layNet(net, start, current);
      else if (structure !== undefined) result = await this.sim.placeStructure(structure, start);
      else if (this.landmarkTool) {
        result = await this.sim.placeLandmark(this.landmarkKind, start);
        if (result.ok) this.setTool('select');
      } else if (this.tool === 'bridge') {
        result = await this.sim.buildRoadPath(
          this.plannedTiles(),
          this.bridgeRoad,
          this.bridgeStyle,
          true,
        );
      } else if (ROAD_TOOLS[this.tool] === RoadType.Regional) {
        result = await this.sim.buildRoad(start, current, ROAD_TOOLS[this.tool]);
      } else if (ROAD_TOOLS[this.tool] !== undefined) {
        result = await this.sim.buildRoadPath(
          planLine(start, current),
          ROAD_TOOLS[this.tool],
          this.bridgeStyle,
        );
      } else if (this.tool === 'district') {
        const id = (await this.ui.districtBrush?.()) ?? 0;
        if (!id) return;
        result = await this.sim.paintDistrict(start, current, id);
      } else if (this.tool === 'undistrict') {
        result = await this.sim.paintDistrict(start, current, 0);
      } else result = await this.sim.bulldoze(start, current);
      this.handle(result);
    } finally {
      this.busy = false;
      this.cancel();
    }
  }

  /** Reporte à l'affichage une action faite hors des outils (par l'IA, voir src/ai). */
  applyResult(result: ActionResult): void {
    this.handle(result);
  }

  private handle(result: ActionResult, okMessage?: string): void {
    if (!result.ok) {
      this.ui.toast(result.reason ?? 'Action impossible');
      return;
    }
    this.roads.applyChanges(result.roadChanges);
    this.bridgeLayer?.applyChanges(result.bridgeChanges);
    this.trees.applyChanges(result.treeChanges);
    this.zones.applyChanges(result.zoneChanges);
    this.buildings.applyChanges(result.buildingChanges);
    this.utilities.applyChanges(result.netChanges, result.structureChanges);
    this.buildings.applyCivicChanges(result.structureChanges, result.moduleChanges);
    if (result.districtChanges.length) this.ui.districtChanges?.(result.districtChanges);
    if (result.structureChanges.length) this.ui.structuresChanged?.();
    if (result.coverage && result.landValue) {
      this.utilities.setCoverage(result.coverage, result.landValue);
    }
    if (result.zoneChanges.length) this.utilities.zonesChanged();
    if (result.services) this.utilities.setServices(result.services);
    this.setFunds(result.funds);
    if (okMessage) this.ui.toast(okMessage);
  }
}
