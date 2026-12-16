/**
 * Lecteur de musique : enchaîne les morceaux de `compose.ts` dans un ordre mélangé,
 * avec un silence entre deux (la ville a aussi le droit de respirer).
 * Les notes sont programmées un peu à l'avance par petits paquets, ce qui coûte
 * quelques nœuds audio à la fois, jamais tout le morceau.
 */
import { type Note, PIECES, composePiece, midiToHz } from './compose';
import { Sampler } from './sampler';
import { type Voice, makeReverb, play } from './voices';

/** Avance de programmation : large, car un onglet caché ne réveille ses minuteries qu'à 1 Hz. */
const LOOKAHEAD_S = 1.5;
const TICK_MS = 250;
/** Silence entre deux morceaux, en secondes. */
const GAP_MIN = 20;
const GAP_MAX = 45;

/** Joue toutes les notes d'un morceau d'un coup (rendu hors ligne, aperçus). */
export function scheduleNotes(v: Voice, notes: readonly Note[], bpm: number, t0: number): void {
  const spb = 60 / bpm;
  for (const n of notes)
    play(v, n.instrument, t0 + n.beat * spb, midiToHz(n.pitch), n.length * spb, n.velocity);
}

/**
 * Branche la sortie sèche et une réverbération sur `out`. La réverbération est mono et
 * courte : une seule convolution, la moitié du coût d'une stéréo.
 */
export function musicBus(ctx: BaseAudioContext, out: AudioNode): AudioNode {
  const input = ctx.createGain();
  input.gain.value = 0.8;
  input.connect(out);
  const send = ctx.createGain();
  send.gain.value = 0.3;
  send.channelCount = 1;
  send.channelCountMode = 'explicit';
  const reverb = makeReverb(ctx, 1.1, 1);
  reverb.channelCount = 1;
  reverb.channelCountMode = 'explicit';
  input.connect(send).connect(reverb).connect(out);
  return input;
}

export class MusicPlayer {
  private readonly voice: Voice;
  private order: number[] = [];
  private notes: Note[] = [];
  private next = 0;
  private spb = 0.5;
  private start = 0;
  private end = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Instruments enregistrés au lancement ; rien ne joue avant qu'ils soient prêts. */
  private sampler: Sampler | undefined;
  /** Titre du morceau en cours, ou null pendant un silence. */
  current: string | null = null;
  onTrack?: (title: string) => void;

  constructor(
    private readonly ctx: AudioContext,
    out: AudioNode,
  ) {
    this.voice = { ctx, out: musicBus(ctx, out) };
    Sampler.record(ctx.sampleRate).then(
      (s) => (this.sampler = s),
      (err: unknown) => console.error('Musique indisponible', err),
    );
  }

  get playing(): boolean {
    return this.timer !== undefined;
  }

  play(): void {
    if (this.timer) return;
    // Le premier morceau démarre presque tout de suite.
    this.end = this.ctx.currentTime + 1;
    this.notes = [];
    this.timer = setInterval(() => this.pump(), TICK_MS);
    this.pump();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.current = null;
  }

  /** Passe au morceau suivant après un court silence. */
  skip(): void {
    this.notes = [];
    this.end = this.ctx.currentTime + 1;
  }

  private nextPiece(): void {
    if (this.order.length === 0) {
      this.order = PIECES.map((_, i) => i).sort(() => Math.random() - 0.5);
    }
    const def = PIECES[this.order.pop() ?? 0];
    if (!def) return;
    const { notes, beats } = composePiece(def, (Math.random() * 2 ** 31) | 0);
    this.notes = notes;
    this.next = 0;
    this.spb = 60 / def.bpm;
    this.start = Math.max(this.end, this.ctx.currentTime + 0.1);
    this.end = this.start + beats * this.spb;
    this.current = def.title;
    this.onTrack?.(def.title);
  }

  private pump(): void {
    const now = this.ctx.currentTime;
    const sampler = this.sampler;
    if (!sampler) return;
    if (this.next >= this.notes.length) {
      if (now < this.end) return;
      if (this.notes.length > 0) {
        // Fin d'un morceau : silence, puis le suivant.
        this.current = null;
        this.notes = [];
        this.end = now + GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN);
        return;
      }
      this.nextPiece();
    }
    const horizon = now + LOOKAHEAD_S;
    while (this.next < this.notes.length) {
      const n = this.notes[this.next];
      if (!n) break;
      const t = this.start + n.beat * this.spb;
      if (t > horizon) break;
      // Une note en retard (onglet en veille) est sautée plutôt que jouée à contretemps.
      if (t >= now) {
        sampler.play(
          this.ctx,
          this.voice.out,
          n.instrument,
          t,
          n.pitch,
          n.length * this.spb,
          n.velocity,
        );
      }
      this.next++;
    }
  }
}
