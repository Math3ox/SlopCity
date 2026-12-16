"""Planche des réseaux de SlopCity, style français : centrale thermique (3×3) et station de pompage
avec château d'eau (2×2), au pixel près, avec les primitives de batiments.py.

Cases de CELL_W × CELL_H px, coin nord du bâtiment en (OX, OY) (même format que services.png) :
colonne 0 = centrale, colonne 1 = pompe à eau.

Usage : python3 tools/art/reseaux.py src/assets/reseaux.png  (numpy et Pillow requis)
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import (FH, P, Z0, chimney_stack, cylinder, dark, facade, flat_roof, gable_end,  # noqa: E402
                       hip_roof, nid, sbox, shadow, stack, tree, walls, C)
from isopix import hexc  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
import services as SV  # noqa: E402

P.update({k: hexc(v) for k, v in dict(
    tour='c9c5ba', tour_d='a8a498', vapeur='eeeeea', vapeur2='d8d8d4', eau='3f7fa8', eau_l='7cb4d4',
).items()})


def cooling_tower(cx, cy, r0, rmin, r1, h):
    """Tour de refroidissement en hyperboloïde, tranches d'un pixel, panache de vapeur."""
    oid = nid()
    steps = int(h * 2 * B.S)
    for k in range(steps):
        t = k / steps
        r = rmin + (r0 - rmin) * ((1 - t / 0.75) ** 2 if t < 0.75 else 0) + (r1 - rmin) * (
            ((t - 0.75) / 0.25) ** 2 if t > 0.75 else 0)
        z = Z0 + h * t

        def sh(tt, row, k=k):
            if tt == -1:
                return P['tour'] if k < steps - 1 else dark(P['iron'], 1.0)
            c = P['tour'] if tt < 0.45 else (P['tour_d'] if tt < 0.75 else dark(P['tour_d'], 0.85))
            return dark(c, 0.92) if k % 9 == 0 else c
        C.cv.cylinder(cx, cy, z, z + h / steps + 0.01, r, sh, oid)
    # ouverture sombre au sommet
    C.cv.cylinder(cx, cy, Z0 + h, Z0 + h + 0.02, r1 * 0.85, lambda tt, row: dark(P['iron'], 0.9), oid)
    shadow(cx - r0, cy - r0, 2 * r0, 2 * r0, h)
    # panache de vapeur : nuages ronds qui montent en s'étirant vers la droite
    for (dx, dy, dz, rr) in ((0.3, -0.3, 2.4, r1 * 1.0), (1.8, -1.8, 5.6, r1 * 1.15), (3.6, -3.4, 8.8, r1 * 0.9)):
        puff(cx + dx, cy + dy, Z0 + h + dz, rr)


def puff(x, y, z, r):
    """Boule de vapeur plate (dessinée à l'écran), éclairée en haut à gauche, bord irrégulier."""
    cv = C.cv
    oid = nid()
    px, py = cv.proj(x, y, z)
    d0 = cv.depth_of(x, y, z) + 50
    rp = int(r * 2 * B.S)
    ry = int(rp * 0.7)
    for yy in range(-ry, ry + 1):
        for xx in range(-rp, rp + 1):
            q = (xx / rp) ** 2 + (yy / ry) ** 2
            edge = 1 - 0.12 * (((xx * 7 + yy * 13) % 5) / 4)
            if q <= edge:
                t = (xx / rp + yy / ry) / 2
                c = P['vapeur'] if t < 0.05 else (P['vapeur2'] if t < 0.45 else dark(P['vapeur2'], 0.9))
                cv.put(round(px) + xx, round(py) + yy, d0, c, oid)


