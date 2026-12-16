/**
 * Composition de la musique du jeu, sans aucun son : on décrit des morceaux originaux
 * (tonalité, grille d'accords, tempo, instrument), puis `composePiece` les déroule
 * en une liste de notes. Une graine change la mélodie à chaque passage, la grille reste.
 * Le tout est rejoué par `music.ts`.
 */

export type Instrument = 'epiano' | 'vibes' | 'bass' | 'accordion' | 'brush' | 'kick' | 'guitar';

export interface Note {
  /** Début, en temps (noires) depuis le début du morceau. */
  beat: number;
  /** Durée en temps. */
  length: number;
  /** Hauteur MIDI (60 = do central). Ignorée pour la batterie. */
  pitch: number;
  /** Force de 0 à 1. */
  velocity: number;
  instrument: Instrument;
}

/** Un accord : fondamentale (demi-tons au-dessus de la tonique) et intervalles. */
export interface Chord {
  root: number;
  tones: readonly number[];
}

export interface PieceDef {
  title: string;
  bpm: number;
  /** Temps par mesure : 4, ou 3 pour la valse. */
  meter: 3 | 4;
  /** Tonique MIDI. */
  key: number;
  /** Croches balancées (jazz) ou droites. */
  swing: boolean;
  /** Une mesure par accord ; la grille A, puis la grille B. */
  a: readonly Chord[];
  b: readonly Chord[];
  /** Instrument de la mélodie et de l'accompagnement. */
  lead: Instrument;
  comp: Instrument;
  /** Gamme de la mélodie, en demi-tons depuis la tonique. */
  scale: readonly number[];
  /** Densité de la mélodie, de 0 (rare) à 1 (bavarde). */
  busy: number;
}

const MAJ7 = [0, 4, 7, 11];
const MIN7 = [0, 3, 7, 10];
const DOM7 = [0, 4, 7, 10];
const MIN9 = [0, 3, 7, 10, 14];
const MAJ9 = [0, 4, 7, 11, 14];
const DOM9 = [0, 4, 7, 10, 14];
const SUS = [0, 5, 7, 10, 14];
const HALFDIM = [0, 3, 6, 10];
const MAJ6 = [0, 4, 7, 9];
const MAJ = [0, 4, 7];
const MIN6 = [0, 3, 7, 9];

const ch = (root: number, tones: readonly number[]): Chord => ({ root, tones });

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_PENTA = [0, 2, 4, 7, 9];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];

/** Morceaux du jeu : tous écrits pour SlopCity. */
export const PIECES: readonly PieceDef[] = [
  {
    title: 'Matin sur la place',
    bpm: 86,
    meter: 4,
    key: 53, // fa
    swing: false,
    a: [ch(0, MAJ9), ch(9, MIN7), ch(2, MIN9), ch(7, SUS)],
    b: [ch(5, MAJ7), ch(4, MIN7), ch(2, MIN7), ch(7, DOM9)],
    lead: 'vibes',
    comp: 'epiano',
    scale: MAJOR_PENTA,
    busy: 0.55,
  },
  {
    title: 'Boulevard des Tilleuls',
    bpm: 112,
    meter: 4,
    key: 58, // si bémol
    swing: true,
    a: [ch(2, MIN7), ch(7, DOM7), ch(0, MAJ7), ch(9, DOM7)],
    b: [ch(4, HALFDIM), ch(9, DOM7), ch(2, MIN7), ch(7, DOM9)],
    lead: 'epiano',
    comp: 'guitar',
    scale: MAJOR,
    busy: 0.7,
  },
  {
    title: 'Pluie sur les toits',
    bpm: 70,
    meter: 4,
    key: 57, // la mineur
    swing: false,
    a: [ch(0, MIN9), ch(8, MAJ7), ch(5, MIN9), ch(7, DOM7)],
    b: [ch(3, MAJ7), ch(10, DOM9), ch(5, MIN7), ch(7, SUS)],
    lead: 'vibes',
    comp: 'epiano',
    scale: MINOR,
    busy: 0.35,
  },
  {
    title: 'Valse du canal',
    bpm: 150,
    meter: 3,
    key: 50, // ré
    swing: false,
    a: [
      ch(0, MAJ6),
      ch(0, MAJ6),
      ch(7, DOM7),
      ch(7, DOM7),
      ch(7, DOM7),
      ch(7, DOM7),
      ch(0, MAJ),
      ch(0, MAJ),
    ],
    b: [
      ch(5, MAJ),
      ch(5, MIN6),
      ch(0, MAJ6),
      ch(9, DOM7),
      ch(2, MIN7),
      ch(7, DOM7),
      ch(0, MAJ6),
      ch(0, MAJ6),
    ],
    lead: 'accordion',
    comp: 'guitar',
    scale: MAJOR,
    busy: 0.6,
  },
  {
    title: 'Heure de pointe',
    bpm: 98,
    meter: 4,
    key: 55, // sol dorien
    swing: true,
    a: [ch(0, MIN9), ch(0, MIN9), ch(5, DOM9), ch(5, DOM9)],
    b: [ch(3, MAJ7), ch(2, MIN7), ch(10, MAJ9), ch(9, HALFDIM)],
    lead: 'vibes',
    comp: 'epiano',
    scale: DORIAN,
    busy: 0.6,
  },
];

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function midiToHz(pitch: number): number {
  return 440 * 2 ** ((pitch - 69) / 12);
}

