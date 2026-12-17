"""Planche de l'office du tourisme de SlopCity (2 × 2 cases), une ligne par niveau :
1 point information (kiosque), 2 office de tourisme (maison de pierre, drapeaux),
3 office classé (verrière, car de tourisme), 4 maison du tourisme (chapiteau de fête),
5 agence d'attractivité (grande roue sur la place).

Coin nord de l'emprise en (OX, OY) dans chaque case (valeurs imprimées à la fin, recopiées dans
TOURISM_CELLS de src/render/BuildingRenderer.ts).

Usage : python3 tools/art/tourisme.py src/assets/tourisme.png  (numpy et Pillow requis)
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import (FH, P, Z0, C, box, dark, facade, grass, hip_roof, mansard, nid, sbox, shadow,  # noqa: E402
                       solid, tree, walls, car)
import grands_projets as G  # noqa: E402
import monuments as M  # noqa: E402

SIGN = P['d_bleu']


def place(u, v, px, py):
    """Placette pavée devant (côtés +x et +y), gazon au fond."""
    if u < 4 and v < 4:
        return grass(px, py)
    return M.pave_place(u, v, px, py)


def info_sign(x, y, z, size=2.2, face='x'):
    """Panneau « i » bleu des offices de tourisme, face visible vers +x ou +y."""
    oid = nid()
    if face == 'x':
        sbox(x, y - size / 2, z, 0.3, size, size, SIGN, oid=oid)
        sbox(x + 0.31, y - 0.18, z + size * 0.18, 0.02, 0.36, size * 0.42, P['blanc'], oid=oid)
        sbox(x + 0.31, y - 0.18, z + size * 0.7, 0.02, 0.36, 0.36, P['blanc'], oid=oid)
    else:
        sbox(x - size / 2, y, z, size, 0.3, size, SIGN, oid=oid)
        sbox(x - 0.18, y + 0.31, z + size * 0.18, 0.36, 0.02, size * 0.42, P['blanc'], oid=oid)
        sbox(x - 0.18, y + 0.31, z + size * 0.7, 0.36, 0.02, 0.36, P['blanc'], oid=oid)


def totem(x, y):
    """Mât à panneau « i » sur la place."""
    sbox(x - 0.12, y - 0.12, Z0, 0.24, 0.24, 3.0, P['iron'])
    info_sign(x + 0.12, y, Z0 + 3.0, 1.4)


def bike_rack(x, y):
    for k in range(4):
        sbox(x + k * 0.9, y, Z0, 0.12, 1.6, 0.9, P['iron'])


def coach(x, y):
    """Car de tourisme blanc à bandes bleues, le long de +x."""
    oid = nid()
    l, w, h = 11.0, 2.5, 3.2

    def side(_s):
        def sh(col, row, n):
            if row < 3:
                return P['d_bleu']
            if 4 <= row <= 12 and col % 6 != 0:
                return P['verre'] if row > 6 else P['verre2']
            return P['truck']
        return sh
    box(x, y, Z0 + 0.4, l, w, h, side('l'), side('r'), solid(P['truck']), oid)
    for dx in (1.8, l - 2.2):
        sbox(x + dx, y + w - 0.1, Z0, 1.0, 0.2, 0.7, P['d_noir'])


def stone_house(x0, y0, w, d, floors, oid=None):
    hh = floors * FH + 1.2
    mk = lambda s: facade('pierre', s, floors, rdc=12, lit=1, bay=6, win_h=7,
                          shop=('d_bleu', 'store_b'))
    o = walls(x0, y0, Z0, w, d, hh, mk, oid=oid)
    mansard(x0, y0, w, d, Z0 + hh, oid=o)
    shadow(x0, y0, w, d, hh + 4)
    return hh


def kiosk(x0, y0):
    """Kiosque vitré à toit de zinc (niveau 1)."""
    oid = nid()
    w, d, h = 9.0, 7.0, 3.6

    def glass(_s):
        def sh(col, row, n):
            if row < 2 or col % 7 == 0:
                return P['iron']
            return P['verre_hi'] if row > 12 else P['verre2']
        return sh
    walls(x0, y0, Z0, w, d, h, glass, oid=oid)
    hip_roof(x0, y0, w, d, Z0 + h, 0.5, 'zinc', over=0.8, oid=oid)
    info_sign(x0 + w + 0.85, y0 + d / 2, Z0 + h - 0.4, 1.6)
    shadow(x0, y0, w, d, h + 2)


def marquee(x0, y0, w, d):
    """Chapiteau de fête rayé rouge et blanc, mâts et guirlandes."""
    oid = nid()
    h = 3.0

    def stripes(_s):
        def sh(col, row, n):
            return P['d_rouge'] if (col // 4) % 2 else P['blanc']
        return sh
    box(x0, y0, Z0, w, d, h, stripes('l'), stripes('r'), None, oid)
    hip_roof(x0, y0, w, d, Z0 + h, 0.9, 'tuile', over=0.4, oid=oid)
    shadow(x0, y0, w, d, h + 3)


def garland(x0, y0, x1, y1, z):
    n = int(math.hypot(x1 - x0, y1 - y0) / 1.2)
    cols = ['d_rouge', 'store_j', 'store_v', 'store_b']
    for k in range(n + 1):
        t = k / n
        sag = math.sin(t * math.pi) * 0.8
        sbox(x0 + (x1 - x0) * t - 0.15, y0 + (y1 - y0) * t - 0.15, z - sag, 0.3, 0.3, 0.3, P[cols[k % 4]])


def ferris_wheel(cx, cy, r=8.5):
    """Grande roue dans le plan y-z, vue de face depuis +x, sur un socle."""
    hub = Z0 + r + 1.6
    oid = nid()
    # Pieds en A.
    for k in range(10):
        t = k / 10
        for s in (-1, 1):
            sbox(cx - 0.4, cy + s * (r * 0.55) * (1 - t) - 0.35, Z0 + (hub - Z0) * t, 0.8, 0.7,
                 (hub - Z0) / 10 + 0.05, P['inox_d'], oid=oid)
    # Jante, rayons, nacelles.
    steps = 72
    for k in range(steps):
        a = 2 * math.pi * k / steps
        y, z = cy + r * math.cos(a), hub + r * math.sin(a)
        sbox(cx - 0.3, y - 0.45, z - 0.45, 0.6, 0.9, 0.9, P['d_bleu'], top=P['inox'], oid=oid)
    for k in range(12):
        a = 2 * math.pi * k / 12
        for j in range(1, 16):
            t = j / 16
            sbox(cx - 0.15, cy + r * t * math.cos(a) - 0.2, hub + r * t * math.sin(a) - 0.2,
                 0.3, 0.4, 0.4, P['inox'], oid=oid)
    cols = ['d_rouge', 'store_j', 'store_b', 'store_v']
    for k in range(12):
        a = 2 * math.pi * (k + 0.5) / 12
        y, z = cy + r * math.cos(a), hub + r * math.sin(a)
        sbox(cx - 0.9, y - 0.8, z - 1.9, 1.8, 1.6, 1.5, P[cols[k % 4]], top=P['blanc'])
    sbox(cx - 0.4, cy - 0.4, hub - 0.4, 0.8, 0.8, 0.8, P['iron'])
    sbox(cx - 2.0, cy - r * 0.6 - 0.5, Z0, 4.0, r * 1.2 + 1.0, 0.6, P['pierre2'])
    shadow(cx - 1, cy - r, 2, 2 * r, 2 * r + 2)


# ---------------------------------------------------------------- niveaux
def level1():
    G.ground(2, 2, place)
    kiosk(10, 10)
    totem(25, 24)
    for (x, y) in ((3, 3), (3, 12), (12, 3), (29, 6), (6, 29)):
        tree(x, y, 0.55)
    M.bench(13, 25)
    M.lamp(23, 15)
    M.lamp(15, 23)


def office(extra_floor=False):
    floors = 3 if extra_floor else 2
    hh = stone_house(4, 4, 16, 12, floors)
    info_sign(20.4, 10, Z0 + 3.2, 2.0)
    M.flag(21.5, 17.5, Z0, ('d_bleu', 'blanc', 'd_rouge'))
    M.flag(21.5, 14.0, Z0, ('d_bleu', 'store_j', 'd_bleu'))
    return hh


def level2():
    G.ground(2, 2, place)
    office()
    totem(27, 26)
    for (x, y) in ((3, 28), (28, 3), (10, 28)):
        tree(x, y, 0.55)
    M.bench(14, 26)
    M.lamp(24, 22)


def veranda(x0, y0, w, d):
    oid = nid()

    def glass(_s):
        def sh(col, row, n):
            if row < 2 or col % 5 == 0:
                return P['iron']
            return P['verre_hi'] if (row + col) % 9 == 0 else P['verre2']
        return sh
    walls(x0, y0, Z0, w, d, 3.6, glass, top=lambda u, v, px, py: P['verre_hi'] if (px + py) % 4 else
          P['iron'], oid=oid)


def level3():
    G.ground(2, 2, place)
    office()
    veranda(4, 16.5, 10, 4.5)
    coach(16, 27.5)
    bike_rack(24, 19)
    totem(27, 23)
    for (x, y) in ((3, 28), (28, 3)):
        tree(x, y, 0.55)
    M.lamp(15, 24)


def level4():
    G.ground(2, 2, place)
    office(extra_floor=True)
    veranda(4, 16.5, 10, 4.5)
    marquee(17, 18, 9, 6)
    garland(4, 23, 16, 23, Z0 + 4.2)
    garland(23, 4, 23, 16, Z0 + 4.2)
    totem(28.5, 28.5)
    coach(4, 27.5)
    M.lamp(15, 26)
    tree(28, 3, 0.55)


def level5():
    G.ground(2, 2, place)
    office(extra_floor=True)
    veranda(4, 16.5, 10, 4.5)
    ferris_wheel(27, 12, 9.5)
    marquee(14, 23, 7, 5)
    garland(4, 22, 13, 22, Z0 + 4.2)
    totem(29, 29)
    coach(2.5, 28)
    tree(22, 29, 0.5)


KINDS = [
    ('niveau-1', 150, level1),
    ('niveau-2', 150, level2),
    ('niveau-3', 150, level3),
    ('niveau-4', 160, level4),
    ('niveau-5', 240, level5),
]

if __name__ == '__main__':
    OUT = sys.argv[1]
    rows = []
    for k, (name, top, fn) in enumerate(KINDS):
        rows.append((name, G.render(2, 2, top, fn, 300 + k)))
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
