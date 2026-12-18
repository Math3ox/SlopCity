import type { TextureSource } from 'pixi.js';

/**
 * Échantillonnage des planches de sprites (bâtiments, arbres, chantiers, lumières).
 *
 * Toujours au plus proche voisin, à tous les zooms : le pixel art reste net même en dézoomant.
 * Les réductions (mipmaps) gardent les fenêtres et les détails fins sans moirage : à 0,5 chaque
 * pixel de l'écran prend la moyenne d'un carré de 2 × 2 pixels du dessin, à 0,25 d'un carré de
 * 4 × 4, sans mélanger deux réductions ni baver sur les pixels voisins (pas de flou).
 */
export function pixelSharp(source: TextureSource): void {
  source.style.magFilter = 'nearest';
  source.style.minFilter = 'nearest';
  source.style.mipmapFilter = 'nearest';
  source.autoGenerateMipmaps = true;
  source.updateMipmaps();
}