/** Ramène une hauteur dans [low, low + 12[. */
function fold(pitch: number, low: number): number {
  return low + ((((pitch - low) % 12) + 12) % 12);
}

/** Notes d'un accord posées en voix serrées autour du médium. */
export function voicing(key: number, chord: Chord, low = 52): number[] {
  return chord.tones.map((t) => fold(key + chord.root + t, low)).sort((x, y) => x - y);
}

/** Section d'un morceau : grille jouée, mélodie présente ou non. */
interface Section {
  chords: readonly Chord[];
  melody: boolean;
  /** Variante de la mélodie (0 = thème, 1 = réponse). */
  variant: number;
}

/** Plan d'un morceau : intro, A, A', B, A (chaque grille jouée deux fois), fin. */
export function form(def: PieceDef): Section[] {
  const intro = def.a.slice(0, def.meter === 3 ? 4 : 2);
  const a = [...def.a, ...def.a];
  const b = [...def.b, ...def.b];
  return [
    { chords: intro, melody: false, variant: 0 },
    { chords: a, melody: true, variant: 0 },
    { chords: a, melody: true, variant: 1 },
    { chords: b, melody: true, variant: 2 },
    { chords: a, melody: true, variant: 0 },
  ];
}

/**
 * Motif rythmique de la mélodie sur une mesure : liste de [début, durée] en temps.
 * Tiré une fois par variante pour que le thème revienne reconnaissable.
 */
function rhythm(r: () => number, meter: number, busy: number): [number, number][] {
  const slots: [number, number][] = [];
  let t = r() < 0.4 ? 0.5 : 0;
  while (t < meter) {
    const long = r() > busy;
    const len = long ? (r() < 0.5 ? 1.5 : 2) : r() < 0.5 ? 0.5 : 1;
    if (r() > 0.18) slots.push([t, Math.min(len, meter - t)]);
    t += len;
  }
  return slots;
}

/** Déroule un morceau en notes. `seed` fait varier la mélodie d'une écoute à l'autre. */
export function composePiece(def: PieceDef, seed: number): { notes: Note[]; beats: number } {
  const r = rng(seed);
  const notes: Note[] = [];
  const m = def.meter;
  const sections = form(def);
  // Un motif par variante, réutilisé à chaque retour du thème.
  const motifs = [0, 1, 2].map(() => {
    const bars = [0, 1].map(() => rhythm(r, m, def.busy));
    // Contour : degré de départ et pas de chaque note.
    const steps = Array.from({ length: 16 }, () => Math.round((r() - 0.5) * 4));
    return { bars, start: Math.floor(r() * def.scale.length), steps };
  });
  const scaleNotes: number[] = [];
  for (let o = 0; o < 3; o++) for (const s of def.scale) scaleNotes.push(def.key + 12 + 12 * o + s);
  // La mélodie reste dans une bonne tessiture : do4 à sol5 environ.
  const lo = scaleNotes.findIndex((p) => p >= 62);
  const hi = scaleNotes.findIndex((p) => p > 81);

  let bar = 0;
  let total = 0;
  sections.forEach((sec, si) => {
    const motif = motifs[sec.variant] ?? motifs[0];
    let degree = lo + (motif?.start ?? 0);
    sec.chords.forEach((chord, ci) => {
      const t0 = bar * m;
      const last = si === sections.length - 1 && ci === sec.chords.length - 1;
      addComp(notes, def, chord, t0, r, last);
      addBass(notes, def, chord, sec.chords[ci + 1] ?? chord, t0, r);
      addDrums(notes, def, t0, r, si === 0);
      if (sec.melody && motif) {
        const pattern = motif.bars[ci % 2] ?? [];
        const tones = new Set(chord.tones.map((t) => (def.key + chord.root + t) % 12));
        pattern.forEach(([start, len], k) => {
          const step = motif.steps[(ci * 4 + k) % motif.steps.length] ?? 0;
          // Variation légère à chaque retour, sinon la musique tourne en boucle.
          degree += step + (r() < 0.15 ? (r() < 0.5 ? -1 : 1) : 0);
          degree = Math.max(lo, Math.min(hi - 1, degree));
          let pitch = scaleNotes[degree] ?? def.key + 12;
          // Sur les temps forts, la mélodie se pose sur une note de l'accord.
          if (start % 1 === 0 && !tones.has(pitch % 12)) {
            const up = pitch + 1;
            const down = pitch - 1;
            pitch = tones.has(up % 12) ? up : tones.has(down % 12) ? down : pitch;
          }
          const at = swingBeat(def, t0 + start);
          notes.push({
            beat: at,
            length: len * 0.95,
            pitch,
            velocity: 0.55 + r() * 0.3 + (start === 0 ? 0.1 : 0),
            instrument: def.lead,
          });
        });
      }
      bar++;
      total = bar * m;
    });
  });
  // Accord final tenu sur une mesure de plus.
  const final = def.a[0];
  if (final) {
    for (const p of voicing(def.key, final)) {
      notes.push({ beat: total, length: m * 2, pitch: p, velocity: 0.5, instrument: def.comp });
    }
    notes.push({
      beat: total,
      length: m * 2,
      pitch: fold(def.key, 36),
      velocity: 0.6,
      instrument: 'bass',
    });
    total += m * 2;
  }
  notes.sort((x, y) => x.beat - y.beat);
  return { notes, beats: total };
}

