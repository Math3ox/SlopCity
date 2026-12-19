"""Deuxième planche des bâtiments des zones de SlopCity (variantes 13 à 24), style français.

Même format que batiments.py (9 colonnes R, C, I × niveaux 1 à 3, 12 lignes, cases CELL_W × CELL_H),
mêmes primitives. Les bâtiments sont dans batiments2_r.py (habitat), batiments2_c.py (commerce)
et batiments2_i.py (industrie). Le jeu charge les deux planches et tire la variante parmi les 24.

Usage : python3 tools/art/batiments2.py src/assets/batiments2.png
        ONLY=R1 python3 tools/art/batiments2.py /tmp/r1.png   (une seule colonne)
"""
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments2_c import c1c, c2c, c3c  # noqa: E402
from batiments2_i import i1c, i2c, i3c  # noqa: E402
from batiments2_r import r1c, r2c, r3c  # noqa: E402

B.BUILDERS = {('R', 1): r1c, ('R', 2): r2c, ('R', 3): r3c,
              ('C', 1): c1c, ('C', 2): c2c, ('C', 3): c3c,
              ('I', 1): i1c, ('I', 2): i2c, ('I', 3): i3c}

if __name__ == '__main__':
    OUT = sys.argv[1]
    cols = [(z, lv) for z in 'RCI' for lv in (1, 2, 3)]
    only = os.environ.get('ONLY')
    if only:
        cols = [c for c in cols if f'{c[0]}{c[1]}' == only]
    atlas = Image.new('RGBA', (B.CELL_W * len(cols), B.CELL_H * B.VARIANTS), (0, 0, 0, 0))
    for ci, (z, lv) in enumerate(cols):
        for v in range(B.VARIANTS):
            atlas.paste(B.make(z, lv, v), (ci * B.CELL_W, v * B.CELL_H))
    atlas.save(OUT)
    print(atlas.size)
