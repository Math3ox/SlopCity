"""Planche « vie de la ville » de SlopCity, au pixel près, dans le style validé (à l'européenne).

Grille de cases CELL_W × CELL_H (coin nord de la case de jeu en OX, OY) :
- ligne 0 : décharge 3×3 (modules : aucun, incinérateur, bennes, les deux) ;
- ligne 1 : square 1×1, jardin à la française 2×2, terrain de pétanque 1×1, ruines calcinées 1×1 ;
- ligne 2 : flammes (3 images), sacs-poubelle sur le trottoir.

Usage : python3 tools/art/vie.py src/assets/vie.png  (numpy et Pillow requis)
"""
import os
import random
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from isopix import Canvas, hexc  # noqa: E402

OUT = sys.argv[1]
# Même chargement que services.py : palette, façades et arbres de quartier.py.
src = open(os.path.join(HERE, 'quartier.py')).read()
ns = {'__name__': 'quartier_lib'}
argv = sys.argv
sys.argv = [argv[0], '/dev/null']
exec(src.split('# ---------------------------------------------------------------- sol')[0], ns)
sys.argv = argv
exec(src.split('# ---------------------------------------------------------------- façades en pixels')[1].split('def tree(')[0], ns)
exec('def grass(' + src.split('def grass(')[1].split('cv.top(')[0], ns)
exec('def tree(' + src.split('def tree(')[1].split('def car(')[0], ns)
P, S, FH, dark = ns['P'], ns['S'], ns['FH'], ns['dark']

CELL_W, CELL_H = 360, 320
OX, OY = 180, 110
TILE = 16.0
GROUND = 1

P.update({k: hexc(v) for k, v in dict(
    gravel='c8b994', gravel2='b8a983', gravel_d='a8996f',
    box_g='2f5a2a', box_g2='26491f', box_hi='3f7236',
    lawn='5a7f34', lawn2='4f7230',
    basin='3f7f9c', basin_d='2f6680', basin_hi='9cc8d8', stone='d8d0bc', stone_d='b0a790',
    bench='6b4a2e', iron='2f3a33', lamp='e8d890',
    sand='c9b07a', sand2='b9a06a', plank='7a5634',
    plane_t='8a8a6c', plane_t2='b2b296',
    trash1='6d5d4a', trash2='8a7a5c', trash3='5b6b4b', trash4='9a6a48', trash5='4d4d52',
    fence='8e9496', fence_d='6c7174',
    benne='e8e6dc', benne_d='bdbab0', benne_g='3f7a4a', benne_g2='2f5e39',
    dozer='d8a42a', dozer_d='a87e1e',
    char='2a2622', char2='3a3430', ash='6a645c', ember='c8502a',
    bag_k='26282a', bag_k2='3a3d40', bag_g='3d5a3a', bag_g2='4f7049', bin_g='3f6a3f', bin_g2='2f5230',
    conc_l='b9b4a8', conc_r='97928a',
).items()})


def box(*a, **k):
    return ns['box'](*a, **k)


def solid(c):
    return lambda *a: c


def shadow(x, y, w, d, h):
    ns['SHADOWS'].append((x, y, w, d, h))


def lot(n, shader):
    ns['cv'].top(0.5, 0.5, n * TILE - 0.5, n * TILE - 0.5, 0.0, shader, GROUND)


def tree(x, y, s=0.6):
    ns['tree'](x, y, s)


def flat_roof(w, d):
    def sh(u, v, px, py):
        if u < 0.5 or v < 0.5 or w - u < 0.5 or d - v < 0.5:
            return P['roof_hi']
        return P['roof2'] if (px * 3 + py * 5) % 13 == 0 else P['roof']
    return sh


def vehicle(x, y, along_x, length, body, roof, stripe=None, height=0.9, cab=0.7):
    w, d = (length, 1.9) if along_x else (1.9, length)
    oid = ns['cv'].new_id()
    if stripe is None:
        bl, br = solid(body), solid(dark(body))
    else:
        bl = lambda col, row, n: stripe if row in (1, 2) else body  # noqa: E731
        br = lambda col, row, n: dark(stripe) if row in (1, 2) else dark(body)  # noqa: E731
    box(x - w / 2, y - d / 2, 0.05, w, d, height, bl, br, solid(body), oid)
    cw, cd = (min(2.2, length * 0.4), 1.6) if along_x else (1.6, min(2.2, length * 0.4))
    cx = x + (w / 2 - cw / 2 - 0.2 if along_x else 0)
    cy = y + (0 if along_x else d / 2 - cd / 2 - 0.2)
    box(cx - cw / 2, cy - cd / 2, 0.05 + height, cw, cd, cab, solid(P['win']), solid(P['win']), solid(roof), oid)


