"""Planche des sites industriels high-tech de SlopCity (zone industrielle, niveau 4), au format
des bâtiments des zones (case de 160 × 280 px, origine en (80, 212), voir batiments.py) :
une colonne de 8 variantes : immeuble de verre, laboratoire à sheds vitrés, centre de données,
usine propre à toiture solaire, campus de R&D, salle blanche d'électronique, pépinière
d'entreprises, plateforme de biotechnologie.

Usage : python3 tools/art/tech.py src/assets/tech.png  (numpy et Pillow requis)
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import (FH, P, Z0, box, car, cylinder, dark, facade, flat_roof, grass, lot, nid,  # noqa: E402
                       sbox, shadow, solid, tree, walls, C)
from isopix import hexc  # noqa: E402
from PIL import Image  # noqa: E402

P.update({k: hexc(v) for k, v in dict(
    pv='2a3a5c', pv2='3a4f78', pv_cadre='b8bcc4', tech_w='e8ebee', tech_b='2f6fb0', tech_v='3f9a6a',
    clim='9aa0a8', clim_d='70767e', pelouse='5a8a3a',
).items()})


def solar(x0, y0, w, d, z):
    """Panneaux photovoltaïques en rangées sur un toit plat."""
    oid = nid()
    yy = y0 + 0.4
    while yy + 1.2 <= y0 + d - 0.2:
        box(x0 + 0.4, yy, z, w - 0.8, 1.1, 0.25, solid(P['pv_cadre']), solid(P['pv_cadre']),
            lambda u, v, px, py: P['pv2'] if (px + py) % 5 == 0 else P['pv'], oid)
        yy += 1.7


def clims(x0, y0, w, d, z, n=3):
    """Groupes froids sur le toit (centre de données)."""
    oid = nid()
    for k in range(n):
        for j in range(2):
            x = x0 + 0.6 + k * (w - 1.2) / n
            y = y0 + 0.6 + j * (d - 1.2) / 2
            sbox(x, y, z, (w - 1.2) / n - 0.5, (d - 1.2) / 2 - 0.5, 0.9, P['clim'], top=P['clim_d'], oid=oid)


def campus_lot():
    """Pelouse bordée d'allées, parking au bord."""
    def sh(u, v, px, py):
        if u < 0.5 or v < 0.5 or B.TILE - 1 - u < 0.5 or B.TILE - 1 - v < 0.5:
            return P['curb']
        if v > 12.5:
            return P['asphalt2'] if (px + py * 3) % 17 == 0 else P['asphalt']
        if abs(u - 8) < 0.8 or abs(v - 8) < 0.6:
            return P['pave']
        return grass(px, py)
    C.cv.top(0.5, 0.5, B.TILE - 0.5, B.TILE - 0.5, 0.0, sh, B.GROUND)


def band(mat, color, floors, pattern='glass'):
    """Façade de verre avec un bandeau de couleur en haut."""
    def mk(side):
        f = facade(mat, side, floors, pattern=pattern)

        def sh(col, row, n):
            if row >= floors * B.FLOOR_PX - 2:
                return dark(P[color], 1.0 if side == 'l' else 0.8)
            return f(col, row, n)
        return sh
    return mk


