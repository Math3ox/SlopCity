"""Planche des chantiers de SlopCity : terrain de chantier, échafaudages, grue à tour, au pixel près.

Sert à l'animation de construction des bâtiments des zones (src/render/BuildingRenderer.ts).
Ligne 0, cases de 160 × 280 px, coin nord de la case de jeu en (80, 212) comme batiments.png :
  0 terrain de chantier (terre, palissade arrière, bungalow, matériaux)
  1 palissade avant (grillage de chantier sur plots)
  2-3 échafaudage, un étage (10 px), petite emprise : partie arrière, partie avant
  4-5 échafaudage, un étage, grande emprise : partie arrière, partie avant
  6 tronçon de mât de grue (10 px), pied du mât au coin nord de la case
  7 pied de grue (massif béton et premier tronçon)
Ligne 1, cases de 320 × 280 px, sommet du mât en (160, 200) : tête de grue (flèche, contre-flèche,
cabine, crochet) dans 4 directions (+x, +y, -x, -y).

Usage : python3 tools/art/chantier.py src/assets/chantier.png  (numpy et Pillow requis)
"""
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import P, C, Z0, dark, sbox, box, solid  # noqa: E402
from isopix import Canvas, hexc  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

CELL_W, CELL_H = 160, 280
OX, OY = 80, 212
S = B.S
FLOOR = 10
CRANE_W, CRANE_H = 320, 280
CRANE_OX, CRANE_OY = 160, 200
# Emprises des échafaudages (mètres dans la case de 16 m) : petite (maisons) et grande.
SMALL = (2.4, 13.6)
LARGE = (0.9, 15.1)
MAST = (0.6, 0.6)  # coin nord du mât de grue (côté 1,4 m)
MAST_W = 1.4

C_ = {k: hexc(v) for k, v in dict(
    terre='8a6a48', terre2='7a5c3c', terre3='9a7a55', ornier='6a4e33', sable='d2b27a', sable2='bf9e66',
    tube='a9aeb3', tube_d='6f757b', planche='b8894f', planche_d='8e6738', filet='5f9a52',
    grille='c4c8cb', plot='9c9a94', plot_d='7d7b75',
    jaune='e0b52a', jaune_d='a8821a', jaune_h='f0d060', lest='9a9890', lest_d='77756e', cable='2b2d30',
    bung='e8e6de', bung_d='b9b6ac', bung_b='3f6ea8', palette='a0784a', parpaing='b9b6ae',
).items()}


def proj(x, y, z=0.0, ox=OX, oy=OY):
    return ox + 2 * S * (x - y), oy + S * (x + y) - 2 * S * z


class Pix:
    """Dessin direct au pixel dans une image RGBA (lignes de Bresenham, aplats)."""

    def __init__(self, w, h):
        self.a = np.zeros((h, w, 4), np.uint8)

    def put(self, x, y, c, alpha=255):
        x, y = int(x), int(y)
        if 0 <= x < self.a.shape[1] and 0 <= y < self.a.shape[0]:
            self.a[y, x] = (*c, alpha)

    def line(self, x0, y0, x1, y1, c, alpha=255):
        x0, y0, x1, y1 = (int(round(v)) for v in (x0, y0, x1, y1))
        dx, dy = abs(x1 - x0), -abs(y1 - y0)
        sx, sy = (1 if x0 < x1 else -1), (1 if y0 < y1 else -1)
        err = dx + dy
        while True:
            self.put(x0, y0, c, alpha)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 >= dy:
                err += dy
                x0 += sx
            if e2 <= dx:
                err += dx
                y0 += sy

    def vline(self, x, y0, y1, c, alpha=255):
        for y in range(int(round(min(y0, y1))), int(round(max(y0, y1))) + 1):
            self.put(x, y, c, alpha)

    def over(self, img):
        """Pose `img` (RGBA numpy) sous ce dessin."""
        m = self.a[..., 3] > 0
        out = img.copy()
        out[m] = self.a[m]
        return out


# ---------------------------------------------------------------- terrain de chantier
def canvas():
    cv = Canvas(CELL_W, CELL_H, ox=OX, oy=OY, scale=S, bg=(0, 0, 0))
    C.cv = cv
    C.rnd = random.Random(7)
    C.shadows = []
    return cv


