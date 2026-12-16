"""Icônes 16x16 du son : 0 haut-parleur, 1 muet, 2 note de musique.

Planche à part (comme icones-habitants.png) pour ne pas décaler les index de icones.png.
Usage : python3 tools/art/icones_son.py src/assets/icones-son.png
"""
from icones import PAL

I = {}
I['son'] = [
"................",
"......kk........",
".....kgk....k...",
"....kggk.....k..",
"kkkkgggk..k...k.",
"kwwwgggk...k..k.",
"kwwwgggk.k..k..k",
"kwwwgggk..k.k..k",
"kwwwgggk..k.k..k",
"kwwwgggk.k..k..k",
"kwwwgggk...k..k.",
"kkkkgggk..k...k.",
"....kggk.....k..",
".....kgk....k...",
"......kk........",
"................"]
I['muet'] = [
"................",
"......kk........",
".....kgk........",
"....kggk........",
"kkkkgggk........",
"kwwwgggk.kk...kk",
"kwwwgggk..kk.kk.",
"kwwwgggk...kkk..",
"kwwwgggk...kkk..",
"kwwwgggk..kk.kk.",
"kwwwgggk.kk...kk",
"kkkkgggk........",
"....kggk........",
".....kgk........",
"......kk........",
"................"]
I['note'] = [
"................",
"......kkkkkkkk..",
"......kbbbbbbk..",
"......kkkkkkkk..",
"......k......k..",
"......k......k..",
"......k......k..",
"......k......k..",
"......k......k..",
"......k...kkkk..",
"...kkkk..kbbbk..",
"..kbbbk..kbbbk..",
"..kbbbk...kkk...",
"...kkk..........",
"................",
"................"]

ORDER = ['son', 'muet', 'note']

if __name__ == '__main__':
    import sys
    from PIL import Image
    sheet = Image.new('RGBA', (16 * len(ORDER), 16), (0, 0, 0, 0))
    for k, name in enumerate(ORDER):
        px = sheet.load()
        for j, row in enumerate(I[name]):
            for i, c in enumerate(row):
                if c != '.':
                    px[16 * k + i, j] = PAL[c] + (255,)
    sheet.save(sys.argv[1])
