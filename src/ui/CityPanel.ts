import type { Remote } from 'comlink';
import type { SimApi, SimSnapshot } from '../shared/api';
import { formatDate } from '../shared/calendar';
import {
  type Advice,
  type JournalEntry,
  LANDMARKS,
  type LandmarkStatus,
  type ProgressStatus,
  TIER_NAMES,
} from '../shared/progress';
import type { CityHallAction, CityHallStatus } from '../shared/cityhall';
import { renderCityHall } from './cityHallView';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} §`;
const pct = (v: number) => `+${Math.round(v * 100)} %`;

export type CityTab = 'conseillers' | 'journal' | 'objectifs' | 'mairie';
/** Touches : F2 conseillers, F3 journal, F4 objectifs, F5 hôtel de ville. */
const KEYS: Record<string, CityTab> = {
  F2: 'conseillers',
  F3: 'journal',
  F4: 'objectifs',
  F5: 'mairie',
};

const KIND_LABELS: Record<JournalEntry['kind'], string> = {
  palier: 'Grande nouvelle',
  monument: 'Patrimoine',
  edition: 'À la une',
  record: 'Record',
  incendie: 'Faits divers',
  alerte: 'Alerte',
};

export interface CityPanelHost {
  toast(message: string): void;
  /** Prend l'outil de pose du monument de ce genre. */
  place(kind: number): void;
  /** Montre un monument sur la carte (coin et taille de l'emprise). */
  focus(at: [number, number, number, number]): void;
  onOpen?(open: boolean): void;
  /** Nom de la ville, pour le titre du journal. */
  cityName(): string;
  /** Argent de la ville après un achat ou un emprunt à l'hôtel de ville. */
  setFunds?(funds: number): void;
  /** Niveau de l'hôtel de ville changé, ou couverture des services à relire. */
  hallChanged?(level: number, coverage: boolean): void;
}

/**
 * La mairie : conseillers qui signalent les problèmes, journal local (« La Gazette ») et
 * objectifs à paliers qui débloquent les monuments. Le badge de la barre du haut compte les
 * problèmes urgents ; un nouveau problème urgent ou une grande nouvelle s'affichent en message.
 */
export class CityPanel {
  private readonly panel = byId('city-panel');
  private readonly body = byId('city-body');
  private readonly badge = byId('advice-badge');
  private readonly tierEl = byId('tier-name');
  private tab: CityTab = 'conseillers';
  private advice: Advice[] = [];
  private journal: JournalEntry[] = [];
  private progress: ProgressStatus | null = null;
  private hall: CityHallStatus | null = null;
  /** Avis lus par le joueur (le badge clignote tant qu'un problème urgent n'a pas été vu). */
  private seenUrgent = new Set<string>();

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly host: CityPanelHost,
  ) {
    byId('city-close').addEventListener('click', () => this.toggle(false));
    byId('city-toggle').addEventListener('click', () => this.toggle(!this.isOpen, 'conseillers'));
    for (const b of this.panel.querySelectorAll<HTMLButtonElement>('[data-city-tab]')) {
      b.addEventListener('click', () => this.show((b.dataset.cityTab ?? 'conseillers') as CityTab));
    }
    window.addEventListener('keydown', (e) => {
      const tab = KEYS[e.key];
      if (tab) {
        e.preventDefault();
        if (this.isOpen && this.tab === tab) this.toggle(false);
        else this.toggle(true, tab);
      } else if (e.key === 'Escape' && this.isOpen) this.toggle(false);
    });
  }

  get isOpen(): boolean {
    return !this.panel.hidden;
  }

  /** Lit l'état de départ (chargement d'une partie). */
  async load(): Promise<void> {
    const [advice, journal, progress] = await Promise.all([
      this.sim.getAdvice(),
      this.sim.getJournal(),
      this.sim.getProgress(),
    ]);
    this.advice = advice;
    this.journal = journal;
    this.progress = progress;
    // Les problèmes déjà là au chargement ne font pas de message.
    for (const a of advice) if (a.level === 2) this.seenUrgent.add(a.id + a.title);
    this.updateBadge();
    this.updateTier(progress.tier);
  }

  toggle(open: boolean, tab?: CityTab): void {
    this.panel.hidden = !open;
    byId('city-toggle').classList.toggle('active', open);
    this.host.onOpen?.(open);
    if (open) {
      if (tab) this.tab = tab;
      void this.refreshProgress().then(() => this.show(this.tab));
      if (this.tab === 'mairie') void this.refreshHall();
      this.show(this.tab);
    }
  }

  private show(tab: CityTab): void {
    this.tab = tab;
    for (const b of this.panel.querySelectorAll<HTMLButtonElement>('[data-city-tab]')) {
      b.classList.toggle('active', b.dataset.cityTab === tab);
    }
    if (tab === 'conseillers') {
      for (const a of this.advice) if (a.level === 2) this.seenUrgent.add(a.id + a.title);
      this.updateBadge();
    }
    this.render();
    if (tab === 'mairie') void this.refreshHall();
  }

  /** Relit paliers et monuments (après une pose, une démolition, un mois). */
  async refreshProgress(): Promise<void> {
    this.progress = await this.sim.getProgress();
    this.updateTier(this.progress.tier);
    if (this.isOpen && this.tab === 'objectifs') this.render();
  }

  /** À chaque jour : nouveaux articles, avis des conseillers, palier. */
  onTick(s: SimSnapshot): void {
    if (s.journal.length) {
      this.journal.push(...s.journal);
      if (this.journal.length > 60) this.journal.splice(0, this.journal.length - 60);
      const big = s.journal.find((e) => e.kind === 'palier' || e.kind === 'record');
      if (big) this.host.toast(`La Gazette : ${big.title}`);
      if (s.journal.some((e) => e.kind === 'palier')) void this.refreshProgress();
      if (this.isOpen && this.tab === 'journal') this.render();
    }
    if (s.advice) {
      const fresh = s.advice.find((a) => a.level === 2 && !this.seenUrgent.has(a.id + a.title));
      // Un problème réglé pourra être signalé de nouveau s'il revient.
      for (const key of [...this.seenUrgent]) {
        if (!s.advice.some((a) => a.level === 2 && a.id + a.title === key)) {
          this.seenUrgent.delete(key);
        }
      }
      this.advice = s.advice;
      if (fresh) {
        this.host.toast(`${fresh.name} (${fresh.role}) : ${fresh.title} · F2`);
        this.flash();
      }
      if (this.isOpen && this.tab === 'conseillers') {
        for (const a of this.advice) if (a.level === 2) this.seenUrgent.add(a.id + a.title);
      }
      this.updateBadge();
      if (this.isOpen && this.tab === 'conseillers') this.render();
    }
    if (this.progress && s.tier !== this.progress.tier) void this.refreshProgress();
    // Habitants, impôts et dettes bougent : l'onglet se relit chaque semaine de jeu.
    if (this.isOpen && this.tab === 'mairie' && s.tick % 7 === 0) void this.refreshHall();
  }

  /** Relit l'hôtel de ville, sans tout redessiner pendant qu'on glisse un curseur. */
  async refreshHall(): Promise<void> {
    this.hall = await this.sim.getCityHall();
    if (!this.isOpen || this.tab !== 'mairie') return;
    if (this.panel.contains(document.activeElement) && document.activeElement?.tagName === 'INPUT')
      return;
    this.render();
  }

  private async hallAction(action: CityHallAction, a?: number, b?: number | null): Promise<void> {
    const before = this.hall?.level;
    const r = await this.sim.cityHallAction(action, a, b);
    this.hall = r.status;
    if (!r.ok && r.reason) this.host.toast(r.reason);
    this.host.setFunds?.(r.funds);
    if (r.ok) {
      if (action === 'upgrade') {
        const name = r.status.levels[r.status.level - 1]?.name ?? '';
        this.host.toast(`Hôtel de ville agrandi : ${name}`);
      }
      if (action === 'borrow') this.host.toast('Emprunt versé dans les caisses de la ville');
      this.host.hallChanged?.(
        r.status.level,
        action === 'funding' || (action === 'upgrade' && before !== r.status.level),
      );
    }
    this.render();
  }

  private flash(): void {
    this.badge.classList.remove('flash');
    void this.badge.offsetWidth;
    this.badge.classList.add('flash');
  }

  private updateBadge(): void {
    const urgent = this.advice.filter((a) => a.level === 2).length;
    const watch = this.advice.filter((a) => a.level === 1).length;
    this.badge.hidden = urgent + watch === 0;
    this.badge.textContent = String(urgent || watch);
    this.badge.classList.toggle('urgent', urgent > 0);
    const btn = byId('city-toggle');
    btn.title =
      `Mairie (${this.tierEl.textContent ?? ''}) : conseillers (F2), journal (F3), objectifs (F4), hôtel de ville (F5)` +
      (urgent
        ? ` · ${urgent} problème${urgent > 1 ? 's' : ''} urgent${urgent > 1 ? 's' : ''}`
        : '');
  }

  private updateTier(tier: number): void {
    this.tierEl.textContent = TIER_NAMES[tier] ?? '';
    this.updateBadge();
  }

  private render(): void {
    if (!this.isOpen) return;
    const title = byId('city-title');
    if (this.tab === 'conseillers') {
      title.textContent = 'Conseillers municipaux';
      this.body.replaceChildren(...this.renderAdvice());
    } else if (this.tab === 'journal') {
      title.textContent = `La Gazette de ${this.host.cityName()}`;
      this.body.replaceChildren(...this.renderJournal());
    } else if (this.tab === 'mairie') {
      title.textContent = 'Hôtel de ville';
      if (!this.hall) {
        void this.refreshHall();
        return;
      }
      this.body.replaceChildren(
        ...renderCityHall(this.hall, (action, a, b) => void this.hallAction(action, a, b)),
      );
    } else {
      title.textContent = 'Objectifs et monuments';
      this.body.replaceChildren(...this.renderProgress());
    }
  }

  private renderAdvice(): HTMLElement[] {
    const order = [...this.advice].sort((a, b) => b.level - a.level);
    return order.map((a) => {
      const card = el('section', `advice level-${a.level}`);
      const head = el('div', 'advice-head');
      const ico = el('i', 'ico');
      ico.style.setProperty('--i', '42');
      const who = el('span', 'advice-who');
      who.append(el('strong', '', a.name), el('em', '', a.role));
      const state = el('b', 'advice-state', ['Tout va bien', 'À surveiller', 'Urgent'][a.level]);
      head.append(ico, who, state);
      card.append(head, el('p', 'advice-title', a.title), el('p', '', a.text));
      return card;
    });
  }

  private renderJournal(): HTMLElement[] {
    if (this.journal.length === 0) {
      return [
        el('p', 'empty', 'Pas encore d’article. La première édition paraît à la fin du mois.'),
      ];
    }
    return [...this.journal].reverse().map((e) => {
      const art = el('article', `news ${e.kind}`);
      const meta = el('div', 'news-meta');
      meta.append(
        el('span', 'news-kind', KIND_LABELS[e.kind] ?? ''),
        el('span', '', formatDate(e.day)),
      );
      art.append(meta, el('h4', '', e.title), el('p', '', e.text));
      return art;
    });
  }

  private renderProgress(): HTMLElement[] {
    const p = this.progress;
    if (!p) return [];
    const out: HTMLElement[] = [];
    const head = el('div', 'tier-head');
    const ico = el('i', 'ico');
    ico.style.setProperty('--i', '43');
    head.append(ico, el('strong', '', TIER_NAMES[p.tier] ?? ''));
    out.push(head);
    const next = p.tiers.find((t) => !t.reached);
    if (next) {
      out.push(
        el(
          'p',
          '',
          `Prochain palier : ${next.name}. Prime de ${money(next.reward)}` +
            (next.unlocks.length ? `, débloque : ${next.unlocks.join(', ')}.` : '.'),
        ),
      );
      out.push(el('p', 'grand-note', 'Les objectifs sont vérifiés à la fin de chaque mois.'));
      for (const g of next.goals) {
        const row = el('div', `goal${g.done ? ' done' : ''}`);
        const label = el('span', 'goal-label', `${g.done ? '✓' : '○'} ${g.label}`);
        const value = el('span', 'goal-value', g.value);
        const bar = el('div', 'grand-bar');
        const fill = el('i');
        fill.style.width = `${Math.round(g.progress * 100)}%`;
        bar.append(fill);
        row.append(label, value, bar);
        out.push(row);
      }
    } else {
      out.push(
        el('p', 'grand-effect', 'Tous les paliers sont franchis : votre ville est une métropole.'),
      );
    }
    out.push(el('h3', '', 'Monuments'));
    for (const l of p.landmarks) out.push(this.landmarkCard(l, p.tier));
    out.push(el('h3', '', 'Paliers'));
    const list = el('ol', 'tiers');
    for (const t of p.tiers) {
      const li = el('li', t.reached ? 'reached' : '');
      li.textContent = `${t.reached ? '✓' : '○'} ${t.name} · prime ${money(t.reward)}`;
      list.append(li);
    }
    out.push(list);
    return out;
  }

  private landmarkCard(l: LandmarkStatus, tier: number): HTMLElement {
    const info = LANDMARKS[l.kind];
    const card = el('section', `grand ${l.built ? 'termine' : ''}`);
    const head = el('div', 'grand-head');
    const ico = el('i', 'ico');
    ico.style.setProperty('--i', '44');
    const state = !l.unlocked
      ? `Palier « ${TIER_NAMES[l.tier] ?? ''} »`
      : l.built
        ? l.operating
          ? 'Inauguré'
          : 'À relier à une route'
        : 'Disponible';
    head.append(ico, el('strong', '', l.name), el('em', '', state));
    card.append(head);
    if (info) card.append(el('p', '', info.pitch));
    const fx = [
      `agrément rayon ${l.radius}`,
      l.r ? `résidentiel ${pct(l.r)}` : '',
      l.c ? `commerce ${pct(l.c)}` : '',
      l.tourism ? `visiteurs ≈ ${money(l.tourism)} par mois` : '',
    ].filter(Boolean);
    card.append(
      el('p', 'grand-effect', `${fx.join(', ')} · entretien ${money(l.upkeep)} par mois.`),
    );
    const actions = el('div', 'grand-actions');
    if (!l.built) {
      const b = el('button', 'wide', `Construire · ${money(l.cost)}`);
      b.disabled = tier < l.tier;
      b.title = `${l.w} × ${l.h} cases`;
      b.addEventListener('click', () => {
        this.host.place(l.kind);
        this.host.toast(`${l.name} : cliquez sur la carte (${l.w} × ${l.h} cases)`);
      });
      actions.append(b);
    } else if (l.at) {
      const at = l.at;
      const b = el('button', 'wide', 'Voir sur la carte');
      b.addEventListener('click', () => this.host.focus(at));
      actions.append(b);
      if (l.kind === 0) {
        const up = el('button', 'wide', 'Agrandir (F5)');
        up.addEventListener('click', () => this.show('mairie'));
        actions.append(up);
      }
    }
    card.append(actions);
    return card;
  }
}