def to_rgba(cv):
    painted = cv.depth > -1e8
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c))
    rgba = np.zeros((cv.h, cv.w, 4), np.uint8)
    rgba[..., :3] = cv.rgb
    rgba[..., 3] = np.where(painted, 255, 0)
    return rgba


def dirt(u, v, px, py):
    if u < 0.4 or v < 0.4 or 16 - u < 0.4 or 16 - v < 0.4:
        return P['curb']
    # ornières d'engins en diagonale
    if abs((u - v) % 5.0 - 2.5) < 0.18 and 3 < u + v < 26:
        return C_['ornier']
    h = (px * 7919 + py * 104729) % 23
    if h < 3:
        return C_['terre2']
    if h < 5:
        return C_['terre3']
    return C_['terre']


def fence_side(pix, a, b, height=2.0, posts=2.0):
    """Grillage de chantier (barrière sur plots) de a à b, points (x, y) au sol en mètres."""
    (xa, ya), (xb, yb) = a, b
    L = max(abs(xb - xa), abs(yb - ya))
    n = int(L * 2 * S) + 1
    hp = int(round(height * 2 * S))
    for k in range(n + 1):
        t = k / n
        x, y = xa + (xb - xa) * t, ya + (yb - ya) * t
        px, py = proj(x, y)
        px, py = int(round(px)), int(round(py))
        for r in range(1, hp):
            if (px + r) % 2 == 0:
                pix.put(px, py - r, C_['grille'], 170)
        pix.put(px, py - hp, C_['grille'])
        pix.put(px, py - hp + 1, C_['tube_d'])
        pix.put(px, py - 1, C_['tube_d'])
    m = 0.0
    while m <= L + 1e-6:
        t = m / L
        x, y = xa + (xb - xa) * t, ya + (yb - ya) * t
        px, py = proj(x, y)
        px, py = int(round(px)), int(round(py))
        pix.vline(px, py - hp, py - 1, C_['tube'])
        pix.put(px - 1, py, C_['plot'])
        pix.put(px, py, C_['plot_d'])
        pix.put(px + 1, py, C_['plot'])
        m += posts


def site_back():
    cv = canvas()
    cv.top(0.4, 0.4, 15.6, 15.6, 0.0, dirt, B.GROUND)
    # bungalow de chantier (préfabriqué blanc, bandeau bleu) au coin est
    bx, by = 12.6, 0.9
    box(bx, by, Z0, 2.4, 5.4, 2.6, solid(C_['bung']), solid(C_['bung_d']), solid(dark(C_['bung'], 1.02)))
    sbox(bx, by, Z0 + 2.2, 2.4, 5.4, 0.3, C_['bung_b'])
    # tas de sable et palettes de parpaings près du coin ouest
    for (x, y, r) in ((1.6, 12.4, 1.4), (2.6, 13.6, 1.0)):
        def zf(X, Y, x=x, y=y, r=r):
            return Z0 + np.maximum(0.0, r * 0.9 - 0.55 * np.hypot(X - x, Y - y))

        def shf(face, u, v, z, px, py):
            return C_['sable2'] if face in ('px', 'my') or (px + py) % 7 == 0 else C_['sable']
        B.heightfield(x - r * 1.8, y - r * 1.8, x + r * 1.8, y + r * 1.8, zf, shf, B.nid())
    for (x, y) in ((4.6, 13.2), (6.2, 13.4)):
        sbox(x, y, Z0, 1.2, 1.2, 0.25, C_['palette'])
        sbox(x + 0.05, y + 0.05, Z0 + 0.25, 1.1, 1.1, 0.8, C_['parpaing'])
    rgba = to_rgba(cv)
    pix = Pix(CELL_W, CELL_H)
    fence_side(pix, (0.5, 0.5), (15.5, 0.5))
    fence_side(pix, (0.5, 0.5), (0.5, 15.5))
    return pix.over(rgba)


def site_front():
    pix = Pix(CELL_W, CELL_H)
    fence_side(pix, (15.5, 0.5), (15.5, 15.5))
    fence_side(pix, (0.5, 15.5), (15.5, 15.5))
    # portail ouvert au milieu de la façade sud-ouest : on efface 3 m de grillage
    a = pix.a
    for x in range(int(proj(6.5, 15.5)[0]), int(proj(9.5, 15.5)[0]) + 1):
        a[:, x] = 0
    return a


