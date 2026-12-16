/**
 * Échantillonneur : chaque instrument de `voices.ts` est enregistré une fois au lancement
 * (quelques notes de référence, rendues hors ligne), puis chaque note de la musique
 * rejoue l'enregistrement le plus proche, accéléré ou ralenti à la bonne hauteur.
 * Une note ne coûte alors que deux nœuds audio au lieu d'une dizaine : la musique
 * passe d'environ 25 % d'un cœur de processeur à quelques pour cent.
 */
import type { Instrument } from './compose';
import { midiToHz } from './compose';
import { play } from './voices';

interface SampleSpec {
  /** Hauteurs MIDI enregistrées (une par octave suffit). */
  pitches: readonly number[];
  /** Durée de l'enregistrement, en secondes. */
  seconds: number;
  /** Durée de la note jouée pendant l'enregistrement. */
  held: number;
  /** Instrument tenu (accordéon) : coupé à la fin de la note plutôt que laissé sonner. */
  sustained?: boolean;
}

export const SAMPLE_SPECS: Record<Instrument, SampleSpec> = {
  epiano: { pitches: [48, 60, 72], seconds: 2.6, held: 1 },
  vibes: { pitches: [60, 72, 84], seconds: 2.6, held: 1 },
  guitar: { pitches: [48, 60, 72], seconds: 1.2, held: 0.8 },
  bass: { pitches: [33, 45], seconds: 1.4, held: 0.9 },
  accordion: { pitches: [60, 72], seconds: 3, held: 2.8, sustained: true },
  brush: { pitches: [0], seconds: 0.35, held: 0.25 },
  kick: { pitches: [0], seconds: 0.35, held: 0.3 },
};

/** Enregistrement le plus proche d'une hauteur, et le rapport de vitesse à appliquer. */
export function nearestSample(
  pitches: readonly number[],
  pitch: number,
): { index: number; rate: number } {
  let index = 0;
  for (let k = 1; k < pitches.length; k++) {
    const p = pitches[k] ?? 0;
    if (Math.abs(p - pitch) < Math.abs((pitches[index] ?? 0) - pitch)) index = k;
  }
  const base = pitches[index] ?? 0;
  return { index, rate: base === 0 ? 1 : 2 ** ((pitch - base) / 12) };
}

export class Sampler {
  private constructor(private readonly samples: Record<Instrument, AudioBuffer[]>) {}

  /** Enregistre tous les instruments (environ une demi-seconde de calcul, hors du fil du jeu). */
  static async record(sampleRate: number): Promise<Sampler> {
    const entries = await Promise.all(
      (Object.keys(SAMPLE_SPECS) as Instrument[]).map(async (ins) => {
        const spec = SAMPLE_SPECS[ins];
        const buffers = await Promise.all(
          spec.pitches.map(async (p) => {
            const ctx = new OfflineAudioContext(
              1,
              Math.ceil(spec.seconds * sampleRate),
              sampleRate,
            );
            play({ ctx, out: ctx.destination }, ins, 0, midiToHz(p), spec.held, 1);
            return ctx.startRendering();
          }),
        );
        return [ins, buffers] as const;
      }),
    );
    return new Sampler(Object.fromEntries(entries) as Record<Instrument, AudioBuffer[]>);
  }

  /** Joue une note : même signature que `play` de `voices.ts`. */
  play(
    ctx: BaseAudioContext,
    out: AudioNode,
    instrument: Instrument,
    t: number,
    pitch: number,
    dur: number,
    vel: number,
  ): void {
    const spec = SAMPLE_SPECS[instrument];
    const { index, rate } = nearestSample(spec.pitches, pitch);
    const buffer = this.samples[instrument][index];
    if (!buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vel;
    src.connect(g).connect(out);
    // Les notes tenues s'arrêtent avec la note ; les autres sonnent un peu plus longtemps.
    const natural = buffer.duration / rate;
    const end = Math.min(natural, spec.sustained ? dur + 0.12 : Math.max(0.25, dur * 1.3));
    if (end < natural) {
      g.gain.setValueAtTime(vel, t + Math.max(0, end - 0.1));
      g.gain.linearRampToValueAtTime(0, t + end);
    }
    // Une note finie doit quitter le graphe audio, sinon il grossit à chaque note
    // et le navigateur continue de calculer des nœuds muets.
    src.onended = () => g.disconnect();
    src.start(t);
    src.stop(t + end + 0.02);
  }
}
