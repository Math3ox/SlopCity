import type { Remote } from 'comlink';
import type { SimApi } from '../shared/api';
import type { HomeReport, HouseholdView, TileReport, WorkReport } from '../shared/population';
import type { Tile } from '../shared/roads';
import { Zone } from '../shared/zones';

/** Rafraîchissement de la fiche ouverte, en ms. */
const REFRESH_MS = 1000;

const LEVEL_NAMES: Record<number, readonly string[]> = {
  [Zone.Residential]: ['', 'Maison', 'Petit immeuble', 'Tour d’habitation'],
  [Zone.Commercial]: ['', 'Boutique', 'Commerces et bureaux', 'Tour de bureaux'],
  [Zone.Industrial]: ['', 'Atelier', 'Usine', 'Grande usine', 'Site high-tech'],
};

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

function esc(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Indice de l'icône d'humeur : 0 content, 1 mitigé, 2 mécontent. */
export function moodIcon(happiness: number | null): number {
  if (happiness === null) return 1;
  return happiness >= 65 ? 0 : happiness >= 40 ? 1 : 2;
}

function meter(value: number): string {
  return `<span class="meter${value < 40 ? ' low' : ''}"><i style="width:${value}%"></i></span> ${value}`;
}

function people(n: number): string {
  return `${n.toLocaleString('fr-FR')} ${n > 1 ? 'personnes' : 'personne'}`;
}

function since(days: number): string {
  if (days < 30) return 'arrivés ce mois-ci';
  const months = Math.floor(days / 30);
  if (months < 12) return `en ville depuis ${months} mois`;
  const years = Math.floor(months / 12);
  return `en ville depuis ${years} an${years > 1 ? 's' : ''}`;
}

function workText(h: HouseholdView): string {
  if (h.workers === 0) return h.size > 2 ? 'enfants et retraités' : 'retraités';
  if (!h.job) return h.workers > 1 ? `${h.workers} actifs sans emploi` : 'sans emploi';
  const where = h.job.zone === Zone.Industrial ? 'à l’usine' : 'au commerce';
  return `${h.workers > 1 ? `${h.workers} actifs` : '1 actif'} ${where} (${h.job.x}, ${h.job.y}), ${h.commute} cases`;
}

function homeHtml(r: HomeReport): string {
  const rows = r.households
    .map(
      (h) => `<li class="household">
        <i class="ico hab small" style="--i: ${moodIcon(h.happiness)}"></i>
        <span class="who">${esc(h.name)} <small>· ${people(h.size)}</small></span>
        <span>${h.happiness}</span>
        <span style="grid-column: 2 / 4"><small>${workText(h)} · ${since(h.daysInCity)}</small></span>
        <q>${esc(h.opinion)}</q>
      </li>`,
    )
    .join('');
  const more =
    r.totalHouseholds > r.households.length
      ? `<p><small>… et ${r.totalHouseholds - r.households.length} autres foyers.</small></p>`
      : '';
  const grievances = r.grievances.length
    ? `<h3>Ce qui ne va pas</h3><div class="facts">${r.grievances
        .map(
          (g) =>
            `<span>${esc(g.label)}</span><span>${g.households} foyer${g.households > 1 ? 's' : ''}</span>`,
        )
        .join('')}</div>`
    : '';
  return `<div class="facts">
      <span>Habitants</span><span>${r.residents} / ${r.capacity}</span>
      <span>Foyers</span><span>${r.totalHouseholds}</span>
      <span>Bonheur</span><span>${r.happiness === null ? '–' : meter(r.happiness)}</span>
    </div>
    ${grievances}
    <h3>Les habitants</h3>
    ${rows ? `<ul>${rows}</ul>${more}` : '<p>Personne n’habite encore ici.</p>'}`;
}

function workHtml(r: WorkReport): string {
  return `<div class="facts">
      <span>Employés</span><span>${r.employees} / ${r.capacity}</span>
      <span>Postes libres</span><span>${Math.max(0, r.capacity - r.employees)}</span>
      ${r.sector ? `<span>Filière</span><span>${r.sector}</span>` : ''}
    </div>
    ${r.employees === 0 ? '<p>Personne n’y travaille encore : il faut des habitants reliés par la route.</p>' : ''}`;
}

/** Fiche d'un bâtiment : ses habitants, leurs avis, ou ses employés. */
export class Inspector {
  private readonly panel = byId('inspector');
  private readonly title = byId('inspector-title');
  private readonly body = byId('inspector-body');
  private readonly header: HTMLElement;
  private tile: Tile | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly sim: Remote<SimApi>) {
    this.header = this.title.parentElement ?? this.panel;
    byId('inspector-close').addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return this.tile !== null;
  }

  /** Ouvre la fiche de la case ; ne fait rien si elle n'a pas de bâtiment. */
  async open(tile: Tile): Promise<boolean> {
    const report = await this.sim.inspectTile(tile);
    if (!report) {
      this.close();
      return false;
    }
    this.tile = tile;
    this.show(report);
    clearInterval(this.timer);
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    return true;
  }

  close(): void {
    this.tile = null;
    this.panel.hidden = true;
    clearInterval(this.timer);
  }

  private async refresh(): Promise<void> {
    if (!this.tile) return;
    const report = await this.sim.inspectTile(this.tile);
    if (!report) this.close();
    else this.show(report);
  }

  private show(r: TileReport): void {
    const zone = r.kind === 'home' ? Zone.Residential : r.zone;
    const name = LEVEL_NAMES[zone]?.[r.level] ?? 'Bâtiment';
    this.title.textContent = `${name} (${r.x}, ${r.y})`;
    this.header.className =
      r.kind === 'work' ? (r.zone === Zone.Industrial ? 'work-i' : 'work-c') : '';
    // On garde la position de défilement pendant les rafraîchissements.
    const scroll = this.panel.scrollTop;
    this.body.innerHTML = r.kind === 'home' ? homeHtml(r) : workHtml(r);
    this.panel.scrollTop = scroll;
    this.panel.hidden = false;
  }
}