# ---------------------------------------------------------------- échafaudages
def scaffold(lo, hi, front):
    """Un étage d'échafaudage (10 px) autour de l'emprise [lo, hi]² : faces arrière ou avant."""
    pix = Pix(CELL_W, CELL_H)
    fh = FLOOR / (2 * S)
    if front:
        faces = [((hi, lo), (hi, hi)), ((lo, hi), (hi, hi))]
    else:
        faces = [((lo, lo), (hi, lo)), ((lo, lo), (lo, hi))]
    for k, ((xa, ya), (xb, yb)) in enumerate(faces):
        L = max(abs(xb - xa), abs(yb - ya))
        p0, p1 = proj(xa, ya), proj(xb, yb)
        # filet de protection vert, translucide, sur les faces avant
        if front:
            n = int(abs(p1[0] - p0[0]))
            for i in range(n + 1):
                t = i / max(1, n)
                px = p0[0] + (p1[0] - p0[0]) * t
                py = p0[1] + (p1[1] - p0[1]) * t
                for r in range(2, FLOOR - 1):
                    if (int(px) + r) % 3:
                        pix.put(px, py - r, C_['filet'], 90)
        # plancher (2 px, bois) et garde-corps
        pix.line(p0[0], p0[1], p1[0], p1[1], C_['planche'])
        pix.line(p0[0], p0[1] + 1, p1[0], p1[1] + 1, C_['planche_d'])
        pix.line(p0[0], p0[1] - 4, p1[0], p1[1] - 4, C_['tube'])
        # montants tous les 2,5 m et diagonales une travée sur deux
        nb = max(1, round(L / 2.5))
        for j in range(nb + 1):
            t = j / nb
            px = p0[0] + (p1[0] - p0[0]) * t
            py = p0[1] + (p1[1] - p0[1]) * t
            pix.vline(round(px), py - FLOOR, py + 1, C_['tube_d'] if front and k == 0 else C_['tube'])
            if j < nb and j % 2 == 0:
                qx = p0[0] + (p1[0] - p0[0]) * (j + 1) / nb
                qy = p0[1] + (p1[1] - p0[1]) * (j + 1) / nb
                pix.line(px, py - 1, qx, qy - FLOOR + 1, C_['tube_d'])
    _ = fh
    return pix.a


# ---------------------------------------------------------------- grue à tour
def mast_px():
    return proj(MAST[0] + MAST_W, MAST[1] + MAST_W)  # coin sud du mât


