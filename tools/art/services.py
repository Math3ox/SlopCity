"""Planche des services publics de SlopCity, style français (commissariat, caserne, maison de santé, école).

Grille : 4 colonnes (Structure 3 à 6) × 4 lignes (modules installés : aucun, module 1, module 2, les deux).
Chaque case fait CELL_W × CELL_H px ; le coin nord du bâtiment est en (OX, OY) dans la case.
Les modules se voient sur le bâtiment : voitures, antenne, fourgon, citerne, ambulances, aile, cars, gymnase.
Les primitives (façades, toits, arbres) viennent de batiments.py.

Usage : python3 tools/art/services.py src/assets/services.png  (numpy et Pillow requis)
"""
import os
import random
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import (C, FH, P, S, Z0, box, dark, facade, flat_roof, gable_end, hip_roof,  # noqa: E402
                       heightfield, mansard, nid, sbox, shadow, solid, tree, walls, grass, chimney_stack, cylinder)
from isopix import Canvas, hexc  # noqa: E402

CELL_W, CELL_H = 360, 320
OX, OY = 180, 110
TILE = 16.0
GROUND = 1

P.update({k: hexc(v) for k, v in dict(
    police='2c4f8c', police_d='223e70', police_hi='4d78c0',
    fire='b8322a', fire_d='8e2620', door_r='c8463a', door_r2='a2362c',
    white_l='e4e0d6', white_r='bdb9ae', green='3f8a5a', green_d='2f6a44', cross='d23a32',
    court='a39a88', court2='958c7a', court_line='e8e0cc',
    bus='e8e4da', bus_d='b8b4aa', bus_w='2c4f8c',
    flag_r='c23a30', flag_w='ece6d6', flag_b='2c4f8c',
).items()})


def lot(n, inner):
    def sh(u, v, px, py):
        if u < 0.5 or v < 0.5 or n * TILE - 1 - u < 0.5 or n * TILE - 1 - v < 0.5:
            return P['curb']
        return inner(u, v, px, py)
    C.cv.top(0.5, 0.5, n * TILE - 0.5, n * TILE - 0.5, 0.0, sh, GROUND)


def pave(u, v, px, py):
    return P['pave2'] if (px + 2 * py) % 28 == 0 else P['pave']


def asphalt(u, v, px, py):
    return P['asphalt2'] if (px + py * 3) % 17 == 0 else P['asphalt']


def vehicle(x, y, along_x, length, body, roof, stripe=None, height=0.9, cab=0.7):
    """Véhicule simple : caisse, bandeau, habitacle vitré."""
    w, d = (length, 1.9) if along_x else (1.9, length)
    oid = nid()

    def side(c):
        return (lambda col, row, n: stripe if stripe and row in (1, 2) else c) if stripe else solid(c)
    box(x - w / 2, y - d / 2, Z0, w, d, height, side(body), side(dark(body)), solid(body), oid)
    cw, cd = (min(2.2, length * 0.5), 1.6) if along_x else (1.6, min(2.2, length * 0.5))
    box(x - cw / 2, y - cd / 2, Z0 + height, cw, cd, cab, solid(P['win']), solid(P['win']), solid(roof), oid)


def tricolore(x, y, z):
    """Mât et drapeau bleu-blanc-rouge."""
    oid = nid()
    sbox(x, y, z, 0.25, 0.25, 9, P['metal'], oid=oid)
    for k, c in enumerate(('flag_b', 'flag_w', 'flag_r')):
        box(x + 0.25, y + 0.1 + k * 0.9, z + 7.4, 0.05, 0.9, 1.6, solid(P[c]), solid(dark(P[c])), None, oid)
    shadow(x, y, 0.3, 0.3, 9)


def fronton_band(mk, color, rows):
    """Bandeau de couleur (enseigne) sur certaines lignes d'une façade."""
    def f(side):
        sh = mk(side)
        return lambda col, row, n: dark(P[color], 1.0 if side == 'l' else 0.8) if row in rows else sh(col, row, n)
    return f