def centrale():
    n = 3
    SV.lot(n, lambda u, v, px, py: SV.asphalt(u, v, px, py) if v > 38 else SV.pave(u, v, px, py))
    # Salle des machines en brique à grandes baies, toit à deux pans de zinc.
    def hall(side):
        def sh(c, r, nn):
            if side == 'l' and c % 9 in (3, 4, 5) and 3 <= r <= 30:
                return P['sill'] if r == 3 else (P['win_hi'] if r == 30 else P['win'])
            return B.material('brique', side, c, r)
        return sh
    o = walls(2, 2, Z0, 26, 13, 9.5, hall)
    gable_end(2, 2, 26, 13, Z0 + 9.5, 0.45, hall('r'), 'x', o)
    hip_roof(2, 2, 26, 13, Z0 + 9.5, 0.45, 'zinc', over=0.3, gable_ridge='x', oid=o)
    shadow(2, 2, 26, 13, 12)
    # Chaufferie haute et grande cheminée rayée.
    o2 = walls(28, 3, Z0, 7, 9, 15, lambda s: facade('bardage_g', s, 5, bay=6, lit=3))
    C.cv.top(28, 3, 35, 12, Z0 + 15, flat_roof(7, 9), o2)
    shadow(28, 3, 7, 9, 15)
    stack(38, 6, Z0, 34, 1.3, 'beton')
    # Deux tours de refroidissement.
    cooling_tower(9, 26, 6.2, 4.2, 4.8, 21)
    cooling_tower(24, 33, 5.6, 3.8, 4.3, 18)
    # Poste de transformation : portiques et transformateurs.
    for k in range(3):
        sbox(37 + k * 0.0, 20 + k * 4.5, Z0, 3, 2.4, 2.2, P['metal_d'], top=P['metal'])
        sbox(36.5, 20 + k * 4.5, Z0, 0.3, 0.3, 6, P['metal'])
        sbox(40.2, 20 + k * 4.5, Z0, 0.3, 0.3, 6, P['metal'])
        sbox(36.5, 20 + k * 4.5, Z0 + 6, 4, 0.3, 0.3, P['metal'])
    # Tas de charbon.
    for (x, y, r) in ((36, 40, 2.6), (41, 41.5, 2.0)):
        def zf(X, Y, x=x, y=y, r=r):
            return Z0 + np.maximum(0, 1.8 * (1 - np.sqrt((X - x) ** 2 + (Y - y) ** 2) / r))
        B.heightfield(x - r, y - r, x + r, y + r, zf,
                      lambda f, u, v, z, px, py: None if z < Z0 + 0.05 else (
                          dark((40, 38, 38), B.ROOF_SHADE[f]) if (px * 3 + py) % 5 else (66, 64, 62)),
                      nid())
    SV.tricolore(3, 44, Z0)


def pompe():
    n = 2

    def ground(u, v, px, py):
        if 17 <= u <= 29 and 18 <= v <= 28:  # bassin de décantation
            if u < 17.6 or v < 18.6 or u > 28.4 or v > 27.4:
                return P['pool_e']
            return P['eau_l'] if (px + 2 * py) % 13 == 0 else P['eau']
        if u < 15 and v > 18:
            return B.grass(px, py)
        return SV.pave(u, v, px, py)
    SV.lot(n, ground)
    # Station de pompage en pierre, toit d'ardoise, grandes fenêtres cintrées.
    st = lambda s: facade('pierre', s, 1, rdc=0, bay=7, win_h=7, lit=2)
    o = walls(17, 3, Z0, 12, 9, 2 * FH, st)
    gable_end(17, 3, 12, 9, Z0 + 2 * FH, 0.8, st('r'), 'x', o)
    hip_roof(17, 3, 12, 9, Z0 + 2 * FH, 0.8, 'ardoise', over=0.4, gable_ridge='x', oid=o)
    chimney_stack(25, 6.8, Z0 + 2 * FH, 5.2, c='brique', pots=1)
    shadow(17, 3, 12, 9, 2 * FH + 3)
    # Château d'eau « champignon » en béton : fût, cuve évasée, coupole.
    cx, cy = 7.5, 8.5
    cylinder(cx, cy, Z0, 14, 1.6, 'beton', rings=12)
    oid = nid()
    steps = 14
    for k in range(steps):  # cuve en tronc de cône
        r = 1.6 + (5.2 - 1.6) * (k + 1) / steps
        z = Z0 + 14 + 4.0 * k / steps
        C.cv.cylinder(cx, cy, z, z + 4.0 / steps + 0.01, r,
                      lambda tt, row: P['tour_d'] if tt == -1 or tt < 0.45 else dark(P['tour_d'], 0.85 if tt < 0.75 else 0.7),
                      oid)
    C.cv.cylinder(cx, cy, Z0 + 18, Z0 + 21, 5.2,
                  lambda tt, row: P['blanc'] if tt == -1 or tt < 0.45 else (dark(P['blanc'], 0.88) if tt < 0.75 else dark(P['blanc'], 0.74)),
                  oid)
    for k in range(6):  # coupole
        r = 5.2 * (1 - (k / 6) ** 2) ** 0.5
        C.cv.cylinder(cx, cy, Z0 + 21 + k * 0.25, Z0 + 21.27 + k * 0.25, max(r, 0.6),
                      lambda tt, row: P['zinc'] if tt == -1 or tt < 0.5 else P['zinc2'], oid)
    shadow(cx - 5, cy - 5, 10, 10, 22)
    tree(4, 26, 0.6)
    tree(10, 28.5, 0.55)
    tree(3, 20, 0.5)


def make(fn, n):
    SV.DRAW.append(lambda mods: fn())
    SV.SIZES.append(n)
    img = SV.make(len(SV.DRAW) - 1, 0)
    SV.DRAW.pop()
    SV.SIZES.pop()
    return img


if __name__ == '__main__':
    OUT = sys.argv[1]
    atlas = Image.new('RGBA', (SV.CELL_W * 2, SV.CELL_H), (0, 0, 0, 0))
    atlas.paste(make(centrale, 3), (0, 0))
    atlas.paste(make(pompe, 2), (SV.CELL_W, 0))
    atlas.save(OUT)
    print(atlas.size)
