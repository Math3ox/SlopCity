import type { Remote } from 'comlink';
import type { SimApi } from '../shared/api';
import { MAX_TAX_RATE, MIN_TAX_RATE, TAXED_ZONES, type TaxedZone } from '../shared/budget';
import {
  DISTRICT_NAME_MAX,
  type DistrictInfo,
  type DistrictStats,
  MAX_DISTRICTS,
  POLICIES,
  type PolicyId,
  cssColor,
} from '../shared/districts';
import { Zone } from '../shared/zones';
import { moodIcon } from './Inspector';

/** Rafraîchissement du panneau ouvert, en ms. */
const REFRESH_MS = 1000;

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

function esc(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Libellés courts des lignes d'impôts (la colonne est étroite). */
const TAX_LABELS: Record<TaxedZone, string> = {
  [Zone.Residential]: 'Habitants',
  [Zone.Commercial]: 'Commerces',
  [Zone.Industrial]: 'Industrie',
};

const num = (n: number) => n.toLocaleString('fr-FR');
const money = (n: number) => `${num(n)} §`;

/** Ce que le panneau demande au reste du jeu. */
export interface DistrictPanelHost {
  /** Nouvelle liste des quartiers (pour la carte et les étiquettes). */
  onInfo(info: DistrictInfo): void;
  /** Tuiles effacées par la suppression d'un quartier. */
  onDistrictChanges(changes: number[]): void;
  /** Nouvelle valeur du terrain (ordonnances). */
  onLandValue(landValue: Uint8Array): void;
  /** Quartier choisi (mis en avant sur la carte, peint par le pinceau). */
  onSelect(id: number): void;
  /** Prend le pinceau ou la gomme des quartiers. */
  setTool(tool: 'district' | 'undistrict'): void;
  /** Le panneau s'ouvre ou se ferme. */
  onOpen(open: boolean): void;
  toast(message: string): void;
}

/**
 * Panneau des quartiers (touche M, comme mairie) : liste, statistiques, impôts propres au quartier
 * et ordonnances municipales.
 */
export class DistrictPanel {
  private readonly el = byId('district-panel');
  private readonly list = byId('district-list');
  private readonly detail = byId('district-detail');
  private readonly nameInput = byId('district-name') as HTMLInputElement;
  private readonly swatch = byId('district-swatch');
  private readonly stats = byId('district-stats');
  private readonly taxes = byId('district-taxes');
  private readonly policies = byId('district-policies');
  private readonly newButton = byId('district-new') as HTMLButtonElement;
  private info: DistrictInfo | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private infoKey = '';
  /** Quartier choisi (0 = aucun). */
  selected = 0;

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly host: DistrictPanelHost,
  ) {
    byId('district-close').addEventListener('click', () => this.toggle(false));
    this.newButton.addEventListener('click', () => void this.create());
    byId('district-paint').addEventListener('click', () => host.setTool('district'));
    byId('district-erase').addEventListener('click', () => host.setTool('undistrict'));
    byId('district-delete').addEventListener('click', () => void this.remove());
    // Taper un nom ne doit pas déclencher les raccourcis du jeu (R = route, ZQSD…).
    this.nameInput.maxLength = DISTRICT_NAME_MAX;
    this.nameInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') this.nameInput.blur();
    });
    this.nameInput.addEventListener('change', () => void this.rename());
    this.buildTaxRows();
    this.buildPolicyRows();
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === 'm') this.toggle();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  toggle(open = !this.isOpen): void {
    this.el.hidden = !open;
    clearInterval(this.timer);
    this.host.onOpen(open);
    if (!open) return;
    void this.refresh();
    // Les statistiques bougent avec la ville : on les relit chaque seconde.
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
  }

  /** Quartier à peindre : celui choisi, ou un nouveau s'il n'y en a pas. */
  async brush(): Promise<number> {
    if (this.selected && this.info?.districts.some((d) => d.id === this.selected)) {
      return this.selected;
    }
    return this.create();
  }

  /** Choisit le quartier d'une case (clic avec la gomme ou le pinceau sur un quartier). */
  select(id: number): void {
    this.selected = id;
    this.host.onSelect(id);
    this.render();
  }

  async refresh(): Promise<void> {
    this.apply(await this.sim.getDistricts());
  }

  private apply(info: DistrictInfo): void {
    // Rafraîchi chaque seconde : si rien n'a changé, on ne touche ni au DOM (la liste
    // remplacée sous la souris pouvait faire perdre un clic) ni aux étiquettes de la carte.
    const key = JSON.stringify(info);
    if (key === this.infoKey) return;
    this.infoKey = key;
    this.info = info;
    if (this.selected && !info.districts.some((d) => d.id === this.selected)) {
      this.selected = 0;
      this.host.onSelect(0);
    }
    this.host.onInfo(info);
    this.render();
  }

  private async create(): Promise<number> {
    const id = await this.sim.createDistrict();
    if (id === null) {
      this.host.toast(`Pas plus de ${MAX_DISTRICTS} quartiers`);
      return 0;
    }
    this.selected = id;
    this.host.onSelect(id);
    await this.refresh();
    const name = this.info?.districts.find((d) => d.id === id)?.name ?? '';
    this.host.toast(`Nouveau quartier : ${name}`);
    return id;
  }

  private async rename(): Promise<void> {
    if (!this.selected) return;
    this.apply(await this.sim.renameDistrict(this.selected, this.nameInput.value));
  }

  private async remove(): Promise<void> {
    const id = this.selected;
    if (!id) return;
    const name = this.info?.districts.find((d) => d.id === id)?.name ?? '';
    const r = await this.sim.deleteDistrict(id);
    this.host.onDistrictChanges(r.districtChanges);
    this.host.onLandValue(r.landValue);
    this.selected = 0;
    this.host.onSelect(0);
    await this.refresh();
    this.host.toast(`Quartier supprimé : ${name}`);
  }

  private buildTaxRows(): void {
    for (const zone of TAXED_ZONES) {
      const row = document.createElement('label');
      row.className = 'tax';
      const name = document.createElement('span');
      name.textContent = TAX_LABELS[zone];
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(MIN_TAX_RATE);
      input.max = String(MAX_TAX_RATE);
      input.step = '1';
      input.dataset.zone = String(zone);
      const value = document.createElement('output');
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'small';
      reset.textContent = 'ville';
      reset.title = 'Revenir au taux de la ville';
      input.addEventListener('input', () => {
        value.textContent = `${input.value} %`;
        void this.setTax(zone, Number(input.value));
      });
      reset.addEventListener('click', (e) => {
        e.preventDefault();
        void this.setTax(zone, null);
      });
      row.append(name, input, value, reset);
      this.taxes.append(row);
    }
  }

  private async setTax(zone: TaxedZone, rate: number | null): Promise<void> {
    if (!this.selected) return;
    this.apply(await this.sim.setDistrictTax(this.selected, zone, rate));
  }

  private buildPolicyRows(): void {
    for (const p of POLICIES) {
      const row = document.createElement('label');
      row.className = 'policy';
      row.dataset.policy = p.id;
      row.innerHTML = `<input type="checkbox"><span>${esc(p.label)}</span><em></em><small>${esc(p.help)}</small>`;
      const box = row.querySelector('input');
      box?.addEventListener('change', () => void this.setPolicy(p.id, box.checked));
      this.policies.append(row);
    }
  }

  private async setPolicy(policy: PolicyId, on: boolean): Promise<void> {
    if (!this.selected) return;
    const r = await this.sim.setDistrictPolicy(this.selected, policy, on);
    this.host.onLandValue(r.landValue);
    this.apply(r.info);
  }

  private render(): void {
    const info = this.info;
    if (!info) return;
    this.newButton.disabled = info.districts.length >= MAX_DISTRICTS;
    this.list.innerHTML = info.districts.length
      ? info.districts
          .map((d) => {
            const s = info.stats.find((x) => x.id === d.id);
            const mood =
              s?.happiness != null
                ? `<i class="ico hab small" style="--i: ${moodIcon(s.happiness)}"></i>${s.happiness} %`
                : '';
            return `<button class="district-row${d.id === this.selected ? ' active' : ''}" data-id="${d.id}">
              <i class="swatch" style="--d: ${cssColor(d.color)}"></i>
              <span>${esc(d.name)}</span>
              <small>${num(s?.residents ?? 0)} hab.</small>
              <small class="mood">${mood}</small>
            </button>`;
          })
          .join('')
      : '<p class="empty">Aucun quartier. Créez-en un, puis peignez-le sur la carte.</p>';
    this.list
      .querySelectorAll<HTMLButtonElement>('.district-row')
      .forEach((b) => b.addEventListener('click', () => this.select(Number(b.dataset.id))));

    const d = info.districts.find((x) => x.id === this.selected);
    this.detail.hidden = !d;
    if (!d) return;
    const s = info.stats.find((x) => x.id === d.id);
    if (document.activeElement !== this.nameInput) this.nameInput.value = d.name;
    this.swatch.style.setProperty('--d', cssColor(d.color));
    this.stats.innerHTML = s ? statsHtml(s) : '';

    byId('district-tax-lock').hidden = info.hallLevel >= 5;
    for (const row of this.taxes.querySelectorAll<HTMLElement>('.tax')) {
      const input = row.querySelector('input');
      const out = row.querySelector('output');
      const reset = row.querySelector('button');
      if (!input || !out || !reset) continue;
      const zone = Number(input.dataset.zone) as TaxedZone;
      const own = d.taxRates[zone];
      const rate = own ?? info.cityRates[zone];
      if (document.activeElement !== input) input.value = String(rate);
      out.textContent = `${rate} %`;
      row.classList.toggle('inherited', own === undefined);
      reset.disabled = own === undefined;
      const locked = info.hallLevel < 5;
      input.disabled = locked;
      row.classList.toggle('locked', locked);
      row.title = locked ? 'Impôts par quartier : hôtel de ville niveau 5 (F5)' : '';
    }

    for (const row of this.policies.querySelectorAll<HTMLElement>('.policy')) {
      const id = row.dataset.policy as PolicyId;
      const spec = POLICIES.find((p) => p.id === id);
      const box = row.querySelector('input');
      const cost = row.querySelector('em');
      if (!spec || !box || !cost) continue;
      box.checked = d.policies.includes(id);
      row.classList.toggle('on', box.checked);
      const locked = (spec.hall ?? 0) > info.hallLevel && !box.checked;
      box.disabled = locked;
      row.classList.toggle('locked', locked);
      row.title = locked ? `Ordonnance avancée : hôtel de ville niveau ${spec.hall} (F5)` : '';
      const count = spec.costZone ? (s?.buildingsByZone[spec.costZone] ?? 0) : (s?.buildings ?? 0);
      cost.textContent =
        spec.costPerBuilding === 0
          ? 'gratuit'
          : `${money(Math.round(spec.costPerBuilding * count))}/mois`;
      if (locked) cost.textContent = `mairie niv. ${spec.hall}`;
    }
  }
}

function statsHtml(s: DistrictStats): string {
  const rows: [string, string][] = [
    ['Surface', `${num(s.tiles)} cases, ${num(s.buildings)} bâties`],
    ['Habitants', num(s.residents)],
    ['Emplois', num(s.jobs)],
    ['Bonheur', s.happiness === null ? '–' : `${s.happiness} %`],
    ['Valeur du terrain', s.buildings ? String(s.landValue) : '–'],
    ['Délinquance', s.buildings ? String(s.crime) : '–'],
    ['Pollution', s.buildings ? String(s.pollution) : '–'],
    ['Impôts perçus', `+${money(s.taxes)}/mois`],
    ['Ordonnances', s.policyCost ? `−${money(s.policyCost)}/mois` : '–'],
  ];
  const by = s.buildingsByZone;
  if (s.buildings) {
    rows.splice(1, 0, [
      'Bâtiments R / C / I',
      `${num(by[Zone.Residential])} / ${num(by[Zone.Commercial])} / ${num(by[Zone.Industrial])}`,
    ]);
  }
  return rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
}