# ---------------------------------------------------------------- commissariat (2×2)
def police(mods):
    n = 2
    lot(n, lambda u, v, px, py: (grass(px, py) if v > 26 and u < 16 else asphalt(u, v, px, py) if u > 17 else
                                 pave(u, v, px, py)))
    # Hôtel de police : pierre claire, volets gris, bandeau bleu, toit d'ardoise à croupes.
    x0, y0, w, d = 3, 3, 13, 18
    floors, rdc = 2, 12
    h = floors * FH + rdc / (2 * S)
    mk = fronton_band(lambda s: facade('pierre', s, floors, rdc=rdc, shutters='v_gris', lit=3, bay=6, win_h=7),
                      'police', range(rdc - 3, rdc))
    oid = walls(x0, y0, Z0, w, d, h, mk)
    gable_end(x0, y0, w, d, Z0 + h, 0.9, facade('pierre', 'r', 0), 'y', oid)
    hip_roof(x0, y0, w, d, Z0 + h, 0.9, 'ardoise', over=0.4, gable_ridge='y', oid=oid)
    chimney_stack(x0 + 2, y0 + 8, Z0 + h, 0.9 * 2.4 + 1.3, pots=2)
    shadow(x0, y0, w, d, h + 4)
    # Porche d'entrée bleu et lanterne.
    sbox(6, 21, Z0, 5, 1.6, 3.4, P['police'], top=P['police_hi'])
    sbox(8.3, 22.6, Z0 + 3.4, 0.4, 0.4, 0.6, P['sill'])
    tricolore(4.5, 25, Z0)
    tree(8, 28, 0.55)
    tree(13, 28.5, 0.5)
    top = Z0 + h
    if mods & 1:  # véhicules de patrouille : garage et trois voitures sérigraphiées
        box(18, 3, Z0, 11, 8, 3.6, lambda c, r, nn: P['police'] if r in (8, 9, 10) else B.material('blanc', 'l', c, r),
            lambda c, r, nn: P['police_d'] if r in (8, 9, 10) else B.material('blanc', 'r', c, r), flat_roof(11, 8))
        shadow(18, 3, 11, 8, 3.6)
        for k in range(3):
            vehicle(19.2 + k * 4, 20, False, 4, P['white_l'], P['police'], stripe=P['police'])
    if mods & 2:  # vidéoprotection : pylône d'antennes dans la cour
        oid = nid()
        sbox(22, 25, Z0, 0.5, 0.5, 14, P['metal'], oid=oid)
        sbox(21.6, 24.6, Z0 + 14, 1.3, 1.3, 0.4, P['police'], top=P['police_hi'], oid=oid)
        for (cx, cy) in ((22.9, 25.2), (22.2, 25.9)):
            cylinder(cx, cy, Z0 + 10 + cx - 22, 0.8, 0.4, 'white_l')
        sbox(24, 27, Z0, 3, 2.5, 1.8, P['metal'], top=P['roof_hi'])
        shadow(22, 25, 0.5, 0.5, 14)
    _ = top


# ---------------------------------------------------------------- centre de secours (2×2)
def fire(mods):
    n = 2
    lot(n, lambda u, v, px, py: P['paint'] if 19.5 < v < 20 and u < 22 else pave(u, v, px, py))
    x0, y0, w, d = 3, 3, 20, 15
    h = 2 * FH + 2

    def front(side):
        upper = facade('brique', side, 2, shutters=None, lit=5, trim='pierre')
        f = 1.0 if side == 'l' else 0.8

        def sh(col, row, nc):
            if row < 15:
                c = col % 22
                if side == 'l' and 3 <= c <= 18:
                    if row == 14:
                        return P['sill']
                    return P['door_r2'] if row % 3 == 0 else P['door_r']
                if row in (13, 14):
                    return dark(P['pierre'], f)
                return B.material('brique', side, col, row)
            if row in (15, 16):
                return dark(P['fire'], f)  # bandeau « sapeurs-pompiers »
            return upper(col, row - 17 + 1, nc) if row >= 17 else B.material('brique', side, col, row)
        return sh
    oid = walls(x0, y0, Z0, w, d, h, front)
    gable_end(x0, y0, w, d, Z0 + h, 0.6, front('r'), 'x', oid)
    hip_roof(x0, y0, w, d, Z0 + h, 0.6, 'tuile', over=0.4, gable_ridge='x', oid=oid)
    shadow(x0, y0, w, d, h + 4)
    # Tour de séchage des tuyaux, coiffée d'un petit toit à quatre pans.
    t = walls(23, 3, Z0, 5, 5, 13, lambda s: facade('brique', s, 4, lit=2, bay=5))
    hip_roof(23, 3, 5, 5, Z0 + 13, 0.9, 'ardoise', over=0.3, oid=t)
    shadow(23, 3, 5, 5, 15)
    tricolore(25, 26, Z0)
    if mods & 1:  # fourgon grande échelle devant la caserne
        vehicle(12, 24.5, True, 9, P['fire'], P['fire_d'], stripe=P['white_l'], height=1.4, cab=0.9)
        sbox(9, 24, Z0 + 1.6, 6.5, 0.9, 0.5, P['metal'])
    if mods & 2:  # citerne de réserve à l'arrière
        cylinder(27.5, 13, Z0, 6, 2.4, 'door_r', rings=6)


