"""Planche des bâtiments des zones de SlopCity (1 case = 16 m), dessinés pixel par pixel avec isopix.

Grille : 9 colonnes (zone R, C, I × niveaux 1 à 3) × 3 lignes (variantes).
Chaque case fait CELL_W × CELL_H px ; le coin nord de la case de jeu est en (OX, OY) dans la case.

Usage : python3 tools/art/batiments.py src/assets/batiments.png  (numpy et Pillow requis)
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
src = open(os.path.join(HERE, 'quartier.py')).read().split('# ---------------------------------------------------------------- sol')[0]
ns = {'__name__': 'quartier_lib'}
argv = sys.argv
sys.argv = [argv[0], '/dev/null']
exec(src, ns)
sys.argv = argv
P, S = ns['P'], ns['S']
src2 = open(os.path.join(HERE, 'quartier.py')).read()
lib = src2.split('# ---------------------------------------------------------------- façades en pixels')[1].split('def tree(')[0]
exec(lib, ns)
grass_src = 'def grass(' + src2.split('def grass(')[1].split('cv.top(')[0]
exec(grass_src, ns)
tree_src = 'def tree(' + src2.split('def tree(')[1].split('def car(')[0]
exec(tree_src, ns)

CELL_W, CELL_H = 160, 280
OX, OY = 80, 212
TILE = 16.0
FH = ns['FH']
GROUND = 1

P.update({k: hexc(v) for k, v in dict(
    ind_l='a9a79c', ind_l2='96948a', ind_r='85837a', ind_r2='77756d',
    ind2_l='b59a6a', ind2_l2='a38a5e', ind2_r='8c774f', ind2_r2='7c6946',
    door='4a4c50', door2='3d3f43', skylight='8fb3c9', skylight2='6f93a8',
    pave='a49e90', pave2='958f82', yard='7a776f', yard2='6e6b64',
    rust='8a4a35', rust_d='6a3828', stack_top='2b2b2b',
).items()})


def industrial(kind, side):
    base, base2 = P[f'{kind}_{side}'], P[f'{kind}_{side}2']

    def sh(col, row, n):
        if 2 <= col % 24 <= 13 and row <= 12 and side == 'l':
            return P['door2'] if row % 3 == 0 else P['door']  # porte roulante
        if row % 10 in (6, 7) and row > 14 and col % 3 != 0:
            return P['win'] if row % 10 == 6 else P['win_hi']  # bandeau vitré haut
        return base2 if col % 2 == 0 else base  # bardage ondulé
    return sh


def roof_ind(w, d):
    def sh(u, v, px, py):
        if u < 0.4 or v < 0.4 or w - u < 0.4 or d - v < 0.4:
            return P['roof_hi']
        if int(u) % 4 == 1:
            return P['skylight'] if (px + py) % 3 else P['skylight2']  # sheds vitrés
        return P['roof2'] if (px * 3 + py * 5) % 13 == 0 else P['roof']
    return sh


def lot_shader(kind):
    def sh(u, v, px, py):
        if u < 0.5 or v < 0.5 or TILE - 1 - u < 0.5 or TILE - 1 - v < 0.5:
            return P['curb']
        if kind == 'garden':
            return ns['grass'](u, v, px, py)
        if kind == 'yard':
            return P['yard2'] if (px + 2 * py) % 21 == 0 else P['yard']
        return P['pave2'] if (px + 2 * py) % 28 == 0 else P['pave']
    return sh


def chimney(x, y, z, h, r=0.9):
    oid = ns['cv'].new_id()

    def sh(t, row):
        if t == -1:
            return P['stack_top']
        if row % 12 in (0, 1) and row > 20:
            return P['line']  # bagues blanches
        return P['rust'] if t < 0.55 else P['rust_d']
    ns['cv'].cylinder(x, y, z, z + h, r, sh, oid)


def silo(x, y, z, h, r):
    oid = ns['cv'].new_id()

    def sh(t, row):
        if t == -1:
            return P['metal']
        if row % 6 == 0:
            return P['metal_d']
        return P['metal'] if t < 0.45 else P['metal_d']
    ns['cv'].cylinder(x, y, z, z + h, r, sh, oid)


def make(zone, level, var):
    cv = Canvas(CELL_W, CELL_H, ox=OX, oy=OY, scale=S, bg=(0, 0, 0))
    ns['cv'] = cv
    rnd = random.Random(ord(zone) * 100 + level * 10 + var)
    ns['rnd'] = rnd
    ns['SHADOWS'] = []
    ns['Z'] = 0.05
    B = ns['building']
    box, solid = ns['box'], ns['solid']
    lotk = 'garden' if (zone == 'R' and level == 1) else ('yard' if zone == 'I' else 'pave')
    cv.top(0.5, 0.5, TILE - 0.5, TILE - 0.5, 0.0, lot_shader(lotk), GROUND)
    kinds_r = ['stucco', 'stucco2', 'brick2']
    if zone == 'R':
        if level == 1:
            w, d = [(10, 8), (9, 9), (11, 8)][var]
            B(3, 4, w, d, [1, 2, 2][var], kinds_r[var], roof='gable')
            ns['tree'](13.2, 3.0, 0.55)
            ns['tree'](2.5, 13.5, 0.5)
        elif level == 2:
            B(2, 2, 12, 12, [3, 4, 5][var], ['brick', 'stucco', 'brick2'][var])
        else:
            B(1.5, 1.5, 13, 13, [9, 12, 15][var], ['brick2', 'stucco2', 'brick'][var])
    elif zone == 'C':
        aw = ['awn_g', 'awn_r', 'awn_s'][var]
        if level == 1:
            B(2.5, 2.5, 11, 10, [1, 1, 2][var], ['stucco', 'brick2', 'stucco2'][var], shop=aw)
        elif level == 2:
            B(1.5, 1.5, 13, 12, [3, 4, 5][var], ['brick', 'stucco2', 'office'][var], shop=aw)
        else:
            B(1.5, 1.5, 13, 13, [12, 15, 18][var], 'office', shop='awn_s')
    else:
        kind = ['ind', 'ind2', 'ind'][var]
        if level == 1:
            w, d = 12, 9
            h = 5.5
            box(2, 2, 0.05, w, d, h, industrial(kind, 'l'), industrial(kind, 'r'), roof_ind(w, d))
            ns['SHADOWS'].append((2, 2, w, d, h))
            if var != 1:
                chimney(4, 4, h, 6, 0.6)
        elif level == 2:
            w, d = 13, 11
            h = 8
            box(1.5, 1.5, 0.05, w, d, h, industrial(kind, 'l'), industrial(kind, 'r'), roof_ind(w, d))
            ns['SHADOWS'].append((1.5, 1.5, w, d, h))
            chimney(3.5, 3.5, h, 10, 0.8)
            silo(12, 14, 0.05, 5, 1.2)
        else:
            w, d = 14, 9
            h = 10
            box(1, 1, 0.05, w, d, h, industrial(kind, 'l'), industrial(kind, 'r'), roof_ind(w, d))
            ns['SHADOWS'].append((1, 1, w, d, h))
            chimney(3, 3, h, 16, 1.0)
            chimney(6.5, 3, h, 13, 0.9)
            for sx in (4, 8, 12):
                silo(sx, 13.2, 0.05, 7, 1.4)
                ns['SHADOWS'].append((sx - 1.4, 12, 2.8, 2.8, 7))

    # Ombres portées (soleil en haut à gauche), limitées à la case.
    shadow = np.zeros((cv.h, cv.w), bool)
    for (x0, y0, w, d, h) in ns['SHADOWS']:
        L_ = h * 0.5

        def mark(u, v, px, py):
            if cv.ids[py, px] <= GROUND:
                shadow[py, px] = True
            return None
        xa, ya = max(0.0, x0), max(0.0, y0 - L_ * 0.5)
        xb, yb = min(TILE, x0 + w + L_), min(TILE, y0 + d)
        cv.top(xa, ya, xb, yb, 0.06, mark, GROUND)
    painted = cv.depth > -1e8
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c))
    rgba = np.zeros((cv.h, cv.w, 4), np.uint8)
    rgba[..., :3] = cv.rgb
    rgba[..., 3] = np.where(painted, 255, 0)
    lot = painted & (cv.ids <= GROUND) & shadow
    rgba[lot, :3] = (rgba[lot, :3] * 0.7).astype(np.uint8)
    free = ~painted & shadow
    rgba[free] = (0, 0, 0, 80)
    return Image.fromarray(rgba, 'RGBA')


cols = [(z, l) for z in 'RCI' for l in (1, 2, 3)]
atlas = Image.new('RGBA', (CELL_W * len(cols), CELL_H * 3), (0, 0, 0, 0))
for ci, (z, l) in enumerate(cols):
    for v in range(3):
        atlas.paste(make(z, l, v), (ci * CELL_W, v * CELL_H))
atlas.save(OUT)
print(atlas.size)
