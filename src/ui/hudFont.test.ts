import { describe, expect, it } from 'vitest';
import { glyphScreenPixels, hudFontSize } from './hudFont';

describe('taille du texte du HUD', () => {
  it('tombe sur des pixels entiers quel que soit le zoom de Windows', () => {
    for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
      const size = hudFontSize(dpr, 0.9);
      const screenPxPerGlyphPx = (size / 8) * 0.9 * dpr;
      expect(screenPxPerGlyphPx).toBeCloseTo(Math.round(screenPxPerGlyphPx), 6);
      expect(screenPxPerGlyphPx).toBeCloseTo(glyphScreenPixels(dpr), 6);
    }
  });

  it("garde la taille d'origine à 100 %", () => {
    expect(hudFontSize(1, 0.9) * 0.9).toBeCloseTo(16, 6);
  });
});

describe('taille « grande »', () => {
  it('un pixel de glyphe vaut 3 pixels d’écran à 100 %', () => {
    expect(glyphScreenPixels(1, 1.5)).toBe(3);
    expect(hudFontSize(1, 0.9 * 1.5, 1.5) * 0.9 * 1.5).toBeCloseTo(24, 6);
  });
});