/** Décale les croches de contretemps pour le balancement jazz. */
function swingBeat(def: PieceDef, beat: number): number {
  if (!def.swing) return beat;
  const frac = beat % 1;
  return Math.abs(frac - 0.5) < 1e-6 ? beat + 0.16 : beat;
}

function addComp(
  notes: Note[],
  def: PieceDef,
  chord: Chord,
  t0: number,
  r: () => number,
  last: boolean,
): void {
  const v = voicing(def.key, chord);
  if (def.meter === 3) {
    // Valse : basse sur le 1 (jouée par addBass), accord sur 2 et 3.
    for (const beat of [1, 2]) {
      for (const p of v) {
        notes.push({ beat: t0 + beat, length: 0.6, pitch: p, velocity: 0.4, instrument: def.comp });
      }
    }
    return;
  }
  // Accords plaqués avec quelques anticipations, jamais deux fois tout à fait pareil.
  const hits: [number, number][] = last
    ? [[0, 4]]
    : r() < 0.5
      ? [
          [0, 1.5],
          [2.5, 1.5],
        ]
      : [
          [0, 2],
          [2, 1],
          [3.5, 0.5],
        ];
  for (const [start, len] of hits) {
    for (const p of v) {
      notes.push({
        beat: swingBeat(def, t0 + start),
        length: len,
        pitch: p,
        velocity: 0.35 + r() * 0.12,
        instrument: def.comp,
      });
    }
  }
}

function addBass(
  notes: Note[],
  def: PieceDef,
  chord: Chord,
  next: Chord,
  t0: number,
  r: () => number,
): void {
  const root = fold(def.key + chord.root, 34);
  const fifth = root + 7;
  if (def.meter === 3) {
    notes.push({
      beat: t0,
      length: 0.9,
      pitch: r() < 0.7 ? root : fifth - 12,
      velocity: 0.75,
      instrument: 'bass',
    });
    return;
  }
  const target = fold(def.key + next.root, 34);
  // Basse marchante : fondamentale, notes de l'accord, puis approche chromatique.
  const third = root + (chord.tones[1] ?? 4);
  const line = def.swing
    ? [root, r() < 0.5 ? third : fifth, fifth, target + (r() < 0.5 ? 1 : -1)]
    : [root, root, fifth, r() < 0.5 ? root + 12 : fifth];
  line.forEach((p, k) => {
    if (!def.swing && k === 1 && r() < 0.5) return;
    notes.push({
      beat: t0 + k,
      length: 0.9,
      pitch: p,
      velocity: k === 0 ? 0.8 : 0.6,
      instrument: 'bass',
    });
  });
}

function addDrums(notes: Note[], def: PieceDef, t0: number, r: () => number, intro: boolean): void {
  if (intro) return;
  const m = def.meter;
  if (m === 3) {
    notes.push({ beat: t0, length: 0.3, pitch: 0, velocity: 0.35, instrument: 'kick' });
    for (const b of [1, 2]) {
      notes.push({ beat: t0 + b, length: 0.2, pitch: 0, velocity: 0.3, instrument: 'brush' });
    }
    return;
  }
  notes.push({ beat: t0, length: 0.3, pitch: 0, velocity: 0.45, instrument: 'kick' });
  if (r() < 0.4)
    notes.push({ beat: t0 + 2.5, length: 0.3, pitch: 0, velocity: 0.3, instrument: 'kick' });
  for (let b = 0; b < m; b++) {
    const accent = b % 2 === 1;
    notes.push({
      beat: t0 + b,
      length: 0.25,
      pitch: 0,
      velocity: accent ? 0.5 : 0.25,
      instrument: 'brush',
    });
    if (r() < 0.6) {
      notes.push({
        beat: swingBeat(def, t0 + b + 0.5),
        length: 0.15,
        pitch: 0,
        velocity: 0.18,
        instrument: 'brush',
      });
    }
  }
}
