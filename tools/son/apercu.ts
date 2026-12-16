/**
 * Planche sonore : joue chaque bruitage et chaque morceau à la demande, et sait les
 * rendre hors ligne en WAV (utilisé pour produire des extraits à écouter).
 */
import { PIECES, composePiece } from '../../src/audio/compose';
import { musicBus, scheduleNotes } from '../../src/audio/music';
import { Sampler } from '../../src/audio/sampler';
import { SFX_NAMES, playSfx } from '../../src/audio/sfx';

let ctx: AudioContext | undefined;
const live = () => (ctx ??= new AudioContext());

function button(parent: string, label: string, onClick: () => void): void {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', onClick);
  document.getElementById(parent)?.append(b);
}

let out: GainNode | undefined;
function fresh(c: AudioContext): GainNode {
  out?.disconnect();
  out = c.createGain();
  out.connect(c.destination);
  return out;
}

for (const name of SFX_NAMES) {
  button('sfx', name, () => {
    const c = live();
    playSfx({ ctx: c, out: c.destination }, name, c.currentTime + 0.02);
  });
}
PIECES.forEach((def, i) =>
  button('music', def.title, async () => {
    const c = live();
    const sampler = await Sampler.record(c.sampleRate);
    const { notes } = composePiece(def, i + 1);
    scheduleNotes(
      { ctx: c, out: musicBus(c, fresh(c)) },
      notes,
      def.bpm,
      c.currentTime + 0.1,
      sampler,
    );
  }),
);
document.getElementById('stop')?.addEventListener('click', () => out?.disconnect());

/** Rendu hors ligne : un morceau entier, ou tous les bruitages à la suite. */
async function render(what: 'sfx' | number, seconds?: number): Promise<Float32Array[]> {
  const rate = 44100;
  if (what === 'sfx') {
    const c = new OfflineAudioContext(2, rate * SFX_NAMES.length, rate);
    SFX_NAMES.forEach((n, k) => playSfx({ ctx: c, out: c.destination }, n, k + 0.05));
    const b = await c.startRendering();
    return [b.getChannelData(0), b.getChannelData(1)];
  }
  const def = PIECES[what];
  if (!def) throw new Error('morceau inconnu');
  const { notes, beats } = composePiece(def, what + 1);
  const len = seconds ?? (beats * 60) / def.bpm + 2;
  const c = new OfflineAudioContext(2, Math.ceil(rate * len), rate);
  const g = c.createGain();
  g.gain.value = 0.9;
  g.connect(c.destination);
  const sampler = await Sampler.record(rate);
  scheduleNotes({ ctx: c, out: musicBus(c, g) }, notes, def.bpm, 0.05, sampler);
  const b = await c.startRendering();
  return [b.getChannelData(0), b.getChannelData(1)];
}

Object.assign(window, { renderSound: render, pieces: PIECES.map((p) => p.title) });
