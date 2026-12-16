import type { Remote } from 'comlink';
import type { ActionResult, SimApi } from '../shared/api';
import type { Tile } from '../shared/roads';
import {
  TRANSIT_MODES,
  type TransitLine,
  type TransitMode,
  type TransitState,
  cssHex,
  lineColor,
} from '../shared/transit';
import type { TransitRenderer } from '../render/TransitRenderer';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} §`;
const count = (n: number) => Math.round(n).toLocaleString('fr-FR');

export interface TransitHost {
  toast(message: string): void;
  /** Case sous le curseur, ou undefined. */
  hovered(): Tile | undefined;
  /** Passe l'outil courant en mode « tracé de ligne » (les clics ne construisent plus rien). */
  beginDrawing(): void;
  /** Fin du tracé : on revient à l'outil de sélection. */
  endDrawing(): void;
  /** Résultat d'une création de ligne (argent, valeur du terrain). */
  applied(result: ActionResult): void;
  onOpen?(open: boolean): void;
}

/**
 * Panneau des transports en commun : nouvelle ligne de bus, de tram ou de métro (on clique les
 * arrêts sur les rues), liste des lignes avec leur fréquentation et leur coût.
 */
export class TransitPanel {
  private readonly el = byId('transit-panel');
  private readonly list = byId('transit-list');
  private readonly hint = byId('transit-hint');
  private readonly totals = byId('transit-totals');
  private state: TransitState = { lines: [], riders: 0, fares: 0, upkeep: 0, version: 0 };
  /** Ligne en cours de tracé. */
  private drawing: { mode: TransitMode; stops: Tile[]; cost: number; ok: boolean } | undefined;
  private busy = false;
  private quoteSeq = 0;

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly layer: TransitRenderer,
    canvas: HTMLCanvasElement,
    private readonly host: TransitHost,
  ) {
    byId('transit-close').addEventListener('click', () => void this.toggle(false));
    byId('transit-toggle').addEventListener('click', () => void this.toggle());
    const modes = byId('transit-modes');
    TRANSIT_MODES.forEach((m, k) => {
      const b = document.createElement('button');
      b.className = 'wide';
      b.dataset.mode = String(k);
      const ico = document.createElement('i');
      ico.className = 'ico tr';
      ico.style.setProperty('--i', String(m.icon));
      const label = document.createElement('span');
      label.textContent = `${m.name} · ${money(m.stopCost)} l’arrêt`;
      b.title = m.help + (m.tileCost ? ` ${money(m.tileCost)} la case.` : '');
      b.append(ico, label);
      b.addEventListener('click', () => this.startLine(k as TransitMode));
      modes.append(b);
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.drawing) return;
      this.click();
    });
    canvas.addEventListener('dblclick', () => {
      if (this.drawing) void this.finish();
    });
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.drawing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          void this.finish();
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          this.drawing.stops.pop();
          void this.requote();
        } else if (e.key === 'Escape') {
          // Avant les autres raccourcis : Échap annule seulement la ligne en cours.
          e.stopImmediatePropagation();
          this.cancel();
        }
      },
      { capture: true },
    );
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  get isDrawing(): boolean {
    return this.drawing !== undefined;
  }

  async toggle(open = !this.isOpen): Promise<void> {
    this.el.hidden = !open;
    byId('transit-toggle').classList.toggle('active', open);
    if (!open) this.cancel();
    this.layer.setVisible(open);
    this.host.onOpen?.(open);
    if (open) await this.refresh();
  }

  /** Relit les lignes (après un calcul du trafic, un changement de route…). */
  async refresh(): Promise<void> {
    this.state = await this.sim.getTransit();
    this.layer.setLines(this.state.lines);
    if (this.isOpen) this.render();
  }

  private startLine(mode: TransitMode): void {
    this.drawing = { mode, stops: [], cost: 0, ok: false };
    this.host.beginDrawing();
    this.updateHint();
    this.layer.setDraft({ mode, stops: [], path: [], ok: true });
    this.render();
  }

  /** Le joueur a pris un autre outil : la ligne en cours est abandonnée. */
  stopDrawing(): void {
    this.cancel();
  }

  private cancel(): void {
    if (!this.drawing) return;
    this.drawing = undefined;
    this.layer.setDraft(undefined);
    this.host.endDrawing();
    this.updateHint();
    if (this.isOpen) this.render();
  }

  private click(): void {
    const d = this.drawing;
    const t = this.host.hovered();
    if (!d || !t) return;
    const last = d.stops[d.stops.length - 1];
    if (last && last.x === t.x && last.y === t.y) return;
    d.stops.push(t);
    void this.requote();
  }

  private async requote(): Promise<void> {
    const d = this.drawing;
    if (!d) return;
    const seq = ++this.quoteSeq;
    if (d.stops.length < 2) {
      d.cost = d.stops.length * (TRANSIT_MODES[d.mode]?.stopCost ?? 0);
      d.ok = false;
      this.layer.setDraft({ mode: d.mode, stops: d.stops, path: [], ok: true });
      this.updateHint();
      return;
    }
    const q = await this.sim.quoteLine(d.mode, d.stops);
    if (seq !== this.quoteSeq || this.drawing !== d) return;
    d.cost = q.cost;
    d.ok = q.ok;
    this.layer.setDraft({ mode: d.mode, stops: d.stops, path: q.path, ok: q.ok });
    this.updateHint(q.reason);
  }

  private async finish(): Promise<void> {
    const d = this.drawing;
    if (!d || this.busy) return;
    if (d.stops.length < 2) {
      this.host.toast('Il faut au moins deux arrêts');
      return;
    }
    this.busy = true;
    try {
      const r = await this.sim.createLine(d.mode, d.stops);
      if (!r.ok) {
        this.host.toast(r.reason ?? 'Ligne impossible');
        return;
      }
      this.host.applied(r);
      this.host.toast(
        `${TRANSIT_MODES[d.mode]?.name ?? 'Ligne'} : ligne ouverte (${money(r.cost)})`,
      );
      this.drawing = undefined;
      this.layer.setDraft(undefined);
      this.host.endDrawing();
      this.updateHint();
      await this.refresh();
    } finally {
      this.busy = false;
    }
  }

  private updateHint(reason?: string): void {
    const d = this.drawing;
    if (!d) {
      this.hint.textContent =
        'Choisissez un mode, puis cliquez les arrêts un à un sur des rues ou des avenues.';
      this.hint.classList.remove('bad');
      return;
    }
    const m = TRANSIT_MODES[d.mode];
    const n = d.stops.length;
    const parts = [
      `${m?.name ?? ''} : ${n} arrêt${n > 1 ? 's' : ''}`,
      n ? money(d.cost) : '',
      'Entrée ou double-clic pour ouvrir la ligne, Retour arrière pour enlever un arrêt, Échap pour abandonner.',
    ].filter(Boolean);
    this.hint.textContent = reason ? `${reason}. ${parts.join(' · ')}` : parts.join(' · ');
    this.hint.classList.toggle('bad', Boolean(reason));
  }

  private render(): void {
    for (const b of byId('transit-modes').querySelectorAll<HTMLButtonElement>('button')) {
      b.classList.toggle('active', this.drawing?.mode === Number(b.dataset.mode));
    }
    this.updateHint();
    const s = this.state;
    this.totals.textContent = s.lines.length
      ? `${count(s.riders)} voyageurs par jour · tickets ${money(s.fares)} · entretien ${money(s.upkeep)} par mois`
      : 'Aucune ligne pour l’instant.';
    this.list.replaceChildren(...s.lines.map((l) => this.row(l)));
  }

  private row(l: TransitLine): HTMLElement {
    const row = document.createElement('div');
    row.className = 'transit-line';
    row.addEventListener('pointerenter', () => this.layer.highlight(l.id));
    row.addEventListener('pointerleave', () => this.layer.highlight(0));
    const chip = document.createElement('i');
    chip.className = 'ico tr chip';
    chip.style.setProperty('--i', String(TRANSIT_MODES[l.mode]?.icon ?? 1));
    chip.style.backgroundColor = cssHex(lineColor(l.id));
    const name = document.createElement('input');
    name.value = l.name;
    name.maxLength = 32;
    name.title = 'Renommer la ligne';
    name.addEventListener('change', () => {
      void this.sim.renameLine(l.id, name.value).then((st) => {
        this.state = st;
        this.render();
      });
    });
    const del = document.createElement('button');
    del.className = 'flat';
    del.textContent = '×';
    del.title = 'Supprimer la ligne (rien n’est remboursé)';
    del.addEventListener('click', () => {
      void this.sim.deleteLine(l.id).then((st) => {
        this.state = st;
        this.layer.setLines(st.lines);
        this.render();
        this.host.toast(`${l.name} supprimée`);
      });
    });
    const head = document.createElement('div');
    head.className = 'transit-head';
    head.append(chip, name, del);
    const info = document.createElement('p');
    if (l.broken) {
      info.className = 'bad';
      info.textContent =
        'Interrompue : une route entre deux arrêts a disparu. Reconstruisez-la ou retracez la ligne.';
    } else {
      const full = l.demand > l.capacity;
      info.textContent = `${l.stops.length} arrêts · ${l.minutes.toLocaleString('fr-FR')} min de bout en bout · ${count(l.riders)} / ${count(l.capacity)} voyageurs par jour${full ? ' (complet)' : ''} · ${money(l.monthlyCost)} par mois`;
      if (full) info.className = 'warn';
    }
    const bar = document.createElement('div');
    bar.className = 'grand-bar';
    const fill = document.createElement('i');
    fill.style.width = `${Math.min(100, Math.round((l.riders / l.capacity) * 100))}%`;
    bar.append(fill);
    row.append(head, info, bar);
    return row;
  }
}
