import type { Remote } from 'comlink';
import type { BudgetInfo, SimApi, SimSnapshot } from '../shared/api';
import { type BudgetLine, MAX_TAX_RATE, MIN_TAX_RATE, TAXED_ZONES } from '../shared/budget';
import {
  SPEED_TICKS_PER_SECOND,
  type Speed,
  formatDate,
  formatMonth,
  isMonthStart,
} from '../shared/calendar';
import { ZONE_NAMES } from '../shared/zones';
import { type SaveSlot, writeSave } from './saves';

/** Sauvegarde automatique toutes les 2 minutes réelles. */
const AUTOSAVE_MS = 120_000;

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

function money(n: number, sign = false): string {
  const s = `${Math.abs(n).toLocaleString('fr-FR')} §`;
  if (n < 0) return `−${s}`;
  return sign && n > 0 ? `+${s}` : s;
}

interface ClockUi {
  toast(message: string): void;
  setFunds(funds: number): void;
  /** Après chaque sauvegarde réussie (ville de région : mise à jour de la région). */
  onSaved?(): Promise<void>;
}

/**
 * Barre du temps en bas à droite : date, vitesse (pause, ×1, ×2, ×3),
 * panneau des finances et sauvegarde.
 */
export class GameClock {
  private speed: Speed = 1;
  /** Dernière vitesse non nulle, pour reprendre après une pause. */
  private resumeSpeed: Speed = 1;
  private funds: number | null = null;
  private budgetTimer: ReturnType<typeof setInterval> | undefined;
  private readonly dateEl = byId('date');
  private readonly netEl = byId('month-net');
  private readonly budgetEl = byId('budget');
  private readonly speedButtons = document.querySelectorAll<HTMLButtonElement>('#speed button');

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly ui: ClockUi,
  ) {
    this.speedButtons.forEach((b) =>
      b.addEventListener('click', () => this.setSpeed(Number(b.dataset.speed) as Speed)),
    );
    byId('budget-toggle').addEventListener('click', () => this.toggleBudget());
    byId('budget-close').addEventListener('click', () => this.toggleBudget(false));
    byId('save').addEventListener('click', () => void this.save('manuelle'));
    this.buildTaxSliders();

    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void this.save('manuelle');
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === ' ') {
        e.preventDefault();
        this.setSpeed(this.speed === 0 ? this.resumeSpeed : 0);
      } else if (e.key.toLowerCase() === 'f') this.toggleBudget();
    });
    setInterval(() => {
      if (this.speed !== 0) void this.save('auto');
    }, AUTOSAVE_MS);
    this.renderSpeed();
  }

  /** À appeler à chaque tick reçu de la simulation. */
  onTick(s: SimSnapshot): void {
    this.dateEl.textContent = formatDate(s.tick);
    if (s.funds !== this.funds) {
      this.funds = s.funds;
      this.ui.setFunds(s.funds);
    }
    if (s.lastMonthNet !== null) {
      this.netEl.textContent = `${money(s.lastMonthNet, true)}/mois`;
      this.netEl.className = s.lastMonthNet < 0 ? 'negative' : 'positive';
    }
    if (s.tick > 0 && isMonthStart(s.tick) && s.lastMonthNet !== null) {
      this.ui.toast(`Bilan de ${formatMonth(s.tick - 1)} : ${money(s.lastMonthNet, true)}`);
      if (!this.budgetEl.hidden) void this.refreshBudget();
    }
  }

  /** Vitesse choisie (0 = pause). */
  get currentSpeed(): Speed {
    return this.speed;
  }

  /** Le temps s'écoule-t-il (pas en pause) ? */
  get running(): boolean {
    return this.speed !== 0;
  }

  /** Jours simulés par seconde à la vitesse choisie (0 en pause). */
  get daysPerSecond(): number {
    return SPEED_TICKS_PER_SECOND[this.speed];
  }

  setSpeed(speed: Speed): void {
    this.speed = speed;
    if (speed !== 0) this.resumeSpeed = speed;
    void this.sim.setSpeed(speed);
    this.renderSpeed();
  }

  private renderSpeed(): void {
    this.speedButtons.forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.speed) === this.speed),
    );
    document.body.classList.toggle('paused', this.speed === 0);
  }

  private toggleBudget(open = this.budgetEl.hidden): void {
    this.budgetEl.hidden = !open;
    clearInterval(this.budgetTimer);
    if (!open) return;
    void this.refreshBudget();
    // La prévision bouge quand on zone ou qu'on trace des routes.
    this.budgetTimer = setInterval(() => void this.refreshBudget(), 1000);
  }

  private buildTaxSliders(): void {
    const box = byId('taxes');
    for (const zone of TAXED_ZONES) {
      const row = document.createElement('label');
      row.className = `tax zone-${'xrci'[zone]}`;
      const name = document.createElement('span');
      name.textContent = ZONE_NAMES[zone];
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(MIN_TAX_RATE);
      input.max = String(MAX_TAX_RATE);
      input.step = '1';
      input.dataset.zone = String(zone);
      const value = document.createElement('output');
      input.addEventListener('input', () => {
        value.textContent = `${input.value} %`;
        void this.sim.setTaxRate(zone, Number(input.value)).then((b) => this.renderBudget(b));
      });
      row.append(name, input, value);
      box.append(row);
    }
  }

  private async refreshBudget(): Promise<void> {
    this.renderBudget(await this.sim.getBudget());
  }

  private renderBudget(b: BudgetInfo): void {
    for (const input of byId('taxes').querySelectorAll('input')) {
      const rate = b.taxRates[Number(input.dataset.zone) as keyof typeof b.taxRates];
      if (document.activeElement !== input) input.value = String(rate);
      const out = input.nextElementSibling;
      if (out) out.textContent = `${rate} %`;
    }
    const lines = (list: BudgetLine[], sign: string): string =>
      list.length === 0
        ? '<tr class="empty"><td colspan="2">Rien pour l’instant</td></tr>'
        : list
            .map((l) => `<tr><td>${l.label}</td><td>${sign}${money(l.amount)}</td></tr>`)
            .join('');
    const f = b.forecast;
    byId('budget-income').innerHTML = lines(f.income, '+');
    byId('budget-expenses').innerHTML = lines(f.expenses, '−');
    const net = byId('budget-net');
    net.textContent = money(f.net, true);
    net.className = f.net < 0 ? 'negative' : 'positive';
    byId('budget-last').textContent = b.last ? money(b.last.net, true) : '–';
  }

  /** Enregistre la partie dans un emplacement. Renvoie faux (et prévient) en cas d'échec. */
  async save(slot: SaveSlot): Promise<boolean> {
    try {
      await writeSave(slot, await this.sim.exportSave());
      await this.ui.onSaved?.();
      if (slot !== 'auto') this.ui.toast('Partie enregistrée');
      return true;
    } catch (err) {
      console.error(err);
      this.ui.toast(
        `Impossible d’enregistrer la partie : ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
