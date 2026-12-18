import type { Remote } from 'comlink';
import type { RegionAiInfo } from '../ai/tools';
import type { SimApi } from '../shared/api';
import {
  type Deal,
  RESOURCES,
  RESOURCE_INFO,
  REGION_SIZE,
  type RegionData,
  type RegionContext,
  type RegionStatus,
  type Resource,
  SIDES,
  SIDE_NAMES,
  regionContext,
  sideToward,
  slotXY,
  spareOf,
  GRAND_KEYS,
  GRAND_PROJECTS,
  GRAND_COSTS,
  type GrandKey,
  launchProject,
  mergeProjects,
  projectAt,
  siteProblem,
  slotDistance,
} from '../shared/region';
import { newGameId, toBase64 } from '../shared/save';
import { newRegion, rememberHomeRegion } from './homeRegion';
import {
  type RegionPainting,
  type RegionView,
  drawRegion,
  fitView,
  isBuilt,
  outlineCity,
  paintRegion,
  screenToTile,
  slotResources,
  tileToScreen,
} from './regionMap';
import {
  listRegions,
  readRegion,
  requestRegionCityOnReload,
  writeRegion,
  writeRegionCity,
} from './saves';

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el as T;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (n: number) => Math.round(n).toLocaleString('fr-FR');

interface RegionHost {
  toast(message: string): void;
  /** Met la partie en pause (ou la relance) pendant que l'écran de la région est ouvert. */
  pause(paused: boolean): void;
  /** Enregistre la partie isolée en cours avant de partir vers une ville de région. */
  saveCurrent(): Promise<boolean>;
  /** La ville jouée vient de changer d'accords : nouveaux services à afficher. */
  onServices(services: Uint8Array): void;
  /** Un grand projet vient d'être lancé ou retiré : le panneau des grands projets suit. */
  onProjects(): void;
  /** Nouveau contexte de région de la ville jouée (flèches de raccordement au bord). */
  onContext(ctx: RegionContext): void;
  /** On zoome dans la ville jouée depuis la carte : retour en ville, centré sur cette case. */
  enterCity(tileX: number, tileY: number): void;
}

/**
 * Demi-largeur d'une case à l'écran quand la ville est au zoom le plus éloigné (1/4) :
 * c'est là que la carte de la région prend le relais, pour un dézoom continu.
 */
const CITY_S = 14;
/** Demi-largeur d'une case quand la région s'ouvre depuis la ville : la ville entière et ses voisines. */
const OPEN_S = 3;
/**
 * Demi-largeur d'une case où arrive le dézoom depuis la ville : à peine plus loin que la
 * ville au plus éloigné, pour que le joueur continue à reculer cran par cran sur la carte.
 */
const LAND_S = 9;
/** Facteur d'un cran de zoom sur la carte (molette, + / −) : petit pour avoir beaucoup de crans. */
const STEP = 1.15;

/** Ville de région en cours de jeu. */
export interface PlayedCity {
  region: RegionData;
  slot: number;
}

/**
 * Écran de la région (façon SimCity 4) : la carte des villes voisines, la fiche de
 * chacune, fonder ou ouvrir une ville, et signer des accords avec les voisines de la
 * ville jouée (acheter ou vendre électricité, eau, ramassage des ordures).
 */