# ---------------------------------------------------------------- maison de santé (2×2)
def health(mods):
    n = 2
    lot(n, lambda u, v, px, py: grass(px, py) if (u > 22 and v > 24) else pave(u, v, px, py))
    x0, y0, w, d = 3, 3, 15, 15
    h = 3 * FH + 1

    def wall(side):
        up = facade('blanc', side, 3, shutters='v_vert', lit=1)
        g = dark(P['green'], 1.0 if side == 'l' else 0.8)

        def sh(col, row, nc):
            if row in (0, 1):
                return g
            return up(col, row, nc)
        return sh

    def cross(u, v, px, py):
        cu, cv_ = u - w / 2, v - d / 2
        if (abs(cu) < 1.0 and abs(cv_) < 3.2) or (abs(cv_) < 1.0 and abs(cu) < 3.2):
            return P['croix']
        if abs(cu) < 4 and abs(cv_) < 4:
            return P['white_l']
        return None

    def roof(u, v, px, py):
        c = cross(u, v, px, py)
        return c if c is not None else flat_roof(w, d, 'gravier')(u, v, px, py)
    walls(x0, y0, Z0, w, d, h, wall, roof)
    for (xa, ya, wa, da) in ((x0, y0, w, 0.3), (x0, y0, 0.3, d), (x0, y0 + d - 0.3, w, 0.3), (x0 + w - 0.3, y0, 0.3, d)):
        sbox(xa, ya, Z0 + h, wa, da, 0.5, P['roof_hi'])
    shadow(x0, y0, w, d, h)
    # Auvent vert d'entrée sur poteaux.
    sbox(6, 18, Z0 + 3, 6, 3, 0.5, P['green'])
    for k in (0, 1):
        sbox(6.2 + k * 5.4, 20.6, Z0, 0.3, 0.3, 3, P['metal'])
    tree(26, 27, 0.6)
    tree(29, 22, 0.55)
    if mods & 1:  # deux ambulances blanches à bande bleue
        for k in range(2):
            vehicle(14 + k * 4, 25, False, 4.6, P['white_l'], P['white_r'], stripe=P['police'], height=1.3, cab=0.6)
    if mods & 2:  # aile d'hospitalisation en bardage bois
        oid = walls(20, 3, Z0, 9, 19, 2 * FH + 1, lambda s: facade('bois', s, 2, lit=4, bay=6))
        C.cv.top(20, 3, 29, 22, Z0 + 2 * FH + 1, flat_roof(9, 19, 'gravier'), oid)
        shadow(20, 3, 9, 19, 2 * FH + 1)


