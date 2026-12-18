/**
 * Colonne d'outils et barre du haut : volets Zones / Services, état enfoncé des catégories,
 * menu principal et bulle d'aide en bas de l'écran.
 */

/** Outils rangés dans chaque volet de la colonne. */
export const TOOL_GROUPS: Record<string, readonly string[]> = {
  roads: ['road', 'avenue', 'highway', 'regional', 'ramp', 'bridge'],
  zones: ['zoneR', 'zoneC', 'zoneI', 'riverPort', 'railFreight'],
  services: ['powerLine', 'coalPlant', 'windTurbine', 'dam', 'waterPipe', 'waterPump'],
  civic: ['policeStation', 'fireStation', 'clinic', 'school'],
  life: ['landfill', 'square', 'garden', 'boules'],
  districts: ['district', 'undistrict'],
};

/** Catégorie de la colonne qui contient l'outil, s'il est rangé dans un volet. */
export function groupOf(tool: string): string | undefined {
  return Object.keys(TOOL_GROUPS).find((g) => TOOL_GROUPS[g]?.includes(tool));
}

export class Toolbar {
  private readonly groupButtons = document.querySelectorAll<HTMLButtonElement>('[data-group]');
  private readonly flyouts = document.querySelectorAll<HTMLElement>('[data-flyout]');
  private readonly menu: HTMLElement;
  private readonly help: HTMLElement;
  private readonly tile: HTMLElement;

  constructor() {
    const byId = (id: string) => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`Élément #${id} introuvable`);
      return el;
    };
    this.menu = byId('menu');
    this.help = byId('status-help');
    this.tile = byId('status-tile');

    this.groupButtons.forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const group = b.dataset.group ?? '';
        const flyout = this.flyoutOf(group);
        this.open(flyout?.hidden ? group : null);
      }),
    );
    // La colonne change de forme selon la hauteur de la fenêtre : le volet ouvert la suit.
    window.addEventListener('resize', () => {
      const open = [...this.groupButtons].find((b) => b.classList.contains('open'));
      if (open) this.open(open.dataset.group ?? null);
    });
    this.flyouts.forEach((f) => {
      f.querySelectorAll('button').forEach((item) =>
        item.addEventListener('click', () => this.open(null)),
      );
    });
    byId('menu-toggle').addEventListener('click', (e) => {
      e.stopPropagation();
      this.menu.hidden = !this.menu.hidden;
      this.open(null);
    });
    this.menu.addEventListener('click', (e) => e.stopPropagation());
    window.addEventListener('pointerdown', (e) => {
      const t = e.target as Element | null;
      if (t?.closest('#tools, #menu, #menu-toggle')) return;
      this.open(null);
      this.menu.hidden = true;
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.open(null);
        this.menu.hidden = true;
      }
    });
    // Bulle d'aide : le texte de l'élément survolé, sinon la case sous la souris.
    document.querySelectorAll<HTMLElement>('[data-help]').forEach((el) => {
      el.addEventListener('pointerenter', () => this.showHelp(el.dataset.help ?? ''));
      el.addEventListener('pointerleave', () => this.showHelp(''));
    });
  }

  /** Enfonce la catégorie de l'outil actif. */
  setActiveTool(tool: string): void {
    const group = groupOf(tool);
    this.groupButtons.forEach((b) => b.classList.toggle('active', b.dataset.group === group));
  }

  private flyoutOf(group: string): HTMLElement | undefined {
    return [...this.flyouts].find((f) => f.dataset.flyout === group);
  }

  /** Ouvre le volet de la catégorie (ou ferme tout avec null). */
  private open(group: string | null): void {
    this.flyouts.forEach((f) => {
      f.hidden = f.dataset.flyout !== group;
      // Un volet s'aligne sur le bouton de sa catégorie (qui bouge si la colonne passe sur deux).
      const b = [...this.groupButtons].find((x) => x.dataset.group === f.dataset.flyout);
      if (!f.hidden && b) f.style.top = `${b.offsetTop - 2}px`;
    });
    this.groupButtons.forEach((b) => b.classList.toggle('open', b.dataset.group === group));
    if (group) this.menu.hidden = true;
  }

  private showHelp(text: string): void {
    this.help.textContent = text;
    this.help.hidden = !text;
    this.tile.hidden = Boolean(text);
  }
}
