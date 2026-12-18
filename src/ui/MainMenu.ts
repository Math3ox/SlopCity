import { formatDate } from '../shared/calendar';
import { decodeSave } from '../shared/save';
import type { DayNightMode } from '../render/Atmosphere';
import fondUrl from '../assets/menu-ville.webp';
import {
  type SlotInfo,
  hasPendingStart,
  isDesktopApp,
  listSaves,
  requestImportOnReload,
  requestLoadOnReload,
} from './saves';
import { UI_SIZE_KEY, type UiSize, readUiSize } from './hudFont';

/** Clés partagées avec le reste du jeu (WeatherUi lit le mode jour/nuit au démarrage). */
const DAYNIGHT_KEY = 'slopcity:jour-nuit';
const MOTION_KEY = 'slopcity:fond-anime';
/** Posée avant un rechargement qui doit repartir directement en jeu (nouvelle partie depuis le jeu). */
const SKIP_KEY = 'slopcity:sans-menu';

/** Petites phrases jaunes qui changent à chaque ouverture du menu. */
const SPLASHES = [
  'Maintenant en Rust !',
  '108 bâtiments à la française !',
  'Attention aux crues !',
  'La Gazette en parle !',
  'Pétanque incluse !',
  'Sans bouchons (presque) !',
  'Pixels garantis à la main !',
  'Pensez au ramassage des ordures !',
  'Le maire vous salue !',
  'Le métro arrive à l’heure !',
  'Une région entière à bâtir !',
  'Vive les boulangeries !',
];

const DAYNIGHT_LABELS: Record<DayNightMode, string> = {
  cycle: 'Jour et nuit : cycle',
  day: 'Jour et nuit : toujours le jour',
  night: 'Jour et nuit : toujours la nuit',
};
const DAYNIGHT_MODES: DayNightMode[] = ['cycle', 'day', 'night'];

/** Repartir en jeu au prochain rechargement, sans passer par le menu. */
export function skipMenuOnReload(): void {
  sessionStorage.setItem(SKIP_KEY, '1');
}

/** Le menu s'affiche au lancement, sauf quand la page est rechargée par le jeu lui-même. */
export function mainMenuNeeded(): boolean {
  const skip = sessionStorage.getItem(SKIP_KEY) !== null;
  sessionStorage.removeItem(SKIP_KEY);
  const params = new URLSearchParams(location.search);
  return !skip && !hasPendingStart() && !params.has('graine') && !params.has('sans-menu');
}

const realDate = (ms: number) =>
  new Date(ms).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

/**
 * Menu principal : une ville floutée qui glisse lentement derrière le titre, et les boutons
 * Jouer, Charger, Paramètres (et Quitter dans l'exe). Il ne lance rien lui-même : il pose
 * ce qu'il faut charger (comme le panneau Sauvegardes) puis laisse `boot()` démarrer.
 */
export class MainMenu {
  private readonly root = el('div');
  private readonly screen = el('div', 'mm-screen');
  private resolve: (() => void) | null = null;
  private onKey: ((e: KeyboardEvent) => void) | null = null;

  constructor() {
    this.root.id = 'main-menu';
    const bg = el('div', 'mm-bg');
    bg.append(this.buildBackground());
    const shade = el('div', 'mm-shade');
    this.root.append(bg, shade, this.screen);
    this.applyMotion();
  }

  /** Affiche le menu et attend que le joueur lance une partie. */
  run(): Promise<void> {
    document.body.append(this.root);
    this.showHome();
    this.onKey = (e) => {
      if (e.key === 'Escape' && !this.screen.querySelector('.mm-home')) {
        e.preventDefault();
        this.showHome();
      }
    };
    window.addEventListener('keydown', this.onKey);
    return new Promise((resolve) => (this.resolve = resolve));
  }

  /** Une fois la ville prête : le menu s'efface en fondu puis disparaît. */
  close(): void {
    if (!this.root.isConnected) return;
    if (this.onKey) window.removeEventListener('keydown', this.onKey);
    this.root.classList.add('mm-leaving');
    setTimeout(() => this.root.remove(), 450);
  }

