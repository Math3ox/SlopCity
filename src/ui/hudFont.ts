/**
 * Taille du texte du HUD. La police pixel dessine chaque lettre sur une grille de 8 pixels
 * par em : elle n'est nette que si un pixel de glyphe couvre un nombre entier de pixels de
 * l'écran. Le HUD est réduit par `zoom: var(--hud-zoom)` et Windows peut agrandir la page
 * (125 %, 150 %…) : on choisit la taille CSS qui retombe sur un nombre entier de pixels.
 */

/** Réglage « Taille de l'interface » du menu principal (Paramètres). */
export const UI_SIZE_KEY = 'slopcity:taille-interface';
export type UiSize = 'normale' | 'grande';
/** Zoom du HUD voulu par la maquette (10 % plus petit), avant le réglage du joueur. */
const BASE_HUD_ZOOM = 0.9;
/** « Grande » : un pixel de glyphe vaut 3 pixels d'écran au lieu de 2 (texte net, 50 % plus grand). */
const UI_SCALE: Record<UiSize, number> = { normale: 1, grande: 1.5 };

export function readUiSize(): UiSize {
  try {
    return localStorage.getItem(UI_SIZE_KEY) === 'grande' ? 'grande' : 'normale';
  } catch {
    return 'normale';
  }
}

/** Pixels d'écran par pixel de glyphe : au moins 2, le plus proche de la maquette (2 × échelle). */
export function glyphScreenPixels(dpr: number, uiScale = 1): number {
  return Math.max(2, Math.round(2 * dpr * uiScale));
}

/** Taille CSS (avant zoom du HUD) pour que les lettres tombent juste. */
export function hudFontSize(dpr: number, hudZoom: number, uiScale = 1): number {
  return (glyphScreenPixels(dpr, uiScale) * 8) / (dpr * hudZoom);
}

/** Applique la taille et la suit quand la fenêtre change d'écran ou d'échelle. */
export function installHudFont(root: HTMLElement = document.documentElement): void {
  const apply = (): void => {
    const scale = UI_SCALE[readUiSize()];
    const zoom = BASE_HUD_ZOOM * scale;
    root.style.setProperty('--hud-zoom', String(zoom));
    const dpr = window.devicePixelRatio || 1;
    root.style.setProperty('--hud-font', `${hudFontSize(dpr, zoom, scale)}px`);
  };
  apply();
  // Le réglage peut changer depuis le menu principal.
  window.addEventListener('slopcity:taille-interface', apply);
  let query: MediaQueryList | null = null;
  const watch = (): void => {
    query?.removeEventListener('change', onChange);
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener('change', onChange);
  };
  const onChange = (): void => {
    apply();
    watch();
  };
  watch();
}
