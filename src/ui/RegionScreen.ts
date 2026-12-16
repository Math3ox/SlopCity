import type { Remote } from 'comlink';
import type { SimApi } from '../shared/api';
import {
  type Deal,
  RESOURCES,
  RESOURCE_INFO,
  REGION_SIZE,
  type RegionData,
  type RegionStatus,
  type Resource,
  SIDES,
  SIDE_NAMES,
  createRegion,
  regionContext,
  sideToward,
  slotXY,
  spareOf,
  GRAND_PROJECTS,
  mergeProjects,
} from '../shared/region';
import { newGameId, toBase64 } from '../shared/save';
import { MAP_SIZE } from '../shared/world';
import {
  type RegionBuildings,
  type RegionView,
  drawRegion,
  fitView,
  outlineCity,
  regionBuildings,
  regionImage,
  screenToTile,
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
}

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
  private image: HTMLCanvasElement | null = null;
  private buildings: RegionBuildings | undefined;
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
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomAt(e.offsetX, e.offsetY, e.deltaY < 0 ? 1.25 : 0.8);
    });
    window.addEventListener('keydown', (e) => {
      if (this.el.hidden || e.target instanceof HTMLInputElement) return;
      const w = this.canvas.clientWidth / 2;
      const h = this.canvas.clientHeight / 2;
      if (e.key === '+' || e.key === '=' || e.key === 'PageUp') this.zoomAt(w, h, 1.25);
      else if (e.key === '-' || e.key === 'PageDown') this.zoomAt(w, h, 0.8);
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
      this.selected = slot;
      this.draw();
      this.renderInfo();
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
    this.el.hidden = !open;
    this.host.pause(open);
    if (!open) return;
    byId('menu').hidden = true;
    const list = await listRegions();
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
    if (firstVisit && this.played) this.focus(this.played.slot, 2.5);
  }

  private async show(id: string): Promise<void> {
    try {
      this.region = this.played?.region.id === id ? this.played.region : await readRegion(id);
    } catch (err) {
      this.host.toast(`Région illisible : ${err instanceof Error ? err.message : String(err)}`);
      this.region = null;
    }
    if (this.region?.id !== this.played?.region.id) this.selected = null;
    this.image = this.region ? regionImage(this.region) : null;
    this.buildings = this.region ? regionBuildings(this.region) : undefined;
    this.status = this.played ? await this.sim.getRegionStatus() : null;
    this.draw();
    this.renderInfo();
  }

  // ------------------------------------------------------------------ carte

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

  /** Centre la carte sur une ville avec le zoom donné. */
  private focus(slot: number, zoom: number): void {
    if (!this.region) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const n = this.region.citySize;
    const { x, y } = slotXY(slot);
    this.zoom = zoom;
    this.pan = { x: 0, y: 0 };
    const p = tileToScreen(this.computeView(w, h, n * REGION_SIZE), x * n + n / 2, y * n + n / 2);
    this.pan = { x: w / 2 - p.x, y: h / 2 - p.y };
    this.draw();
  }

  /** Zoome en gardant sous le curseur le même endroit de la région. */
  private zoomAt(px: number, py: number, factor: number): void {
    if (!this.region) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const tiles = this.region.citySize * REGION_SIZE;
    const before = screenToTile(this.computeView(w, h, tiles), px, py);
    const zoom = Math.min(10, Math.max(1, this.zoom * factor));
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
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const region = this.region;
    if (!region || !this.image) return;
    const tiles = region.citySize * REGION_SIZE;
    // On dessine en pixels physiques ; la vue CSS sert aux clics.
    this.view = this.computeView(w, h, tiles);
    const phys: RegionView = {
      s: this.view.s * dpr,
      ox: this.view.ox * dpr,
      oy: this.view.oy * dpr,
      tiles,
    };
    drawRegion(ctx, this.image, phys, this.buildings);
    for (const city of region.cities) {
      outlineCity(ctx, phys, city.slot, region.citySize, 'rgba(40, 28, 18, 0.35)', dpr);
    }
    const mark = (slot: number | null, color: string, width: number) => {
      if (slot !== null) outlineCity(ctx, phys, slot, region.citySize, color, width * dpr);
    };
    mark(this.hovered, '#f4e8cc', 2);
    if (this.played?.region.id === region.id) mark(this.played.slot, '#d09a1c', 2);
    mark(this.selected, '#ffffff', 3);
    // Noms des villes fondées.
    ctx.font = `${16 * dpr}px 'SlopCity Pixel', monospace`;
    ctx.textAlign = 'center';
    for (const city of region.cities) {
      if (!city.gameId) continue;
      const { x, y } = slotXY(city.slot);
      const n = region.citySize;
      const p = tileToScreen(phys, x * n + n / 2, y * n + n / 2);
      const label = `${city.name} · ${fmt(city.summary?.population ?? 0)}`;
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
      <p>Une région, c'est ${REGION_SIZE * REGION_SIZE} villes voisines sur un même territoire :
      la rivière et les lacs continuent d'une ville à l'autre. On fonde les villes une par une,
      puis elles échangent électricité, eau, ordures et travailleurs.</p>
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
        <p>${founded.length} ville${founded.length > 1 ? 's' : ''} fondée${founded.length > 1 ? 's' : ''} sur ${region.cities.length} · ${fmt(people)} habitants</p>
        ${this.projectsText(region)}
        <p class="hint">Cliquez une case de la carte pour voir sa ville ou en fonder une.</p>`;
      return;
    }
    const city = region.cities[slot];
    if (!city) return;
    const isPlayed = this.played?.region.id === region.id && this.played.slot === slot;
    if (!city.gameId) {
      this.info.innerHTML = `
        <h3>Terrain libre</h3>
        <p>Personne n'a encore fondé de ville ici.</p>
        <label>Nom <input id="city-new-name" maxlength="30" value="${esc(city.name)}" /></label>
        <button data-act="found">Fonder la ville</button>
        ${this.played ? '<p class="hint">La ville en cours est enregistrée avant de partir.</p>' : ''}`;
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
            l?.road === 2 ? 'autoroute' : l?.road ? 'route' : '',
            l?.power ? 'ligne' : '',
            l?.water ? 'tuyau' : '',
          ].filter(Boolean);
          return `<span>${SIDE_NAMES[side]} : ${parts.length ? parts.join(', ') : '–'}</span>`;
        }).join('')}</p>`
      : '';
    const hosted = region.projects
      .filter((p) => p.slot === slot)
      .map(
        (p) =>
          `${GRAND_PROJECTS[p.type].name} (${p.progress >= 1 ? 'terminé' : `${Math.floor(p.progress * 100)} %`})`,
      );
    const grand = hosted.length ? `<p>Accueille : ${esc(hosted.join(', '))}</p>` : '';
    let body = `<h3>${esc(city.name)}${isPlayed ? ' <small>(ville en cours)</small>' : ''}</h3>${rows}${links}${grand}`;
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

  /** Grands projets de la région : où, et où en est le chantier. */
  private projectsText(region: RegionData): string {
    if (!region.projects.length)
      return '<p class="hint">Aucun grand projet lancé. Une ville peut en lancer un depuis son panneau Grands projets (I).</p>';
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
    else if (act === 'buy' || act === 'sell') {
      await this.sign(btn.dataset.res as Resource, act === 'sell');
    }
  }

  private async create(): Promise<void> {
    const name = byId<HTMLInputElement>('region-name').value.trim() || 'Ma région';
    const region = createRegion(newGameId(), name, Math.floor(Math.random() * 1e9), MAP_SIZE);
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
      save.region = { id: played.region.id, slot: played.slot, name: city.name };
      await writeRegionCity(save);
      city.gameId = save.gameId;
      city.summary = report.summary;
      city.links = report.links;
      city.thumb = toBase64(report.thumb);
      const done = mergeProjects(played.region, played.slot, report);
      await writeRegion(played.region);
      for (const type of done) this.host.toast(`${GRAND_PROJECTS[type].name} terminé !`);
      if (this.region?.id === played.region.id) {
        this.image = regionImage(played.region);
        this.buildings = regionBuildings(played.region);
      }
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
