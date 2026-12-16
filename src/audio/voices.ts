/**
 * Instruments synthétisés avec la Web Audio API : aucun fichier son, tout est calculé.
 * Chaque fonction joue une note à l'instant `t` sur la sortie `out`, puis libère ses nœuds.
 * Les sons restent volontairement simples (2 à 4 oscillateurs) pour les petits processeurs.
 */
import type { Instrument } from './compose';

export interface Voice {
  ctx: BaseAudioContext;
  out: AudioNode;
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Deux secondes de bruit blanc, partagées par tous les sons du contexte. */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      d[i] = (seed / 4294967296) * 2 - 1;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}

/** Enveloppe percussive : montée rapide, décroissance exponentielle. */
export function env(
  g: AudioParam,
  t: number,
  peak: number,
  attack: number,
  decay: number,
  hold = 0,
): number {
  g.setValueAtTime(0.0001, t);
  g.linearRampToValueAtTime(peak, t + attack);
  if (hold > 0) g.setValueAtTime(peak, t + attack + hold);
  const end = t + attack + hold + decay;
  g.exponentialRampToValueAtTime(0.0001, end);
  return end;
}

function osc(v: Voice, type: OscillatorType, freq: number, t: number, end: number, to: AudioNode) {
  const o = v.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.connect(to);
  o.start(t);
  o.stop(end + 0.05);
  // Note finie : on la retire du graphe audio (voir sampler.ts).
  o.onended = () => to.disconnect();
  return o;
}

function gain(v: Voice, to: AudioNode = v.out): GainNode {
  const g = v.ctx.createGain();
  g.gain.value = 0;
  g.connect(to);
  return g;
}

/** Bruit filtré, pour les balais, le béton, le bulldozer… */
export function noise(
  v: Voice,
  t: number,
  dur: number,
  filter: BiquadFilterType,
  freq: number,
  q = 1,
  peak = 0.3,
  attack = 0.003,
): { f: BiquadFilterNode; g: GainNode } {
  const src = v.ctx.createBufferSource();
  src.buffer = noiseBuffer(v.ctx);
  const f = v.ctx.createBiquadFilter();
  f.type = filter;
  f.frequency.setValueAtTime(freq, t);
  f.Q.value = q;
  const g = gain(v);
  src.connect(f).connect(g);
  const end = env(g.gain, t, peak, attack, Math.max(0.01, dur - attack));
  // Départ au hasard dans le tampon pour que deux coups ne soient jamais identiques.
  src.start(t, Math.random() * 1.5);
  src.stop(end + 0.05);
  src.onended = () => g.disconnect();
  return { f, g };
}

/** Piano électrique en synthèse FM : une porteuse et un modulateur qui s'éteint vite. */
function epiano(v: Voice, t: number, f: number, dur: number, vel: number): void {
  const g = gain(v);
  const end = env(g.gain, t, 0.16 * vel, 0.005, Math.max(0.4, dur * 1.6));
  const car = osc(v, 'sine', f, t, end, g);
  const modGain = v.ctx.createGain();
  modGain.gain.setValueAtTime(f * 1.8 * vel, t);
  modGain.gain.exponentialRampToValueAtTime(f * 0.15, t + 0.4);
  const mod = osc(v, 'sine', f, t, end, modGain);
  modGain.connect(car.frequency);
  // Petit « tintement » aigu de l'attaque.
  const tine = gain(v);
  env(tine.gain, t, 0.025 * vel, 0.002, 0.12);
  osc(v, 'sine', f * 7.1, t, t + 0.15, tine);
  void mod;
}

/** Vibraphone : fondamentale ronde + partiel à 4 fois, avec un trémolo lent. */
function vibes(v: Voice, t: number, f: number, dur: number, vel: number): void {
  const g = gain(v);
  const end = env(g.gain, t, 0.14 * vel, 0.004, Math.max(0.8, dur * 2));
  const trem = v.ctx.createGain();
  trem.gain.value = 1;
  trem.connect(g);
  const lfoAmt = v.ctx.createGain();
  lfoAmt.gain.value = 0.25;
  lfoAmt.connect(trem.gain);
  osc(v, 'sine', 5.5, t, end, lfoAmt);
  osc(v, 'sine', f, t, end, trem);
  const hi = gain(v);
  env(hi.gain, t, 0.04 * vel, 0.002, 0.35);
  osc(v, 'sine', f * 4, t, t + 0.4, hi);
}

