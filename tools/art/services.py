"""Planche des services publics de SlopCity (commissariat, pompiers, santé, école), au pixel près.

Grille : 4 colonnes (Structure 3 à 6) × 4 lignes (modules installés : aucun, module 1, module 2, les deux).
Chaque case fait CELL_W × CELL_H px ; le coin nord du bâtiment est en (OX, OY) dans la case.
Les modules se voient sur le bâtiment : voitures, antenne, camion, citerne, ambulances, aile, cars, gymnase.

Usage : python3 tools/art/services.py src/assets/services.png  (numpy et Pillow requis)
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
# Même chargement que batiments.py : palette, façades et arbres de quartier.py.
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
    police='2c4f8c', police_d='223e70', police_hi='4d78c0',
    fire='b8322a', fire_d='8e2620', door_r='c8463a', door_r2='a2362c',
    white_l='e4e0d6', white_r='bdb9ae', green='3f8a5a', green_d='2f6a44', cross='d23a32',
    court='c0703c', court2='b0652f', court_line='e8e0cc',
    bus='e0b030', bus_d='b68c22', bus_w='2f4058',
    pave='a49e90', pave2='958f82', asphalt='55565a', asphalt2='4c4d51', paint='d8d2b8',
    flag_r='c23a30', flag_w='ece6d6', flag_b='2c4f8c',
).items()})


def box(*a, **k):
    return ns['box'](*a, **k)


def solid(c):
    return lambda *a: c


def shadow(x, y, w, d, h):
    ns['SHADOWS'].append((x, y, w, d, h))


def lot(n, shader):
    ns['cv'].top(0.5, 0.5, n * TILE - 0.5, n * TILE - 0.5, 0.0, shader, GROUND)


def curb_or(n, inner):
    """Bordure claire autour du lot, puis le motif intérieur."""
    def sh(u, v, px, py):
        if u < 0.5 or v < 0.5 or n * TILE - 1 - u < 0.5 or n * TILE - 1 - v < 0.5:
            return P['curb']
        return inner(u, v, px, py)
    return sh


def banded(sh, color, rows):
    """Bandeau de couleur sur certaines lignes de pixels d'une façade."""
    return lambda col, row, n: color if row in rows else sh(col, row, n)


def flat_roof(w, d, extra=None):
    def sh(u, v, px, py):
        if extra:
            c = extra(u, v, px, py)
            if c is not None:
                return c
        if u < 0.5 or v < 0.5 or w - u < 0.5 or d - v < 0.5:
            return P['roof_hi']
        return P['roof2'] if (px * 3 + py * 5) % 13 == 0 else P['roof']
    return sh


def vehicle(x, y, along_x, length, body, roof, stripe=None, height=0.9, cab=0.7):
    """Véhicule simple : caisse, bandeau, habitacle vitré."""
    w, d = (length, 1.9) if along_x else (1.9, length)
    oid = ns['cv'].new_id()
    bl = solid(body) if stripe is None else banded(solid(body), stripe, (1, 2))
    br = solid(dark(body)) if stripe is None else banded(solid(dark(body)), dark(stripe), (1, 2))
    box(x - w / 2, y - d / 2, 0.05, w, d, height, bl, br, solid(body), oid)
    cw, cd = (min(2.2, length * 0.5), 1.6) if along_x else (1.6, min(2.2, length * 0.5))
    box(x - cw / 2, y - cd / 2, 0.05 + height, cw, cd, cab, solid(P['win']), solid(P['win']), solid(roof), oid)


def flagpole(x, y, z):
    oid = ns['cv'].new_id()
    box(x, y, z, 0.25, 0.25, 9, solid(P['metal']), solid(P['metal_d']), None, oid)
    for k, c in enumerate(('flag_b', 'flag_w', 'flag_r')):
        box(x + 0.25, y + 0.1 + k * 0.9, z + 7.4, 0.05, 0.9, 1.6, solid(P[c]), solid(dark(P[c])), None, oid)


