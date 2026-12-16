/**
 * Réglages du son, gardés dans le navigateur (ou l'exe) d'une partie à l'autre.
 */

export type Channel = 'master' | 'music' | 'sfx' | 'ambience';

export interface SoundSettings {
  /** Volumes de 0 à 1. */
  master: number;
  music: number;
  sfx: number;
  ambience: number;
  muted: boolean;
}

export const CHANNELS: readonly Channel[] = ['master', 'music', 'sfx', 'ambience'];

export const CHANNEL_NAMES: Record<Channel, string> = {
  master: 'Général',
  music: 'Musique',
  sfx: 'Effets',
  ambience: 'Ambiance',
};

export const DEFAULT_SETTINGS: Readonly<SoundSettings> = {
  master: 0.8,
  music: 0.5,
  sfx: 0.7,
  ambience: 0.5,
  muted: false,
};

const KEY = 'slopcity.son';

function clamp01(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
}

/** Relit des réglages enregistrés, en ignorant tout ce qui est abîmé. */
export function parseSettings(raw: string | null): SoundSettings {
  let data: Partial<Record<keyof SoundSettings, unknown>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object') data = parsed;
  } catch {
    // Réglages illisibles : on repart des valeurs par défaut.
  }
  const s = { ...DEFAULT_SETTINGS };
  for (const c of CHANNELS) s[c] = clamp01(data[c], DEFAULT_SETTINGS[c]);
  s.muted = data.muted === true;
  return s;
}

export function loadSettings(): SoundSettings {
  try {
    return parseSettings(localStorage.getItem(KEY));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: SoundSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Stockage plein ou interdit : les réglages vaudront pour cette partie seulement.
  }
}

/**
 * Gain réel d'un curseur : l'oreille entend en logarithme, donc un curseur à mi-course
 * doit sonner « à moitié », soit environ un quart de l'amplitude.
 */
export function sliderGain(v: number): number {
  return v <= 0 ? 0 : v * v;
}
