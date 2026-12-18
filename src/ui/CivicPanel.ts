import {
  CIVIC,
  type CivicStructure,
  LANDFILL_FULL,
  civicProblem,
  civicStats,
  isCivic,
} from '../shared/civic';
import type { Tile } from '../shared/roads';
import {
  DRINKING_PLANT,
  ELECTROSTATIC,
  STRUCTURES,
  Service,
  Structure,
  structureOrigin,
  structureType,
  utilityModules,
} from '../shared/utilities';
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
  /** Terrain et pollution de l'eau, pour l'eau que puise une pompe. */
  terrain?: Uint8Array;
  waterPollution?(): Uint8Array | undefined;
}

/** Bâtiment qui a une fiche : service public, pompe ou centrale au charbon. */
function hasPanel(type: number): boolean {
  return isCivic(type) || utilityModules(type).length > 0;
}

/** Pollution de l'eau que puise la pompe dont le coin haut est `at` (la pire au contact). */
export function pumpIntake(
  at: Tile,
  terrain: Uint8Array,
  water: Uint8Array,
  size = MAP_SIZE,
): number {
  let worst = 0;
  for (let y = at.y - 1; y <= at.y + 2; y++) {
    for (let x = at.x - 1; x <= at.x + 2; x++) {
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const i = tileIndex(x, y, size);
      if (terrain[i] === 1) worst = Math.max(worst, water[i] ?? 0);
    }
  }
  return worst;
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
    if (!tile || !hasPanel(structureType(v))) {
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
    if (!hasPanel(type)) {
      this.show(undefined); // démoli entre-temps
      return;
    }
    if (!isCivic(type)) {
      this.refreshUtility(at, type as Structure);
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
    this.setRows([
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
    ]);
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

  private setRows(rows: readonly (readonly string[])[]): void {
    this.stats.replaceChildren(
      ...rows.map(([k, v]) => {
        const tr = document.createElement('tr');
        for (const text of [k, v]) {
          const td = document.createElement('td');
          td.textContent = text ?? '';
          tr.append(td);
        }
        return tr;
      }),
    );
  }

  /** Fiche d'une pompe ou d'une centrale au charbon : production, pollution et modules. */
  private refreshUtility(at: Tile, t: Structure): void {
    if (t === 0) return;
    const spec = STRUCTURES[t];
    const bits = this.data.modules[tileIndex(at.x, at.y)] ?? 0;
    const list = utilityModules(t);
    const extra = list.reduce((sum, m, k) => sum + (bits & (1 << k) ? m.upkeep : 0), 0);
    const bit = spec.service === Service.Water ? Service.Water : Service.Power;
    const on = ((this.data.services()[tileIndex(at.x, at.y)] ?? 0) & bit) !== 0;
    this.name.textContent = spec.name;
    this.status.textContent = on ? 'En service' : 'À l’arrêt : pas relié au réseau';
    this.status.classList.toggle('off', !on);
    const rows: string[][] = [
      [
        'Production',
        `${spec.capacity.toLocaleString('fr-FR')} cases ${spec.service === Service.Water ? 'en eau' : 'en courant'}`,
      ],
      ['Entretien', `${money(spec.upkeep + extra)} par mois`],
    ];
    if (t === Structure.WaterPump) {
      const water = this.data.waterPollution?.();
      const intake = water && this.data.terrain ? pumpIntake(at, this.data.terrain, water) : 0;
      const filtered = (bits & DRINKING_PLANT) !== 0;
      rows.push(['Eau puisée', `pollution ${intake} / 100`]);
      rows.push([
        'Eau du robinet',
        filtered
          ? `pollution ${Math.round(intake * 0.15)} / 100 (filtrée)`
          : `pollution ${intake} / 100`,
      ]);
    } else if (t === Structure.CoalPlant) {
      rows.push(['Fumées', bits & ELECTROSTATIC ? 'filtrées (−60 %)' : 'sans filtre']);
    }
    this.setRows(rows);
    const funds = this.data.funds();
    this.list.replaceChildren(
      ...list.map((m, k) => {
        const installed = (bits & (1 << k)) !== 0;
        const row = document.createElement('div');
        row.className = installed ? 'module installed' : 'module';
        const name = document.createElement('span');
        name.textContent = m.name;
        const help = document.createElement('small');
        help.textContent = `${m.help}. ${money(m.upkeep)}/mois`;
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