def tech(v, rnd):
    if v == 0:  # immeuble de bureaux en verre, panneaux sur le toit
        campus_lot()
        walls(2, 2, Z0, 10, 8, 4 * FH, band('tech_w', 'tech_b', 4), flat_roof(10, 8))
        solar(2, 2, 10, 8, Z0 + 4 * FH)
        shadow(2, 2, 10, 8, 4 * FH)
        car(4, 14, True)
        car(9, 14, True)
        tree(13.5, 3, 0.45)
        tree(13.5, 9, 0.45)
    elif v == 1:  # laboratoire à sheds vitrés
        lot('pave')
        walls(1.5, 2, Z0, 12, 9, 2 * FH, band('tech_w', 'tech_v', 2), None)
        B.sheds(1.5, 2, 12, 9, Z0 + 2 * FH, mat='tech_w')
        walls(10, 11.5, Z0, 3.5, 3, 3 * FH, band('tech_w', 'tech_v', 3), flat_roof(3.5, 3))
        shadow(1.5, 2, 12, 9, 2 * FH + 1.8)
        tree(3, 13.5, 0.4)
    elif v == 2:  # centre de données : boîte grise, groupes froids, clôture
        lot('asphalt')
        walls(1.5, 1.5, Z0, 13, 10, 2.2 * FH,
              lambda s: lambda col, row, n: dark(P['beton'] if (col // 4) % 2 else P['beton2'], 1.0 if s == 'l' else 0.8),
              flat_roof(13, 10))
        clims(1.5, 1.5, 13, 10, Z0 + 2.2 * FH, n=4)
        box(1.5, 11.5, Z0 + 1.0, 13, 0.1, 0.6, solid(P['tech_b']), solid(P['tech_b']), None)
        for k in range(2):
            cylinder(3 + k * 2.5, 13.8, Z0, 2.2, 0.8, 'inox', rings=3)
        shadow(1.5, 1.5, 13, 10, 2.2 * FH + 1)
    elif v == 3:  # usine propre : hall blanc à bandeau bleu, toiture solaire
        lot('pave')
        B.hall(1.2, 1.5, 13.5, 10, 7, 'bardage_w', 'flat', doors=2)
        solar(1.2, 1.5, 13.5, 10, Z0 + 7)
        box(1.2, 11.5, Z0 + 5.6, 13.5, 0.1, 0.9, solid(P['tech_b']), solid(P['tech_b']), None)
        car(10, 13.8, True)
        tree(3, 13.8, 0.4)
    elif v == 4:  # campus de R&D : deux bâtiments reliés par une passerelle
        campus_lot()
        walls(1.5, 1.5, Z0, 5.5, 9, 3 * FH, band('tech_w', 'tech_v', 3), flat_roof(5.5, 9))
        walls(9, 1.5, Z0, 5.5, 9, 4 * FH, band('tech_w', 'tech_b', 4), flat_roof(5.5, 9))
        walls(7, 4.5, Z0 + 2 * FH, 2, 2.5, FH, lambda s: facade('tech_w', s, 1, pattern='glass'), flat_roof(2, 2.5))
        solar(9, 1.5, 5.5, 9, Z0 + 4 * FH)
        shadow(1.5, 1.5, 5.5, 9, 3 * FH)
        shadow(9, 1.5, 5.5, 9, 4 * FH)
        car(6, 14, True)
    elif v == 5:  # salle blanche d'électronique : bloc haut, cuves de gaz
        lot('pave')
        walls(1.5, 1.5, Z0, 10, 10, 4 * FH,
              lambda s: lambda col, row, n: (dark(P['tech_b'], 1.0 if s == 'l' else 0.8)
                                             if 18 <= row <= 21 else dark(P['tech_w'], 1.0 if s == 'l' else 0.8)),
              flat_roof(10, 10))
        clims(2.5, 2.5, 8, 8, Z0 + 4 * FH, n=2)
        for k in range(3):
            cylinder(13.6, 3 + k * 3.2, Z0, 4.5, 1.1, 'inox', rings=4)
        shadow(1.5, 1.5, 10, 10, 4 * FH + 1)
    elif v == 6:  # pépinière d'entreprises : petits pavillons modernes
        campus_lot()
        for (x, y, h, c) in ((1.5, 1.5, 2, 'tech_b'), (8.5, 1.5, 3, 'tech_v'), (1.5, 9, 2, 'tech_v')):
            walls(x, y, Z0, 5.5, 5, h * FH, band('tech_w', c, h), flat_roof(5.5, 5))
            shadow(x, y, 5.5, 5, h * FH)
        solar(8.5, 1.5, 5.5, 5, Z0 + 3 * FH)
        tree(11, 10, 0.5)
    else:  # biotechnologie : bâtiment arrondi et serres
        campus_lot()
        cylinder(5.5, 5.5, Z0, 3 * FH, 3.8, 'tech_w', rings=10, top=P['roof'])
        oid = nid()
        for k in range(2):
            x = 9.5 + k * 2.6
            B.heightfield(x, 1.5, x + 2.4, 10,
                          lambda X, Y, x=x: Z0 + 2.2 + 0.9 * (1 - ((X - x - 1.2) / 1.2) ** 2),
                          lambda f, u, vv, z, px, py: dark(P['verre_hi'] if (px + py) % 4 == 0 else P['verre'],
                                                          B.ROOF_SHADE[f]), oid)
            walls(x, 1.5, Z0, 2.4, 8.5, 2.2, lambda s: facade('verre', s, 1, pattern='glass'), None)
        car(6, 14, True)
        tree(2.5, 12, 0.4)


VARIANTS = 8

if __name__ == '__main__':
    OUT = sys.argv[1]
    B.BUILDERS[('T', 4)] = tech
    atlas = Image.new('RGBA', (B.CELL_W, B.CELL_H * VARIANTS), (0, 0, 0, 0))
    for v in range(VARIANTS):
        atlas.paste(B.make('T', 4, v), (0, v * B.CELL_H))
    atlas.save(OUT)
    print(atlas.size)
