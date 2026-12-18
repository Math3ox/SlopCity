import { formatDate } from '../shared/calendar';
import { skipMenuOnReload } from './MainMenu';
import { decodeSave } from '../shared/save';
import {
  type SaveSlot,
  type SlotInfo,
  deleteSave,
  exportSave,
  listSaves,
  readSaveText,
  requestImportOnReload,
  saveFolder,
} from './saves';

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el as T;
}

interface PanelHost {
  toast(message: string): void;
  /** Enregistre la partie en cours dans un emplacement. */
  save(slot: SaveSlot): Promise<boolean>;
}

const realDate = (ms: number) =>
  new Date(ms).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Panneau « Sauvegardes » : charger, enregistrer, exporter, importer, supprimer. */
export class SavePanel {
  private readonly el = byId('saves');
  private readonly list = byId('saves-list');
  private readonly file = byId<HTMLInputElement>('saves-file');

  constructor(private readonly host: PanelHost) {
    byId('saves-open').addEventListener('click', () => void this.toggle(true));
    byId('saves-close').addEventListener('click', () => void this.toggle(false));
    byId('saves-import').addEventListener('click', () => this.file.click());
    byId('saves-new').addEventListener('click', () => void this.newGame());
    this.file.addEventListener('change', () => void this.importFile());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') void this.toggle(false);
    });
    void saveFolder().then((dir) => {
      byId('saves-where').textContent = dir
        ? `Fichiers rangés dans ${dir} : ils restent après une mise à jour ou une désinstallation.`
        : 'Dans le navigateur, les parties restent dans ce navigateur : exportez-les pour les garder ailleurs.';
    });
  }

  async toggle(open = this.el.hidden): Promise<void> {
    this.el.hidden = !open;
    if (!open) return;
    byId('menu').hidden = true;
    await this.render();
  }

  private async render(): Promise<void> {
    const rows = await listSaves();
    this.list.replaceChildren(...rows.map((r) => this.row(r)));
  }

  private row({ slot, data, broken }: SlotInfo): HTMLTableRowElement {
    const tr = document.createElement('tr');
    if (!data) tr.className = 'empty';
    const name = document.createElement('td');
    name.textContent = slot.label;
    const info = document.createElement('td');
    info.className = 'info';
    if (data) {
      const pop = data.summary ? ` · ${data.summary.population.toLocaleString('fr-FR')} hab.` : '';
      info.textContent = `${formatDate(data.day)}${pop}`;
      const when = document.createElement('small');
      when.textContent = `enregistrée le ${realDate(data.savedAt)}`;
      info.append(when);
    } else info.textContent = broken ? 'Illisible' : 'Vide';
    const actions = document.createElement('td');
    actions.className = 'actions';
    const button = (label: string, title: string, run: () => Promise<void>) => {
      const b = document.createElement('button');
      b.className = 'flat';
      b.textContent = label;
      b.title = title;
      b.addEventListener('click', () => void run());
      actions.append(b);
    };
    if (data) button('Charger', 'Reprendre cette partie', () => this.load(slot.id));
    if (!slot.auto) {
      button('Enregistrer', 'Enregistrer la partie en cours ici', async () => {
        if (data && !confirmReplace(slot.label)) return;
        if (await this.host.save(slot.id)) await this.render();
      });
    }
    if (data || broken) {
      button('Exporter', 'Copier cette partie dans un fichier .slopcity', () =>
        this.export(slot.id),
      );
      button('×', 'Supprimer', async () => {
        if (!window.confirm(`Supprimer « ${slot.label} » ?`)) return;
        await deleteSave(slot.id);
        await this.render();
      });
    }
    tr.append(name, info, actions);
    return tr;
  }

  private async load(slot: SaveSlot): Promise<void> {
    // On lit la partie avant tout : enregistrer la partie en cours peut déplacer les autosauvegardes.
    const text = await readSaveText(slot);
    if (!text) return;
    // La partie en cours part dans l'autosauvegarde : rien n'est perdu.
    await this.host.save('auto');
    requestImportOnReload(text);
    location.reload();
  }

  private async newGame(): Promise<void> {
    if (
      !window.confirm(
        'Commencer une nouvelle ville dans une nouvelle région ? La partie en cours est gardée dans « Automatique ».',
      )
    ) {
      return;
    }
    await this.host.save('auto');
    skipMenuOnReload();
    location.reload();
  }

  private async export(slot: SaveSlot): Promise<void> {
    try {
      const text = await readSaveText(slot);
      if (!text) return;
      const path = await exportSave(text, await decodeSave(text));
      this.host.toast(path ? `Partie exportée : ${path}` : 'Partie exportée');
    } catch (err) {
      console.error(err);
      this.host.toast(`Export impossible : ${message(err)}`);
    }
  }

  private async importFile(): Promise<void> {
    const f = this.file.files?.[0];
    this.file.value = '';
    if (!f) return;
    try {
      const text = await f.text();
      await decodeSave(text); // vérifie le fichier avant de quitter la partie en cours
      await this.host.save('auto');
      requestImportOnReload(text);
      location.reload();
    } catch (err) {
      console.error(err);
      this.host.toast(`Fichier refusé : ${message(err)}`);
    }
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function confirmReplace(label: string): boolean {
  return window.confirm(`Remplacer la partie enregistrée dans « ${label} » ?`);
}