# ---------------------------------------------------------------- commissariat (2×2)
def police(mods):
    n = 2
    lot(n, curb_or(n, lambda u, v, px, py: (
        ns['grass'](u, v, px, py) if v > 26 and u < 16 else
        (P['paint'] if (v > 18 and int(u) % 4 == 0 and u > 17) else
         (P['asphalt2'] if (px + py) % 17 == 0 else P['asphalt'])) if u > 16 else
        (P['pave2'] if (px + 2 * py) % 28 == 0 else P['pave']))))
    # Bâtiment principal : 2 étages de briques, bandeau bleu sous la corniche.
    x0, y0, w, d, h = 3, 3, 13, 18, 2 * FH + 1
    fl = banded(ns['facade']('stucco2', 'l', 10, 3), P['police'], range(20, 23))
    fr = banded(ns['facade']('stucco2', 'r', 10, 3), P['police_d'], range(20, 23))
    box(x0, y0, Z, w, d, h, fl, fr, flat_roof(w, d))
    shadow(x0, y0, w, d, h)
    # Porche d'entrée bleu sur la face éclairée.
    box(6, 21, Z, 5, 2, 3.2, solid(P['police']), solid(P['police_d']), solid(P['police_hi']))
    flagpole(4.5, 25, Z)
    ns['tree'](8, 28, 0.55)
    ns['tree'](13, 28.5, 0.5)
    top = Z + h
    if mods & 1:  # voitures de patrouille : garage et trois voitures
        box(18, 3, Z, 11, 8, 3.6, banded(solid(P['off_l']), P['police'], (8, 9, 10)),
            solid(P['off_r']), flat_roof(11, 8))
        shadow(18, 3, 11, 8, 3.6)
        for k in range(3):
            vehicle(19.2 + k * 4, 20, False, 4, P['white_l'], P['police'], stripe=P['police'])
    if mods & 2:  # vidéosurveillance : antenne et paraboles sur le toit
        oid = ns['cv'].new_id()
        box(5, 5, top, 0.5, 0.5, 10, solid(P['metal']), solid(P['metal_d']), None, oid)
        box(4.6, 4.6, top + 10, 1.3, 1.3, 0.4, solid(P['police']), solid(P['police_d']), solid(P['police_hi']), oid)
        for (cx, cy) in ((10, 8), (12, 14)):
            ns['cv'].cylinder(cx, cy, top, top + 1.2, 1.1,
                              lambda t, row: P['white_l'] if t == -1 or t < 0.5 else P['white_r'],
                              ns['cv'].new_id())
        box(8, 15, top, 4, 3, 1.4, solid(P['metal']), solid(P['metal_d']), solid(P['roof_hi']))
        shadow(5, 5, 1, 1, 10)


