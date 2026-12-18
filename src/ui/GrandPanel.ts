import type { Remote } from 'comlink';
import type { SimApi } from '../shared/api';
import { GRAND_PLEDGES, GRAND_PROJECTS, type GrandStatus } from '../shared/region';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} §`;
const pct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)} %`;

/** Icône de chaque genre dans la planche icones.png. */
const ICONS = [37, 38, 39, 46, 47];

export interface GrandPanelHost {
  toast(message: string): void;
  /** Ouvre l'écran de la région, sur la case du projet s'il est lancé. */
  openRegion(slot: number | null): void;
  onOpen?(open: boolean): void;
  /** Nouvel état des projets. */
  onStatus?(status: GrandStatus[]): void;
}

/**
 * Grands projets de la région (façon grands travaux) : ce qu'ils apportent, où ils sont lancés,
 * l'avancement du chantier et la contribution mensuelle de la ville. Chaque projet occupe une
 * case entière de la région : on la choisit sur l'écran de la région.
 */
export class GrandPanel {
  private readonly el = byId('grand-panel');
  private readonly list = byId('grand-list');
  private status: GrandStatus[] = [];

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly host: GrandPanelHost,
  ) {
    byId('grand-close').addEventListener('click', () => void this.toggle(false));
    byId('grand-toggle').addEventListener('click', () => void this.toggle());
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
      if (e.key.toLowerCase() === 'i') void this.toggle();
      else if (e.key === 'Escape' && this.isOpen) void this.toggle(false);
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  async toggle(open = !this.isOpen): Promise<void> {
    this.el.hidden = !open;
    byId('grand-toggle').classList.toggle('active', open);
    this.host.onOpen?.(open);
    if (open) await this.refresh();
  }

  /** Relit l'état des projets (après une pose, une démolition, un mois). */
  async refresh(): Promise<void> {
    this.status = await this.sim.getGrand();
    this.host.onStatus?.(this.status);
    if (this.isOpen) this.render();
  }

  private render(): void {
    this.list.replaceChildren(...this.status.map((s) => this.card(s)));
  }

  private card(s: GrandStatus): HTMLElement {
    const info = GRAND_PROJECTS[s.type];
    const card = document.createElement('section');
    card.className = `grand ${s.state}`;
    const head = document.createElement('div');
    head.className = 'grand-head';
    const ico = document.createElement('i');
    ico.className = 'ico';
    ico.style.setProperty('--i', String(ICONS[s.kind] ?? 37));
    const title = document.createElement('strong');
    title.textContent = info.name;
    const state = document.createElement('em');
    state.textContent =
      s.state === 'libre'
        ? 'À lancer'
        : s.state === 'chantier'
          ? `Chantier ${Math.floor(s.progress * 100)} %`
          : 'En service';
    head.append(ico, title, state);
    card.append(head);

    const p = (text: string, cls = '') => {
      const el = document.createElement('p');
      el.textContent = text;
      if (cls) el.className = cls;
      card.append(el);
      return el;
    };
    p(info.pitch);
    if (s.state !== 'libre') {
      p(
        `Sur la case de ${s.hostName}, à ${s.distance} case${s.distance > 1 ? 's' : ''} de votre ville.`,
      );
    }

    // Effet sur la ville jouée une fois terminé.
    const e = s.effect;
    const parts = [
      e.r ? `résidentiel ${pct(e.r)}` : '',
      e.c ? `commerce ${pct(e.c)}` : '',
      e.i ? `industrie ${pct(e.i)}` : '',
      e.monthly ? `${money(e.monthly)} par mois de redevances` : '',
    ].filter(Boolean);
    const where =
      s.state === 'libre'
        ? 'Pour chaque ville voisine du site'
        : s.state === 'termine'
          ? 'Ici'
          : 'Ici, une fois fini';
    if (s.plantPower > 0) {
      // Centrale : le courant compte plus que la demande.
      p(
        s.state === 'termine'
          ? `Électricité pour votre ville : ${s.power.toLocaleString('fr-FR')} cases sur ${s.plantPower.toLocaleString('fr-FR')}, selon vos versements.`
          : `${s.plantPower.toLocaleString('fr-FR')} cases d’électricité, partagées entre les villes selon ce que chacune a versé.`,
        'grand-effect',
      );
      if (parts.length) p(`${where} : ${parts.join(', ')}.`, 'grand-effect');
    } else {
      p(`${where} : ${parts.length ? parts.join(', ') : 'rien (trop loin)'}.`, 'grand-effect');
    }

    if (s.state !== 'libre') {
      const bar = document.createElement('div');
      bar.className = 'grand-bar';
      const fill = document.createElement('i');
      fill.style.width = `${Math.round(s.progress * 100)}%`;
      bar.append(fill);
      card.append(bar);
      p(
        `${money(s.funded)} sur ${money(s.cost)} réunis par la région. Votre ville a versé ${money(s.paid)}.`,
      );
    }

    if (s.linked)
      p('Reliée à l’accès du site par l’autoroute régionale : effets × 1,5.', 'grand-effect');
    if (s.note) p(s.note, 'grand-note');

    const actions = document.createElement('div');
    actions.className = 'grand-actions';
    if (s.state === 'libre') {
      const b = document.createElement('button');
      b.className = 'wide';
      b.textContent = 'Choisir sa case dans la région';
      b.disabled = s.regionPopulation < s.minPopulation;
      b.title = info.rule;
      b.addEventListener('click', () => {
        this.host.openRegion(null);
        this.host.toast(`${info.name} : choisissez une case libre de la région`);
      });
      actions.append(b);
      p(`Occupe une case entière de la région. ${info.rule}`, 'grand-note');
    } else if (s.state === 'chantier') {
      const label = document.createElement('label');
      label.textContent = 'Contribution : ';
      const select = document.createElement('select');
      const options = GRAND_PLEDGES.includes(s.pledge)
        ? GRAND_PLEDGES
        : [...GRAND_PLEDGES, s.pledge];
      for (const v of options) {
        const o = document.createElement('option');
        o.value = String(v);
        o.textContent = v ? `${money(v)} par mois` : 'aucune';
        o.selected = v === s.pledge;
        select.append(o);
      }
      select.addEventListener('change', () => {
        void this.sim.setGrandPledge(s.kind, Number(select.value)).then((st) => {
          this.status = st;
          this.host.onStatus?.(st);
          this.render();
        });
      });
      label.append(select);
      actions.append(label);
      const left = s.cost - s.funded;
      if (s.pledge > 0) {
        const months = Math.ceil(left / s.pledge);
        p(`À ce rythme, et sans l’aide des voisins : ${months} mois.`, 'grand-note');
      }
    }
    if (s.slot !== null) {
      const slot = s.slot;
      const b = document.createElement('button');
      b.className = 'wide';
      b.textContent = 'Voir dans la région';
      b.addEventListener('click', () => this.host.openRegion(slot));
      actions.append(b);
    }
    if (actions.childElementCount) card.append(actions);
    return card;
  }
}
