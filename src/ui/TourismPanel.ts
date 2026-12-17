import type { Remote } from 'comlink';
import type { SimApi } from '../shared/api';
import { LANDMARKS } from '../shared/progress';
import { TOURISM_OFFICE, type TourismResult, type TourismStatus } from '../shared/tourism';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} §`;
const count = (n: number) => Math.round(n).toLocaleString('fr-FR');
const pct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)} %`;
const tax = (v: number) => `${v.toLocaleString('fr-FR', { minimumFractionDigits: 1 })} §`;

export interface TourismPanelHost {
  toast(message: string): void;
  /** Prend l'outil de pose de l'office. */
  place(kind: number): void;
  focus(at: [number, number, number, number]): void;
  /** Argent après un achat (agrandissement, festival). */
  setFunds(funds: number): void;
  /** Nouveau niveau de l'office (pour son dessin). */
  onLevel(level: number): void;
  onOpen?(open: boolean): void;
}

/**
 * Office du tourisme : visiteurs du mois et d'où ils viennent, agrandissement par niveaux et
 * fonctions débloquées (taxe de séjour, campagnes de publicité, festivals).
 */
export class TourismPanel {
  private readonly el = byId('tourism-panel');
  private readonly body = byId('tourism-body');
  private status: TourismStatus | null = null;

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly host: TourismPanelHost,
  ) {
    byId('tourism-close').addEventListener('click', () => void this.toggle(false));
    byId('tourism-toggle').addEventListener('click', () => void this.toggle());
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
      if (e.key === 'F6') {
        e.preventDefault();
        void this.toggle();
      } else if (e.key === 'Escape' && this.isOpen) void this.toggle(false);
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  async toggle(open = !this.isOpen): Promise<void> {
    this.el.hidden = !open;
    byId('tourism-toggle').classList.toggle('active', open);
    this.host.onOpen?.(open);
    if (open) await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.isOpen) return;
    this.status = await this.sim.getTourism();
    this.render();
  }

  private async apply(r: Promise<TourismResult>, done?: string): Promise<void> {
    const res = await r;
    if (!res.ok) {
      this.host.toast(res.reason ?? 'Impossible');
    } else {
      this.host.setFunds(res.funds);
      if (done) this.host.toast(done);
    }
    this.status = await this.sim.getTourism();
    this.host.onLevel(this.status.level);
    this.render();
  }

  private render(): void {
    const s = this.status;
    if (!s) return;
    const out: HTMLElement[] = [];
    const p = (text: string, cls = '') => {
      const el = document.createElement('p');
      el.textContent = text;
      if (cls) el.className = cls;
      out.push(el);
      return el;
    };
    const h3 = (text: string) => {
      const el = document.createElement('h3');
      el.textContent = text;
      out.push(el);
    };
    const button = (text: string, onClick: () => void, problem?: string) => {
      const b = document.createElement('button');
      b.className = 'wide';
      b.textContent = text;
      b.disabled = Boolean(problem);
      if (problem) b.title = problem;
      b.addEventListener('click', onClick);
      return b;
    };
    const row = (...els: HTMLElement[]) => {
      const div = document.createElement('div');
      div.className = 'tourism-actions';
      div.append(...els);
      out.push(div);
      return div;
    };
    const table = (lines: [string, string, string?][]) => {
      const t = document.createElement('table');
      t.className = 'tourism-table';
      for (const [a, b, cls] of lines) {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td');
        td1.textContent = a;
        const td2 = document.createElement('td');
        td2.textContent = b;
        if (cls) tr.className = cls;
        tr.append(td1, td2);
        t.append(tr);
      }
      out.push(t);
    };

    const v = s.visitors;
    const info = LANDMARKS[TOURISM_OFFICE];
    if (!s.built) {
      p(
        'Les monuments attirent déjà des visiteurs. Un office du tourisme en fait venir plus et ' +
          's’agrandit pour débloquer hôtels, taxe de séjour, publicité, festivals et circuits.',
        'tourism-intro',
      );
      if (!s.unlocked) p('Débloqué au palier « Village » (200 habitants).', 'tourism-note');
      row(
        button(
          `Construire l’office · ${money(info?.cost ?? 0)}`,
          () => {
            this.host.place(TOURISM_OFFICE);
            this.host.toast(
              'Office du tourisme : cliquez sur la carte (2 × 2 cases, au bord d’une route)',
            );
          },
          s.unlocked ? undefined : 'Palier Village requis',
        ),
      );
    } else {
      const cur = s.levels[s.level - 1];
      const head = document.createElement('div');
      head.className = 'tourism-head';
      const title = document.createElement('strong');
      title.textContent = `Niveau ${s.level} · ${cur?.name ?? ''}`;
      head.append(title);
      if (s.at) {
        const at = s.at;
        const b = document.createElement('button');
        b.className = 'flat';
        b.textContent = 'Voir';
        b.title = 'Voir l’office sur la carte';
        b.addEventListener('click', () => this.host.focus(at));
        head.append(b);
      }
      out.push(head);
      if (!s.operating) p('Reliez l’office à une route pour qu’il ouvre.', 'tourism-warn');
    }

    h3(`Visiteurs : ${count(v.total)} par mois`);
    if (v.sources.length === 0) {
      p(
        'Aucun pour l’instant : construisez des monuments desservis par une route.',
        'tourism-note',
      );
    } else {
      table([
        ...v.sources.map((l): [string, string] => [l.label, count(l.value)]),
        ...v.factors.map((l): [string, string, string] => [
          l.label,
          pct(l.value),
          l.value < 0 ? 'neg' : 'pos',
        ]),
      ]);
    }
    const money3: [string, string, string?][] = [['Dépenses en ville', money(v.spending), 'pos']];
    if (v.taxIncome) money3.push(['Taxe de séjour perçue', money(v.taxIncome), 'pos']);
    if (v.upkeep) money3.push(['Agrandissements et publicité', `−${money(v.upkeep)}`, 'neg']);
    if (v.demandC) money3.push(['Demande commerciale', pct(v.demandC), 'pos']);
    table(money3);

    if (s.built) {
      // Réglages débloqués.
      if (s.level >= 2) {
        h3('Taxe de séjour');
        const select = document.createElement('select');
        for (const t of s.taxSteps) {
          const o = document.createElement('option');
          o.value = String(t);
          o.textContent = t ? `${tax(t)} par visiteur` : 'aucune';
          o.selected = Math.abs(t - s.tax) < 1e-6;
          select.append(o);
        }
        select.addEventListener('change', () => {
          void this.apply(this.sim.setTourismTax(Number(select.value)));
        });
        row(select);
        p('Plus elle est haute, moins les visiteurs viennent.', 'tourism-note');
      }
      if (s.level >= 3) {
        h3('Publicité');
        const select = document.createElement('select');
        for (const c of s.campaigns) {
          const o = document.createElement('option');
          o.value = String(c.id);
          o.textContent = c.id
            ? `${c.name} · ${money(c.monthly)}/mois · ${pct(c.boost)}`
            : 'Aucune campagne';
          o.selected = c.id === s.campaign;
          select.append(o);
        }
        select.addEventListener('change', () => {
          void this.apply(this.sim.setTourismCampaign(Number(select.value)));
        });
        row(select);
      }
      if (s.level >= 4) {
        h3('Festivals');
        if (s.festival) {
          const f = s.festivals[s.festival[0]];
          p(`${f?.name ?? 'Festival'} en cours : encore ${s.festival[1]} jours.`, 'tourism-good');
        }
        for (const f of s.festivals) {
          const b = button(
            `${f.name} · ${money(f.cost)}`,
            () => void this.apply(this.sim.startFestival(f.kind), `${f.name} lancé !`),
            f.problem,
          );
          const note = document.createElement('span');
          note.className = 'tourism-note';
          note.textContent = `${f.days} jours, visiteurs ${pct(f.boost)}, ${f.when}${f.problem ? ` · ${f.problem}` : ''}`;
          row(b, note);
        }
      }

      // Échelle des niveaux.
      h3('Agrandissements');
      for (const l of s.levels) {
        const card = document.createElement('section');
        card.className = `tourism-level${l.reached ? ' reached' : ''}`;
        const t = document.createElement('div');
        t.className = 'tourism-level-head';
        const name = document.createElement('strong');
        name.textContent = `${l.level}. ${l.name}`;
        const state = document.createElement('em');
        state.textContent = l.reached
          ? 'Fait'
          : l.population
            ? `${count(l.population)} hab. · ${money(l.cost)}`
            : '';
        t.append(name, state);
        const ul = document.createElement('ul');
        for (const f of l.features) {
          const li = document.createElement('li');
          li.textContent = f;
          ul.append(li);
        }
        card.append(t, ul);
        if (l.level === s.level + 1) {
          const b = button(
            `Agrandir · ${money(l.cost)}`,
            () => void this.apply(this.sim.upgradeTourism(), `L’office devient « ${l.name} »`),
            s.upgradeProblem,
          );
          const actions = document.createElement('div');
          actions.className = 'tourism-actions';
          actions.append(b);
          if (s.upgradeProblem) {
            const why = document.createElement('span');
            why.className = 'tourism-note';
            why.textContent = s.upgradeProblem;
            actions.append(why);
          }
          card.append(actions);
        }
        out.push(card);
      }
    }
    this.body.replaceChildren(...out);
  }
}
