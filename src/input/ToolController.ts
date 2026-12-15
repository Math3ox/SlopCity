import type { Remote } from 'comlink';
import type { Graphics } from 'pixi.js';
import type { Camera } from '../render/Camera';
import { TILE_H, TILE_W, tileToWorld, worldToTile } from '../render/iso';
import type { RoadRenderer } from '../render/RoadRenderer';
import type { TreeRenderer } from '../render/TreeRenderer';
import { ZONE_COLORS, type ZoneRenderer } from '../render/ZoneRenderer';
import type { ActionResult, SimApi } from '../shared/api';
import { type Tile, bulldozeCost, planLine, planRect, roadPathCost } from '../shared/roads';
import { inBounds, tileIndex } from '../shared/world';
import { DEZONE_COST, Zone, zoneCost } from '../shared/zones';

export type ToolName = 'select' | 'road' | 'bulldoze' | 'zoneR' | 'zoneC' | 'zoneI';

/** Type de zone tracé par chaque outil de zonage. */
const ZONE_TOOLS: Partial<Record<ToolName, Zone>> = {
  zoneR: Zone.Residential,
  zoneC: Zone.Commercial,
  zoneI: Zone.Industrial,
};

interface ToolUi {
  /** Bulle de coût qui suit le curseur. */
  costLabel: HTMLElement;
  /** Message temporaire (erreur, annulation…). */
  toast(message: string): void;
  /** Mise à jour de l'argent affiché. */
  setFunds(funds: number): void;
  /** Mise à jour du bouton d'outil actif. */
  setActiveTool(tool: ToolName): void;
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

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly camera: Camera,
    canvas: HTMLCanvasElement,
    private readonly preview: Graphics,
    private readonly terrain: Uint8Array,
    private readonly roads: RoadRenderer,
    private readonly trees: TreeRenderer,
    private readonly zones: ZoneRenderer,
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
      if (e.button !== 0 || this.tool === 'select') return;
      const t = this.hovered();
      if (!t) return;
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
      if (key === 'r') this.setTool('road');
      else if (key === 'b') this.setTool('bulldoze');
      else if (key === '1') this.setTool('zoneR');
      else if (key === '2') this.setTool('zoneC');
      else if (key === '3') this.setTool('zoneI');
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

  setTool(tool: ToolName): void {
    this.tool = tool;
    this.cancel();
    this.ui.setActiveTool(tool);
  }

  async undo(): Promise<void> {
    this.handle(await this.sim.undo(), 'Action annulée');
  }

  /** Tuile sous le curseur, ou undefined hors de la carte. */
  hovered(): Tile | undefined {
    if (this.mouseX < 0) return undefined;
    const w = this.camera.screenToWorld(this.mouseX, this.mouseY);
    const t = worldToTile(w.x, w.y);
    return inBounds(t.x, t.y) ? t : undefined;
  }

  /** À appeler quand la caméra bouge, pour garder l'aperçu sous le curseur. */
  refresh(): void {
    const t = this.hovered();
    if (this.start && t) this.current = t;
    this.drawPreview(t);
  }

  private plannedTiles(): Tile[] {
    if (!this.start || !this.current) return [];
    return this.tool === 'road'
      ? planLine(this.start, this.current)
      : planRect(this.start, this.current);
  }

  private plannedCost(tiles: Tile[]): number {
    const zone = ZONE_TOOLS[this.tool];
    if (zone !== undefined) {
      return zoneCost(tiles, zone, this.terrain, this.roads.roads, this.zones.zones);
    }
    if (this.tool === 'road') return roadPathCost(tiles, this.terrain, this.roads.roads);
    let zoned = 0;
    for (const { x, y } of tiles) {
      if (inBounds(x, y) && this.zones.zones[tileIndex(x, y)]) zoned++;
    }
    return bulldozeCost(tiles, this.roads.roads) + zoned * DEZONE_COST;
  }

  /** Couleur de l'aperçu pour l'outil courant. */
  private toolColor(): number {
    const zone = ZONE_TOOLS[this.tool];
    if (zone !== undefined) return ZONE_COLORS[zone] ?? 0xffffff;
    return this.tool === 'bulldoze' ? 0xf5a524 : 0x46c46a;
  }

  private drawPreview(hovered: Tile | undefined): void {
    const g = this.preview;
    g.clear();
    const label = this.ui.costLabel;
    const tiles = this.start ? this.plannedTiles() : hovered ? [hovered] : [];
    if (tiles.length === 0) {
      label.hidden = true;
      return;
    }
    let color = 0xffffff;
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
    for (const { x, y } of tiles) {
      const p = tileToWorld(x, y);
      g.poly([
        p.x,
        p.y,
        p.x + TILE_W / 2,
        p.y + TILE_H / 2,
        p.x,
        p.y + TILE_H,
        p.x - TILE_W / 2,
        p.y + TILE_H / 2,
      ]);
    }
    g.fill({ color, alpha: 0.3 }).stroke({ width: 1.5, color, alpha: 0.9 });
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
      const result =
        zone !== undefined
          ? await this.sim.zone(start, current, zone)
          : this.tool === 'road'
            ? await this.sim.buildRoad(start, current)
            : await this.sim.bulldoze(start, current);
      this.handle(result);
    } finally {
      this.busy = false;
      this.cancel();
    }
  }

  private handle(result: ActionResult, okMessage?: string): void {
    if (!result.ok) {
      this.ui.toast(result.reason ?? 'Action impossible');
      return;
    }
    this.roads.applyChanges(result.roadChanges);
    this.trees.applyChanges(result.treeChanges);
    this.zones.applyChanges(result.zoneChanges);
    this.setFunds(result.funds);
    if (okMessage) this.ui.toast(okMessage);
  }
}
