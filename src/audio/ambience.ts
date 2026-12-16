/**
 * Ambiance de la ville : rumeur de la circulation qui grossit avec la ville et quand
 * on zoome, oiseaux quand la ville est petite et la caméra proche, vent léger en fond.
 * Trois sources en boucle seulement, dont on règle les volumes en douceur.
 */
import { noiseBuffer } from './voices';

export interface AmbienceState {
  /** Habitants. */
  population: number;
  /** Voitures en circulation (trajets domicile-travail). */
  commuters: number;
  /** Niveau de zoom de la caméra (1 = normal, plus petit = loin). */
  zoom: number;
  /** Temps en pause. */
  paused: boolean;
}

/** Volumes cibles des trois couches (0 à 1), pour un état de la ville. */
export function ambienceMix(s: AmbienceState): { traffic: number; birds: number; wind: number } {
  // Proche = 1, vue de très haut = 0.
  const near = Math.min(1, Math.max(0, (s.zoom - 0.25) / 0.75));
  const size = Math.min(1, Math.log10(1 + s.population) / 5);
  const cars = Math.min(1, Math.log10(1 + s.commuters) / 4);
  const pause = s.paused ? 0.4 : 1;
  return {
    traffic: pause * cars * (0.35 + 0.65 * near),
    birds: pause * near * (1 - size * 0.8),
    wind: 0.25 + 0.5 * (1 - near),
  };
}

export class Ambience {
  private readonly traffic: GainNode;
  private readonly wind: GainNode;
  private readonly windFilter: BiquadFilterNode;
  private birds = 0;
  private birdTimer: ReturnType<typeof setTimeout> | undefined;
  private running = false;

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
  ) {
    // Rumeur de circulation : bruit rose grossier filtré dans les graves.
    this.traffic = this.loop(220, 0.6, 'lowpass').g;
    // Vent : bruit filtré dont la couleur ondule lentement.
    const wind = this.loop(500, 0.5, 'bandpass');
    this.wind = wind.g;
    this.windFilter = wind.f;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const amt = ctx.createGain();
    amt.gain.value = 250;
    lfo.connect(amt).connect(this.windFilter.frequency);
    lfo.start();
  }

  private loop(
    freq: number,
    q: number,
    type: BiquadFilterType,
  ): { g: GainNode; f: BiquadFilterNode } {
    const src = this.ctx.createBufferSource();
    src.buffer = noiseBuffer(this.ctx);
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    src.connect(f).connect(g).connect(this.out);
    src.start();
    return { g, f };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleBird();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.birdTimer);
    const t = this.ctx.currentTime;
    this.traffic.gain.setTargetAtTime(0, t, 0.5);
    this.wind.gain.setTargetAtTime(0, t, 0.5);
  }

  /** À appeler de temps en temps (deux fois par seconde suffit). */
  update(s: AmbienceState): void {
    if (!this.running) return;
    const mix = ambienceMix(s);
    const t = this.ctx.currentTime;
    this.traffic.gain.setTargetAtTime(mix.traffic * 0.5, t, 1.2);
    this.wind.gain.setTargetAtTime(mix.wind * 0.12, t, 2);
    this.birds = mix.birds;
  }

  /** Un oiseau chante de temps en temps, plus souvent quand il y en a beaucoup. */
  private scheduleBird(): void {
    if (!this.running) return;
    const wait = 1500 + Math.random() * (8000 - 5000 * this.birds);
    this.birdTimer = setTimeout(() => {
      if (this.birds > 0.05 && Math.random() < this.birds) this.chirp();
      this.scheduleBird();
    }, wait);
  }

  private chirp(): void {
    const t0 = this.ctx.currentTime + 0.05;
    const base = 2600 + Math.random() * 1600;
    const n = 2 + Math.floor(Math.random() * 4);
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.out);
    for (let k = 0; k < n; k++) {
      const t = t0 + k * (0.09 + Math.random() * 0.05);
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(base * (1 + Math.random() * 0.2), t);
      o.frequency.exponentialRampToValueAtTime(base * (0.7 + Math.random() * 0.6), t + 0.07);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05 * this.birds, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + 0.1);
      o.onended = () => {
        g.disconnect();
        if (k === n - 1) pan.disconnect();
      };
    }
  }
}