def mast_segment(base=False):
    """Tronçon de mât en treillis jaune, 10 px de haut, au coin nord de la case."""
    pix = Pix(CELL_W, CELL_H)
    xw, yw = proj(MAST[0], MAST[1] + MAST_W)  # coin ouest
    xs, ys = proj(MAST[0] + MAST_W, MAST[1] + MAST_W)  # coin sud
    xe, _ = proj(MAST[0] + MAST_W, MAST[1])  # coin est
    xw, xs, xe = round(xw), round(xs), round(xe)
    ys = round(ys)
    for x in range(xw, xe + 1):
        side_l = x <= xs
        for r in range(FLOOR):
            y = ys - r - (abs(x - xs) // 2)
            edge = x in (xw, xs, xe)
            lattice = (r + (x - xw)) % 5 == 0 or (r - (x - xw)) % 5 == 0
            if edge:
                c = C_['jaune_d'] if not side_l else C_['jaune']
            elif lattice:
                c = C_['jaune'] if side_l else C_['jaune_d']
            else:
                continue
            pix.put(x, y, c)
    if base:
        cv = canvas()
        sbox(MAST[0] - 0.6, MAST[1] - 0.6, Z0, MAST_W + 1.2, MAST_W + 1.2, 0.7, C_['lest'])
        under = to_rgba(cv)
        # le béton reste sous le mât
        m = pix.a[..., 3] > 0
        under[m] = pix.a[m]
        return under
    return pix.a


def crane_top(direction):
    """Tête de grue : flèche de 22 m, contre-flèche de 7 m avec lest, cabine, pointe, crochet."""
    pix = Pix(CRANE_W, CRANE_H)
    ox, oy = CRANE_OX, CRANE_OY
    dx, dy = {'+x': (1, 0), '+y': (0, 1), '-x': (-1, 0), '-y': (0, -1)}[direction]

    def p(m, z=0.0, side=0.0):
        # point à m mètres le long de la flèche, z mètres au-dessus du sommet du mât
        x, y = dx * m - dy * side, dy * m + dx * side
        return proj(x, y, z, ox, oy)

    jib, counter = 22.0, 7.0
    # pointe (tour au-dessus de la cabine)
    top = p(0, 4.5)
    # flèche en treillis : membrure basse et haute, zigzag
    a0, a1 = p(-0.5, 0.0), p(jib, 0.0)
    b0, b1 = p(-0.5, 0.9), p(jib, 0.6)
    pix.line(*a0, *a1, C_['jaune_d'])
    pix.line(*b0, *b1, C_['jaune'])
    n = int(jib / 1.2)
    for i in range(n):
        q0 = p(i * 1.2, 0.0)
        q1 = p((i + 0.5) * 1.2, 0.9 - 0.3 * (i / n))
        q2 = p((i + 1) * 1.2, 0.0)
        pix.line(*q0, *q1, C_['jaune'])
        pix.line(*q1, *q2, C_['jaune'])
    # contre-flèche et lest béton
    c0, c1 = p(0, 0.2), p(-counter, 0.2)
    pix.line(*c0, *c1, C_['jaune_d'])
    pix.line(c0[0], c0[1] - 1, c1[0], c1[1] - 1, C_['jaune'])
    lx, ly = p(-counter + 1.2, 0.0)
    for r in range(-5, 3):
        for c in range(-4, 5):
            col = C_['lest'] if c < 1 else C_['lest_d']
            if r == -5:
                col = dark(C_['lest'], 1.1)
            pix.put(lx + c, ly + r, col)
    # haubans depuis la pointe
    pix.line(*top, *p(jib * 0.7, 0.8), C_['cable'])
    pix.line(*top, *p(-counter + 0.5, 0.3), C_['cable'])
    # pointe en treillis
    m0, m1 = p(0, 0.0), top
    pix.line(m0[0] - 2, m0[1], m1[0], m1[1], C_['jaune_d'])
    pix.line(m0[0] + 2, m0[1], m1[0], m1[1], C_['jaune'])
    # cabine
    cx, cy = p(0.6, 0.0)
    for r in range(0, 6):
        for c in range(-3, 4):
            col = C_['bung'] if c < 1 else C_['bung_d']
            if r in (2, 3) and -2 <= c <= 2:
                col = C_['bung_b']
            pix.put(cx + c, cy + r, col)
    # chariot et crochet
    tx, ty = p(jib * 0.62, 0.0)
    pix.put(tx - 1, ty + 1, C_['cable'])
    pix.put(tx, ty + 1, C_['cable'])
    pix.put(tx + 1, ty + 1, C_['cable'])
    pix.vline(tx, ty + 2, ty + 24, C_['cable'])
    for r in range(25, 28):
        pix.put(tx - 1, ty + r, C_['orange'] if hasattr(C_, 'orange') else P['orange'])
        pix.put(tx, ty + r, P['orange'])
        pix.put(tx + 1, ty + r, dark(P['orange'], 0.8))
    return pix.a


if __name__ == '__main__':
    OUT = sys.argv[1]
    cells = [site_back(), site_front(), scaffold(*SMALL, False), scaffold(*SMALL, True),
             scaffold(*LARGE, False), scaffold(*LARGE, True), mast_segment(), mast_segment(base=True)]
    atlas = np.zeros((2 * CELL_H, 8 * CELL_W, 4), np.uint8)
    for i, c in enumerate(cells):
        atlas[0:CELL_H, i * CELL_W:(i + 1) * CELL_W] = c
    for i, d in enumerate(('+x', '+y', '-x', '-y')):
        atlas[CELL_H:2 * CELL_H, i * CRANE_W:(i + 1) * CRANE_W] = crane_top(d)
    Image.fromarray(atlas, 'RGBA').save(OUT)
    print(atlas.shape)
