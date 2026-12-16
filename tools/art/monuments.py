"""Planche des monuments de SlopCity (débloqués par les paliers de la ville), style français,
au pixel près avec les primitives de batiments.py :
hôtel de ville 3 × 3, fontaine monumentale 2 × 2, cathédrale 4 × 4, opéra 3 × 3,
arche monumentale 2 × 2, tour panoramique 2 × 2.

Une ligne par monument, une seule case ; coin nord de l'emprise en (OX, OY) dans la case (valeurs
imprimées à la fin, recopiées dans LANDMARK_CELLS de src/render/BuildingRenderer.ts).

Usage : python3 tools/art/monuments.py src/assets/monuments.png  (numpy et Pillow requis)
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import (FH, FLOOR_PX, P, Z0, C, box, cylinder, dark, facade, grass, heightfield,  # noqa: E402
                       hip_roof, mansard, nid, sbox, shadow, solid, tree, walls, car, roof_colors)
from isopix import hexc  # noqa: E402
import grands_projets as G  # noqa: E402
import numpy as np  # noqa: E402
import services as SV  # noqa: E402

P.update({k: hexc(v) for k, v in dict(
    cuivre='5f9e8a', cuivre2='4f8a78', dore='d8b040', dore2='b08a28', eau='2d5d8c', eau_l='4a7fae',
    vitrail_b='3a5fa8', vitrail_r='a8323a', vitrail_j='d8b040', banc='6b4a30', lampe='2e3236',
).items()})


def pave_place(u, v, px, py):
    """Dallage de place en pierre claire, calepinage en losange."""
    c = P['pave'] if ((px // 4) + (py // 2)) % 2 else P['pave2']
    return dark(c, 1.12)


def lamp(x, y):
    oid = nid()
    sbox(x - 0.12, y - 0.12, Z0, 0.24, 0.24, 3.6, P['lampe'], oid=oid)
    sbox(x - 0.35, y - 0.35, Z0 + 3.6, 0.7, 0.7, 0.6, P['win_lit'], top=P['lampe'], oid=oid)


def bench(x, y, along_x=True):
    if along_x:
        sbox(x, y, Z0, 2.0, 0.6, 0.5, P['banc'])
    else:
        sbox(x, y, Z0, 0.6, 2.0, 0.5, P['banc'])


def statue(x, y, z, h=2.2, c='dore'):
    oid = nid()
    sbox(x - 0.5, y - 0.5, z, 1.0, 1.0, 0.8, P['pierre2'], oid=oid)
    sbox(x - 0.3, y - 0.3, z + 0.8, 0.6, 0.6, h * 0.6, P[c], oid=oid)
    sbox(x - 0.2, y - 0.2, z + 0.8 + h * 0.6, 0.4, 0.4, h * 0.4, P[c], top=P[c + '2'] if c + '2' in P else None,
         oid=oid)


def flag(x, y, z, colors=('d_bleu', 'blanc', 'd_rouge')):
    oid = nid()
    sbox(x - 0.08, y - 0.08, z, 0.16, 0.16, 4.0, P['iron'], oid=oid)
    for k, c in enumerate(colors):
        sbox(x + 0.1 + k * 0.5, y - 0.05, z + 3.0, 0.5, 0.1, 1.0, P[c], oid=oid)


def dome(cx, cy, z, r, h, mat='cuivre', oid=None, steps=12):
    """Dôme en calotte : anneaux de cylindres de plus en plus étroits."""
    oid = oid or nid()
    c1, c2 = P[mat], P.get(mat + '2', dark(P[mat], 0.85))
    for k in range(steps):
        t = k / steps
        rr = r * math.sqrt(max(0.0, 1 - t * t))
        z0 = z + h * t
        C.cv.cylinder(cx, cy, z0, z0 + h / steps + 0.05, max(rr, 0.35),
                      lambda tt, row: dark(c1, 1.08) if tt == -1 else
                      (c1 if tt < 0.4 else (c2 if tt < 0.72 else dark(c2, 0.8))), oid)
    return oid


# ---------------------------------------------------------------- hôtel de ville (3 × 3)
def town_hall():
    def sol(u, v, px, py):
        if v > 26:
            return pave_place(u, v, px, py)
        if u < 5 or u > 43:
            return grass(px, py)
        return SV.pave(u, v, px, py)
    G.ground(3, 3, sol)
    hh = 3 * FH + 1.5
    mk = lambda s: facade('pierre', s, 3, rdc=12, lit=3, bay=7, win_h=7)
    # Corps principal et ailes en retour.
    o = walls(6, 8, Z0, 36, 14, hh, mk)
    mansard(6, 8, 36, 14, Z0 + hh, oid=o)
    shadow(6, 8, 36, 14, hh + 4)
    for x0 in (6, 34):
        ow = walls(x0, 22, Z0, 8, 6, hh, mk)
        mansard(x0, 22, 8, 6, Z0 + hh, oid=ow, dormers=False)
    # Pavillon central en avant-corps, fronton, campanile à horloge.
    oc = walls(19, 20, Z0, 10, 8, hh + 2.5,
               lambda s: facade('pierre', s, 3, rdc=14, lit=0, bay=5, win_h=8))
    hip_roof(19, 20, 10, 8, Z0 + hh + 2.5, 0.7, 'ardoise', over=0.2, oid=oc)
    sbox(21.5, 22.5, Z0 + hh + 4.5, 5, 4, 4.5, P['pierre'], top=P['zinc'])
    sbox(23.3, 26.55, Z0 + hh + 6.2, 1.4, 0.05, 1.4, P['sill'])  # cadran
    sbox(23.8, 26.6, Z0 + hh + 6.7, 0.4, 0.05, 0.4, P['iron'])
    hip_roof(21.5, 22.5, 5, 4, Z0 + hh + 9.0, 1.6, 'ardoise', over=0.3)
    sbox(23.9, 24.4, Z0 + hh + 12, 0.2, 0.2, 1.8, P['iron'])
    shadow(19, 20, 10, 8, hh + 14)
    # Perron, drapeaux, réverbères, arbres taillés.
    sbox(20, 28, Z0, 8, 1.6, 0.5, P['pierre2'])
    flag(22, 29.5, Z0)
    flag(26, 29.5, Z0)
    for x in (8, 40):
        for y in (32, 42):
            tree(x, y, 0.55)
    for x in (16, 32):
        lamp(x, 36)
    bench(20, 42)
    bench(27, 42)


# ---------------------------------------------------------------- fontaine monumentale (2 × 2)
def fountain():
    cx, cy = 16, 16

    def sol(u, v, px, py):
        d = math.hypot(u - cx, v - cy)
        if d < 9.0:
            return P['eau_l'] if (px * 7 + py * 13) % 23 == 0 else P['eau']
        if d < 10.0:
            return P['pierre2']
        if d > 14.5 and (u < 4 or u > 28 or v < 4 or v > 28):
            return grass(px, py)
        return pave_place(u, v, px, py)
    G.ground(2, 2, sol)
    # Margelle du bassin.
    oid = nid()
    C.cv.cylinder(cx, cy, Z0, Z0 + 0.7, 9.6,
                  lambda t, row: P['eau'] if t == -1 else (P['pierre'] if t < 0.5 else P['pierre2']), oid)
    # Vasques étagées et jets.
    cylinder(cx, cy, Z0 + 0.7, 2.2, 1.4, 'pierre2')
    cylinder(cx, cy, Z0 + 2.9, 0.6, 4.2, 'pierre', top=P['eau_l'])
    cylinder(cx, cy, Z0 + 3.5, 2.0, 0.8, 'pierre2')
    cylinder(cx, cy, Z0 + 5.5, 0.5, 2.4, 'pierre', top=P['eau_l'])
    cylinder(cx, cy, Z0 + 6.0, 1.6, 0.5, 'pierre2')
    statue(cx, cy, Z0 + 7.6, 2.6)
    # Jets d'eau autour (gouttes claires).
    for k in range(8):
        a = k * math.pi / 4
        x, y = cx + 7 * math.cos(a), cy + 7 * math.sin(a)
        sbox(x - 0.15, y - 0.15, Z0 + 0.7, 0.3, 0.3, 1.6, P['eau_l'], top=P['blanc'])
    for (x, y) in ((3, 3), (29, 3), (3, 29), (29, 29)):
        tree(x, y, 0.6)
    bench(13, 28.5)
    bench(28.5, 13, False)
    lamp(26, 27)


# ---------------------------------------------------------------- cathédrale (4 × 4)
def cathedral():
    def sol(u, v, px, py):
        if v > 54:
            return pave_place(u, v, px, py)
        return grass(px, py) if (u < 8 or u > 56) else SV.pave(u, v, px, py)
    G.ground(4, 4, sol)

    def gothic(mat='pierre', rows_win=(6, 40), bay=8):
        def mk(side):
            def sh(col, row, n):
                base = B.material(mat, side, col, row)
                k = col % bay
                if rows_win[0] <= row <= rows_win[1] and 3 <= k <= 4:
                    # Lancettes : vitraux sombres à pointe.
                    if row > rows_win[1] - 3 and k == 4:
                        return base
                    c = P['vitrail_b'] if (row // 5 + col) % 3 else P['vitrail_r']
                    return dark(c, 1.0 if side == 'l' else 0.8)
                if k == 0:
                    return dark(base, 0.9)  # contreforts
                return base
            return sh
        return mk

    nave_h = 15.0
    # Nef (axe y), du chœur au fond jusqu'à la façade à l'avant.
    on = walls(22, 6, Z0, 20, 44, nave_h, gothic(rows_win=(10, 44)))
    hip_roof(22, 6, 20, 44, Z0 + nave_h, 1.1, 'ardoise', over=0.3, oid=on, gable_ridge='y')
    shadow(22, 6, 20, 44, nave_h + 10)
    # Bas-côtés.
    for x0 in (16, 42):
        oa = walls(x0, 10, Z0, 6, 38, 8.0, gothic(rows_win=(6, 22), bay=7))
        hip_roof(x0, 10, 6, 38, Z0 + 8.0, 0.6, 'ardoise', over=0.2, oid=oa,
                 gable_ridge='y' if False else None)
    # Transept (axe x).
    ot = walls(10, 18, Z0, 44, 12, nave_h, gothic(rows_win=(10, 44)))
    hip_roof(10, 18, 44, 12, Z0 + nave_h, 1.1, 'ardoise', over=0.3, oid=ot, gable_ridge='x')
    # Chevet arrondi.
    cylinder(32, 7, Z0, 12.0, 8.5, 'pierre2', top=P['ardoise'])
    # Flèche à la croisée.
    oid = nid()
    sbox(29.5, 21.5, Z0 + nave_h + 5.0, 5, 5, 6, P['zinc'], oid=oid)

    def spire(X, Y):
        return Z0 + nave_h + 11 + 22 * (1 - np.maximum(np.abs(X - 32), np.abs(Y - 24)) / 2.5)
    heightfield(29.5, 21.5, 34.5, 26.5, spire, roof_colors('zinc'), oid)
    shadow(29.5, 21.5, 5, 5, nave_h + 30)
    # Façade : deux tours carrées, rose et portails.
    hf = 24.0

    def front(side):
        def sh(col, row, n):
            base = B.material('pierre', side, col, row)
            cxp = n / 2
            # Portail central en arc.
            if row < 22 and abs(col - cxp) < 7 - max(0, row - 15) * 0.8:
                return dark(P['door'], 0.9) if abs(col - cxp) < 5 - max(0, row - 15) * 0.8 else dark(base, 0.8)
            # Rose.
            d = math.hypot(col - cxp, row - 38)
            if d < 10:
                if d < 1.5 or abs(d - 6) < 0.6:
                    return P['pierre2']
                a = math.atan2(row - 38, col - cxp)
                if int((a + math.pi) / (math.pi / 6)) % 2 == 0 and d > 2:
                    return dark(P['vitrail_b'], 1.0 if side == 'l' else 0.8)
                return dark(P['vitrail_r'] if d < 6 else P['vitrail_j'], 1.0 if side == 'l' else 0.8)
            if abs(d - 10.5) < 0.8:
                return dark(base, 0.85)
            if row in (26, 52):
                return dark(base, 0.88)  # galeries
            return base
        return sh
    walls(26, 50, Z0, 12, 6, hf, front)
    for x0 in (16, 38):
        def tower(side, x0=x0):
            def sh(col, row, n):
                base = B.material('pierre', side, col, row)
                if 60 <= row <= 80 and col % 6 in (2, 3):
                    return P['iron']  # abat-son du beffroi
                if row < 20 and 3 <= col % 10 <= 6 and row > 2:
                    return dark(P['door'], 0.9) if row < 16 else dark(base, 0.8)
                if row in (26, 52, 84):
                    return dark(base, 0.88)
                if col in (0, n - 1):
                    return dark(base, 0.9)
                return base
            return sh
        walls(x0, 46, Z0, 10, 10, hf + 1.5, tower)
        sbox(x0 - 0.2, 45.8, Z0 + hf + 1.5, 10.4, 10.4, 0.6, P['pierre2'])
        shadow(x0, 46, 10, 10, hf + 2)
    tree(4, 58, 0.7)
    tree(60, 58, 0.7)
    tree(6, 8, 0.7)
    tree(58, 6, 0.7)
    for x in (12, 52):
        lamp(x, 60)
    bench(20, 61)
    bench(42, 61)


# ---------------------------------------------------------------- opéra (3 × 3)
def opera():
    def sol(u, v, px, py):
        if v > 34:
            return pave_place(u, v, px, py)
        return SV.pave(u, v, px, py)
    G.ground(3, 3, sol)
    hh = 3 * FH + 2.0
    mk = lambda s: facade('pierre', s, 3, rdc=14, lit=7, bay=6, win_h=8)
    # Corps du théâtre, cage de scène au fond, dôme de la salle.
    ob = walls(6, 6, Z0, 36, 24, hh, mk)
    sbox(5.8, 5.8, Z0 + hh, 36.4, 24.4, 0.6, P['pierre2'], top=P['zinc'])
    os_ = walls(12, 4, Z0 + hh, 24, 10, 6.0, lambda s: facade('pierre', s, 1, lit=0, bay=8, win_h=4))
    hip_roof(12, 4, 24, 10, Z0 + hh + 6, 0.9, 'cuivre', over=0.2, oid=os_, gable_ridge='x')
    dome(24, 20, Z0 + hh + 0.6, 7.5, 6.5)
    sbox(23.6, 19.6, Z0 + hh + 7.0, 0.8, 0.8, 1.6, P['dore'])
    shadow(6, 6, 36, 24, hh + 8)
    # Loggia à colonnes sur la façade avant (+y), attique, statues dorées.
    for k in range(9):
        x = 8.5 + k * 3.9
        sbox(x, 30.4, Z0 + 1.2, 0.9, 0.9, hh - 2.4, P['pierre'], top=P['pierre2'])
    sbox(6, 30, Z0, 36, 2.4, 1.2, P['pierre2'])  # marches
    sbox(6, 30, Z0 + hh - 1.2, 36, 2.2, 1.8, P['pierre'], top=P['zinc'])
    for x in (7.5, 40.5):
        statue(x, 31, Z0 + hh + 0.6, 3.0)
    statue(24, 31, Z0 + hh + 0.6, 3.6)
    # Lampadaires et place.
    for x in (8, 18, 30, 40):
        lamp(x, 40)
    for x in (4, 44):
        tree(x, 44, 0.6)
    car(14, 45, True)
    car(30, 45, True)


# ---------------------------------------------------------------- arche monumentale (2 × 2)
def arch():
    def sol(u, v, px, py):
        d = math.hypot(u - 16, v - 16)
        if d > 15 and (u < 3 or u > 29 or v < 3 or v > 29):
            return grass(px, py)
        if abs(d - 12.5) < 0.5:
            return P['pierre2']
        return pave_place(u, v, px, py)
    G.ground(2, 2, sol)
    H = 23.0
    w, d = 18.0, 8.0
    x0, y0 = 16 - w / 2, 16 - d / 2

    def stone(side):
        def sh(col, row, n):
            base = B.material('pierre', side, col, row)
            if row in (24, 60, 66):
                return dark(base, 0.85)
            # Bas-reliefs sur les piles.
            if 30 <= row <= 54 and (6 <= col <= 14 or n - 15 <= col <= n - 7):
                return dark(base, 0.92) if (col + row) % 5 else dark(base, 0.8)
            return base
        return sh
    # Deux piles, voûte et attique : on voit le passage à travers la face avant.
    pw = 5.5
    o = nid()
    walls(x0, y0, Z0, pw, d, H * 0.68, stone, oid=o)
    walls(x0 + w - pw, y0, Z0, pw, d, H * 0.68, stone, oid=o)
    # Voûte en plein cintre : tranches de plus en plus basses vers le centre.
    span = w - 2 * pw
    n = 24
    for k in range(n):
        t = (k + 0.5) / n
        xa = x0 + pw + span * k / n
        zc = Z0 + H * 0.52 + (span / 2) * math.sqrt(max(0.0, 1 - (2 * t - 1) ** 2)) * 0.6
        box(xa, y0, zc, span / n + 0.02, d, Z0 + H * 0.68 - zc, solid(B.material('pierre', 'l', 0, 3)),
            solid(B.material('pierre', 'r', 0, 3)), None, oid=o)
    walls(x0, y0, Z0 + H * 0.68, w, d, H * 0.32, stone,
          top=lambda u, v, px, py: P['pierre2'], oid=o)
    sbox(x0 - 0.3, y0 - 0.3, Z0 + H * 0.68 - 0.6, w + 0.6, d + 0.6, 0.6, P['pierre2'], oid=o)
    shadow(x0, y0, w, d, H)
    for x in (x0 + 2, x0 + w - 2):
        flag(x, y0 + d + 2.5, Z0)
    for (x, y) in ((3, 3), (29, 3), (3, 29), (29, 29)):
        tree(x, y, 0.55)
    lamp(16, 27)


# ---------------------------------------------------------------- tour panoramique (2 × 2)
def tower():
    def sol(u, v, px, py):
        d = math.hypot(u - 16, v - 16)
        if d < 7:
            return pave_place(u, v, px, py)
        if (int(u) + int(v)) % 9 == 0 and d < 13:
            return P['gravel']
        return grass(px, py)
    G.ground(2, 2, sol)
    cx, cy = 16, 16
    # Socle, fût en béton, nacelle vitrée, mât d'antenne.
    cylinder(cx, cy, Z0, 4.0, 6.0, 'beton2', top=P['roof'])
    cylinder(cx, cy, Z0 + 4.0, 52.0, 2.2, 'beton', rings=40)
    oid = nid()
    zr = Z0 + 50.0
    C.cv.cylinder(cx, cy, zr, zr + 1.2, 6.5,
                  lambda t, row: P['beton'] if t == -1 else (P['beton'] if t < 0.5 else P['beton2']), oid)
    C.cv.cylinder(cx, cy, zr + 1.2, zr + 4.4, 6.0,
                  lambda t, row: P['roof_hi'] if t == -1 else
                  (P['win_lit'] if (row * 7 + int(t * 40)) % 23 == 0 else
                   (P['verre_hi'] if row == 2 else (P['verre2'] if t < 0.5 else P['verre']))), oid)
    C.cv.cylinder(cx, cy, zr + 4.4, zr + 5.4, 6.6,
                  lambda t, row: P['beton'] if t == -1 else (P['beton'] if t < 0.5 else P['beton2']), oid)
    cylinder(cx, cy, zr + 5.4, 3.0, 3.0, 'beton2', top=P['roof'])
    cylinder(cx, cy, zr + 8.4, 16.0, 0.45, 'metal', rings=6)
    sbox(cx - 0.2, cy - 0.2, zr + 24.4, 0.4, 0.4, 0.6, P['d_rouge'])
    shadow(cx - 3, cy - 3, 6, 6, 70)
    for (x, y) in ((4, 4), (28, 4), (4, 28), (28, 28), (10, 27), (27, 10)):
        tree(x, y, 0.55)
    bench(14, 24)


KINDS = [
    # (nom, w, h, place en haut en px, fonction)
    ('mairie', 3, 3, 190, town_hall),
    ('fontaine', 2, 2, 90, fountain),
    ('cathedrale', 4, 4, 250, cathedral),
    ('opera', 3, 3, 170, opera),
    ('arche', 2, 2, 130, arch),
    ('tour', 2, 2, 300, tower),
]

if __name__ == '__main__':
    OUT = sys.argv[1]
    rows = []
    for k, (name, w, h, top, fn) in enumerate(KINDS):
        rows.append((name, G.render(w, h, top, fn, 100 + k)))
    from PIL import Image as Img
    width = max(c[1][0] for _, c in rows)
    height = sum(c[1][1] for _, c in rows)
    atlas = Img.new('RGBA', (width, height), (0, 0, 0, 0))
    y = 0
    for name, (img, (cw, ch, ox, oy)) in rows:
        atlas.paste(img, (0, y))
        print(f"{name}: y={y} cw={cw} ch={ch} ox={ox} oy={oy}")
        y += ch
    atlas.save(OUT)
    print(atlas.size)
