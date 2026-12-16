import {
  CIVIC,
  type CivicStructure,
  LANDFILL_FULL,
  civicProblem,
  civicStats,
  isCivic,
} from '../shared/civic';
import type { Tile } from '../shared/roads';
import { STRUCTURES, Structure, structureOrigin, structureType } from '../shared/utilities';
import { MAP_SIZE, tileIndex } from '../shared/world';

/** Grilles lues par la fiche (copies tenues à jour par l'affichage). */
export interface CivicPanelData {
  structures: Uint8Array;
  modules: Uint8Array;
  roads: Uint8Array;
  services(): Uint8Array;
  funds(): number;
  /** Remplissage des décharges (0 à 255 sur la tuile d'origine). */
  stock?: Uint8Array;
}

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

const money = (n: number) => `${n.toLocaleString('fr-FR')} §`;

/**
 * Fiche d'un bâtiment de service : état (courant, route), rayon, force, entretien,
 * et les modules à installer.
 */
export class CivicPanel {
  private readonly el = byId('civic-panel');
  private readonly name = byId('civic-name');
  private readonly status = byId('civic-status');
  private readonly stats = byId('civic-stats');
  private readonly list = byId('civic-modules');
  /** Coin haut du bâtiment affiché. */
  private at: Tile | undefined;

  constructor(
    private readonly data: CivicPanelData,
    private readonly addModule: (at: Tile, module: number) => Promise<boolean>,
  ) {
    byId('civic-close').addEventListener('click', () => this.show(undefined));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.show(undefined);
    });
  }

  /** Affiche la fiche du bâtiment qui occupe la tuile, ou la ferme. */
  show(tile: Tile | undefined): void {
    const v = tile ? (this.data.structures[tileIndex(tile.x, tile.y)] ?? 0) : 0;
    if (!tile || !isCivic(structureType(v))) {
      this.at = undefined;
      this.el.hidden = true;
      return;
    }
    this.at = structureOrigin(v, tile.x, tile.y);
    this.el.hidden = false;
    this.refresh();
  }

  /** Redessine la fiche (après une action, un changement de courant ou d'argent). */
  refresh(): void {
    const at = this.at;
    if (!at || this.el.hidden) return;
    const type = structureType(this.data.structures[tileIndex(at.x, at.y)] ?? 0);
    if (!isCivic(type)) {
      this.show(undefined); // démoli entre-temps
      return;
    }
    const t = type as CivicStructure;
    const spec = CIVIC[t];
    const bits = this.data.modules[tileIndex(at.x, at.y)] ?? 0;
    const s = civicStats(t, bits);
    const problem = civicProblem(
      t,
      at,
      this.data.services(),
      this.data.roads,
      MAP_SIZE,
      this.data.stock,
      this.data.modules,
    );
    this.name.textContent = STRUCTURES[t].name;
    this.status.textContent = problem ? `À l’arrêt : ${problem.toLowerCase()}` : 'En service';
    this.status.classList.toggle('off', Boolean(problem));
    this.stats.replaceChildren(
      ...[
        ['Service', spec.label],
        ['Rayon', `${s.radius} cases`],
        ['Force', `${s.strength} / 100`],
        ['Entretien', `${money(s.upkeep)} par mois`],
        ...(t === Structure.Landfill
          ? [
              [
                'Remplissage',
                `${Math.round(((this.data.stock?.[tileIndex(at.x, at.y)] ?? 0) / LANDFILL_FULL) * 100)} %`,
              ],
            ]
          : []),
      ].map(([k, v]) => {
        const tr = document.createElement('tr');
        for (const text of [k, v]) {
          const td = document.createElement('td');
          td.textContent = text ?? '';
          tr.append(td);
        }
        return tr;
      }),
    );
    const funds = this.data.funds();
    this.list.replaceChildren(
      ...spec.modules.map((m, k) => {
        const installed = (bits & (1 << k)) !== 0;
        const row = document.createElement('div');
        row.className = installed ? 'module installed' : 'module';
        const name = document.createElement('span');
        name.textContent = m.name;
        const help = document.createElement('small');
        const effect = [
          m.radius ? `+${m.radius} rayon` : '',
          m.strength ? `+${m.strength} force` : '',
        ]
          .filter(Boolean)
          .join(', ');
        help.textContent = `${m.help}. ${effect}, ${money(m.upkeep)}/mois`;
        const button = document.createElement('button');
        button.textContent = installed ? 'Installé' : money(m.cost);
        button.disabled = installed || m.cost > funds;
        button.addEventListener('click', () => {
          button.disabled = true;
          void this.addModule(at, k).then(() => this.refresh());
        });
        row.append(name, button, help);
        return row;
      }),
    );
  }
}
