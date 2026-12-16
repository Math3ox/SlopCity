import { describe, expect, it } from 'vitest';
import { ambienceMix } from './ambience';
import { PIECES, composePiece, midiToHz, voicing } from './compose';
import { DEFAULT_SETTINGS, parseSettings, sliderGain } from './settings';

describe('composition', () => {
  it('donne le la 440', () => {
    expect(midiToHz(69)).toBeCloseTo(440);
    expect(midiToHz(81)).toBeCloseTo(880);
  });

  it('pose les accords en voix serrées', () => {
    const v = voicing(60, { root: 0, tones: [0, 4, 7, 11] }, 52);
    expect(v).toEqual([52, 55, 59, 60]);
    expect(Math.max(...v) - Math.min(...v)).toBeLessThan(12);
  });

  it.each(PIECES.map((p) => [p.title, p] as const))(
    '« %s » dure entre 45 s et 2 min 30',
    (_, def) => {
      const { notes, beats } = composePiece(def, 7);
      const seconds = (beats * 60) / def.bpm;
      expect(seconds).toBeGreaterThan(45);
      expect(seconds).toBeLessThan(150);
      expect(notes.length).toBeGreaterThan(50);
      for (const n of notes) {
        expect(n.beat).toBeGreaterThanOrEqual(0);
        expect(n.beat).toBeLessThanOrEqual(beats);
        expect(n.velocity).toBeGreaterThan(0);
        expect(n.velocity).toBeLessThanOrEqual(1);
      }
      // La mélodie reste dans une tessiture chantable.
      const lead = notes.filter((n) => n.instrument === def.lead && n.length < def.meter);
      expect(lead.length).toBeGreaterThan(10);
    },
  );

  it('change la mélodie avec la graine, pas la longueur', () => {
    const def = PIECES[0];
    if (!def) throw new Error('aucun morceau');
    const a = composePiece(def, 1);
    const b = composePiece(def, 2);
    expect(a.beats).toBe(b.beats);
    expect(JSON.stringify(a.notes)).not.toBe(JSON.stringify(b.notes));
    expect(composePiece(def, 1)).toEqual(a);
  });
});

describe('réglages du son', () => {
  it('reprend les valeurs par défaut si rien ou abîmé', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{pas du json')).toEqual(DEFAULT_SETTINGS);
  });

  it('borne les volumes', () => {
    const s = parseSettings(JSON.stringify({ music: 3, sfx: -1, ambience: 'fort', muted: true }));
    expect(s.music).toBe(1);
    expect(s.sfx).toBe(0);
    expect(s.ambience).toBe(DEFAULT_SETTINGS.ambience);
    expect(s.muted).toBe(true);
  });

  it('suit une courbe de volume perçue', () => {
    expect(sliderGain(0)).toBe(0);
    expect(sliderGain(1)).toBe(1);
    expect(sliderGain(0.5)).toBeCloseTo(0.25);
  });
});

describe('ambiance', () => {
  it('fait gronder la circulation dans une grande ville vue de près', () => {
    const small = ambienceMix({ population: 50, commuters: 5, zoom: 1, paused: false });
    const big = ambienceMix({ population: 100_000, commuters: 20_000, zoom: 1, paused: false });
    expect(big.traffic).toBeGreaterThan(small.traffic);
    expect(big.birds).toBeLessThan(small.birds);
  });

  it('fait taire les oiseaux vus de haut', () => {
    const far = ambienceMix({ population: 50, commuters: 5, zoom: 0.25, paused: false });
    expect(far.birds).toBe(0);
    expect(far.wind).toBeGreaterThan(0.5);
  });
});