def bench(x, y, along_x=True):
    w, d = (2.0, 0.6) if along_x else (0.6, 2.0)
    box(x, y, Z, w, d, 0.5, solid(P['bench']), solid(dark(P['bench'])), solid(P['bench']))


def lamp(x, y):
    oid = ns['cv'].new_id()
    box(x, y, Z, 0.2, 0.2, 4.2, solid(P['iron']), solid(P['iron']), None, oid)
    box(x - 0.25, y - 0.25, Z + 4.2, 0.7, 0.7, 0.6, solid(P['lamp']), solid(dark(P['lamp'])), solid(P['iron']), oid)


def fence_ring(x0, y0, x1, y1, h=1.0, color='iron', gaps=()):
    """Grille basse en fer forgé (barreaux tous les 2 px)."""
    c = P[color]

    def bars(col, row, n):
        return c if (col % 2 == 0 or row == 0 or row >= int(h * 2 * S) - 1) else None
    cv = ns['cv']
    oid = cv.new_id()
    for (x, a, b) in ((x1, y0, y1),):
        cv.wall_x(x, a, b, Z, lambda y: Z + h, lambda col, row, n: bars(col, row, n), oid)
    cv.wall_y(y1, x0, x1, Z, lambda x: Z + h, lambda col, row, n: bars(col, row, n), oid)
    cv.wall_x(x0, y0, y1, Z, lambda y: Z + h, lambda col, row, n: bars(col, row, n), oid)
    cv.wall_y(y0, x0, x1, Z, lambda x: Z + h, lambda col, row, n: bars(col, row, n), oid)


