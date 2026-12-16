/**
 * Bruitages du jeu, tous synthétisés. Un nom par action du joueur ou événement de la ville.
 */
import { type Voice, env, noise } from './voices';

export type SfxName =
  | 'click'
  | 'open'
  | 'road'
  | 'zone'
  | 'build'
  | 'power'
  | 'water'
  | 'bulldoze'
  | 'error'
  | 'undo'
  | 'coins'
  | 'loss'
  | 'save'
  | 'module'
  | 'grow';

export const SFX_NAMES: readonly SfxName[] = [
  'click',
  'open',
  'road',
  'zone',
  'build',
  'power',
  'water',
  'bulldoze',
  'error',
  'undo',
  'coins',
  'loss',
  'save',
  'module',
  'grow',
];

function tone(
  v: Voice,
  type: OscillatorType,
  t: number,
  freq: number,
  peak: number,
  decay: number,
  glideTo?: number,
): OscillatorNode {
  const g = v.ctx.createGain();
  g.connect(v.out);
  const end = env(g.gain, t, peak, 0.004, decay);
  const o = v.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, end);
  o.connect(g);
  o.start(t);
  o.stop(end + 0.05);
  o.onended = () => g.disconnect();
  return o;
}

/** Petite cloche : deux partiels inharmoniques. */
function bell(v: Voice, t: number, freq: number, peak: number): void {
  tone(v, 'sine', t, freq, peak, 0.6);
  tone(v, 'sine', t, freq * 2.76, peak * 0.3, 0.25);
}

/** Joue un bruitage à l'instant `t` (secondes du contexte audio). */
export function playSfx(v: Voice, name: SfxName, t: number): void {
  switch (name) {
    case 'click':
      tone(v, 'triangle', t, 1400, 0.12, 0.04);
      noise(v, t, 0.02, 'highpass', 4000, 0.7, 0.05);
      return;
    case 'open':
      tone(v, 'triangle', t, 700, 0.1, 0.05);
      tone(v, 'triangle', t + 0.05, 1050, 0.1, 0.06);
      return;
    case 'road': {
      // Rouleau sur l'enrobé : coup sourd et grain de gravier.
      tone(v, 'sine', t, 95, 0.45, 0.18, 55);
      noise(v, t, 0.22, 'lowpass', 900, 0.8, 0.28);
      noise(v, t + 0.03, 0.12, 'bandpass', 2500, 1.5, 0.08);
      return;
    }
    case 'zone': {
      // Coup de pinceau : souffle qui monte.
      const { f } = noise(v, t, 0.28, 'bandpass', 500, 2.5, 0.4, 0.06);
      f.frequency.exponentialRampToValueAtTime(2400, t + 0.26);
      tone(v, 'sine', t + 0.12, 880, 0.08, 0.15);
      return;
    }
    case 'build':
      // Bâtiment posé : choc, bois, puis petite cloche d'inauguration.
      tone(v, 'sine', t, 120, 0.4, 0.2, 50);
      noise(v, t, 0.15, 'lowpass', 700, 1, 0.3);
      tone(v, 'triangle', t + 0.06, 420, 0.12, 0.08);
      bell(v, t + 0.22, 1046, 0.09);
      bell(v, t + 0.34, 1568, 0.07);
      return;
    case 'power': {
      // Grésillement électrique.
      const o = tone(v, 'sawtooth', t, 120, 0.12, 0.25);
      o.detune.setValueAtTime(0, t);
      o.detune.linearRampToValueAtTime(30, t + 0.25);
      noise(v, t, 0.18, 'bandpass', 3200, 4, 0.2);
      tone(v, 'square', t, 240, 0.025, 0.2);
      return;
    }
    case 'water':
      // Bulles.
      tone(v, 'sine', t, 300, 0.18, 0.09, 900);
      tone(v, 'sine', t + 0.08, 420, 0.14, 0.08, 1200);
      tone(v, 'sine', t + 0.15, 360, 0.1, 0.07, 1000);
      return;
    case 'bulldoze': {
      // Grondement de moteur et gravats qui tombent.
      tone(v, 'sawtooth', t, 55, 0.12, 0.45, 40);
      noise(v, t, 0.5, 'lowpass', 1200, 0.7, 0.35, 0.02);
      for (let k = 0; k < 6; k++) {
        noise(
          v,
          t + 0.05 + k * 0.06 + Math.random() * 0.03,
          0.05,
          'bandpass',
          1500 + Math.random() * 2000,
          3,
          0.15,
        );
      }
      return;
    }
    case 'error':
      tone(v, 'square', t, 330, 0.07, 0.1);
      tone(v, 'square', t + 0.11, 247, 0.07, 0.16);
      return;
    case 'undo': {
      const { f } = noise(v, t, 0.25, 'bandpass', 3000, 2, 0.35, 0.18);
      f.frequency.exponentialRampToValueAtTime(500, t + 0.24);
      return;
    }
    case 'coins':
      bell(v, t, 1319, 0.1);
      bell(v, t + 0.08, 1760, 0.1);
      noise(v, t, 0.05, 'highpass', 6000, 1, 0.05);
      noise(v, t + 0.08, 0.05, 'highpass', 6000, 1, 0.05);
      return;
    case 'loss':
      tone(v, 'triangle', t, 392, 0.12, 0.2);
      tone(v, 'triangle', t + 0.16, 311, 0.12, 0.35);
      return;
    case 'save':
      bell(v, t, 784, 0.08);
      bell(v, t + 0.1, 988, 0.08);
      bell(v, t + 0.2, 1175, 0.08);
      return;
    case 'module':
      tone(v, 'triangle', t, 523, 0.1, 0.1);
      tone(v, 'triangle', t + 0.07, 659, 0.1, 0.1);
      tone(v, 'triangle', t + 0.14, 784, 0.1, 0.2);
      return;
    case 'grow':
      // Un bâtiment qui pousse au loin : coup de marteau étouffé.
      tone(v, 'triangle', t, 300 + Math.random() * 200, 0.05, 0.05);
      noise(v, t, 0.06, 'bandpass', 1200, 2, 0.04);
      return;
  }
}
