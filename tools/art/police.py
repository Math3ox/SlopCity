"""Construit la police pixel de l'interface (src/assets/slopcity-pixel.ttf) depuis police_glyphes.py.

Un pixel de glyphe = 125 unités, soit 8 pixels par em : à 16 px CSS, un pixel de glyphe fait 2 px.
Les minuscules ont leurs propres dessins ; une minuscule sans dessin pointe vers sa majuscule.

Usage : pip install fonttools && python3 tools/art/police.py src/assets/slopcity-pixel.ttf
"""
import os
import sys

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from police_glyphes import DESC, G  # noqa: E402

U = 125  # unités par pixel


def glyph(rows, desc=0):
    pen = TTGlyphPen(None)
    for j, row in enumerate(rows):
        i = 0
        while i < len(row):
            if row[i] != '1':
                i += 1
                continue
            k = i
            while k < len(row) and row[k] == '1':
                k += 1
            y0 = (len(rows) - 1 - desc - j) * U
            pen.moveTo((i * U, y0))
            pen.lineTo((i * U, y0 + U))
            pen.lineTo((k * U, y0 + U))
            pen.lineTo((k * U, y0))
            pen.closePath()
            i = k
    return pen.glyph()


names = {ch: f'g{ord(ch):04X}' for ch in G}
order = ['.notdef'] + list(names.values())
glyphs = {'.notdef': glyph(G['?'])}
metrics = {'.notdef': ((len(G['?'][0]) + 1) * U, 0)}
cmap = {}
for ch, rows in G.items():
    n = names[ch]
    glyphs[n] = glyph(rows, DESC.get(ch, 0))
    metrics[n] = ((len(rows[0]) + 1) * U, 0)
    cmap[ord(ch)] = n
    low = ch.lower()
    if low != ch and len(low) == 1 and low not in G:
        cmap[ord(low)] = n
for alias, ch in {0x00A0: ' ', 0x202F: ' ', 0x2009: ' ', 0x2212: '-', 0x2013: '-', 0x2014: '-', 0x2019: "'"}.items():
    cmap[alias] = names[ch]

fb = FontBuilder(8 * U, isTTF=True)
fb.setupGlyphOrder(order)
fb.setupCharacterMap(cmap)
fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics(metrics)
fb.setupHorizontalHeader(ascent=8 * U, descent=-2 * U)
fb.setupNameTable({'familyName': 'SlopCity Pixel', 'styleName': 'Regular'})
fb.setupOS2(sTypoAscender=8 * U, sTypoDescender=-2 * U, usWinAscent=8 * U, usWinDescent=2 * U)
fb.setupPost()
fb.save(sys.argv[1])
print(sys.argv[1], len(cmap), 'caractères')