export class RegionScreen {
  private readonly el = byId('region');
  private readonly canvas = byId<HTMLCanvasElement>('region-canvas');
  private readonly info = byId('region-info');
  private readonly picker = byId<HTMLSelectElement>('region-picker');
  private region: RegionData | null = null;
  private painting: RegionPainting | null = null;
  /** La région a changé (ville enregistrée) : l'image est à repeindre à la prochaine ouverture. */
  private stale = false;
  private animation = 0;
  /** Zoom (1 = toute la région) et décalage de la carte, en pixels CSS. */
  private zoom = 1;
  private pan = { x: 0, y: 0 };
  private drag: { x: number; y: number; moved: boolean } | null = null;
  private view: RegionView | null = null;
  private hovered: number | null = null;
  private selected: number | null = null;
  private status: RegionStatus | null = null;

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly host: RegionHost,
    /** Ville de région jouée, ou null pour une partie isolée. */
    private played: PlayedCity | null,
  ) {
    byId('region-open').addEventListener('click', () => void this.toggle(true));
    byId('region-menu').addEventListener('click', () => void this.toggle(true));
    byId('region-close').addEventListener('click', () => void this.toggle(false));
    byId('region-new').addEventListener('click', () => this.showCreate());
    this.picker.addEventListener('change', () => void this.show(this.picker.value));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.el.hidden) void this.toggle(false);
    });
    window.addEventListener('resize', () => this.draw());
    this.canvas.addEventListener('mousedown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY, moved: false };
    });
    window.addEventListener('mouseup', () => {
      // Le clic qui suit un glisser ne choisit pas de ville.
      setTimeout(() => (this.drag = null), 0);
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // Molette cumulée jusqu'à un cran entier (pavés tactiles de portable).
    let wheel = 0;
    let wheelReset: ReturnType<typeof setTimeout> | undefined;
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
        wheel += e.deltaY * unit;
        clearTimeout(wheelReset);
        wheelReset = setTimeout(() => (wheel = 0), 250);
        if (Math.abs(wheel) < 50) return;
        this.zoomAt(e.offsetX, e.offsetY, wheel < 0 ? STEP : 1 / STEP);
        wheel = 0;
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => {
      if (this.el.hidden || e.target instanceof HTMLInputElement) return;
      const w = this.viewWidth() / 2;
      const h = this.canvas.clientHeight / 2;
      if (e.key === '+' || e.key === '=' || e.key === 'PageUp') this.zoomAt(w, h, STEP);
      else if (e.key === '-' || e.key === 'PageDown') this.zoomAt(w, h, 1 / STEP);
    });
    this.canvas.addEventListener('mousemove', (e) => {
      if (this.drag && e.buttons) {
        const dx = e.clientX - this.drag.x;
        const dy = e.clientY - this.drag.y;
        if (this.drag.moved || Math.abs(dx) + Math.abs(dy) > 4) {
          this.drag.moved = true;
          this.pan.x += dx;
          this.pan.y += dy;
          this.drag.x = e.clientX;
          this.drag.y = e.clientY;
          this.draw();
          return;
        }
      }
      const slot = this.slotAt(e.offsetX, e.offsetY);
      if (slot !== this.hovered) {
        this.hovered = slot;
        this.draw();
      }
    });
    this.canvas.addEventListener('mouseleave', () => {
      this.hovered = null;
      this.draw();
    });
    this.canvas.addEventListener('click', (e) => {
      if (this.drag?.moved) return;
      const slot = this.slotAt(e.offsetX, e.offsetY);
      if (slot === null) return;
      if (slot !== this.visiting) this.visiting = null;
      this.selected = slot;
      this.draw();
      this.renderInfo();
    });
    // Double-clic sur une case : la ville jouée y ramène (sur l'endroit cliqué),
    // une autre ville construite s'ouvre.
    this.canvas.addEventListener('dblclick', (e) => {
      const slot = this.slotAt(e.offsetX, e.offsetY);
      if (slot === null || !this.region) return;
      const played = this.played;
      if (played && played.region.id === this.region.id && slot === played.slot) {
        this.enterPlayed(e.offsetX, e.offsetY);
      } else if (this.region.cities[slot]?.gameId) {
        this.selected = slot;
        void this.play();
      } else if (projectAt(this.region, slot)) {
        this.visit(slot);
      }
    });
    this.info.addEventListener('click', (e) => void this.onAction(e));
    this.updateCityLabel();
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  private updateCityLabel(): void {
    const city = this.played && this.played.region.cities[this.played.slot];
    byId('city-name').textContent = city ? city.name : 'Région';
  }

  async toggle(want?: boolean): Promise<void> {
    const open = want ?? this.el.hidden !== false;
    cancelAnimationFrame(this.animation);
    this.el.hidden = !open;
    this.host.pause(open);
    if (!open) return;
    byId('menu').hidden = true;
    let list = await listRegions();
    if (!list.length) {
      // La région existe toujours : on crée la première sans rien demander.
      await writeRegion(newRegion('Val de Slop'));
      list = await listRegions();
    }
    this.picker.innerHTML = list
      .map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`)
      .join('');
    const id = this.played?.region.id ?? this.region?.id ?? list[list.length - 1]?.id;
    if (!id) {
      this.region = null;
      this.showCreate();
      this.draw();
      return;
    }
    this.picker.value = id;
    const firstVisit = this.played !== null && this.selected === null;
    if (this.played) {
      // Fiche à jour de la ville jouée avant d'afficher la région.
      await this.sync();
      this.selected ??= this.played.slot;
    }
    await this.show(id);
    // Première ouverture : on cadre la ville jouée et ses voisines.
    if (firstVisit && this.played) this.focus(this.played.slot, OPEN_S);
  }

  /** Ouvre la région, sur une case choisie (la case d'un grand projet) ou la vue d'ensemble. */
  async openAt(slot: number | null): Promise<void> {
    await this.toggle(true);
    if (!this.region) return;
    if (slot === null) {
      this.selected = null;
      this.zoom = 1;
      this.pan = { x: 0, y: 0 };
      this.draw();
    } else {
      this.selected = slot;
      this.focus(slot, OPEN_S);
    }
    this.renderInfo();
  }

  /** Touche Tab : la carte de toute la région d'un coup, ou retour en ville si elle est ouverte. */
  async toggleOverview(): Promise<void> {
    if (!this.el.hidden) {
      await this.toggle(false);
      return;
    }
    await this.toggle(true);
    if (!this.region) return;
    cancelAnimationFrame(this.animation);
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.draw();
  }

  /** Retour dans la ville jouée, centrée sur le point de la carte (px, py). */
  private enterPlayed(px: number, py: number): void {
    const played = this.played;
    const region = this.region;
    if (!played || !region || !this.view) return;
    const t = screenToTile(this.view, px, py);
    const n = region.citySize;
    const { x, y } = slotXY(played.slot);
    const clamp = (v: number) => Math.max(0, Math.min(n - 1, v));
    void this.toggle(false);
    this.host.enterCity(clamp(t.x - x * n), clamp(t.y - y * n));
  }

  /**
   * Dézoom depuis la ville : la carte de la région s'ouvre à l'échelle de la ville, centrée
   * sur la case regardée, puis recule jusqu'à montrer la ville entière et ses voisines.
   */
  async openFromCity(tileX: number, tileY: number): Promise<void> {
    if (!this.el.hidden) return;
    await this.toggle(true);
    const played = this.played;
    const region = this.region;
    if (!played || !region || region.id !== played.region.id) return;
    const n = region.citySize;
    const { x, y } = slotXY(played.slot);
    const tx = x * n + tileX;
    const ty = y * n + tileY;
    this.selected = played.slot;
    this.renderInfo();
    const from = { x: tx, y: ty, s: CITY_S };
    // On recule d'un cran ou deux seulement, en glissant un peu vers le centre de la ville :
    // la suite du dézoom se fait cran par cran, à la molette ou au clavier.
    const to = {
      x: tx + (x * n + n / 2 - tx) * 0.3,
      y: ty + (y * n + n / 2 - ty) * 0.3,
      s: LAND_S,
    };
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 350);
      // Recul rapide puis doux, comme une caméra qui s'élève.
      const e = 1 - (1 - t) ** 3;
      const s = from.s * (to.s / from.s) ** e;
      this.centerOn(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e, s);
      if (t < 1) this.animation = requestAnimationFrame(step);
    };
    this.centerOn(from.x, from.y, from.s);
    this.animation = requestAnimationFrame(step);
  }

  private async show(id: string): Promise<void> {
    try {
      this.region = this.played?.region.id === id ? this.played.region : await readRegion(id);
    } catch (err) {
      this.host.toast(`Région illisible : ${err instanceof Error ? err.message : String(err)}`);
      this.region = null;
    }
    if (this.region?.id !== this.played?.region.id) this.selected = null;
    this.painting = this.region ? paintRegion(this.region) : null;
    this.stale = false;
    this.status = this.played ? await this.sim.getRegionStatus() : null;
    this.draw();
    this.renderInfo();
  }

  // ------------------------------------------------------------------ carte

  /** Largeur de carte visible à gauche du panneau de la région (qui la recouvre). */
  private viewWidth(): number {
    const w = this.canvas.clientWidth;
    const side = document.getElementById('region-side')?.getBoundingClientRect();
    if (!side || side.width === 0) return w;
    const visible = side.left - this.canvas.getBoundingClientRect().left;
    return visible > 240 ? Math.min(w, visible) : w;
  }

  /** Vue de la carte : toute la région à l'écran, puis zoom et décalage du joueur. */
  private computeView(w: number, h: number, tiles: number): RegionView {
    const fit = fitView(w, h, tiles);
    return {
      tiles,
      s: fit.s * this.zoom,
      ox: w / 2 + this.pan.x + (fit.ox - w / 2) * this.zoom,
      oy: h / 2 + this.pan.y + (fit.oy - h / 2) * this.zoom,
    };
  }

  /** Centre la carte sur une ville, une case faisant `s` pixels de demi-largeur. */
  private focus(slot: number, s: number): void {
    if (!this.region) return;
    const n = this.region.citySize;
    const { x, y } = slotXY(slot);
    this.centerOn(x * n + n / 2, y * n + n / 2, s);
  }

  /**
   * Visite de la case d'un grand projet (vue seule : on n'y construit pas) : la carte
   * plonge sur la case jusqu'à la remplir, à l'échelle d'une ville dézoomée ; la molette
   * rapproche encore.
   */
  private visit(slot: number): void {
    const region = this.region;
    if (!region) return;
    cancelAnimationFrame(this.animation);
    this.selected = slot;
    this.visiting = slot;
    this.renderInfo();
    const w = this.viewWidth();
    const h = this.canvas.clientHeight;
    const tiles = region.citySize * REGION_SIZE;
    const view = this.computeView(w, h, tiles);
    const here = screenToTile(view, w / 2, h / 2);
    const n = region.citySize;
    const { x, y } = slotXY(slot);
    const from = { x: here.x, y: here.y, s: view.s };
    // La case entière tient dans la vue (losange de 2n demi-cases de large).
    const fill = Math.min(CITY_S, Math.max(view.s, Math.min(w / (2.1 * n), h / (1.15 * n))));
    const to = { x: x * n + n / 2, y: y * n + n / 2, s: fill };
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 600);
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      const sc = from.s * (to.s / from.s) ** e;
      this.centerOn(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e, sc);
      if (t < 1) this.animation = requestAnimationFrame(step);
    };
    this.animation = requestAnimationFrame(step);
  }

  /** Case de grand projet visitée (double-clic), pour la fiche ; null sinon. */
  private visiting: number | null = null;

  /** Centre la carte sur un point de la région (en cases), à l'échelle `s`. */
  private centerOn(tx: number, ty: number, s: number): void {
    if (!this.region) return;
    const w = this.viewWidth();
    const h = this.canvas.clientHeight;
    const tiles = this.region.citySize * REGION_SIZE;
    this.zoom = Math.max(1, s / fitView(w, h, tiles).s);
    this.pan = { x: 0, y: 0 };
    const p = tileToScreen(this.computeView(w, h, tiles), tx, ty);
    this.pan = { x: w / 2 - p.x, y: h / 2 - p.y };
    this.draw();
  }

  /** Zoome en gardant sous le curseur le même endroit de la région. */
  private zoomAt(px: number, py: number, factor: number): void {
    if (!this.region) return;
    cancelAnimationFrame(this.animation);
    const w = this.viewWidth();
    const h = this.canvas.clientHeight;
    const tiles = this.region.citySize * REGION_SIZE;
    const view = this.computeView(w, h, tiles);
    const before = screenToTile(view, px, py);
    const maxZoom = CITY_S / fitView(w, h, tiles).s;
    if (factor > 1 && this.zoom >= maxZoom * 0.99) {
      // Au plus près, zoomer encore dans la ville jouée y ramène (le dézoom à l'envers).
      const played = this.played;
      const n = this.region.citySize;
      if (played && played.region.id === this.region.id && this.slotAt(px, py) === played.slot) {
        const { x, y } = slotXY(played.slot);
        void this.toggle(false);
        this.host.enterCity(before.x - x * n, before.y - y * n);
      }
      return;
    }
    const zoom = Math.min(maxZoom, Math.max(1, this.zoom * factor));
    if (zoom === this.zoom) return;
    this.zoom = zoom;
    if (zoom === 1) this.pan = { x: 0, y: 0 };
    else {
      const after = tileToScreen(this.computeView(w, h, tiles), before.x, before.y);
      this.pan.x += px - after.x;
      this.pan.y += py - after.y;
    }
    this.draw();
  }

  private slotAt(px: number, py: number): number | null {
    if (!this.view || !this.region) return null;
    const t = screenToTile(this.view, px, py);
    const n = this.region.citySize;
    const x = Math.floor(t.x / n);
    const y = Math.floor(t.y / n);
    if (x < 0 || y < 0 || x >= REGION_SIZE || y >= REGION_SIZE) return null;
    return y * REGION_SIZE + x;
  }

  private draw(): void {
    if (this.el.hidden) return;
    const dpr = window.devicePixelRatio || 1;
    const h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.round(h * dpr);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const region = this.region;
    if (region && this.stale) {
      this.painting = paintRegion(region);
      this.stale = false;
    }
    if (!region || !this.painting) return;
    const tiles = region.citySize * REGION_SIZE;
    // On dessine en pixels physiques ; la vue CSS sert aux clics.
    this.view = this.computeView(this.viewWidth(), h, tiles);
    const phys: RegionView = {
      s: this.view.s * dpr,
      ox: this.view.ox * dpr,
      oy: this.view.oy * dpr,
      tiles,
    };
    drawRegion(ctx, this.painting, phys);
    for (const city of region.cities) {
      outlineCity(ctx, phys, city.slot, region.citySize, 'rgba(40, 28, 18, 0.35)', dpr);
    }
    const mark = (slot: number | null, color: string, width: number) => {
      if (slot !== null) outlineCity(ctx, phys, slot, region.citySize, color, width * dpr);
    };
    mark(this.hovered, '#f4e8cc', 2);
    if (this.played?.region.id === region.id) mark(this.played.slot, '#d09a1c', 2);
    mark(this.selected, '#ffffff', 3);
    // Noms des villes construites et des grands projets.
    ctx.font = `${16 * dpr}px 'SlopCity Pixel', monospace`;
    ctx.textAlign = 'center';
    for (const city of region.cities) {
      const project = projectAt(region, city.slot);
      if (!city.gameId && !project) continue;
      // Au plus près, le nom cacherait la ville : il remonte vers le haut de sa case.
      const { x, y } = slotXY(city.slot);
      const n = region.citySize;
      const f = this.view.s > 4 ? 0.12 : 0.5;
      const p = tileToScreen(phys, x * n + n * f, y * n + n * f);
      if (f < 0.5) p.y += 20 * dpr;
      const label = project
        ? `${GRAND_PROJECTS[project.type].name} · ${project.progress >= 1 ? 'en service' : `chantier ${Math.floor(project.progress * 100)} %`}`
        : `${city.name} · ${fmt(city.summary?.population ?? 0)}`;
      ctx.lineWidth = 4 * dpr;
      ctx.strokeStyle = 'rgba(30, 20, 12, 0.85)';
      ctx.strokeText(label, p.x, p.y);
      ctx.fillStyle = '#faecd2';
      ctx.fillText(label, p.x, p.y);
    }
  }

  // ------------------------------------------------------------------ fiche

  private showCreate(): void {
    this.selected = null;
    this.info.innerHTML = `
      <h3>Nouvelle région</h3>
      <p>Une autre région : ${REGION_SIZE * REGION_SIZE} cartes voisines sur un nouveau territoire
      (la rivière et les lacs continuent d'une carte à l'autre). Les nouvelles parties
      continuent de se poser dans la région en cours.</p>
      <label>Nom <input id="region-name" maxlength="30" value="Val de Slop" /></label>
      <button data-act="create">Créer la région</button>`;
  }

  private renderInfo(): void {
    const region = this.region;
    if (!region) return;
    const slot = this.selected;
    if (slot === null) {
      const founded = region.cities.filter((c) => c.gameId);
      const people = founded.reduce((s, c) => s + (c.summary?.population ?? 0), 0);
      this.info.innerHTML = `
        <h3>${esc(region.name)}</h3>
        <p>${founded.length} ville${founded.length > 1 ? 's' : ''} construite${founded.length > 1 ? 's' : ''} sur ${region.cities.length} cartes · ${fmt(people)} habitants</p>
        ${this.projectsText(region)}
        <p class="hint">Cliquez une carte pour voir ses ressources, sa ville ou en fonder une.
        Molette ou + / − pour zoomer ; double-clic (ou zoomer au plus près) sur la ville en cours
        pour y revenir. Tab : carte entière ou retour en ville.</p>`;
      return;
    }
    const city = region.cities[slot];
    if (!city) return;
    const isPlayed = this.played?.region.id === region.id && this.played.slot === slot;
    const project = projectAt(region, slot);
    if (project && !city.gameId) {
      this.info.innerHTML = this.projectCard(region, project.type, slot);
      return;
    }
    if (!city.gameId) {
      const here = isPlayed
        ? '<p>C’est la carte de la ville en cours : elle apparaîtra ici dès qu’elle aura une rue.</p>'
        : `<p>Aucune ville construite ici.</p>
        <label>Nom <input id="city-new-name" maxlength="30" value="${esc(city.name)}" /></label>
        <button data-act="found">Fonder la ville</button>
        ${this.played ? '<p class="hint">La ville en cours est enregistrée avant de partir.</p>' : ''}`;
      this.info.innerHTML = `
        <h3>${isPlayed ? esc(city.name) : 'Terrain libre'}</h3>
        ${here}
        ${isPlayed ? '' : this.launchText(region, slot)}
        ${this.resourcesText(slot)}`;
      return;
    }
    const s = city.summary;
    const rows = s
      ? `<table>
          <tr><td>Habitants</td><td>${fmt(s.population)}</td></tr>
          <tr><td>Emplois</td><td>${fmt(s.jobs)} (${fmt(s.openJobs)} libres)</td></tr>
          <tr><td>Sans emploi</td><td>${fmt(s.unemployed)}</td></tr>
          <tr><td>Caisse</td><td>${fmt(s.funds)} §</td></tr>
          ${RESOURCES.map((r) => `<tr><td>${RESOURCE_INFO[r].label} à vendre</td><td>${fmt(spareOf(s, r, region.deals, slot))} cases</td></tr>`).join('')}
        </table>`
      : '';
    const links = city.links
      ? `<p class="links">${SIDES.map((side) => {
          const l = city.links?.[side];
          const parts = [
            l?.road === 3
              ? 'autoroute régionale'
              : l?.road === 2
                ? 'autoroute'
                : l?.road
                  ? 'route'
                  : '',
            l?.power ? 'ligne' : '',
            l?.water ? 'tuyau' : '',
          ].filter(Boolean);
          return `<span>${SIDE_NAMES[side]} : ${parts.length ? parts.join(', ') : '–'}</span>`;
        }).join('')}</p>`
      : '';
    let body = `<h3>${esc(city.name)}${isPlayed ? ' <small>(ville en cours)</small>' : ''}</h3>${rows}${links}${this.resourcesText(slot)}`;
    if (isPlayed) body += this.playedDetails();
    else {
      body += `<button data-act="play">Jouer cette ville</button>`;
      if (this.played?.region.id === region.id) {
        const side = sideToward(this.played.slot, slot);
        if (side) body += this.dealForm(slot);
        else
          body += '<p class="hint">Pas voisine de la ville en cours : pas d’accord possible.</p>';
      }
    }
    this.info.innerHTML = body;
  }

  /** Ressources naturelles de la carte d'une case : ce qu'on y trouvera en la fondant. */
  private resourcesText(slot: number): string {
    const region = this.region;
    if (!region) return '';
    const r = slotResources(region, slot);
    const ha = (tiles: number) => fmt(tiles * r.haPerTile);
    const pct = (tiles: number) => Math.round((tiles / r.tiles) * 100);
    const bar = (label: string, tiles: number, cls: string) => `
      <div class="res-row"><span>${label}</span>
        <span class="res-bar"><i class="${cls}" style="width:${pct(tiles)}%"></i></span>
        <span>${pct(tiles)} % · ${ha(tiles)} ha</span></div>`;
    const assets = [
      r.river
        ? 'La rivière traverse la carte : barrage et port possibles.'
        : r.lake
          ? 'Pas de rivière, mais un lac : port possible, pas de barrage.'
          : 'Ni rivière ni lac : ni port ni barrage, l’eau viendra des voisines.',
      r.shore
        ? `${fmt(r.shore)} cases de rive pour les pompes à eau.`
        : 'Aucune rive : pas de pompe à eau possible.',
      r.waterSides
        ? `L’eau franchit ${r.waterSides} frontière${r.waterSides > 1 ? 's' : ''} : ponts à prévoir.`
        : '',
    ].filter(Boolean);
    return `
      <h4>Ressources de la carte</h4>
      <div class="res">
        ${bar('À bâtir', r.buildable, 'land')}
        ${bar('Forêt', r.forest, 'forest')}
        ${bar('Eau', r.water, 'water')}
        ${bar('Rives', r.shore, 'shore')}
      </div>
      <ul class="res-notes">${assets.map((a) => `<li>${a}</li>`).join('')}</ul>`;
  }

  /** Construire un grand projet sur une case libre : chaque genre, et pourquoi c'est impossible. */
  private launchText(region: RegionData, slot: number): string {
    const r = slotResources(region, slot);
    const land = { buildable: r.buildable / r.tiles, water: r.water };
    const played = this.played?.region.id === region.id ? this.played.slot : null;
    const rows = GRAND_KEYS.map((type) => {
      const info = GRAND_PROJECTS[type];
      const problem = siteProblem(region, type, slot, land, played);
      return `<div class="grand-site${problem ? ' off' : ''}">
        <b>${esc(info.name)}</b> <small>chantier ${fmt(GRAND_COSTS[type])} § financé par toute la région</small>
        <p>${esc(info.pitch)}</p>
        ${problem ? `<small>${esc(problem)}</small>` : `<button data-act="launch" data-type="${type}">Construire ici</button>`}
      </div>`;
    }).join('');
    return `<h4>Ou y construire un grand projet</h4>
      <p class="hint">Il occupe toute la case. Ses voisines en profitent le plus ; les villes le financent depuis leur panneau Grands projets (I).</p>
      ${rows}`;
  }

  /** Fiche d'une case occupée par un grand projet. */
  private projectCard(region: RegionData, type: GrandKey, slot: number): string {
    const info = GRAND_PROJECTS[type];
    const p = projectAt(region, slot);
    if (!p) return '';
    const done = p.progress >= 1;
    const paid = Object.entries(p.contributions)
      .filter(([, v]) => v > 0)
      .map(([s, v]) => `<li>${esc(region.cities[Number(s)]?.name ?? '?')} : ${fmt(v)} §</li>`)
      .join('');
    const played = this.played?.region.id === region.id ? this.played : null;
    const away = played ? slotDistance(played.slot, slot) : null;
    return `
      <h3>${esc(info.name)} <small>(case de ${esc(region.cities[slot]?.name ?? '?')})</small></h3>
      <p>${esc(info.pitch)}</p>
      <p>${done ? 'En service.' : `Chantier : ${Math.floor(p.progress * 100)} % de ${fmt(GRAND_COSTS[type])} §.`}</p>
      <div class="grand-bar"><i style="width:${Math.round(p.progress * 100)}%"></i></div>
      <p class="hint">${
        this.visiting === slot
          ? 'Visite de la case (vue seule) : molette pour s’approcher, Tab pour revenir en ville.'
          : 'Double-cliquez sur la case pour la visiter.'
      }</p>
      ${away !== null ? `<p>À ${away} case${away > 1 ? 's' : ''} de la ville en cours${away === 1 ? ' : voisine directe, elle en profite le plus' : ''}.</p>` : ''}
      <h4>Versements</h4>
      <ul>${paid || '<li class="off">Aucune ville n’a encore versé. Contribution : panneau Grands projets (I) de chaque ville.</li>'}</ul>
      ${p.progress > 0 ? '' : '<button class="flat" data-act="unlaunch">Retirer le projet (rien n’est encore versé)</button>'}
      ${this.resourcesText(slot)}`;
  }

  /** Grands projets de la région : où, et où en est le chantier. */
  private projectsText(region: RegionData): string {
    if (!region.projects.length)
      return '<p class="hint">Aucun grand projet lancé. Cliquez une case libre pour y construire un grand aéroport, un port ou une université.</p>';
    const items = region.projects.map((p) => {
      const host = region.cities[p.slot]?.name ?? '?';
      const state = p.progress >= 1 ? 'terminé' : `chantier ${Math.floor(p.progress * 100)} %`;
      return `<li>${esc(GRAND_PROJECTS[p.type].name)} à ${esc(host)} · ${state}</li>`;
    });
    return `<h4>Grands projets</h4><ul>${items.join('')}</ul>`;
  }

  /** Frontières, commerce et accords de la ville jouée (état vivant de la simulation). */
  private playedDetails(): string {
    const st = this.status;
    if (!st) return '';
    const out = SIDES.map((s) => st.commutersOut[s]).reduce((a, b) => a + b, 0);
    const deals = st.deals.length
      ? st.deals
          .map((d) => {
            const other = this.region?.cities[d.selling ? d.deal.buyer : d.deal.seller];
            return `<li class="${d.active ? '' : 'off'}">${this.dealText(d.deal, d.selling, other?.name ?? '?')}
              · ${d.monthly >= 0 ? '+' : '−'}${fmt(Math.abs(d.monthly))} §/mois
              ${d.note ? `<small>${esc(d.note)}</small>` : ''}
              <button class="flat" data-act="cancel" data-id="${esc(d.deal.id)}">Annuler</button></li>`;
          })
          .join('')
      : '<li class="off">Aucun accord : choisissez une ville voisine sur la carte.</li>';
    return `
      <h4>Commerce et voisins</h4>
      <p>Routes vers l'extérieur : commerce +${st.trade.c}, industrie +${st.trade.i}
      ${st.trade.i === 0 ? '<small>Tracez une route jusqu’au bord de la carte.</small>' : ''}</p>
      <p>Emplois libres chez les voisins : ${fmt(st.regional.jobs)} · travailleurs voisins disponibles : ${fmt(st.regional.workers)}</p>
      <p>Habitants qui travaillent chez les voisins : ${fmt(out)}</p>
      <p>Travailleurs des voisins qui viennent ici : ${fmt(st.commutersIn)}</p>
      <h4>Accords</h4><ul class="deals">${deals}</ul>`;
  }

  private dealText(deal: Deal, selling: boolean, other: string): string {
    const what =
      deal.resource === 'garbage'
        ? `le ramassage des ordures de ${fmt(deal.amount)} cases`
        : `${deal.resource === 'power' ? 'de l’électricité' : 'de l’eau'} pour ${fmt(deal.amount)} cases`;
    return selling ? `Vous vendez ${what} à ${esc(other)}` : `Vous achetez ${what} à ${esc(other)}`;
  }

  /** Accords en cours avec une voisine de la ville jouée, et formulaire pour en signer un. */
  private dealForm(slot: number): string {
    const region = this.region;
    const played = this.played;
    if (!region || !played) return '';
    const city = region.cities[slot];
    const s = city?.summary;
    const mine = this.status?.spare;
    const current = region.deals
      .filter(
        (d) =>
          (d.seller === slot && d.buyer === played.slot) ||
          (d.buyer === slot && d.seller === played.slot),
      )
      .map(
        (d) =>
          `<li>${this.dealText(d, d.seller === played.slot, city?.name ?? '?')} · ${fmt(d.amount * d.price)} §/mois
          <button class="flat" data-act="cancel" data-id="${esc(d.id)}">Annuler</button></li>`,
      )
      .join('');
    const rows = RESOURCES.map((r) => {
      const buy = s ? spareOf(s, r, region.deals, slot) : 0;
      const sell = mine?.[r] ?? 0;
      const info = RESOURCE_INFO[r];
      return `<div class="deal-row">
        <b>${info.label}</b> <small>${info.price.toLocaleString('fr-FR')} § par case et par mois · chez elle ${fmt(buy)}, chez vous ${fmt(sell)}</small>
        <div><input type="number" min="0" step="10" value="${Math.min(100, Math.floor(Math.max(buy, sell) / 10) * 10)}" data-amount="${r}" />
        <button data-act="buy" data-res="${r}" ${buy > 0 ? '' : 'disabled'}>Acheter</button>
        <button data-act="sell" data-res="${r}" ${sell > 0 ? '' : 'disabled'}>Vendre</button></div>
      </div>`;
    }).join('');
    const side = sideToward(played.slot, slot);
    return `
      <h4>Accords avec ${esc(city?.name ?? '?')}</h4>
      <ul class="deals">${current || '<li class="off">Aucun accord pour l’instant.</li>'}</ul>
      <div class="deal-form">${rows}</div>
      <p class="hint">Il faut une rue (ou une ligne, un tuyau) jusqu'à la frontière ${side ? SIDE_NAMES[side] : ''} de votre ville ; la voisine se raccorde de son côté.</p>`;
  }

  // ------------------------------------------------------------------ actions

  private async onAction(e: Event): Promise<void> {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    if (act === 'create') await this.create();
    else if (act === 'found') await this.found();
    else if (act === 'play') await this.play();
    else if (act === 'cancel') await this.cancelDeal(btn.dataset.id ?? '');
    else if (act === 'launch') await this.launch(btn.dataset.type as GrandKey);
    else if (act === 'unlaunch') await this.unlaunch();
    else if (act === 'buy' || act === 'sell') {
      await this.sign(btn.dataset.res as Resource, act === 'sell');
    }
  }

  private async create(): Promise<void> {
    const name = byId<HTMLInputElement>('region-name').value.trim() || 'Ma région';
    const region = newRegion(name);
    await writeRegion(region);
    this.region = null;
    await this.toggle(true);
    await this.show(region.id);
    this.picker.value = region.id;
    this.host.toast(`Région « ${name} » créée : choisissez une case pour fonder une ville`);
  }

  /** Quitte la ville en cours (en l'enregistrant) pour ouvrir une ville de la région. */
  private async leaveFor(slot: number): Promise<void> {
    const region = this.region;
    if (!region) return;
    const ok = this.played ? await this.sync() : await this.host.saveCurrent();
    if (!ok) return;
    requestRegionCityOnReload(region.id, slot);
    location.reload();
  }

  private async found(): Promise<void> {
    const region = this.region;
    const slot = this.selected;
    if (!region || slot === null) return;
    const city = region.cities[slot];
    if (!city) return;
    city.name = byId<HTMLInputElement>('city-new-name').value.trim() || city.name;
    await writeRegion(region);
    await this.leaveFor(slot);
  }

  /** Lance un grand projet sur la case choisie (bouton de la fiche, région affichée). */
  private async launch(type: GrandKey): Promise<void> {
    const region = this.region;
    const slot = this.selected;
    if (!region || slot === null) return;
    const played = this.played?.region.id === region.id ? this.played.slot : null;
    try {
      this.host.toast(await this.launchInRegion(region, type, slot, played));
    } catch (err) {
      this.host.toast(err instanceof Error ? err.message : String(err));
    }
  }

  /** Retire un grand projet que personne n'a encore financé (bouton de la fiche). */
  private async unlaunch(): Promise<void> {
    const region = this.region;
    const slot = this.selected;
    if (!region || slot === null) return;
    try {
      this.host.toast(await this.removeInRegion(region, slot));
    } catch (err) {
      this.host.toast(err instanceof Error ? err.message : String(err));
    }
  }

  /** Contrôle commun (fiche et MCP) avant de lancer un grand projet sur une région donnée. */
  private async launchInRegion(
    region: RegionData,
    type: GrandKey,
    slot: number,
    playedSlot: number | null,
  ): Promise<string> {
    if (!GRAND_KEYS.includes(type)) {
      throw new Error(`Type de grand projet inconnu : ${String(type)}`);
    }
    if (!Number.isInteger(slot) || slot < 0 || slot >= REGION_SIZE * REGION_SIZE) {
      throw new Error(
        `Case de région invalide : ${slot} (attendu de 0 à ${REGION_SIZE * REGION_SIZE - 1})`,
      );
    }
    const r = slotResources(region, slot);
    const problem = siteProblem(
      region,
      type,
      slot,
      { buildable: r.buildable / r.tiles, water: r.water },
      playedSlot,
    );
    if (problem) throw new Error(problem);
    launchProject(region, type, slot);
    await this.projectsChanged(region);
    return `${GRAND_PROJECTS[type].name} lancé sur la case ${slot} (${region.cities[slot]?.name ?? '?'}) : à financer depuis le panneau Grands projets (I) ou avec financer_grand_projet.`;
  }

  /** Contrôle commun (fiche et MCP) avant de retirer un grand projet encore vierge. */
  private async removeInRegion(region: RegionData, slot: number): Promise<string> {
    if (!Number.isInteger(slot) || slot < 0 || slot >= REGION_SIZE * REGION_SIZE) {
      throw new Error(
        `Case de région invalide : ${slot} (attendu de 0 à ${REGION_SIZE * REGION_SIZE - 1})`,
      );
    }
    const project = projectAt(region, slot);
    if (!project) throw new Error(`Aucun grand projet sur la case ${slot}.`);
    const paid = Object.values(project.contributions).reduce((sum, v) => sum + v, 0);
    if (project.progress > 0 || paid > 0) {
      throw new Error(
        `${GRAND_PROJECTS[project.type].name} a déjà reçu des versements : il ne peut plus être retiré.`,
      );
    }
    region.projects = region.projects.filter((q) => q !== project);
    await this.projectsChanged(region);
    return `${GRAND_PROJECTS[project.type].name} retiré de la case ${slot} : la case est de nouveau libre.`;
  }

  // ------------------------------------------------------------------ contrôle MCP

  /** Photographie de la région pour les outils MCP : fiche de la ville synchronisée d'abord. */
  async aiInfo(): Promise<RegionAiInfo | null> {
    const played = this.played;
    if (!played) return null;
    await this.sync();
    const region = played.region;
    const slots = region.cities.map((city) => {
      const r = slotResources(region, city.slot);
      const project = projectAt(region, city.slot);
      const isPlayed = city.slot === played.slot;
      const land = { buildable: r.buildable / r.tiles, water: r.water };
      const possible =
        !project && !city.gameId && !isPlayed
          ? GRAND_KEYS.filter((type) => !siteProblem(region, type, city.slot, land, played.slot))
          : [];
      const { x, y } = slotXY(city.slot);
      return {
        slot: city.slot,
        x,
        y,
        name: city.name,
        founded: Boolean(city.gameId),
        played: isPlayed,
        population: city.summary?.population ?? 0,
        jobs: city.summary?.jobs ?? 0,
        funds: city.summary?.funds ?? 0,
        project: project
          ? {
              type: project.type,
              name: GRAND_PROJECTS[project.type].name,
              progress: project.progress,
              cost: GRAND_COSTS[project.type],
            }
          : null,
        possible,
        resources: {
          tiles: r.tiles,
          buildable: r.buildable,
          water: r.water,
          forest: r.forest,
          shore: r.shore,
          river: r.river,
          lake: r.lake,
          waterSides: r.waterSides,
        },
      };
    });
    return {
      id: region.id,
      name: region.name,
      playedSlot: played.slot,
      population: slots.reduce((sum, s) => sum + s.population, 0),
      slots,
      projects: region.projects,
    };
  }

  /**
   * Lance un grand projet régional sur une case libre de la région de la ville jouée (MCP).
   * Contrôle les conditions comme la fiche, puis met à jour le fichier, la carte et la simulation.
   */
  async launchGrandProject(type: GrandKey, slot: number): Promise<string> {
    const played = this.played;
    if (!played) throw new Error('Cette partie n’est rattachée à aucune région.');
    await this.sync();
    return this.launchInRegion(played.region, type, slot, played.slot);
  }

  /** Retire un grand projet d'une case de la région de la ville jouée si personne n'a versé (MCP). */
  async removeGrandProject(slot: number): Promise<string> {
    const played = this.played;
    if (!played) throw new Error('Cette partie n’est rattachée à aucune région.');
    await this.sync();
    return this.removeInRegion(played.region, slot);
  }

  /** Les grands projets de la région ont changé : fichier, carte, et ville jouée. */
  private async projectsChanged(region: RegionData): Promise<void> {
    await writeRegion(region);
    if (!this.region || this.region.id === region.id) this.painting = paintRegion(region);
    const played = this.played;
    if (played && played.region.id === region.id) {
      const ctx = regionContext(played.region, played.slot);
      const r = await this.sim.setRegion(ctx);
      this.host.onServices(r.services);
      this.host.onContext(ctx);
      this.host.onProjects();
    }
    this.draw();
    this.renderInfo();
  }

  private async play(): Promise<void> {
    if (this.selected !== null) await this.leaveFor(this.selected);
  }

  private async sign(resource: Resource, selling: boolean): Promise<void> {
    const played = this.played;
    const region = this.region;
    const other = this.selected;
    if (!played || !region || other === null || region.id !== played.region.id) return;
    const input = this.info.querySelector<HTMLInputElement>(`input[data-amount="${resource}"]`);
    const asked = Math.floor(Number(input?.value ?? 0));
    const summary = region.cities[other]?.summary;
    const limit = selling
      ? (this.status?.spare[resource] ?? 0)
      : summary
        ? spareOf(summary, resource, region.deals, other)
        : 0;
    const amount = Math.min(asked, limit);
    if (amount <= 0) {
      this.host.toast('Rien à échanger : la quantité est nulle ou dépasse ce qui est disponible');
      return;
    }
    region.deals.push({
      id: newGameId(),
      resource,
      seller: selling ? played.slot : other,
      buyer: selling ? other : played.slot,
      amount,
      price: RESOURCE_INFO[resource].price,
    });
    await this.applyDeals();
    this.host.toast(
      `Accord signé : ${fmt(amount)} cases, ${fmt(amount * RESOURCE_INFO[resource].price)} § par mois`,
    );
  }

  private async cancelDeal(id: string): Promise<void> {
    const region = this.played?.region;
    if (!region) return;
    region.deals = region.deals.filter((d) => d.id !== id);
    await this.applyDeals();
    this.host.toast('Accord annulé');
  }

  /** Les accords ont changé : la simulation et le fichier de région suivent. */
  private async applyDeals(): Promise<void> {
    const played = this.played;
    if (!played) return;
    const r = await this.sim.setRegion(regionContext(played.region, played.slot));
    this.host.onServices(r.services);
    await this.sync();
    this.status = await this.sim.getRegionStatus();
    this.renderInfo();
  }

  /**
   * Enregistre la ville de région en cours dans son fichier et met sa fiche à jour dans
   * la région (résumé, frontières, vignette). Appelé après chaque sauvegarde.
   */
  async sync(): Promise<boolean> {
    const played = this.played;
    if (!played) return true;
    try {
      const [save, report] = await Promise.all([this.sim.exportSave(), this.sim.getRegionReport()]);
      const city = played.region.cities[played.slot];
      if (!city) return false;
      // Tant que rien n'est construit, la carte reste vide dans la région.
      if (!city.gameId && !isBuilt(report.thumb)) return true;
      save.region = { id: played.region.id, slot: played.slot, name: city.name };
      await writeRegionCity(save);
      city.gameId = save.gameId;
      city.summary = report.summary;
      city.links = report.links;
      city.crossings = report.crossings;
      city.thumb = toBase64(report.thumb);
      const done = mergeProjects(played.region, played.slot, report);
      await writeRegion(played.region);
      for (const type of done) this.host.toast(`${GRAND_PROJECTS[type].name} terminé !`);
      rememberHomeRegion(played.region.id);
      // L'image de la région se repeint à la prochaine ouverture (ou tout de suite si ouverte).
      if (this.region?.id === played.region.id) this.stale = true;
      this.draw();
      return true;
    } catch (err) {
      console.error(err);
      this.host.toast(
        `Impossible d’enregistrer la ville dans la région : ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
