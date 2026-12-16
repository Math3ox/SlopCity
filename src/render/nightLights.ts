import { Texture, type TextureSource } from 'pixi.js';

/**
 * Fenêtres allumées la nuit.
 *
 * Les planches de bâtiments (tools/art/*.py) partagent la même palette : vitres (`win`,
 * `win_hi`, `win_lit`) et verre des façades (`verre`, `verre2`, `verre_hi`), plus leurs
 * versions assombries par `dark(c, f)`. On repère ces pixels une fois au chargement et on
 * en tire une planche « lumières » de même taille : chaque fenêtre (groupe de pixels de vitre
 * qui se touchent, découpé par étage pour les façades de verre) est allumée ou non, en jaune
 * chaud, orangé ou blanc froid. Posée par-dessus le bâtiment, avec une opacité qui monte au
 * crépuscule, elle allume la ville sans rien recalculer pendant le jeu.
 */

const WINDOW_COLORS = [0x2f4058, 0x7d97b3, 0xe5c46a, 0x4d6f8a, 0x6b8fa8, 0x9ab9cc];
/** Facteurs de `dark()` utilisés par les scripts (1,1 : bandeau des vitrines). */
const FACTORS = [1, 0.9, 0.85, 0.8, 0.78, 0.72, 1.1];
/** Part des fenêtres allumées. */
const LIT_SHARE = 0.55;
/** Couleurs des fenêtres allumées : lampe chaude, abat-jour orangé, écran ou bureau. */
const LIT_COLORS = [
  [255, 214, 120],
  [255, 214, 120],
  [255, 196, 96],
  [255, 176, 82],
  [214, 232, 255],
] as const;

/** Couleur de vitre → luminosité relative (1 = teinte de base, moins = façade à l'ombre). */
function windowTable(): Map<number, number> {
  const table = new Map<number, number>();
  for (const c of WINDOW_COLORS) {
    for (const f of FACTORS) {
      const ch = (s: number) => Math.max(0, Math.min(255, Math.trunc(((c >> s) & 255) * f)));
      const key = (ch(16) << 16) | (ch(8) << 8) | ch(0);
      if (!table.has(key)) table.set(key, Math.min(1, f));
    }
  }
  return table;
}

function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Pixels RGBA de la planche « lumières » tirée d'une planche de bâtiments. */
export function lightPixels(src: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const table = windowTable();
  const n = w * h;
  const bright = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if ((src[p + 3] ?? 0) < 200) continue;
    const key = ((src[p] ?? 0) << 16) | ((src[p + 1] ?? 0) << 8) | (src[p + 2] ?? 0);
    const f = table.get(key);
    if (f !== undefined) bright[i] = f;
  }
  // Une fenêtre = pixels de vitre voisins ; on note le coin haut gauche de chacune.
  const comp = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  const out = new Uint8ClampedArray(n * 4);
  for (let start = 0; start < n; start++) {
    if (!bright[start] || comp[start] !== -1) continue;
    const members: number[] = [];
    let x0 = w;
    let y0 = h;
    comp[start] = start;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop() as number;
      members.push(i);
      const x = i % w;
      const y = (i - x) / w;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const j of next) {
        if (j < 0 || j >= n || !bright[j] || comp[j] !== -1) continue;
        comp[j] = start;
        stack.push(j);
      }
    }
    // Façade de verre : allumée par morceaux d'un étage (10 px) sur 8 px.
    for (const i of members) {
      const x = i % w;
      const y = (i - x) / w;
      const gx = Math.floor((x - x0) / 8);
      const gy = Math.floor((y - y0) / 10);
      const r = hash(start, gx, gy);
      if (r >= LIT_SHARE) continue;
      const col = LIT_COLORS[Math.floor((r / LIT_SHARE) * LIT_COLORS.length)] ?? LIT_COLORS[0];
      const f = 0.75 + 0.25 * (bright[i] ?? 1);
      const p = i * 4;
      out[p] = col[0] * f;
      out[p + 1] = col[1] * f;
      out[p + 2] = col[2] * f;
      out[p + 3] = 255;
    }
  }
  return out;
}

/** Planche « lumières » d'une planche de bâtiments déjà chargée (même taille, mêmes cases). */
export function buildLightSource(source: TextureSource): TextureSource | null {
  const image = source.resource as CanvasImageSource | undefined;
  const w = source.pixelWidth;
  const h = source.pixelHeight;
  if (!image || !w || !h || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, w, h);
  data.data.set(lightPixels(data.data, w, h));
  ctx.putImageData(data, 0, 0);
  const tex = Texture.from(canvas);
  const s = tex.source;
  s.style.magFilter = 'nearest';
  s.style.minFilter = 'linear';
  s.style.mipmapFilter = 'linear';
  s.autoGenerateMipmaps = true;
  s.updateMipmaps();
  return s;
}

/** Fait correspondre à chaque texture de bâtiment la même case dans sa planche « lumières ». */
export class NightLights {
  private readonly sources = new Map<TextureSource, TextureSource | null>();
  private readonly textures = new Map<Texture, Texture | null>();

  /** Texture des fenêtres allumées pour `tex`, ou null si la planche n'a pas de vitres. */
  of(tex: Texture): Texture | null {
    const known = this.textures.get(tex);
    if (known !== undefined) return known;
    let src = this.sources.get(tex.source);
    if (src === undefined) {
      src = buildLightSource(tex.source);
      this.sources.set(tex.source, src);
    }
    const lit = src ? new Texture({ source: src, frame: tex.frame.clone() }) : null;
    this.textures.set(tex, lit);
    return lit;
  }

  /** Prépare les planches à l'avance (le calcul prend quelques dizaines de ms par planche). */
  prepare(textures: Iterable<Texture>): void {
    for (const t of textures) this.of(t);
  }
}
