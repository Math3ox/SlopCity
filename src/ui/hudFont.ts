/**
 * Taille du texte du HUD. La police pixel dessine chaque lettre sur une grille de 8 pixels
 * par em : elle n'est nette que si un pixel de glyphe couvre un nombre entier de pixels de
 * l'écran. Le HUD est réduit par `zoom: var(--hud-zoom)` et Windows peut agrandir la page
 * (125 %, 150 %…) : on choisit la taille CSS qui retombe sur un nombre entier de pixels.
 */

/** Pixels d'écran par pixel de glyphe : au moins 2, le plus proche de la maquette (2 × échelle). */
export function glyphScreenPixels(dpr: number): number {
  return Math.max(2, Math.round(2 * dpr));
}

/** Taille CSS (avant zoom du HUD) pour que les lettres tombent juste. */
export function hudFontSize(dpr: number, hudZoom: number): number {
  return (glyphScreenPixels(dpr) * 8) / (dpr * hudZoom);
}

/** Applique la taille et la suit quand la fenêtre change d'écran ou d'échelle. */
export function installHudFont(root: HTMLElement = document.documentElement): void {
  const apply = (): void => {
    const zoom = parseFloat(getComputedStyle(root).getPropertyValue('--hud-zoom')) || 1;
    const dpr = window.devicePixelRatio || 1;
    root.style.setProperty('--hud-font', `${hudFontSize(dpr, zoom)}px`);
  };
  apply();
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