# ---------------------------------------------------------------- école communale (3×3)
def school(mods):
    n = 3

    def ground(u, v, px, py):
        if 20 <= u <= 44 and 20 <= v <= 36:  # cour de récréation en enrobé, marelle et terrain
            if abs(u - 20.5) < 0.4 or abs(u - 43.5) < 0.4 or abs(v - 20.5) < 0.4 or abs(v - 35.5) < 0.4:
                return P['court_line']
            if abs(u - 32) < 0.3 or abs((u - 32) ** 2 + (v - 28) ** 2 - 16) < 2.2:
                return P['court_line']
            return P['court2'] if (px + py) % 19 == 0 else P['court']
        if v > 38 and u < 30:
            return asphalt(u, v, px, py)
        if u < 18 or v < 18:
            return pave(u, v, px, py)
        return grass(px, py)
    lot(n, ground)
    # École « Jules Ferry » : deux ailes en meulière à chaînages de brique, toits d'ardoise.
    hh = 2 * FH + 4 / (2 * S) * 0
    mk = lambda s: facade('meuliere', s, 2, rdc=0, lit=4, bay=6, win_h=7, trim='brique')
    o1 = walls(3, 3, Z0, 30, 11, hh, mk)
    gable_end(3, 3, 30, 11, Z0 + hh, 0.8, mk('r'), 'x', o1)
    hip_roof(3, 3, 30, 11, Z0 + hh, 0.8, 'ardoise', over=0.4, gable_ridge='x', oid=o1)
    shadow(3, 3, 30, 11, hh + 4)
    o2 = walls(3, 14, Z0, 12, 20, hh, mk)
    gable_end(3, 14, 12, 20, Z0 + hh, 0.8, mk('l'), 'y', o2)
    hip_roof(3, 14, 12, 20, Z0 + hh, 0.8, 'ardoise', over=0.4, gable_ridge='y', oid=o2)
    shadow(3, 14, 12, 20, hh + 4)
    # Pavillon central avec horloge et clocheton.
    oc = walls(13, 8, Z0, 6, 6, hh + 2, lambda s: facade('pierre', s, 2, lit=0, bay=6, win_h=7))
    hip_roof(13, 8, 6, 6, Z0 + hh + 2, 1.2, 'ardoise', over=0.3, oid=oc)
    sbox(15.6, 13.95, Z0 + hh + 0.6, 0.9, 0.1, 0.9, P['sill'])
    shadow(13, 8, 6, 6, hh + 6)
    # Préau ouvert sur poteaux.
    for k in range(4):
        sbox(16 + k * 3, 17.6, Z0, 0.3, 0.3, 3.2, P['metal_d'])
    hip_roof(15.5, 14.2, 10, 3.8, Z0 + 3.2, 0.3, 'tuile', over=0.2, gable_ridge='x')
    shadow(15.5, 14, 10, 4, 3.5)
    tricolore(17, 36, Z0)
    for (tx, ty) in ((46, 20), (46, 30), (34, 45), (42, 44), (22, 38)):
        tree(tx, ty, 0.65)  # platanes
    if mods & 1:  # deux cars scolaires
        for k in range(2):
            vehicle(10 + k * 10, 42, True, 8, P['bus'], P['bus_d'], stripe=P['bus_w'], height=1.6, cab=0.6)
    if mods & 2:  # gymnase en bardage, toit cintré en zinc
        x0, y0, w, d, h = 35, 3, 10, 14, 6
        og = walls(x0, y0, Z0, w, d, h, lambda s: (lambda c, r, nn: P['win'] if r in (14, 15, 16) and c % 3
                                                   else B.material('bardage_b', s, c, r)))

        def zf(X, Y):
            t = (X - x0) / w
            return Z0 + h + 2.4 * (1 - (2 * t - 1) ** 2)
        heightfield(x0, y0, x0 + w, y0 + d, zf, B.roof_colors('zinc'), og)
        shadow(x0, y0, w, d, h + 2)


DRAW = [police, fire, health, school]
SIZES = [2, 2, 2, 3]


def make(kind, mods):
    n = SIZES[kind]
    cv = Canvas(CELL_W, CELL_H, ox=OX, oy=OY, scale=S, bg=(0, 0, 0))
    C.cv = cv
    C.rnd = random.Random(kind * 10 + mods)
    C.shadows = []
    DRAW[kind](mods)
    # Ombres portées (soleil en haut à gauche), limitées au lot.
    sh = np.zeros((cv.h, cv.w), bool)
    for (x0, y0, w, d, h) in C.shadows:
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


if __name__ == '__main__':
    OUT = sys.argv[1]
    atlas = Image.new('RGBA', (CELL_W * 4, CELL_H * 4), (0, 0, 0, 0))
    for kind in range(4):
        for mods in range(4):
            atlas.paste(make(kind, mods), (kind * CELL_W, mods * CELL_H))
    atlas.save(OUT)
    print(atlas.size)