# ---------------------------------------------------------------- caserne de pompiers (2×2)
def fire(mods):
    n = 2
    lot(n, curb_or(n, lambda u, v, px, py: (
        P['paint'] if (v > 19.5 and v < 20 and u < 22) else
        (P['pave2'] if (px + 2 * py) % 23 == 0 else P['pave']))))
    x0, y0, w, d, h = 3, 3, 20, 15, 2 * FH + 2

    # Façade éclairée : trois grandes portes rouges au rez-de-chaussée.
    brick_l = ns['facade']('brick', 'l', 10, 5)

    def front(col, row, nc):
        if row < 15:
            c = col % 22
            if 3 <= c <= 18:
                if row == 14:
                    return P['frame']
                return P['door_r2'] if row % 3 == 0 else P['door_r']
            return P['brick_l2'] if row % 2 == 0 else P['brick_l']
        return brick_l(col, row - 6, nc)
    box(x0, y0, Z, w, d, h, front, ns['facade']('brick', 'r', 10, 5), flat_roof(w, d))
    shadow(x0, y0, w, d, h)
    # Tour de séchage des tuyaux.
    box(23, 3, Z, 5, 5, 12, ns['facade']('brick', 'l', 10, 2), ns['facade']('brick', 'r', 10, 2),
        flat_roof(5, 5))
    shadow(23, 3, 5, 5, 12)
    # Petite sirène rouge sur le toit.
    box(6, 6, Z + h, 1.2, 1.2, 1.2, solid(P['fire']), solid(P['fire_d']), solid(P['door_r']))
    if mods & 1:  # camion grande échelle devant la caserne
        vehicle(12, 24.5, True, 9, P['fire'], P['fire_d'], stripe=P['white_l'], height=1.4, cab=0.9)
        box(9, 24, Z + 1.6, 6.5, 0.9, 0.5, solid(P['metal']), solid(P['metal_d']), solid(P['metal']))
    if mods & 2:  # citerne de réserve à l'arrière
        def tank(t, row):
            if t == -1:
                return P['door_r']
            if row % 6 == 0:
                return P['fire_d']
            return P['door_r'] if t < 0.4 else (P['fire'] if t < 0.75 else P['fire_d'])
        ns['cv'].cylinder(27, 13, Z, Z + 6, 2.4, tank, ns['cv'].new_id())
        shadow(25, 11, 4.5, 4.5, 6)


# ---------------------------------------------------------------- centre de santé (2×2)
def health(mods):
    n = 2
    lot(n, curb_or(n, lambda u, v, px, py: (
        ns['grass'](u, v, px, py) if (u > 22 and v > 24) else
        (P['pave2'] if (px + 2 * py) % 28 == 0 else P['pave']))))
    x0, y0, w, d, h = 3, 3, 15, 15, 3 * FH + 1

    def wall(side):
        base = P['white_l'] if side == 'l' else P['white_r']
        green = P['green'] if side == 'l' else P['green_d']

        def sh(col, row, nc):
            fl, r = divmod(row, 10)
            if r == 0:
                return green  # bandeau vert à chaque étage
            if fl >= 1 and 3 <= r <= 7 and col % 5 in (2, 3):
                return P['win_hi'] if r == 7 else P['win']
            if fl == 0 and 2 <= r <= 8 and col % 7 != 0:
                return P['win'] if r < 8 else P['win_hi']  # rez vitré
            return base
        return sh

    def cross(u, v, px, py):
        cu, cv_ = u - w / 2, v - d / 2
        if (abs(cu) < 1.0 and abs(cv_) < 3.2) or (abs(cv_) < 1.0 and abs(cu) < 3.2):
            return P['cross']
        if abs(cu) < 4 and abs(cv_) < 4:
            return P['white_l']
        return None
    box(x0, y0, Z, w, d, h, wall('l'), wall('r'), flat_roof(w, d, cross))
    shadow(x0, y0, w, d, h)
    # Auvent vert d'entrée.
    box(6, 18, Z + 3, 6, 3, 0.5, solid(P['green']), solid(P['green_d']), solid(P['green']))
    for k in (0, 1):
        box(6.2 + k * 5.4, 20.6, Z, 0.3, 0.3, 3, solid(P['metal']), solid(P['metal_d']), None)
    ns['tree'](26, 27, 0.6)
    if mods & 1:  # deux ambulances
        for k in range(2):
            vehicle(14 + k * 4, 25, False, 4.6, P['white_l'], P['white_r'], stripe=P['cross'],
                    height=1.3, cab=0.6)
    if mods & 2:  # aile d'hospitalisation
        x1, y1, w1, d1 = 20, 3, 9, 19
        box(x1, y1, Z, w1, d1, 2 * FH + 1, wall('l'), wall('r'), flat_roof(w1, d1))
        shadow(x1, y1, w1, d1, 2 * FH + 1)