  /** Le joueur a choisi : on affiche « chargement » pendant que la ville se prépare. */
  private start(message: string): void {
    this.screen.replaceChildren(this.logo(), el('p', 'mm-loading', message));
    this.resolve?.();
    this.resolve = null;
  }

  // ------------------------------------------------------------------ fond

  /**
   * Fond : une grande vue de ville réduite de moitié (1 600 px, déjà réduite de moitié à la capture) dans un petit canvas, puis réaffichée
   * en grand avec lissage. Le flou ne coûte qu'une fois au démarrage ; ensuite la carte
   * graphique ne fait que déplacer une image, ce qui reste léger sur un Intel HD 520.
   */
  private buildBackground(): HTMLCanvasElement {
    const canvas = el('canvas', 'mm-city');
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const w = Math.round(img.naturalWidth / 2);
      const h = Math.round(img.naturalHeight / 2);
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.filter = 'blur(1.5px)';
      ctx.drawImage(img, 0, 0, w, h);
      canvas.classList.add('ready');
    };
    img.src = fondUrl;
    return canvas;
  }

  private applyMotion(): void {
    this.root.classList.toggle('mm-still', localStorage.getItem(MOTION_KEY) === 'non');
  }

  // ------------------------------------------------------------------ écrans

  private logo(): HTMLElement {
    const box = el('div', 'mm-logo');
    box.append(el('h1', '', 'SlopCity'));
    const splash = el('span', 'mm-splash');
    splash.textContent = SPLASHES[Math.floor(Math.random() * SPLASHES.length)] ?? '';
    box.append(splash);
    return box;
  }

  private button(label: string, run: () => void, title = ''): HTMLButtonElement {
    const b = el('button', 'mm-button', label);
    if (title) b.title = title;
    b.addEventListener('click', run);
    return b;
  }

  private showHome(): void {
    const col = el('div', 'mm-col mm-home');
    col.append(
      this.button('Jouer', () => void this.showPlay()),
      this.button('Charger', () => void this.showLoad()),
      this.button('Paramètres', () => this.showSettings()),
    );
    if (isDesktopApp()) {
      col.append(
        this.button('Quitter', () => {
          void import('@tauri-apps/plugin-process').then((p) => p.exit(0));
        }),
      );
    }
    const footer = el('div', 'mm-footer');
    const version = el('span', 'mm-version', 'SlopCity');
    if (isDesktopApp()) {
      void import('@tauri-apps/api/app')
        .then((a) => a.getVersion())
        .then((v) => (version.textContent = `SlopCity ${v}`))
        .catch(() => undefined);
    }
    footer.append(version);
    this.screen.replaceChildren(this.logo(), col, footer);
    col.querySelector('button')?.focus();
  }

  /** « Jouer » : reprendre la dernière partie, ou fonder une nouvelle ville. */
  private async showPlay(): Promise<void> {
    const col = el('div', 'mm-col');
    col.append(el('h2', 'mm-title', 'Jouer'));
    const latest = latestSave(await listSaves());
    if (latest?.data) {
      const d = latest.data;
      const name = d.region?.name ?? 'Dernière partie';
      const b = this.button(`Continuer : ${name}`, () => {
        requestLoadOnReload(latest.slot.id);
        this.start(`Chargement de ${name}…`);
      });
      const info = el('small', 'mm-sub', describe(latest, false));
      b.append(info);
      b.classList.add('mm-two-lines');
      col.append(b);
    }
    col.append(
      this.button(
        'Nouvelle ville',
        () => this.start('Fondation de la ville…'),
        'Une nouvelle région, avec un terrain neuf',
      ),
      this.button('Retour', () => this.showHome()),
    );
    this.screen.replaceChildren(this.logo(), col);
    col.querySelector('button')?.focus();
  }

  /** « Charger » : les emplacements de sauvegarde remplis, et l'import d'un fichier. */
  private async showLoad(): Promise<void> {
    const col = el('div', 'mm-col mm-wide');
    col.append(el('h2', 'mm-title', 'Charger une partie'));
    const list = el('div', 'mm-list');
    const rows = (await listSaves()).filter((r) => r.data);
    if (rows.length === 0)
      list.append(el('p', 'mm-empty', 'Aucune partie enregistrée pour l’instant.'));
    for (const row of rows) {
      const name = row.data?.region?.name;
      const b = this.button(name ? `${row.slot.label} : ${name}` : row.slot.label, () => {
        requestLoadOnReload(row.slot.id);
        this.start('Chargement de la partie…');
      });
      b.classList.add('mm-two-lines');
      b.append(el('small', 'mm-sub', describe(row)));
      list.append(b);
    }
    const file = el('input');
    file.type = 'file';
    file.accept = '.slopcity,.txt';
    file.hidden = true;
    const error = el('p', 'mm-error');
    file.addEventListener('change', () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      void f
        .text()
        .then(async (text) => {
          await decodeSave(text); // vérifie le fichier avant de le prendre
          requestImportOnReload(text);
          this.start('Chargement de la partie…');
        })
        .catch((err: unknown) => {
          error.textContent = `Fichier refusé : ${err instanceof Error ? err.message : String(err)}`;
        });
    });
    const actions = el('div', 'mm-row');
    actions.append(
      this.button('Importer un fichier…', () => file.click()),
      this.button('Retour', () => this.showHome()),
    );
    col.append(list, error, actions, file);
    this.screen.replaceChildren(this.logo(), col);
    col.querySelector('button')?.focus();
  }

  /** « Paramètres » : réglages gardés d'une partie à l'autre. */
  private showSettings(): void {
    const col = el('div', 'mm-col');
    col.append(el('h2', 'mm-title', 'Paramètres'));

    const dayNight = this.button('', () => {
      const cur = readDayNight();
      const next =
        DAYNIGHT_MODES[(DAYNIGHT_MODES.indexOf(cur) + 1) % DAYNIGHT_MODES.length] ?? 'cycle';
      localStorage.setItem(DAYNIGHT_KEY, next);
      dayNight.textContent = DAYNIGHT_LABELS[next];
    });
    dayNight.textContent = DAYNIGHT_LABELS[readDayNight()];

    const sizeLabel = (s: UiSize) =>
      `Taille de l’interface : ${s === 'grande' ? 'grande' : 'normale'}`;
    const size = this.button(sizeLabel(readUiSize()), () => {
      const next: UiSize = readUiSize() === 'grande' ? 'normale' : 'grande';
      localStorage.setItem(UI_SIZE_KEY, next);
      size.textContent = sizeLabel(next);
      window.dispatchEvent(new Event('slopcity:taille-interface'));
    });

    const motionLabel = () =>
      `Fond animé : ${localStorage.getItem(MOTION_KEY) === 'non' ? 'non' : 'oui'}`;
    const motion = this.button(motionLabel(), () => {
      localStorage.setItem(MOTION_KEY, localStorage.getItem(MOTION_KEY) === 'non' ? 'oui' : 'non');
      motion.textContent = motionLabel();
      this.applyMotion();
    });

    col.append(
      dayNight,
      size,
      this.button('Plein écran (F11)', () => void toggleFullscreen()),
      motion,
      this.button('Terminé', () => this.showHome()),
    );
    this.screen.replaceChildren(this.logo(), col);
    col.querySelector('button')?.focus();
  }
}

function readDayNight(): DayNightMode {
  const v = localStorage.getItem(DAYNIGHT_KEY) as DayNightMode | null;
  return v && DAYNIGHT_MODES.includes(v) ? v : 'cycle';
}

/** La sauvegarde la plus récente, tous emplacements confondus. */
function latestSave(rows: SlotInfo[]): SlotInfo | null {
  let best: SlotInfo | null = null;
  for (const r of rows) {
    if (r.data && (!best?.data || r.data.savedAt > best.data.savedAt)) best = r;
  }
  return best;
}

function describe({ data }: SlotInfo, withSavedAt = true): string {
  if (!data) return '';
  const pop = data.summary ? ` · ${data.summary.population.toLocaleString('fr-FR')} hab.` : '';
  const when = withSavedAt ? ` · enregistrée le ${realDate(data.savedAt)}` : '';
  return `${formatDate(data.day)}${pop}${when}`;
}

/** Bascule le plein écran : fenêtre native dans l'exe, API du navigateur sinon. */
export async function toggleFullscreen(): Promise<void> {
  if (isDesktopApp()) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  } else if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
}