/** Guitare pincée : dent de scie filtrée qui se ferme vite. */
function guitar(v: Voice, t: number, f: number, dur: number, vel: number): void {
  const lp = v.ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 2;
  lp.frequency.setValueAtTime(f * 6, t);
  lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.25);
  const g = gain(v);
  lp.connect(g);
  const end = env(g.gain, t, 0.07 * vel, 0.003, Math.max(0.25, dur * 0.9));
  osc(v, 'sawtooth', f, t, end, lp);
  osc(v, 'triangle', f * 2, t, end, lp);
}

/** Contrebasse : sinus et triangle, attaque douce de doigt. */
function bass(v: Voice, t: number, f: number, dur: number, vel: number): void {
  const lp = v.ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 600;
  const g = gain(v);
  lp.connect(g);
  const end = env(g.gain, t, 0.32 * vel, 0.012, Math.max(0.3, dur * 1.1));
  osc(v, 'triangle', f, t, end, lp);
  osc(v, 'sine', f * 2, t, end, lp).detune.value = 3;
}

/**
 * Accordéon musette : deux anches légèrement désaccordées qui battent,
 * plus une anche à l'octave, le tout adouci par un filtre.
 */
function accordion(v: Voice, t: number, f: number, dur: number, vel: number): void {
  const lp = v.ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 2200;
  const g = gain(v);
  lp.connect(g);
  const peak = 0.05 * vel;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.04);
  g.gain.setValueAtTime(peak * 0.85, t + Math.max(0.05, dur - 0.05));
  const end = t + dur + 0.12;
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  for (const [type, mult, cents] of [
    ['sawtooth', 1, -9],
    ['sawtooth', 1, 9],
    ['square', 2, 0],
  ] as const) {
    osc(v, type, f * mult, t, end, lp).detune.value = cents;
  }
}

function brush(v: Voice, t: number, vel: number): void {
  noise(v, t, 0.12 + vel * 0.1, 'bandpass', 6000, 0.7, 0.12 * vel, 0.008);
}

function kick(v: Voice, t: number, vel: number): void {
  const g = gain(v);
  const end = env(g.gain, t, 0.5 * vel, 0.002, 0.25);
  const o = osc(v, 'sine', 110, t, end, g);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
}

/** Joue une note de n'importe quel instrument. */
export function play(
  v: Voice,
  instrument: Instrument,
  t: number,
  freq: number,
  dur: number,
  vel: number,
): void {
  switch (instrument) {
    case 'epiano':
      return epiano(v, t, freq, dur, vel);
    case 'vibes':
      return vibes(v, t, freq, dur, vel);
    case 'guitar':
      return guitar(v, t, freq, dur, vel);
    case 'bass':
      return bass(v, t, freq, dur, vel);
    case 'accordion':
      return accordion(v, t, freq, dur, vel);
    case 'brush':
      return brush(v, t, vel);
    case 'kick':
      return kick(v, t, vel);
  }
}

/**
 * Réverbération légère : réponse impulsionnelle calculée (bruit qui s'éteint),
 * courte pour rester peu coûteuse.
 */
export function makeReverb(ctx: BaseAudioContext, seconds = 1.6, channels = 2): ConvolverNode {
  const len = Math.floor(ctx.sampleRate * seconds);
  const ir = ctx.createBuffer(channels, len, ctx.sampleRate);
  for (let c = 0; c < channels; c++) {
    const d = ir.getChannelData(c);
    let seed = 99 + c * 7919;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      d[i] = ((seed / 4294967296) * 2 - 1) * (1 - i / len) ** 3;
    }
  }
  const conv = ctx.createConvolver();
  conv.buffer = ir;
  return conv;
}