# ---------------------------------------------------------------- école (3×3)
def school(mods):
    n = 3

    def ground(u, v, px, py):
        if 20 <= u <= 44 and 20 <= v <= 36:  # cour de récréation
            cu, cv_ = u - 32, v - 28
            if abs(u - 20.5) < 0.4 or abs(u - 43.5) < 0.4 or abs(v - 20.5) < 0.4 or abs(v - 35.5) < 0.4:
                return P['court_line']
            if abs(cu) < 0.3 or (abs(cu ** 2 + cv_ ** 2 - 16) < 2.2):
                return P['court_line']
            return P['court2'] if (px + py) % 19 == 0 else P['court']
        if v > 38 and u < 30:
            return P['asphalt2'] if (px + py) % 17 == 0 else P['asphalt']
        if u < 18 or v < 18:
            return P['pave2'] if (px + 2 * py) % 28 == 0 else P['pave']
        return ns['grass'](u, v, px, py)
    lot(n, curb_or(n, ground))
    fl = ns['facade']('brick2', 'l', 10, 4)
    fr = ns['facade']('brick2', 'r', 10, 4)
    # Bâtiment en L : aile nord le long de x, aile ouest le long de y.
    box(3, 3, Z, 30, 11, 2 * FH + 1, fl, fr, flat_roof(30, 11))
    shadow(3, 3, 30, 11, 2 * FH + 1)
    box(3, 14, Z, 12, 20, 2 * FH + 1, fl, fr, flat_roof(12, 20))
    shadow(3, 14, 12, 20, 2 * FH + 1)
    # Horloge et préau.
    box(14, 14, Z + 3.2, 10, 4, 0.5, solid(P['roof_hi']), solid(P['roof']), solid(P['roof_hi']))
    for k in range(3):
        box(15 + k * 4, 17.5, Z, 0.3, 0.3, 3.2, solid(P['metal']), solid(P['metal_d']), None)
    flagpole(17, 36, Z)
    for (tx, ty) in ((46, 20), (46, 30), (34, 45), (42, 44)):
        ns['tree'](tx, ty, 0.6)
    if mods & 1:  # deux cars scolaires
        for k in range(2):
            vehicle(10 + k * 10, 42, True, 8, P['bus'], P['bus_d'], stripe=P['bus_w'],
                    height=1.6, cab=0.6)
    if mods & 2:  # gymnase au toit cintré
        x0, y0, w, d, h = 35, 3, 10, 14, 6
        box(x0, y0, Z, w, d, h, banded(solid(P['off_l']), P['win'], (14, 15, 16)),
            banded(solid(P['off_r']), P['win'], (14, 15, 16)), None)
        for k in range(8):  # voûte en marches de pixels
            t = k / 7
            hz = 2.2 * (1 - (2 * t - 1) ** 2)
            box(x0 + t * (w - w / 8), y0, Z + h, w / 8 + 0.05, d, hz,
                solid(P['roof_hi']), solid(P['roof']), solid(P['roof_hi'] if k < 4 else P['roof']))
        shadow(x0, y0, w, d, h + 2)


DRAW = [police, fire, health, school]
SIZES = [2, 2, 2, 3]


def make(kind, mods):
    n = SIZES[kind]
    cv = Canvas(CELL_W, CELL_H, ox=OX, oy=OY, scale=S, bg=(0, 0, 0))
    ns['cv'] = cv
    ns['rnd'] = random.Random(kind * 10 + mods)
    ns['SHADOWS'] = []
    ns['Z'] = 0.05
    global Z
    Z = 0.05
    DRAW[kind](mods)
    # Ombres portées (soleil en haut à gauche), limitées au lot.
    sh = np.zeros((cv.h, cv.w), bool)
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


Z = 0.05
atlas = Image.new('RGBA', (CELL_W * 4, CELL_H * 4), (0, 0, 0, 0))
for kind in range(4):
    for mods in range(4):
        atlas.paste(make(kind, mods), (kind * CELL_W, mods * CELL_H))
atlas.save(OUT)
print(atlas.size)