# ---------------------------------------------------------------- décharge (3×3)
def landfill(mods):
    n = 3
    rnd = ns['rnd']

    def ground(u, v, px, py):
        if v > 40 and u < 22:  # cour d'entrée goudronnée
            return P['road2'] if (px + py) % 17 == 0 else P['road']
        h = (px * 7 + py * 13) % 23
        return P['ash'] if h < 3 else (P['sand2'] if h < 9 else P['sand'])
    lot(n, ground)
    # Montagnes d'ordures : petits blocs de couleurs mêlées, en tas étagés.
    piles = [(14, 13, 16, 13, 7.5), (31, 11, 13, 13, 6.0), (29, 28, 15, 11, 5.0), (11, 28, 11, 10, 4.0)]
    if mods & 1:
        piles = piles[:2]
    colors = ['trash1', 'trash2', 'trash3', 'trash1', 'trash4', 'trash5', 'trash2', 'bag_k', 'trash3', 'frame']
    for (cx, cy, w, d, h) in piles:
        steps = 7
        for k in range(steps):
            f = 1 - k / steps
            ww, dd = w * (0.2 + 0.8 * f) + rnd.uniform(-1, 1), d * (0.2 + 0.8 * f) + rnd.uniform(-1, 1)
            cx += rnd.uniform(-0.4, 0.4)
            cy += rnd.uniform(-0.4, 0.4)
            oid = ns['cv'].new_id()

            def top(u, v, px, py, s=k):
                return P[colors[((px // 2) * 7 + (py // 2) * 5 + (px * py) % 3 + s) % len(colors)]]

            def side(col, row, nn, s=k):
                return dark(P[colors[((col // 2) * 3 + row // 2 + s) % len(colors)]], 0.6)
            box(cx - ww / 2, cy - dd / 2, Z + h * k / steps, ww, dd, h / steps, side, side, top, oid)
        shadow(cx - w / 2, cy - d / 2, w, d, h * 0.7)
    # Clôture grillagée tout autour, portail ouvert côté route.
    fence_ring(0.8, 0.8, n * TILE - 0.8, n * TILE - 0.8, h=1.6, color='fence')
    # Bureau du gardien (préfabriqué) et pont-bascule.
    box(4, 40, Z, 6, 4, 2.6, ns['facade']('office', 'l', 6, 2), ns['facade']('office', 'r', 6, 2), flat_roof(6, 4))
    shadow(4, 40, 6, 4, 2.6)
    box(12, 42, Z, 7, 3, 0.2, solid(P['metal']), solid(P['metal_d']), solid(P['metal']))
    # Bulldozer jaune sur le tas.
    box(22, 18, Z + 0.3, 3.2, 2, 1.4, solid(P['dozer']), solid(P['dozer_d']), solid(P['dozer']))
    box(23.2, 18.3, Z + 1.7, 1.6, 1.4, 1.0, solid(P['win']), solid(P['win']), solid(P['dozer_d']))
    box(21.3, 17.8, Z + 0.3, 0.4, 2.4, 1.0, solid(P['metal']), solid(P['metal_d']), solid(P['metal']))
    # Goélands : quelques pixels blancs.
    for _ in range(6):
        x, y = rnd.uniform(6, 40), rnd.uniform(6, 36)
        box(x, y, Z + rnd.uniform(6, 9), 0.5, 0.2, 0.1, solid(P['frame']), solid(P['frame']), solid(P['frame']))
    if mods & 1:  # incinérateur : halle en béton et haute cheminée
        x0, y0, w, d, h = 22, 24, 18, 14, 3 * FH
        ribs_l = lambda col, row, nn: P['conc_r'] if col % 6 == 0 else (P['win'] if 22 <= row <= 24 else P['conc_l'])  # noqa: E731
        ribs_r = lambda col, row, nn: dark(P['conc_r'], 0.85) if col % 6 == 0 else P['conc_r']  # noqa: E731
        box(x0, y0, Z, w, d, h, ribs_l, ribs_r, flat_roof(w, d))
        # Grande porte de déchargement des bennes.
        box(x0 + 3, y0 + d, Z, 6, 0.1, 3.4, solid(P['metal_d']), solid(P['metal_d']), None)
        shadow(x0, y0, w, d, h)
        cv = ns['cv']

        def chimney(t, row):
            if t == -1:
                return P['char']
            if row % 14 < 2:
                return P['tile_l'] if t < 0.5 else P['tile_r']  # bagues rouges
            return P['conc_l'] if t < 0.45 else P['conc_r']
        cv.cylinder(37, 28, Z, Z + 22, 1.4, chimney, cv.new_id())
        shadow(36, 27, 2, 2, 22)
    if mods & 2:  # bennes à ordures blanches et vertes (comme en France)
        for k in range(3):
            vehicle(26 + k * 0.1, 41.5 - 0 * k, True, 6.5, P['benne'], P['benne_d'],
                    stripe=P['benne_g'], height=1.6, cab=0.6) if k == 0 else \
                vehicle(30 + k * 4.2, 33 if mods & 1 else 34, False, 6, P['benne'], P['benne_d'],
                        stripe=P['benne_g'], height=1.6, cab=0.6)


# ---------------------------------------------------------------- square (1×1)
def square(_mods):
    def ground(u, v, px, py):
        cu, cv_ = u - 8, v - 8
        if abs(cu) < 1.2 or abs(cv_) < 1.2 or abs(cu * cu + cv_ * cv_ - 16) < 4:
            return P['gravel2'] if (px + py) % 9 == 0 else P['gravel']
        if u < 0.6 or v < 0.6 or u > 15.4 or v > 15.4:
            return P['curb']
        return ns['grass'](u, v, px, py)
    lot(1, ground)
    # Massif fleuri au centre.
    for k, c in enumerate(('awn_r', 'lamp', 'awn_r')):
        box(7.2 + k * 0.5, 7.2 + k * 0.5, Z, 1.6 - k, 1.6 - k, 0.3 + k * 0.15, solid(P[c]), solid(dark(P[c])), solid(P[c]))
    bench(2.5, 6.3, False)
    bench(6.3, 2.5, True)
    bench(12.6, 9.0, False)
    lamp(5.5, 10.5)
    for (tx, ty) in ((3, 3), (12.5, 3.5), (3.5, 12.5), (12.5, 12.5)):
        tree(tx, ty, 0.55)
    fence_ring(0.6, 0.6, 15.4, 15.4, h=0.6, gaps=())


# ---------------------------------------------------------------- jardin à la française (2×2)
def garden(_mods):
    n = 2
    L = n * TILE

    def ground(u, v, px, py):
        cu, cv_ = u - L / 2, v - L / 2
        r2 = cu * cu + cv_ * cv_
        if u < 0.6 or v < 0.6 or u > L - 0.6 or v > L - 0.6:
            return P['curb']
        if r2 < 16:  # bassin
            return None
        if r2 < 25:
            return P['stone'] if (px + py) % 6 else P['stone_d']
        # Grandes allées en croix et allée de ceinture.
        if abs(cu) < 1.6 or abs(cv_) < 1.6 or u < 3 or v < 3 or u > L - 3 or v > L - 3 or r2 < 49:
            return P['gravel2'] if (px * 3 + py) % 11 == 0 else P['gravel']
        # Parterres de broderie : buis taillés en motifs, gazon entre.
        qu, qv = abs(cu) - 1.6, abs(cv_) - 1.6
        if qu < 0.8 or qv < 0.8 or qu > 10.6 or qv > 10.6:
            return P['box_g']
        pat = (int(qu) + int(qv)) % 4 == 0 or abs(qu - qv) < 0.7
        if pat:
            return P['box_hi'] if (px + py) % 5 == 0 else P['box_g']
        return P['lawn'] if (px // 2 + py) % 7 else P['lawn2']
    lot(n, ground)
    cv = ns['cv']
    # Bassin rond et jet d'eau.

    def basin(u, v, px, py):
        cu, cv_ = u - L / 2, v - L / 2
        if cu * cu + cv_ * cv_ >= 16:
            return None
        return P['basin_hi'] if (px * 5 + py * 3) % 17 == 0 else P['basin']
    cv.top(L / 2 - 4, L / 2 - 4, L / 2 + 4, L / 2 + 4, Z - 0.15, basin, GROUND)
    oid = cv.new_id()
    cv.cylinder(L / 2, L / 2, Z, Z + 1.4, 0.5, lambda t, row: P['stone'] if t == -1 or (t is not None and t < 0.5) else P['stone_d'], oid)
    cv.cylinder(L / 2, L / 2, Z + 1.4, Z + 3.2, 0.22, lambda t, row: P['basin_hi'], oid)
    # Ifs taillés en cône aux angles des parterres.
    for (x, y) in ((5, 5), (L - 5, 5), (5, L - 5), (L - 5, L - 5), (L / 2 - 5, L / 2 - 5),
                   (L / 2 + 5, L / 2 - 5), (L / 2 - 5, L / 2 + 5), (L / 2 + 5, L / 2 + 5)):
        oid = cv.new_id()
        for k in range(6):
            r = 0.9 * (1 - k / 6) + 0.15
            box(x - r, y - r, Z + k * 0.55, 2 * r, 2 * r, 0.55,
                solid(P['box_hi']), solid(P['box_g2']), solid(P['box_hi'] if k % 2 else P['box_g']), oid)
        shadow(x - 1, y - 1, 2, 2, 3)
    # Statues blanches sur socle au bout des allées.
    for (x, y) in ((L / 2, 2.2), (2.2, L / 2)):
        box(x - 0.5, y - 0.5, Z, 1, 1, 1.0, solid(P['stone_d']), solid(P['stone_d']), solid(P['stone']))
        box(x - 0.25, y - 0.25, Z + 1.0, 0.5, 0.5, 1.6, solid(P['stone']), solid(P['stone_d']), solid(P['stone']))
    for k in range(2):
        bench(L / 2 + 6 + k * 4, L - 2.4, True)
    lamp(L / 2 - 2.5, L / 2 + 6)
    lamp(L / 2 + 6, L / 2 - 2.5)
    fence_ring(0.6, 0.6, L - 0.6, L - 0.6, h=0.8)


# ---------------------------------------------------------------- terrain de pétanque (1×1)
def boules(_mods):
    def ground(u, v, px, py):
        if 2 <= u <= 14 and 3.5 <= v <= 12.5:
            if abs(u - 2) < 0.4 or abs(u - 14) < 0.4 or abs(v - 3.5) < 0.4 or abs(v - 12.5) < 0.4:
                return P['plank']
            return P['sand2'] if (px * 3 + py * 7) % 13 == 0 else P['sand']
        if u < 0.6 or v < 0.6 or u > 15.4 or v > 15.4:
            return P['curb']
        return P['gravel2'] if (px + 2 * py) % 9 == 0 else P['gravel']
    lot(1, ground)
    # Quelques boules et le cochonnet.
    for (x, y, c) in ((6, 7, 'metal'), (6.8, 7.6, 'metal'), (9.5, 8.2, 'metal_d'), (7.4, 9.0, 'metal'), (8.2, 7.9, 'awn_r')):
        box(x, y, Z, 0.35, 0.35, 0.3, solid(P[c]), solid(dark(P[c])), solid(P['frame'] if c != 'awn_r' else P[c]))
    bench(3, 14, True)
    bench(9, 14, True)
    # Platanes : grands arbres au tronc tacheté.
    for (tx, ty) in ((1.8, 2.0), (14.2, 2.0), (14.2, 14.0)):
        tree(tx, ty, 0.8)


# ---------------------------------------------------------------- ruines calcinées (1×1)
def ruins(_mods):
    rnd = ns['rnd']

    def ground(u, v, px, py):
        h = (px * 11 + py * 7) % 19
        return P['ash'] if h < 5 else (P['char2'] if h < 12 else P['char'])
    lot(1, ground)
    burnt = lambda col, row, n: P['ember'] if (col * 7 + row * 3) % 41 == 0 else (P['char2'] if row % 4 == 0 else P['char'])  # noqa: E731
    burnt_r = lambda col, row, n: P['ash'] if (col + row * 5) % 13 == 0 else P['char2']  # noqa: E731
    # Pans de murs encore debout, de hauteurs inégales, et fenêtres vides.
    for (x, y, w, d, h) in ((2, 2, 1, 10, 2.6), (2, 2, 9, 1, 3.4), (10, 2, 1, 5, 1.8), (2, 11, 4, 1, 1.4)):
        box(x, y, Z, w, d, h, burnt, burnt_r, solid(P['ash']))
        shadow(x, y, w, d, h)
    # Gravats.
    for _ in range(30):
        x, y = rnd.uniform(3, 13), rnd.uniform(3, 13)
        s = rnd.uniform(0.4, 1.1)
        c = rnd.choice(['ash', 'char2', 'brick_r2', 'roof2'])
        box(x, y, Z, s, s * 0.8, rnd.uniform(0.2, 0.7), solid(P[c]), solid(dark(P[c])), solid(P[c]))
    # Barrière de chantier rouge et blanche.
    for k in range(4):
        box(3 + k * 3, 14.3, Z, 2.6, 0.2, 0.6,
            lambda col, row, n: P['awn_r'] if (col // 3) % 2 else P['frame'], solid(P['frame_r']), solid(P['frame']))


# ---------------------------------------------------------------- sacs-poubelle (1×1, calque)
def bags(_mods):
    rnd = ns['rnd']
    # Conteneur vert et sacs entassés contre le coin avant de la case.
    for (bx, by) in ((9.0, 11.6), (12.2, 11.6)):
        box(bx, by, Z, 2.6, 1.9, 1.7, solid(P['bin_g']), solid(P['bin_g2']), solid(P['bin_g2']))
        box(bx - 0.1, by - 0.1, Z + 1.7, 2.8, 2.1, 0.25, solid(P['bin_g2']), solid(P['bin_g2']), solid(P['bin_g']))
    for _ in range(22):
        x, y = rnd.uniform(5, 15), rnd.uniform(13.6, 15.4)
        if rnd.random() < 0.3:
            x, y = rnd.uniform(13.6, 15.4), rnd.uniform(5, 13.5)
        c = rnd.choice(['bag_k', 'bag_k', 'bag_g', 'trash2'])
        hi = P['bag_k2'] if c == 'bag_k' else P['bag_g2'] if c == 'bag_g' else P['frame']
        s_ = rnd.uniform(0.9, 1.4)
        box(x - s_ / 2, y - s_ / 2, Z + rnd.choice([0, 0, 0.5]), s_, s_, 0.8, solid(P[c]), solid(dark(P[c])), solid(hi))


DRAW = [(landfill, 3), (square, 1), (garden, 2), (boules, 1), (ruins, 1), (bags, 1)]


def make(fn, n, mods, seed, ground_shadow=True):
    cv = Canvas(CELL_W, CELL_H, ox=OX, oy=OY, scale=S, bg=(0, 0, 0))
    ns['cv'] = cv
    ns['rnd'] = random.Random(seed)
    ns['SHADOWS'] = []
    ns['Z'] = 0.05
    global Z
    Z = 0.05
    fn(mods)
    sh = np.zeros((cv.h, cv.w), bool)
    if ground_shadow:
        for (x0, y0, w, d, h) in ns['SHADOWS']:
            L_ = h * 0.5

            def mark(u, v, px, py):
                if cv.ids[py, px] <= GROUND:
                    sh[py, px] = True
                return None
            xa, ya = max(0.0, x0), max(0.0, y0 - L_ * 0.5)
            xb, yb = min(n * TILE, x0 + w + L_), min(n * TILE, y0 + d)
            cv.top(xa, ya, xb, yb, 0.06, mark, GROUND)
    painted = cv.depth > -1e8
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c))
    rgba = np.zeros((cv.h, cv.w, 4), np.uint8)
    rgba[..., :3] = cv.rgb
    rgba[..., 3] = np.where(painted, 255, 0)
    on_lot = painted & (cv.ids <= GROUND) & sh
    rgba[on_lot, :3] = (rgba[on_lot, :3] * 0.7).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA')


# ---------------------------------------------------------------- flammes (sprites plats)
FLAME = {'.': None, 'r': (178, 44, 30), 'o': (232, 112, 36), 'y': (248, 196, 72), 'w': (255, 240, 180),
         's': (70, 66, 64), 'S': (104, 98, 94), 'k': (40, 30, 28)}


def flame(frame):
    """Flammes et fumée de 96 × 160 px, base au milieu du bas. Dessinées point par point."""
    rnd = random.Random(100 + frame)
    W, H = 96, 160
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    px = img.load()
    # Fumée : boules grises qui montent en dérivant (décalées selon l'image).
    for k in range(9):
        cy = H - 50 - k * 12 - frame * 4
        cx = 48 + int(k * 2.4) + (frame - 1) * 2 + int(3 * np.sin(k + frame))
        r = 9 + int(k * 1.4)
        for yy in range(-r, r + 1):
            for xx in range(-r, r + 1):
                if xx * xx + yy * yy <= r * r and 0 <= cy + yy < H and 0 <= cx + xx < W:
                    if px[cx + xx, cy + yy][3] == 255:
                        continue
                    if (xx * 7 + yy * 3 + k) % 11 == 0:
                        continue  # volutes moins pleines
                    c = FLAME['S'] if (xx + yy) < -r // 3 else FLAME['s']
                    a_ = max(50, 190 - k * 16)
                    px[cx + xx, cy + yy] = c + (a_,)
    # Langues de feu : colonnes de hauteurs tirées au sort, du rouge au blanc vers le cœur.
    heights = [rnd.randint(16, 52) for _ in range(44)]
    for x in range(44):
        h = heights[x] * (1 - abs(x - 21.5) / 28)
        for y in range(int(h)):
            t = y / max(1, h)
            d = abs(x - 21.5) / 22
            c = 'w' if t < 0.3 and d < 0.25 else 'y' if t < 0.55 and d < 0.55 else 'o' if t < 0.85 else 'r'
            px[26 + x, H - 1 - y] = FLAME[c] + (255,)
    # Contour sombre d'un pixel, comme le reste du jeu.
    a = np.array(img)
    solid_ = a[..., 3] == 255
    edge = np.zeros_like(solid_)
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        edge |= np.roll(np.roll(solid_, dy, 0), dx, 1)
    edge &= ~solid_ & (a[..., 3] == 0)
    edge[:2, :] = False  # pas de bord recopié depuis le bas par np.roll
    a[edge] = (120, 30, 20, 255)
    return Image.fromarray(a, 'RGBA')


Z = 0.05
atlas = Image.new('RGBA', (CELL_W * 4, CELL_H * 3), (0, 0, 0, 0))
for mods in range(4):
    atlas.paste(make(landfill, 3, mods, 10 + mods), (mods * CELL_W, 0))
for k, (fn, n) in enumerate(DRAW[1:5]):
    atlas.paste(make(fn, n, 0, 20 + k), (k * CELL_W, CELL_H))
# Ligne 2 : trois images de flammes (64 × 96, coin haut à gauche de la case) puis les sacs.
for f in range(3):
    atlas.paste(flame(f), (f * CELL_W, 2 * CELL_H))
atlas.paste(make(bags, 1, 0, 40, ground_shadow=False), (3 * CELL_W, 2 * CELL_H))
atlas.save(OUT)
print(atlas.size)
