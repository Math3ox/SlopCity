"""Planche des bâtiments des zones de SlopCity, style français (1 case = 16 m), dessinés pixel par pixel.

Grille : 9 colonnes (zone R, C, I × niveaux 1 à 3) × VARIANTS lignes (variantes).
Chaque case fait CELL_W × CELL_H px ; le coin nord de la case de jeu est en (OX, OY) dans la case.

Habitat : pavillons, longères, mas, maisons à colombages, meulières ; maisons de ville et
immeubles de bourg ; haussmanniens, immeubles lyonnais, barres et tours HLM, résidences récentes.
Commerce : boulangerie, café-tabac, pharmacie… en rez-de-chaussée ; brasseries, banques, halle,
supermarché ; grands magasins, hôtels, tours de bureaux.
Industrie : ateliers à sheds, coopératives à silos, usines en brique du Nord, entrepôts, raffinerie.

Usage : python3 tools/art/batiments.py src/assets/batiments.png [planche-test.png]
(numpy et Pillow requis)
"""
import math
import os
import random
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from isopix import Canvas, hexc  # noqa: E402

CELL_W, CELL_H = 160, 280
OX, OY = 80, 212
TILE = 16.0
VARIANTS = 12
S = 1.75  # 1 m = 3,5 px le long d'un axe
FLOOR_PX = 10
FH = FLOOR_PX / (2 * S)  # hauteur d'étage en mètres (2,86 m)
GROUND = 1
Z0 = 0.05


def dark(c, f=0.78):
    return tuple(max(0, min(255, int(v * f))) for v in c)


P = {k: hexc(v) for k, v in dict(
    # sol
    grass0='3f5a23', grass1='4a6a29', grass2='56782f', grass3='35501e',
    curb='b3ad9f', pave='a49e90', pave2='958f82', gravel='b9ad94', gravel2='a69a82',
    yard='7a776f', yard2='6e6b64', asphalt='55565a', asphalt2='4c4d51', paint='d8d2b8',
    pool='3f8fb5', pool_l='7cc0dc', pool_e='d9d3c4',
    leaf0='2a4a1c', leaf1='36602a', leaf2='4a7a33', leaf3='5f9140', trunk='4b3320',
    hedge='2f5222', hedge2='3b6329',
    # murs
    pierre='d8ccb0', pierre2='c9bc9f',  # pierre de taille
    blanc='e6e0d2', creme='e2d3ae', ocre='d9a868', rose='d6a08a', gris='c9c6bd', jaune='e0c27a',
    meuliere='b8996a', meuliere2='a3845a', meuliere3='c7ab7c',
    brique='9b4a32', brique2='8c3f2b', briquerose='c06a4c', briquerose2='ad5c40',
    beton='d6d4cc', beton2='c4c2ba', bois='9a6a3e', bois2='84592f', colombage='5a3a22',
    colombage_r='8e2a24', brut='a7a49c', mauve='b9a3b8', vert_d='6f8f7a',
    chaume='b09a5c', chaume2='9a8550', vegetal='5f8a3a', vegetal2='4f7a30',
    bardage_b='5d7f9e', bardage_g='a9a79c', bardage_v='6f8a62', bardage_w='d9d9d2', bardage_r='9a4a3a',
    inox='c3c8cb', inox_d='8f979c', verre='4d6f8a', verre2='6b8fa8', verre_hi='9ab9cc',
    # menuiseries
    win='2f4058', win_hi='7d97b3', win_lit='e5c46a', sill='ece6d6',
    v_bleu='4f7a9a', v_vert='5e7d4a', v_gris='8a9096', v_lavande='8f86a8', v_bordeaux='7a3a3a',
    v_blanc='ece8de', v_brun='6b4a30', v_vertd='3f5d48',
    rail='2b2d30', door='4a3a2c', door2='3a4a5e', iron='2e3236',
    # toits
    tuile='b5562f', tuile2='a04a27', canal='c46a3c', canal2='ae5a30',
    plate='8e4a32', plate2='7c3f2a', meca='8a4c34', meca2='7a432e',
    ardoise='56606e', ardoise2='4a5360', zinc='8f9ba6', zinc2='7f8b96',
    roof='7d7b76', roof2='716f6a', roof_hi='a8a59d', gravier='97928a',
    pot='b5603a', souche='c9b9a0',
    # commerces
    d_bordeaux='6e2430', d_vert='2f5a3e', d_bleu='26365e', d_noir='2a2a2c', d_bois='6b4a2c', d_rouge='a8302a',
    store_r='b8322a', store_w='e8e2d2', store_v='2f6b45', store_b='2c4f8c', store_j='d8a82e',
    tabac='c8302a', croix='3fbf5a', or_='d8b040',
    # industrie
    metal='9ea2a3', metal_d='777b7d', rust='8a4a35', rust_d='6a3828', stack_top='2b2b2b',
    door_ind='4a4c50', door_ind2='3d3f43', sky='8fb3c9', sky2='6f93a8',
    cuve='d0d0c8', cuve_d='a8a8a0', bleu_ind='3c6ea0', jaune_ind='d0a030', orange='c8702a',
    truck='d2d0c8', truck_d='a8a69e', cab_b='2c4f8c', cab_r='a8302a',
).items()}


class Ctx:
    cv = None
    rnd = None
    shadows = []


C = Ctx()


def nid():
    return C.cv.new_id()


def solid(c):
    return lambda *a: c


def sides(c):
    """Couleurs face éclairée (l, vers +y) et face à l'ombre (r, vers +x)."""
    return {'l': c, 'r': dark(c, 0.8)}


# ---------------------------------------------------------------- primitives
def box(x0, y0, z0, w, d, h, lsh, rsh, tsh, oid=None):
    oid = oid or nid()
    cv = C.cv
    cv.wall_x(x0 + w, y0, y0 + d, z0, lambda y: z0 + h, rsh, oid)
    cv.wall_y(y0 + d, x0, x0 + w, z0, lambda x: z0 + h, lsh, oid)
    if tsh:
        cv.top(x0, y0, x0 + w, y0 + d, z0 + h, tsh, oid)
    return oid


def sbox(x0, y0, z0, w, d, h, c, top=None, oid=None):
    """Boîte d'une couleur, ombrée."""
    return box(x0, y0, z0, w, d, h, solid(c), solid(dark(c, 0.8)), solid(top or dark(c, 1.08)), oid)


def shadow(x, y, w, d, h):
    C.shadows.append((x, y, w, d, h))


def heightfield(x0, y0, x1, y1, zf, shf, oid, step=0.04):
    """Surface z = zf(X, Y) (numpy) posée en semis de points ; shf(face, u, v, z, px, py) donne la couleur.
    face : 'top', 'mx' (pan tourné vers -x, le plus éclairé), 'py' (vers +y), 'my' (vers -y), 'px' (vers +x)."""
    cv = C.cv
    s = cv.s
    xs = np.arange(x0 + step / 2, x1, step)
    ys = np.arange(y0 + step / 2, y1, step)
    X, Y = np.meshgrid(xs, ys)
    Z = zf(X, Y)
    e = 0.02
    gx = (zf(X + e, Y) - zf(X - e, Y)) / (2 * e)
    gy = (zf(X, Y + e) - zf(X, Y - e)) / (2 * e)
    px = np.floor(cv.ox + 2 * (X - Y) * s).astype(int)
    py = np.floor(cv.oy + (X + Y) * s - 2 * Z * s).astype(int)
    dep = (X + Y + Z) * s
    m = (px >= 0) & (px < cv.w) & (py >= 0) & (py < cv.h)
    px, py, dep, X, Y, Z, gx, gy = (a[m] for a in (px, py, dep, X, Y, Z, gx, gy))
    key = py * cv.w + px
    order = np.lexsort((dep, key))
    key, px, py, dep, X, Y, Z, gx, gy = (a[order] for a in (key, px, py, dep, X, Y, Z, gx, gy))
    last = np.ones(len(key), bool)
    last[:-1] = key[1:] != key[:-1]
    for i in np.nonzero(last)[0]:
        if dep[i] < cv.depth[py[i], px[i]]:
            continue
        a, b = gx[i], gy[i]
        if abs(a) < 0.05 and abs(b) < 0.05:
            face = 'top'
        elif abs(a) >= abs(b):
            face = 'mx' if a > 0 else 'px'
        else:
            face = 'my' if b > 0 else 'py'
        c = shf(face, X[i] - x0, Y[i] - y0, Z[i], px[i], py[i])
        if c is not None:
            cv.put(px[i], py[i], dep[i], c, oid)


ROOF_SHADE = {'top': 1.06, 'mx': 1.1, 'py': 1.0, 'my': 0.88, 'px': 0.74}


def roof_colors(name):
    c1, c2 = P[name], P.get(name + '2', dark(P[name], 0.9))

    def sh(face, u, v, z, px, py):
        f = ROOF_SHADE[face]
        if name in ('tuile', 'canal', 'meca', 'plate'):
            c = c2 if py % 2 == 0 else c1  # rangs de tuiles
            if name == 'canal' and (px + (py // 2)) % 3 == 0:
                c = dark(c1, 1.08)  # tuiles rondes
        elif name == 'ardoise':
            c = c2 if py % 2 == 0 or (px + py) % 7 == 0 else c1
        elif name == 'zinc':
            c = c2 if (px - 2 * py) % 6 == 0 else c1  # tasseaux
        else:
            c = c1
        return dark(c, f)
    return sh


def hip_roof(x0, y0, w, d, z, pitch, mat, over=0.4, oid=None, gable_ridge=None):
    """Toit à quatre pans (ou deux si gable_ridge = 'x' ou 'y'), débord over."""
    oid = oid or nid()
    xa, ya, xb, yb = x0 - over, y0 - over, x0 + w + over, y0 + d + over
    zb = z

    def zf(X, Y):
        if gable_ridge == 'x':
            dd = np.minimum(Y - ya, yb - Y)
        elif gable_ridge == 'y':
            dd = np.minimum(X - xa, xb - X)
        else:
            dd = np.minimum(np.minimum(X - xa, xb - X), np.minimum(Y - ya, yb - Y))
        return zb + pitch * dd
    heightfield(xa, ya, xb, yb, zf, roof_colors(mat), oid)
    return oid


def gable_end(x0, y0, w, d, z, pitch, wall_sh, ridge='x', oid=None):
    """Pignon visible (face +x pour un faîtage selon x, face +y pour un faîtage selon y)."""
    oid = oid or nid()
    if ridge == 'x':
        ym = y0 + d / 2
        C.cv.wall_x(x0 + w, y0, y0 + d, z, lambda y: z + pitch * (d / 2 - abs(y - ym)), wall_sh, oid)
    else:
        xm = x0 + w / 2
        C.cv.wall_y(y0 + d, x0, x0 + w, z, lambda x: z + pitch * (w / 2 - abs(x - xm)), wall_sh, oid)


def mansard(x0, y0, w, d, z, mat='zinc', low='ardoise', hm=2.9, steep=3.0, oid=None, dormers=True):
    """Comble à la Mansart : brisis raide en ardoise, terrasson en zinc, lucarnes."""
    oid = oid or nid()
    run = hm / steep

    def zf(X, Y):
        dd = np.minimum(np.minimum(X - x0, x0 + w - X), np.minimum(Y - y0, y0 + d - Y))
        return z + np.minimum(dd, run) * steep + np.maximum(dd - run, 0) * 0.25
    lo, hi = roof_colors(low), roof_colors(mat)

    def sh(face, u, v, zz, px, py):
        return lo(face, u, v, zz, px, py) if zz < z + hm - 0.05 else hi(face, u, v, zz, px, py)
    heightfield(x0, y0, x0 + w, y0 + d, zf, sh, oid, step=0.03)
    if dormers:
        dw = 1.1
        for xx in np.arange(x0 + 1.6, x0 + w - 1.6, 3.0):
            dormer(xx, y0 + d - run * 0.55, z + 0.25, dw, 'y', oid)
        for yy in np.arange(y0 + 1.6, y0 + d - 1.6, 3.0):
            dormer(x0 + w - run * 0.55, yy, z + 0.25, dw, 'x', oid)
    return z + hm + (min(w, d) / 2 - run) * 0.25


def dormer(x, y, z, dw, axis, oid):
    """Lucarne : fenêtre dans un petit volume clair coiffé de zinc."""
    def win(col, row, n):
        if 1 <= col <= n - 2 and 1 <= row <= 5:
            return P['win_hi'] if row == 5 else P['win']
        return P['sill']
    if axis == 'y':
        box(x - dw / 2, y - 0.8, z, dw, 0.8, 2.0, win, solid(dark(P['sill'], 0.8)), solid(P['zinc']), oid)
    else:
        box(x - 0.8, y - dw / 2, z, 0.8, dw, 2.0, solid(P['sill']), lambda c, r, n: dark(win(c, r, n), 0.85),
            solid(P['zinc']), oid)


def chimney_stack(x, y, z, h=1.4, c='souche', pots=2):
    oid = nid()
    sbox(x, y, z, 0.6 + 0.35 * pots, 0.6, h, P[c], oid=oid)
    for k in range(pots):
        sbox(x + 0.15 + 0.35 * k, y + 0.15, z + h, 0.25, 0.25, 0.4, P['pot'], oid=oid)


def flat_roof(w, d, c='roof', edge='roof_hi'):
    def sh(u, v, px, py):
        if u < 0.4 or v < 0.4 or w - u < 0.4 or d - v < 0.4:
            return P[edge]
        return P[c + '2'] if (c + '2') in P and (px * 3 + py * 5) % 13 == 0 else P[c]
    return sh


def tree(x, y, sc=1.0, kind='round', z=Z0):
    cv = C.cv
    oid = nid()
    px, py = cv.proj(x, y, z)
    sc *= S
    d0 = cv.depth_of(x, y, z)
    for i in range(int(4 * sc)):
        cv.put(round(px), round(py) - i, d0 + 0.5 * S, P['trunk'], oid)
    if kind == 'cypress':
        r, ry = int(2 * sc), int(7 * sc)
    else:
        r = int(5 * sc)
        ry = r
    cyy = round(py) - int(4 * sc) - ry + 1
    for yy in range(-ry, ry + 1):
        for xx in range(-r - 1, r + 2):
            if (xx / (r + 1.2)) ** 2 + (yy / ry) ** 2 <= 1:
                t = (xx / max(r, 1) + yy / ry) / 2
                n = (xx * 7 + yy * 13 + int(x * 3)) % 5
                c = P['leaf3'] if t < -0.45 else P['leaf2'] if t < -0.05 + n * 0.04 else P['leaf1'] if t < 0.4 else P['leaf0']
                if kind == 'cypress':
                    c = dark(c, 0.8)
                cv.put(round(px) + xx, cyy + yy, d0 + S + (ry - yy) * 0.01, c, oid)
    shadow(x - 1, y - 1, 2, 2, (5 if kind == 'round' else 7) * sc / S)


def hedge(x0, y0, w, d, h=1.0):
    def sh(c, r, n):
        return P['hedge2'] if (c * 3 + r * 5) % 7 < 3 else P['hedge']
    box(x0, y0, Z0, w, d, h, sh, lambda c, r, n: dark(sh(c, r, n), 0.8),
        lambda u, v, px, py: P['leaf2'] if (px + py) % 3 else P['hedge2'])


def muret(x0, y0, w, d, c, h=0.7):
    sbox(x0, y0, Z0, w, d, h, P[c])


def car(x, y, along_x=True, col=None):
    c = col or C.rnd.choice([hexc(v) for v in ('a3312a', '2f4f8f', 'd2d0c8', '3e6b3a', '2a2a2c', 'b38f2c', '7a7f86')])
    w, d = (3.8, 1.7) if along_x else (1.7, 3.8)
    oid = nid()
    box(x - w / 2, y - d / 2, Z0, w, d, 0.7, solid(c), solid(dark(c)), solid(c), oid)
    cw, cd = (2.0, 1.5) if along_x else (1.5, 2.0)
    box(x - cw / 2, y - cd / 2, Z0 + 0.7, cw, cd, 0.6, solid(P['win']), solid(P['win']), solid(dark(c, 0.9)), oid)


def truck(x, y, along_x=True, cab='cab_b'):
    oid = nid()
    if along_x:
        sbox(x - 3.5, y - 1.2, Z0, 6, 2.4, 3.0, P['truck'], oid=oid)
        box(x + 2.6, y - 1.2, Z0, 1.8, 2.4, 2.4, solid(P[cab]), solid(P['win']), solid(dark(P[cab], 1.1)), oid)
    else:
        sbox(x - 1.2, y - 3.5, Z0, 2.4, 6, 3.0, P['truck'], oid=oid)
        box(x - 1.2, y + 2.6, Z0, 2.4, 1.8, 2.4, solid(P['win']), solid(P[cab]), solid(dark(P[cab], 1.1)), oid)


def cylinder(x, y, z, h, r, c, rings=0, top=None):
    oid = nid()
    cl, cd = P[c], dark(P[c], 0.72)

    def sh(t, row):
        if t == -1:
            return top or dark(cl, 1.06)
        if rings and row % rings == 0:
            return dark(cl, 0.85)
        return cl if t < 0.42 else (dark(cl, 0.88) if t < 0.7 else cd)
    C.cv.cylinder(x, y, z, z + h, r, sh, oid)
    shadow(x - r, y - r, 2 * r, 2 * r, h + z)
    return oid


def stack(x, y, z, h, r, kind='brique'):
    oid = nid()

    def sh(t, row):
        if t == -1:
            return P['stack_top']
        if kind == 'brique':
            if row > h * 2 * S - 4:
                return dark(P['brique'], 0.7)
            c = P['brique2'] if (row % 2 == 0 and int(t * 9) % 2 == 0) else P['brique']
        else:
            c = P['beton'] if (row // 6) % 4 else P['d_rouge']
        return c if t < 0.5 else dark(c, 0.75)
    C.cv.cylinder(x, y, z, z + h, r, sh, oid)
    shadow(x - r, y - r, 2 * r, 2 * r, h + z)


# ---------------------------------------------------------------- façades
def material(name, side, col, row):
    """Couleur du mur nu."""
    f = 1.0 if side == 'l' else 0.8
    if name == 'pierre':
        c = P['pierre2'] if row % 4 == 0 or (row % 4 and (col + (row // 4) * 3) % 6 == 0 and row % 4 == 2) else P['pierre']
    elif name in ('brique', 'briquerose'):
        b, b2 = P[name], P[name + '2']
        c = b2 if (row % 2 == 0 and (col + (row // 2) * 2) % 4 == 0) else b
    elif name == 'meuliere':
        k = (col * 7 + row * 13 + (col // 2) * (row // 3)) % 9
        c = P['meuliere2'] if k < 3 else (P['meuliere3'] if k == 4 else P['meuliere'])
    elif name == 'bois':
        c = P['bois2'] if col % 3 == 0 else P['bois']
    elif name in ('bardage_b', 'bardage_g', 'bardage_v', 'bardage_w', 'bardage_r'):
        c = dark(P[name], 0.9) if col % 2 == 0 else P[name]
    elif name == 'beton':
        c = P['beton2'] if row % FLOOR_PX == 0 else P['beton']
    else:
        c = P[name]
    return dark(c, f)


def facade(mat, side, floors, rdc=0, shutters=None, bay=7, win_h=6, balconies=(), lit=0,
           shop=None, timber=False, pattern='win', trim=None, cornice=True, loggia=None, rdc_door=True):
    """Shader de façade. rdc = hauteur en px du rez-de-chaussée (0 : même que les étages).
    shop = (devanture, store) pour un commerce au rez-de-chaussée."""
    top = rdc + floors * FLOOR_PX

    def sh(col, row, n):
        base = material(mat, side, col, row)
        if row >= top:
            return base
        margin = 2
        nb = max(1, (n - 2 * margin) // bay)
        off = margin + (n - 2 * margin - nb * bay) // 2
        bc = col - off
        k = bc % bay if 0 <= bc < nb * bay else -1
        bi = bc // bay
        if row < rdc:
            if shop:
                return shopfront(shop, side, col, row, n, rdc)
            # rez-de-chaussée d'habitation : soubassement et porte au milieu
            if row < 2:
                return dark(base, 0.85)
            if rdc_door and bi == nb // 2 and 1 <= k <= bay - 3 and row <= rdc - 3:
                return P['door'] if side == 'l' else dark(P['door'], 0.8)
            if 2 <= k <= 3 and 3 <= row <= rdc - 3:
                return P['win'] if row < rdc - 3 else P['win_hi']
            return base
        r = (row - rdc) % FLOOR_PX
        fl = (row - rdc) // FLOOR_PX
        if trim and r == FLOOR_PX - 1:
            return dark(P[trim], 1.0 if side == 'l' else 0.8)
        if timber:
            if r in (0, FLOOR_PX - 1) or col % 6 == 0 or (col + r) % 6 == 0 and k not in (2, 3):
                tc = P[timber] if isinstance(timber, str) else P['colombage']
                return tc if side == 'l' else dark(tc, 0.8)
        if loggia and 1 <= k <= bay - 2 and r >= 1:
            # loggias colorées des HLM
            if r == 1:
                return P['rail']
            if k in (2, 3) and 2 <= r <= 7:
                return P['win_lit'] if (bi * 5 + fl * 3 + lit) % 13 == 0 else (P['win_hi'] if r == 7 else P['win'])
            return dark(P[loggia], 1.0 if side == 'l' else 0.8)
        if pattern == 'glass':
            if r == 0:
                return dark(base, 0.85)
            c = P['verre_hi'] if (col + r) % 9 == 0 else (P['verre2'] if r > 6 else P['verre'])
            if col % 6 == 0:
                c = dark(base, 0.9)
            return dark(c, 1.0 if side == 'l' else 0.85)
        if fl in balconies and r <= 2 and k >= 0:
            if r == 0:
                return P['sill'] if side == 'l' else dark(P['sill'], 0.85)
            return P['rail'] if (col % 2 == 0 or r == 2) else (P['win'] if 2 <= k <= 3 else base)
        if 2 <= k <= 3 and 1 <= r <= win_h:
            if r == 1:
                return P['sill'] if side == 'l' else dark(P['sill'], 0.85)
            if (bi * 7 + fl * 13 + lit * 5) % 17 == 0:
                return P['win_lit']
            return P['win_hi'] if r == win_h else P['win']
        if shutters and k in (1, 4) and 2 <= r <= win_h:
            c = P[shutters]
            return c if side == 'l' else dark(c, 0.8)
        if cornice and r == FLOOR_PX - 1 and mat == 'pierre':
            return dark(base, 0.9)
        return base
    return sh


def shopfront(shop, side, col, row, n, h):
    front, _ = shop
    f = 1.0 if side == 'l' else 0.8
    if row >= h - 3:
        return dark(P[front], f * 1.1)  # bandeau de l'enseigne
    if row < 1:
        return dark(P[front], f * 0.8)
    if col % 8 in (0, 1) or col < 2 or col > n - 3:
        return dark(P[front], f)
    if col % 8 == 5 and row <= h - 6:
        return dark(P['door2'], f)
    if (col * 5 + row * 3) % 41 == 0:
        return P['win_lit']
    return dark(P['win_hi'] if row == h - 4 else P['win'], f)


def awnings(x0, y0, w, d, zt, color, depth=1.1, drop=0.7):
    """Stores bannes rayés sur les deux façades visibles, au-dessus des vitrines."""
    oid = nid()

    def sh(face, u, v, z, px, py):
        c = P[color] if (px // 2) % 2 else P['store_w' if color != 'store_w' else 'store_v']
        return dark(c, ROOF_SHADE[face] if face != 'top' else 1.0)
    yf, xf = y0 + d, x0 + w
    heightfield(x0 + 0.6, yf, xf - 0.6, yf + depth, lambda X, Y: zt - drop * (Y - yf) / depth, sh, oid)
    heightfield(xf, y0 + 0.6, xf + depth, yf - 0.6, lambda X, Y: zt - drop * (X - xf) / depth, sh, oid)
    val = lambda c, r, n: dark(P[color] if (c // 2) % 2 else P['store_w'], 0.9)
    C.cv.wall_y(yf + depth, x0 + 0.6, xf - 0.6, zt - drop - 0.3, lambda x: zt - drop, val, oid)
    C.cv.wall_x(xf + depth, y0 + 0.6, yf - 0.6, zt - drop - 0.3, lambda y: zt - drop,
                lambda c, r, n: dark(val(c, r, n), 0.8), oid)


def walls(x0, y0, z0, w, d, h, mk, top=None, oid=None):
    """Volume dont les deux faces visibles reçoivent mk(side)."""
    return box(x0, y0, z0, w, d, h, mk('l'), mk('r'), top, oid)


# ---------------------------------------------------------------- sols des lots
def grass(px, py):
    h = (px * 7919 + py * 104729 + (px // 3) * 31 + (py // 2) * 17) % 97
    if h < 6:
        return P['grass2']
    if h < 12:
        return P['grass3']
    return P['grass0'] if ((px // 4 + py // 2) * 13 + px * py) % 11 else P['grass1']


def lot(kind):
    def sh(u, v, px, py):
        if u < 0.5 or v < 0.5 or TILE - 1 - u < 0.5 or TILE - 1 - v < 0.5:
            return P['curb']
        if kind == 'garden':
            return grass(px, py)
        if kind == 'yard':
            return P['yard2'] if (px + 2 * py) % 21 == 0 else P['yard']
        if kind == 'asphalt':
            return P['asphalt2'] if (px + py * 3) % 17 == 0 else P['asphalt']
        return P['pave2'] if (px + 2 * py) % 28 == 0 else P['pave']
    C.cv.top(0.5, 0.5, TILE - 0.5, TILE - 0.5, 0.0, sh, GROUND)


def patch(x0, y0, w, d, kind):
    def sh(u, v, px, py):
        if kind == 'gravel':
            return P['gravel2'] if (px * 3 + py * 7) % 5 == 0 else P['gravel']
        if kind == 'pool':
            if u < 0.4 or v < 0.4 or w - u < 0.4 or d - v < 0.4:
                return P['pool_e']
            return P['pool_l'] if (px + 2 * py) % 9 == 0 else P['pool']
        if kind == 'asphalt':
            return P['asphalt2'] if (px + py * 3) % 17 == 0 else P['asphalt']
        if kind == 'parking':
            if abs((u % 2.6) - 0.1) < 0.15 and 0.5 < v < d - 0.5:
                return P['paint']
            return P['asphalt2'] if (px + py * 3) % 17 == 0 else P['asphalt']
        if kind == 'garden':
            return grass(px, py)
        if kind == 'terrasse':
            return P['pave2'] if (px + py) % 4 == 0 else P['gravel']
        return P[kind]
    C.cv.top(x0, y0, x0 + w, y0 + d, 0.02, sh, GROUND)


def parasol(x, y, c):
    oid = nid()
    sbox(x - 0.06, y - 0.06, Z0, 0.12, 0.12, 2.1, P['iron'], oid=oid)

    def zf(X, Y):
        return 2.5 - 0.45 * np.maximum(np.abs(X - x), np.abs(Y - y))

    def sh(face, u, v, z, px, py):
        return dark(P[c] if (px // 2) % 2 else P['store_w'], ROOF_SHADE[face])
    heightfield(x - 1.2, y - 1.2, x + 1.2, y + 1.2, zf, sh, nid())
    shadow(x - 1.2, y - 1.2, 2.4, 2.4, 2.4)


# ---------------------------------------------------------------- habitat
def house(x0, y0, w, d, floors, mat, roof, pitch=0.8, shutters='v_bleu', ridge=None, timber=False, rdc_h=0,
          lit=0, mansarde=False, chim=True):
    oid = nid()
    h = floors * FH + rdc_h / (2 * S)
    walls(x0, y0, Z0, w, d, h, lambda s: facade(mat, s, floors, rdc=rdc_h, shutters=shutters, lit=lit,
                                                   timber=timber), oid=oid)
    z = Z0 + h
    if ridge:
        gable_end(x0, y0, w, d, z, pitch, facade(mat, 'r', 0, timber=timber), ridge, oid)
        hip_roof(x0, y0, w, d, z, pitch, roof, gable_ridge=ridge, oid=oid)
        rh = pitch * ((d if ridge == 'x' else w) / 2)
    else:
        hip_roof(x0, y0, w, d, z, pitch, roof, oid=oid)
        rh = pitch * min(w, d) / 2
    if chim:
        # souche posée sur le mur, qui dépasse le faîtage
        if ridge == 'x':
            chimney_stack(x0 + w * 0.7, y0 + d / 2 - 0.3, z, rh + 0.4 + 0.8, pots=1)
        elif ridge == 'y':
            chimney_stack(x0 + w / 2 - 0.3, y0 + d * 0.3, z, rh + 0.4 + 0.8, pots=1)
        else:
            cx, cy = x0 + w * 0.3, y0 + d * 0.35
            hh = pitch * (min(cx - x0, cy - y0) + 0.4 + 0.6)
            chimney_stack(cx, cy, z, hh + 0.9, pots=1)
    shadow(x0, y0, w, d, h + rh * 0.6)
    return z


def garden_dressing(rnd, hedges=True, trees=2, cypress=False):
    if hedges:
        hedge(0.8, 0.8, 14.4, 0.6)
        hedge(0.8, 1.4, 0.6, 13.8)
    spots = [(13.3, 2.8), (2.6, 13.3), (13.6, 13.4), (2.7, 6.0)]
    rnd.shuffle(spots)
    for (x, y) in spots[:trees]:
        tree(x, y, rnd.uniform(0.5, 0.65), 'cypress' if cypress else 'round')


def r1(v, rnd):
    lot('garden')
    if v == 0:  # pavillon crépi blanc, quatre pans de tuiles, volets bleus, garage
        patch(9.5, 8.5, 3.5, 7.0, 'gravel')
        house(3, 3, 9, 7, 1, 'blanc', 'tuile', 0.75, 'v_bleu', rdc_h=0)
        sbox(9.5, 10.2, Z0, 3.2, 4.0, 2.4, dark(P['blanc'], 0.95))
        hip_roof(9.5, 10.2, 3.2, 4.0, Z0 + 2.4, 0.3, 'tuile', over=0.2)
        garden_dressing(rnd, trees=2)
    elif v == 1:  # longère en pierre, ardoise, volets verts
        patch(2.0, 10.5, 11, 1.6, 'gravel')
        house(2, 4, 12, 6, 1, 'pierre', 'ardoise', 1.1, 'v_vert', ridge='x')
        hedge(0.8, 0.8, 14.4, 0.6)
        tree(13.5, 13.2, 0.7)
        tree(3, 13.6, 0.6)
    elif v == 2:  # mas provençal ocre, tuiles canal, volets lavande, piscine, cyprès
        patch(9.0, 9.5, 4.8, 3.6, 'pool')
        house(2.5, 2.5, 7, 9, 2, 'ocre', 'canal', 0.45, 'v_lavande', ridge='y')
        sbox(9.5, 2.5, Z0, 4, 5, FH, P['ocre'])
        hip_roof(9.5, 2.5, 4, 5, Z0 + FH, 0.45, 'canal', over=0.3, gable_ridge='x')
        tree(1.7, 13.5, 0.6, 'cypress')
        tree(3.2, 13.8, 0.6, 'cypress')
        tree(14.2, 14.0, 0.6, 'cypress')
    elif v == 3:  # pavillon années 70 sur sous-sol, tuiles mécaniques, volets bruns
        patch(10.5, 9.5, 3.0, 6.0, 'asphalt')
        oid = nid()
        walls(3, 3, Z0, 10, 7, 1.0, lambda s: facade('gris', s, 0, cornice=False), oid=oid)
        walls(3, 3, Z0 + 1.0, 10, 7, FH, lambda s: facade('creme', s, 1, shutters='v_brun', lit=3), oid=oid)
        gable_end(3, 3, 10, 7, Z0 + 1 + FH, 0.6, facade('creme', 'r', 0), 'x', oid)
        hip_roof(3, 3, 10, 7, Z0 + 1 + FH, 0.6, 'meca', gable_ridge='x', oid=oid)
        shadow(3, 3, 10, 7, 1 + FH + 2)
        garden_dressing(rnd, trees=2)
    elif v == 4:  # maison en meulière, chaînages brique, volets blancs, R+1
        house(3.5, 3.5, 8, 8, 2, 'meuliere', 'tuile', 0.9, 'v_blanc')
        muret(0.8, 0.8, 14.4, 0.35, 'meuliere')
        muret(0.8, 1.15, 0.35, 14.0, 'meuliere')
        patch(11.5, 6, 2.5, 9.5, 'gravel')
        tree(13.2, 3.0, 0.6)
        tree(2.6, 13.4, 0.55)
    else:  # maison à colombages, tuiles plates, toit raide
        house(3, 3.5, 8, 7, 2, 'creme', 'plate', 1.4, 'v_vertd', ridge='x', timber=True)
        patch(11.5, 3.5, 2.6, 2.6, 'gravel')
        hedge(0.8, 0.8, 14.4, 0.6)
        tree(13.0, 12.5, 0.7)
        tree(4, 13.4, 0.55)


def immeuble(x0, y0, w, d, floors, mat, roof='tuile', pitch=0.5, shutters=None, rdc_h=0, shop=None,
             balconies=(), lit=0, ridge=None, trim=None, bay=7, win_h=6, timber=False, loggia=None, pattern='win'):
    """Immeuble à toit en pente ou terrasse (roof=None)."""
    oid = nid()
    h = floors * FH + rdc_h / (2 * S)
    walls(x0, y0, Z0, w, d, h, lambda s: facade(mat, s, floors, rdc=rdc_h, shutters=shutters, shop=shop,
                                                   balconies=balconies, lit=lit, trim=trim, bay=bay,
                                                   win_h=win_h, timber=timber, loggia=loggia, pattern=pattern),
          oid=oid)
    z = Z0 + h
    rh = 0
    if shop and shop[1]:
        awnings(x0, y0, w, d, Z0 + rdc_h / (2 * S) - 0.9, shop[1])
    if roof == 'flat':
        C.cv.top(x0, y0, x0 + w, y0 + d, z, flat_roof(w, d, 'gravier'), oid)
        sbox(x0, y0, z, w, 0.3, 0.6, P['roof_hi'], oid=oid)
        sbox(x0, y0, z, 0.3, d, 0.6, P['roof_hi'], oid=oid)
        sbox(x0, y0 + d - 0.3, z, w, 0.3, 0.6, P['roof_hi'], oid=oid)
        sbox(x0 + w - 0.3, y0, z, 0.3, d, 0.6, P['roof_hi'], oid=oid)
    elif roof:
        if ridge:
            gable_end(x0, y0, w, d, z, pitch, facade(mat, 'r', 0), ridge, oid)
        hip_roof(x0, y0, w, d, z, pitch, roof, over=0.5, gable_ridge=ridge, oid=oid)
        rh = pitch * min(w, d) / 2
    shadow(x0, y0, w, d, h + rh * 0.6)
    return z, rh


def haussmann(x0, y0, w, d, floors=5, rdc_h=14, shop=None, lit=0, rotonde=False, flags=False):
    """Immeuble haussmannien : pierre de taille, balcons filants aux 2e et 5e, comble mansardé zinc."""
    oid = nid()
    h = floors * FH + rdc_h / (2 * S)
    bal = (1, floors - 1)
    walls(x0, y0, Z0, w, d, h, lambda s: facade('pierre', s, floors, rdc=rdc_h, shop=shop, balconies=bal,
                                                   lit=lit, bay=6, win_h=7), oid=oid)
    z = Z0 + h
    if shop and shop[1]:
        awnings(x0, y0, w, d, Z0 + rdc_h / (2 * S) - 0.9, shop[1])
    # corniche saillante
    sbox(x0 - 0.2, y0 - 0.2, z - 0.25, w + 0.4, d + 0.4, 0.3, P['pierre'], oid=oid)
    ztop = mansard(x0, y0, w, d, z + 0.05)
    for k in range(2):
        chimney_stack(x0 + 2 + k * (w - 5), y0 + d / 2 - 0.3, ztop - 0.3, 1.3, pots=3)
    if rotonde:
        # rotonde d'angle couronnée d'un dôme
        cx, cy, r = x0 + w - 1.5, y0 + d - 1.5, 2.2
        hr = h + 3.2
        cylinder(cx, cy, Z0, hr, r, 'pierre', rings=FLOOR_PX)
        oidd = nid()

        def zf(X, Y):
            q = np.clip(1 - ((X - cx) ** 2 + (Y - cy) ** 2) / (r * r), 0, 1)
            return Z0 + hr + 3.4 * np.sqrt(q)
        heightfield(cx - r, cy - r, cx + r, cy + r, zf, lambda f, u, v, z, px, py: dark(
            P['ardoise'] if (px // 2) % 3 else P['ardoise2'], ROOF_SHADE[f]), oidd)
        sbox(cx - 0.1, cy - 0.1, Z0 + hr + 3.3, 0.2, 0.2, 1.0, P['or_'])
    if flags:
        for k, c in enumerate(('v_bleu', 'sill', 'd_rouge')):
            fx = x0 + 3 + k * 2.2
            sbox(fx, y0 + d + 0.05, Z0 + rdc_h / (2 * S) + 0.5, 0.1, 0.1, 2.2, P['iron'])
            box(fx + 0.1, y0 + d, Z0 + rdc_h / (2 * S) + 1.4, 1.2, 0.1, 1.2, solid(P[c]), solid(dark(P[c], 0.8)), None)
    shadow(x0, y0, w, d, h + 3)


def r2(v, rnd):
    if v == 0:  # maisons de ville mitoyennes de faubourg, crépi, volets
        lot('pave')
        immeuble(1.0, 1.5, 7.0, 10, 2, 'creme', 'tuile', 0.55, 'v_bleu', rdc_h=10, ridge='y', lit=2)
        immeuble(8.0, 1.5, 7.0, 10, 3, 'gris', 'tuile', 0.55, 'v_vert', rdc_h=10, ridge='y', lit=5)
        patch(1.0, 12, 14, 3.4, 'garden')
        tree(4, 13.8, 0.5)
    elif v == 1:  # maisons du Nord en brique, pignons
        lot('pave')
        for k in range(3):
            house(1 + k * 4.8, 2.5, 4.6, 10, 2, 'brique', 'meca', 1.1, 'v_blanc', ridge='y', lit=k * 3, chim=k != 1)
        patch(1, 13, 14, 2.4, 'garden')
    elif v == 2:  # immeuble toulousain en brique rose, R+3, tuiles canal
        lot('pave')
        immeuble(1.5, 1.5, 13, 12, 3, 'briquerose', 'canal', 0.4, 'v_vert', rdc_h=12, lit=4, ridge='x')
        tree(13.5, 14.2, 0.55)
    elif v == 3:  # immeuble années 30, crépi blanc, toit-terrasse, balcons
        lot('pave')
        immeuble(1.5, 1.5, 13, 12, 4, 'blanc', 'flat', balconies=(1, 3), rdc_h=12, lit=1, trim='gris')
    elif v == 4:  # petit collectif récent : enduit blanc, attique bois, toit plat
        lot('garden')
        z, _ = immeuble(1.5, 2, 13, 11, 3, 'blanc', 'flat', balconies=(0, 1, 2), lit=6, bay=8)
        oid = nid()
        walls(1.5, 2, z, 9, 9, FH, lambda s: facade('bois', s, 1, lit=2, bay=8), flat_roof(9, 9, 'gravier'), oid)
        shadow(1.5, 2, 9, 9, z + FH)
        tree(13.6, 14.0, 0.6)
        hedge(0.8, 14.5, 9, 0.6)
    else:  # immeuble de bourg en pierre, ardoise, lucarnes
        lot('pave')
        z, _ = immeuble(1.5, 2, 13, 11, 3, 'pierre', None, shutters='v_gris', rdc_h=11, lit=3)
        sbox(1.3, 1.8, z - 0.2, 13.4, 11.4, 0.3, P['pierre'])
        mansard(1.5, 2, 13, 11, z + 0.05, mat='ardoise', low='ardoise', hm=2.6, steep=1.6)
        chimney_stack(3, 6.5, z + 2.0, 1.4, pots=2)
        shadow(1.5, 2, 13, 11, z + 2)


def r3(v, rnd):
    lot('pave')
    if v == 0:
        haussmann(0.6, 0.6, 14.8, 14.8, 5, rdc_h=14, lit=2)
    elif v == 1:  # haussmannien d'angle à rotonde
        haussmann(0.6, 0.6, 14.8, 14.8, 6, rdc_h=12, lit=7, rotonde=True)
    elif v == 2:  # barre HLM années 60, loggias colorées
        lot('garden')
        immeuble(1.0, 4.0, 14, 8.5, 9, 'beton', 'flat', rdc_h=10, loggia='v_bleu', bay=8, lit=4)
        patch(1.0, 13, 14, 2.2, 'parking')
        tree(2.5, 2.5, 0.6)
        tree(13.5, 2.5, 0.6)
    elif v == 3:  # tour HLM
        lot('garden')
        immeuble(3.5, 3.5, 9, 9, 13, 'beton', 'flat', rdc_h=10, loggia='store_j', bay=7, lit=9)
        patch(1.0, 13.5, 14, 1.8, 'parking')
        tree(2.2, 2.2, 0.6)
        tree(14, 4, 0.6)
    elif v == 4:  # résidence récente, balcons filants, attique
        z, _ = immeuble(1.0, 1.0, 14, 14, 5, 'blanc', 'flat', rdc_h=11, balconies=(0, 1, 2, 3, 4), bay=8, lit=5)
        walls(1.0, 1.0, z, 10, 10, FH, lambda s: facade('ardoise', s, 1, bay=8, lit=1), flat_roof(10, 10, 'gravier'))
        shadow(1, 1, 14, 14, z + FH)
    else:  # immeuble lyonnais : crépi ocre-rose, hautes fenêtres, toit de tuiles plat
        immeuble(0.6, 0.6, 14.8, 14.8, 6, 'rose', 'canal', 0.35, 'v_blanc', rdc_h=12, win_h=7, lit=8, bay=6, ridge='x')


# ---------------------------------------------------------------- commerce
def c1(v, rnd):
    lot('pave')
    if v == 0:  # boulangerie : devanture bordeaux, store rayé
        immeuble(2, 2, 11, 9, 1, 'creme', 'tuile', 0.6, 'v_bleu', rdc_h=14, shop=('d_bordeaux', 'store_r'),
                 ridge='x')
        patch(2, 11.4, 11, 3.5, 'terrasse')
    elif v == 1:  # café-tabac : carotte rouge, terrasse à parasols
        immeuble(2, 2, 12, 9, 1, 'blanc', 'tuile', 0.55, 'v_vert', rdc_h=14, shop=('d_vert', 'store_v'))
        oid = nid()
        box(14.0, 6, Z0 + 3.2, 0.15, 1.0, 1.5, solid(P['tabac']), solid(dark(P['tabac'])), None, oid)
        patch(2, 11.4, 12, 3.8, 'terrasse')
        parasol(5, 13.4, 'store_v')
        parasol(10, 13.4, 'store_v')
    elif v == 2:  # épicerie de bourg, pierre et ardoise
        immeuble(1.5, 2, 13, 10, 1, 'pierre', 'ardoise', 0.9, 'v_gris', rdc_h=14, shop=('d_bleu', 'store_b'),
                 ridge='x')
        for k in range(4):
            sbox(3 + k * 1.6, 12.4, Z0, 1.2, 0.8, 0.7, P['d_bois'])
            sbox(3.1 + k * 1.6, 12.5, Z0 + 0.7, 1.0, 0.6, 0.2, [P['tuile'], P['leaf3'], P['jaune'], P['leaf2']][k])
    elif v == 3:  # pharmacie : croix verte
        immeuble(2, 2, 12, 10, 2, 'blanc', 'meca', 0.5, 'v_gris', rdc_h=14, shop=('d_noir', None), lit=3)
        oid = nid()
        box(14.0, 5, Z0 + 4.0, 0.15, 1.3, 1.3, lambda c, r, n: P['croix'] if (abs(c - n // 2) <= 0 or 2 <= r <= 2) or (r in (2, 3)) else dark(P['croix'], 0.6),
            lambda c, r, n: P['croix'] if (c in (1, 2) or r in (2, 3)) else dark(P['croix'], 0.55), None, oid)
    elif v == 4:  # fleuriste en maison de ville
        immeuble(2, 1.5, 12, 9, 2, 'jaune', 'tuile', 0.55, 'v_bleu', rdc_h=14, shop=('d_vert', 'store_w'),
                 ridge='x', lit=6)
        for k in range(6):
            x = 2.5 + k * 1.8
            sbox(x, 11.2, Z0, 0.9, 0.9, 0.5, P['pot'])
            tree(x + 0.45, 11.6, 0.25, z=Z0 + 0.5)
    else:  # auberge-restaurant en longère avec terrasse
        lot('garden')
        house(2, 2.5, 12, 7, 1, 'pierre', 'ardoise', 1.0, 'v_bordeaux', ridge='x', rdc_h=0)
        patch(2, 10.5, 12, 4.5, 'terrasse')
        for x in (4, 8, 12):
            parasol(x, 12.8, 'store_r')


def c2(v, rnd):
    lot('pave')
    if v == 0:  # immeuble crépi R+3 avec brasserie et terrasse
        immeuble(1.5, 1.5, 13, 10, 3, 'creme', 'tuile', 0.45, 'v_bleu', rdc_h=14, shop=('d_rouge', 'store_r'),
                 lit=2, balconies=(0,))
        patch(1.5, 12, 13, 3.4, 'terrasse')
        for x in (3.5, 7.5, 11.5):
            parasol(x, 13.6, 'store_r')
    elif v == 1:  # immeuble de pierre, banque au rez-de-chaussée
        z, _ = immeuble(1.0, 1.0, 14, 13, 3, 'pierre', None, rdc_h=14, shop=('d_bleu', None), balconies=(0,),
                        lit=4, bay=6, win_h=7)
        sbox(0.8, 0.8, z - 0.25, 14.4, 13.4, 0.3, P['pierre'])
        mansard(1.0, 1.0, 14, 13, z + 0.05, mat='ardoise', low='ardoise', hm=2.6, steep=2.0)
        shadow(1, 1, 14, 13, z + 2)
    elif v == 2:  # supermarché de proximité avec parking
        lot('asphalt')
        patch(1, 9.5, 14.5, 5.5, 'parking')
        oid = nid()
        walls(1, 1, Z0, 14, 8, 4.5, lambda s: (lambda c, r, n: shopfront(('d_rouge', None), s, c, r, n, 16)
                                                if r < 16 else material('bardage_w', s, c, r)),
              flat_roof(14, 8), oid)
        box(5, 9.0, Z0 + 3.0, 5, 0.1, 1.5, lambda c, r, n: P['store_w'] if 1 <= r <= 3 and c % 3 else P['d_rouge'],
            solid(P['d_rouge']), None)
        shadow(1, 1, 14, 8, 4.5)
        car(3, 12.5, False)
        car(8.2, 12.5, False)
        car(13.5, 12.5, False)
    elif v == 3:  # immeuble en brique R+3, commerces
        immeuble(1.5, 1.5, 13, 12, 3, 'brique', 'ardoise', 0.6, 'v_blanc', rdc_h=14, shop=('d_noir', 'store_j'),
                 lit=6, trim='pierre')
    elif v == 4:  # hôtel de ville moyenne, volets et drapeaux
        immeuble(1.0, 1.0, 14, 13, 4, 'jaune', 'ardoise', 0.7, 'v_vert', rdc_h=14, shop=('d_vert', 'store_v'),
                 lit=8, balconies=(0,))
        for k, c in enumerate(('v_bleu', 'sill', 'd_rouge')):
            sbox(3 + k * 2.4, 14.05, Z0 + 4.5, 0.1, 0.1, 2.0, P['iron'])
            box(3.1 + k * 2.4, 14.0, Z0 + 5.3, 1.1, 0.1, 1.1, solid(P[c]), solid(dark(P[c], 0.8)), None)
    else:  # halle de marché : charpente de fonte, grand toit de tuiles
        oid = nid()
        for x in (1.5, 5.6, 9.7, 13.6):
            for y in (2, 6.9, 11.8):
                sbox(x, y, Z0, 0.5, 0.5, 4.2, P['v_vertd'], oid=oid)
        for x in (3, 7, 11):
            sbox(x, 4, Z0, 1.8, 1.0, 0.9, P['d_bois'])
            sbox(x, 9, Z0, 1.8, 1.0, 0.9, P['d_bois'])
            sbox(x + 0.1, 4.1, Z0 + 0.9, 1.6, 0.8, 0.15, P['leaf3'])
            sbox(x + 0.1, 9.1, Z0 + 0.9, 1.6, 0.8, 0.15, P['tuile'])
        gable_end(1.5, 2, 12.6, 10.3, Z0 + 4.2, 0.45, lambda c, r, n: P['sky'] if c % 3 else P['v_vertd'], 'y')
        hip_roof(1.5, 2, 12.6, 10.3, Z0 + 4.2, 0.45, 'tuile', over=0.8, gable_ridge='y')
        shadow(1.5, 2, 12.6, 10.3, 5.5)


def office_tower(x0, y0, w, d, floors, mat, rdc_h=14, crown='flat'):
    oid = nid()
    h = floors * FH + rdc_h / (2 * S)
    walls(x0, y0, Z0, w, d, h, lambda s: facade(mat, s, floors, rdc=rdc_h, shop=('d_noir', None), pattern='glass'),
          flat_roof(w, d), oid)
    z = Z0 + h
    if crown == 'tech':
        walls(x0 + 2, y0 + 2, z, w - 4, d - 4, 2.5, lambda s: solid(material('bardage_g', s, 0, 0)),
              flat_roof(w - 4, d - 4))
    shadow(x0, y0, w, d, h)


def c3(v, rnd):
    lot('pave')
    if v == 0:  # grand magasin haussmannien à rotonde
        haussmann(0.6, 0.6, 14.8, 14.8, 6, rdc_h=18, shop=('d_noir', 'store_r'), lit=3, rotonde=True)
    elif v == 1:  # tour de bureaux en verre
        office_tower(2.5, 2.5, 11, 11, 17, 'bardage_g', crown='tech')
    elif v == 2:  # haussmannien commerçant, enseignes
        haussmann(0.6, 0.6, 14.8, 14.8, 5, rdc_h=16, shop=('d_bordeaux', 'store_j'), lit=5)
    elif v == 3:  # grand hôtel haussmannien à drapeaux
        haussmann(0.6, 0.6, 14.8, 14.8, 6, rdc_h=16, shop=('d_bois', 'store_v'), lit=9, flags=True)
    elif v == 4:  # immeuble de bureaux pierre et verre, angle arrondi
        oid = nid()
        walls(1, 1, Z0, 14, 14, 9 * FH, lambda s: facade('beton', s, 9, rdc=14, shop=('d_noir', None),
                                                           pattern='glass'), flat_roof(14, 14), oid)
        shadow(1, 1, 14, 14, 9 * FH + 2)
        walls(4, 4, Z0 + 9 * FH + 2, 8, 8, 2 * FH, lambda s: facade('ardoise', s, 2, pattern='glass'), flat_roof(8, 8))
    else:  # tour de bureaux vert d'eau
        office_tower(3, 3, 10, 10, 15, 'bardage_v', crown='tech')


# ---------------------------------------------------------------- industrie
def sheds(x0, y0, w, d, z, p=3.0, h=1.6, mat='bardage_g', glass=True):
    """Toiture en dents de scie, verrières tournées vers +x."""
    oid = nid()

    def zf(X, Y):
        return z + h * (((X - x0) % p) / p)

    def sh(face, u, v, zz, px, py):
        c = P['ardoise'] if (py % 2) else P['ardoise2']
        return dark(c, ROOF_SHADE[face] * 1.05)
    heightfield(x0, y0, x0 + w, y0 + d, zf, sh, oid)
    if glass:
        for k in range(1, int(w / p) + 1):
            xx = x0 + k * p
            if xx > x0 + w - 0.01:
                break
            C.cv.wall_x(xx - 0.01, y0, y0 + d, z, lambda y: z + h,
                        lambda c, r, n: P['sky2'] if c % 4 == 0 else P['sky'], oid)
    C.cv.wall_y(y0 + d, x0, x0 + w, z, lambda x: z + h * (((x - x0) % p) / p) if (x - x0) % p > 0.02 else z + h,
                lambda c, r, n: material(mat, 'l', c, r), oid)


def hall(x0, y0, w, d, h, mat, roof='sheds', doors=2, band=True):
    oid = nid()

    def mk(side):
        def sh(col, row, n):
            if side == 'l' and row <= 12 and doors and (col % max(1, n // doors)) in range(3, 14):
                return P['door_ind2'] if row % 3 == 0 else P['door_ind']
            if band and row in (int(h * 2 * S) - 6, int(h * 2 * S) - 5) and col % 3:
                return P['win'] if side == 'l' else dark(P['win'], 0.85)
            return material(mat, side, col, row)
        return sh
    walls(x0, y0, Z0, w, d, h, mk, flat_roof(w, d) if roof == 'flat' else None, oid)
    if roof == 'sheds':
        sheds(x0, y0, w, d, Z0 + h, mat=mat)
    elif roof == 'gable':
        gable_end(x0, y0, w, d, Z0 + h, 0.3, mk('r'), 'x', oid)
        hip_roof(x0, y0, w, d, Z0 + h, 0.3, 'zinc', over=0.3, gable_ridge='x', oid=oid)
    elif roof == 'tuile':
        gable_end(x0, y0, w, d, Z0 + h, 0.5, mk('r'), 'x', oid)
        hip_roof(x0, y0, w, d, Z0 + h, 0.5, 'meca', over=0.4, gable_ridge='x', oid=oid)
    shadow(x0, y0, w, d, h + 1.5)


def i1(v, rnd):
    lot('yard')
    if v == 0:  # atelier d'artisan en brique à sheds
        hall(2, 2, 12, 9, 4.5, 'brique', 'sheds')
        for k in range(3):
            sbox(3 + k * 1.4, 12.5, Z0, 1.1, 1.1, 1.0, P['d_bois'])
    elif v == 1:  # coopérative agricole : hangar et silos
        hall(1.5, 1.5, 9, 9, 5, 'bardage_v', 'gable', doors=1)
        for k, y in enumerate((3.5, 7.2)):
            cylinder(13.0, y, Z0, 8 + k, 1.7, 'inox', rings=6)
        truck(6, 13, True, 'cab_r')
    elif v == 2:  # entrepôt bardage bleu à quais
        hall(1.5, 1.5, 13, 9, 5.5, 'bardage_b', 'flat', doors=3)
        truck(5, 13.2, True)
    elif v == 3:  # menuiserie : bardage bois, piles de planches
        hall(2, 2, 11, 8, 4.5, 'bois', 'gable', doors=1)
        for k in range(3):
            for j in range(3):
                sbox(3 + k * 3, 11.5 + j * 0.0, Z0 + j * 0.35, 2.4, 2.4, 0.35, P['bois' if j % 2 else 'bois2'])
    elif v == 4:  # garage automobile
        hall(1.5, 2, 12, 8, 4.5, 'bardage_w', 'flat', doors=2)
        box(1.5, 10.0, Z0 + 3.6, 12, 0.1, 0.8, solid(P['d_rouge']), solid(P['d_rouge']), None)
        car(4, 12.5, True)
        car(10, 13, True)
    else:  # petite usine en crépi à toit de tuiles
        hall(1.5, 2, 13, 8, 5.5, 'creme', 'tuile', doors=1)
        stack(13.5, 13.0, Z0, 9, 0.6, 'brique')


def i2(v, rnd):
    lot('yard')
    if v == 0:  # usine en brique du Nord, sheds et cheminée
        hall(1.5, 1.5, 12, 11, 6, 'brique', 'sheds')
        stack(14.0, 3, Z0, 18, 0.9, 'brique')
    elif v == 1:  # entrepôt logistique à quais, camions
        hall(1.0, 1.0, 14, 9, 7, 'bardage_w', 'flat', doors=4)
        truck(4, 12.8, True)
        truck(11, 12.8, True, 'cab_r')
    elif v == 2:  # cimenterie : silos en béton
        hall(1.5, 8.5, 7, 6, 6, 'beton', 'flat', doors=1)
        for k in range(3):
            cylinder(3 + k * 4, 4, Z0, 14, 1.8, 'beton', rings=8)
        sbox(10, 9, Z0, 1.0, 5.5, 9, P['metal_d'])
    elif v == 3:  # agroalimentaire : cuves inox
        hall(1.5, 1.5, 9, 13, 6, 'bardage_w', 'flat', doors=2)
        for y in (3, 7.5, 12):
            cylinder(13, y, Z0, 7, 1.5, 'inox', rings=5)
    elif v == 4:  # usine à sheds métalliques
        hall(1.0, 1.0, 14, 12, 6, 'bardage_g', 'sheds', doors=3)
        stack(2.5, 14.3, Z0, 10, 0.5, 'beton')
    else:  # centrale à béton : trémies, tapis
        hall(1.5, 1.5, 6, 6, 5, 'bardage_r', 'flat', doors=1)
        sbox(9, 3, Z0, 4, 4, 11, P['jaune_ind'])
        cylinder(11, 11, Z0, 9, 1.8, 'cuve', rings=6)
        truck(5, 12.5, True, 'cab_r')


def i3(v, rnd):
    lot('yard')
    if v == 0:  # grande usine en brique, deux cheminées
        hall(1, 1, 14, 13, 8, 'brique', 'sheds', doors=3)
        stack(3, 3, Z0 + 8, 18, 0.9)
        stack(6.5, 3, Z0 + 8, 14, 0.8)
    elif v == 1:  # raffinerie : colonnes et cuves
        for (x, y, r, h) in ((3, 3, 1.8, 5), (3, 8, 1.8, 5), (3, 13, 1.8, 5)):
            cylinder(x, y, Z0, h, r, 'cuve', rings=4)
        cylinder(9, 4, Z0, 20, 0.9, 'inox', rings=5)
        cylinder(11.5, 5.5, Z0, 16, 0.8, 'inox', rings=5)
        sbox(8, 9, Z0, 6, 5, 4, P['metal_d'])
        stack(13.5, 12.5, Z0, 22, 0.6, 'beton')
    elif v == 2:  # usine automobile : très grand hall
        hall(0.8, 0.8, 14.4, 14.4, 10, 'bardage_w', 'flat', doors=4)
        walls(3, 3, Z0 + 10, 9, 4, 2, lambda s: solid(material('bardage_g', s, 0, 0)), flat_roof(9, 4))
        box(0.8, 15.2, Z0 + 8, 9, 0.1, 1.2, solid(P['bleu_ind']), solid(P['bleu_ind']), None)
    elif v == 3:  # aciérie : haute halle rouillée et cheminée
        hall(1, 4, 10, 11, 11, 'bardage_r', 'gable', doors=1)
        stack(13.5, 3, Z0, 26, 1.1, 'beton')
        sbox(11, 9, Z0, 1, 1, 13, P['rust_d'])
    elif v == 4:  # sucrerie : silos et hall
        hall(1, 7, 14, 8, 8, 'bardage_g', 'gable', doors=2)
        for k in range(3):
            cylinder(3 + k * 4.5, 3, Z0, 16, 2.0, 'cuve', rings=8)
    else:  # usine chimique : sphères et tuyauteries
        hall(1, 1, 8, 8, 8, 'bardage_w', 'flat', doors=1)
        for (x, y) in ((12, 4), (12, 11), (5, 12.5)):
            cylinder(x, y, Z0, 9, 2.0, 'cuve', rings=4)
        sbox(9.5, 7.5, Z0 + 6, 5, 0.4, 0.4, P['jaune_ind'])
        sbox(5, 9.5, Z0 + 6, 0.4, 3, 0.4, P['jaune_ind'])
        stack(2.5, 13.5, Z0, 20, 0.5, 'beton')


# ---------------------------------------------------------------- variantes 7 à 12
def r1b(v, rnd):
    lot('garden')
    if v == 0:  # chalet savoyard : soubassement de pierre, étage en bois, grand toit débordant
        oid = nid()
        walls(3, 3.5, Z0, 9, 8, FH, lambda s: facade('pierre', s, 1, shutters='v_bordeaux', lit=2), oid=oid)
        walls(3, 3.5, Z0 + FH, 9, 8, FH, lambda s: facade('bois', s, 1, balconies=(0,), lit=5), oid=oid)
        gable_end(3, 3.5, 9, 8, Z0 + 2 * FH, 0.55, facade('bois', 'r', 0), 'x', oid)
        hip_roof(3, 3.5, 9, 8, Z0 + 2 * FH, 0.55, 'ardoise', over=1.0, gable_ridge='x', oid=oid)
        shadow(3, 3.5, 9, 8, 2 * FH + 2)
        for k in range(3):
            sbox(12.8, 4 + k * 0.5, Z0 + k * 0.0, 1.6, 0.45, 1.2 - k * 0.3, P['bois2'])
        tree(13.4, 13.2, 0.7, 'cypress')
        tree(2.4, 13.5, 0.65, 'cypress')
    elif v == 1:  # maison basque : blanche à colombages rouges, toit dissymétrique
        house(3, 3, 9, 9, 2, 'blanc', 'canal', 0.5, 'colombage_r', ridge='y', timber='colombage_r')
        patch(12.5, 4, 2, 10, 'gravel')
        hedge(0.8, 0.8, 14.4, 0.6)
        tree(13.5, 13.5, 0.6)
    elif v == 2:  # chaumière normande : colombages, toit de chaume
        house(3, 4, 10, 6, 1, 'creme', 'chaume', 1.3, 'v_vertd', ridge='x', timber=True, rdc_h=2)
        for k in range(3):
            tree(2.2 + k * 5, 13.4, 0.6)  # pommiers
        hedge(0.8, 0.8, 14.4, 0.6)
    elif v == 3:  # villa balnéaire : brique et pierre, toit pentu, tourelle
        house(3, 3.5, 8, 8, 2, 'briquerose', 'ardoise', 1.3, 'v_blanc', ridge='y')
        t = walls(10.2, 9.0, Z0, 2.6, 2.6, 2 * FH + 1, lambda s: facade('pierre', s, 2, bay=5))
        hip_roof(10.2, 9.0, 2.6, 2.6, Z0 + 2 * FH + 1, 2.0, 'ardoise', over=0.2, oid=t)
        shadow(10.2, 9, 2.6, 2.6, 2 * FH + 3)
        muret(0.8, 0.8, 14.4, 0.35, 'pierre')
        tree(13.3, 3.0, 0.6)
    elif v == 4:  # maison de maître : pierre, ardoise, mansarde
        z, _ = immeuble(3, 3, 10, 8, 2, 'pierre', None, shutters='v_gris', rdc_h=12, lit=6, bay=6, win_h=7)
        sbox(2.8, 2.8, z - 0.2, 10.4, 8.4, 0.3, P['pierre'])
        mansard(3, 3, 10, 8, z + 0.05, mat='ardoise', low='ardoise', hm=2.4, steep=2.2)
        shadow(3, 3, 10, 8, z + 2.5)
        patch(6.5, 11.3, 2.5, 4.2, 'gravel')
        muret(0.8, 0.8, 14.4, 0.35, 'pierre')
        muret(0.8, 1.15, 0.35, 14.0, 'pierre')
        tree(13.2, 13.0, 0.75)
        tree(2.6, 13.6, 0.55)
    else:  # maison contemporaine : cubes enduit gris et bardage bois, toit plat
        o = walls(3, 3, Z0, 10, 7, FH, lambda s: facade('gris', s, 1, bay=6, win_h=7, lit=1),
                  flat_roof(10, 7, 'gravier'))
        walls(3, 3, Z0 + FH, 6, 7, FH, lambda s: facade('bois', s, 1, bay=8, lit=3), flat_roof(6, 7, 'gravier'))
        _ = o
        shadow(3, 3, 10, 7, 2 * FH)
        patch(9.2, 11, 4.5, 3, 'pool')
        tree(2.5, 13.5, 0.6)


def r2b(v, rnd):
    lot('pave')
    if v == 0:  # immeuble de rapport brique et pierre, fin XIXe, toit d'ardoise
        z, _ = immeuble(1.5, 1.5, 13, 12, 3, 'brique', None, rdc_h=12, trim='pierre', lit=2, bay=6, win_h=7,
                        balconies=(0,))
        sbox(1.3, 1.3, z - 0.2, 13.4, 12.4, 0.3, P['pierre'])
        mansard(1.5, 1.5, 13, 12, z + 0.05, mat='zinc', low='ardoise', hm=2.6, steep=2.6)
        shadow(1.5, 1.5, 13, 12, z + 3)
    elif v == 1:  # copropriété des années 60, R+4, toit plat
        lot('garden')
        immeuble(1.5, 3, 13, 9, 4, 'beton', 'flat', rdc_h=10, loggia='vert_d', bay=8, lit=3)
        patch(1.5, 13, 13, 2.2, 'parking')
    elif v == 2:  # maison bourgeoise divisée en appartements, meulière R+2
        lot('garden')
        house(2.5, 2.5, 10, 10, 3, 'meuliere', 'tuile', 0.9, 'v_blanc', lit=4)
        tree(13.5, 13.5, 0.6)
    elif v == 3:  # petit immeuble alpin : pierre et bois, balcons
        z, _ = immeuble(1.5, 2, 13, 10, 1, 'pierre', None, rdc_h=10, shutters='v_bordeaux', lit=1)
        o = walls(1.5, 2, z, 13, 10, 2 * FH, lambda s: facade('bois', s, 2, balconies=(0, 1), lit=4, bay=7))
        gable_end(1.5, 2, 13, 10, z + 2 * FH, 0.5, facade('bois', 'r', 0), 'y', o)
        hip_roof(1.5, 2, 13, 10, z + 2 * FH, 0.5, 'ardoise', over=1.0, gable_ridge='y', oid=o)
        shadow(1.5, 2, 13, 10, z + 2 * FH + 3)
    elif v == 4:  # immeuble méditerranéen ocre, volets bleus, R+3
        immeuble(1.5, 1.5, 13, 12, 3, 'ocre', 'canal', 0.35, 'v_bleu', rdc_h=12, lit=7, ridge='x', balconies=(1,))
        tree(14, 14.2, 0.5, 'cypress')
    else:  # deux maisons de ville en pierre à pignon sur rue
        house(1, 2, 6.8, 11, 2, 'pierre', 'ardoise', 1.2, 'v_gris', ridge='y', lit=2, rdc_h=0)
        house(8.2, 2, 6.8, 11, 3, 'creme', 'tuile', 0.9, 'v_vert', ridge='y', lit=7, rdc_h=0)
        patch(1, 13.5, 14, 1.8, 'garden')


def r3b(v, rnd):
    lot('pave')
    if v == 0:  # post-haussmannien brique et pierre, bow-windows
        haussmann_brique(0.6, 0.6, 14.8, 14.8, 6)
    elif v == 1:  # immeuble Art déco, toit-terrasse, gradins en attique
        z, _ = immeuble(0.8, 0.8, 14.4, 14.4, 6, 'creme', 'flat', rdc_h=14, balconies=(2, 5), lit=4, bay=6, win_h=7,
                        trim='gris')
        walls(0.8, 0.8, z, 11, 11, FH, lambda s: facade('creme', s, 1, bay=6, win_h=7), flat_roof(11, 11, 'gravier'))
        walls(0.8, 0.8, z + FH, 7.5, 7.5, FH, lambda s: facade('creme', s, 1, bay=6, win_h=7),
              flat_roof(7.5, 7.5, 'gravier'))
        shadow(0.8, 0.8, 14.4, 14.4, z + 2 * FH)
    elif v == 2:  # unité d'habitation en béton brut sur pilotis, loggias colorées
        lot('garden')
        for x in (2, 6, 10, 13.5):
            sbox(x, 5.2, Z0, 0.7, 0.7, 2.6, P['brut'])
        o = walls(1.5, 4.5, Z0 + 2.6, 13, 7.5, 11 * FH, lambda s: (lambda c, r, n: dark(
            P[['store_r', 'store_j', 'v_bleu', 'v_vert'][(c // 6) % 4]], 1.0 if s == 'l' else 0.8)
            if (c % 6 in (1, 2) and r % FLOOR_PX in range(2, 8)) else facade('brut', s, 11, loggia='brut', bay=6)(c, r, n)),
            flat_roof(13, 7.5, 'brut'))
        sbox(5, 7, Z0 + 2.6 + 11 * FH, 3, 2.5, 2.2, P['brut'], oid=o)
        shadow(1.5, 4.5, 13, 7.5, 11 * FH + 3)
        tree(3, 14, 0.6)
        tree(12, 14, 0.6)
    elif v == 3:  # barre HLM rose, années 70
        lot('garden')
        immeuble(0.8, 5.0, 14.4, 7.5, 10, 'rose', 'flat', rdc_h=10, loggia='blanc', bay=7, lit=2)
        patch(0.8, 13.0, 14.4, 2.2, 'parking')
        tree(2.5, 2.5, 0.6)
    elif v == 4:  # résidence récente à toit végétalisé et bardage bois
        z, _ = immeuble(1, 1, 14, 14, 6, 'blanc', None, rdc_h=12, balconies=(1, 3, 5), lit=6, bay=8)
        C.cv.top(1, 1, 15, 15, z, lambda u, v, px, py: P['vegetal2'] if (px * 3 + py * 5) % 7 == 0 else P['vegetal'],
                 nid())
        walls(5, 5, z, 6, 6, FH, lambda s: facade('bois', s, 1, bay=8), flat_roof(6, 6, 'gravier'))
        shadow(1, 1, 14, 14, z + FH)
    else:  # immeuble marseillais ocre clair, R+6, tuiles
        immeuble(0.6, 0.6, 14.8, 14.8, 7, 'jaune', 'canal', 0.3, 'v_vert', rdc_h=12, win_h=7, lit=3, bay=6, ridge='y')


def haussmann_brique(x0, y0, w, d, floors):
    oid = nid()
    rdc_h = 13
    h = floors * FH + rdc_h / (2 * S)
    mk = lambda s: facade('brique', s, floors, rdc=rdc_h, balconies=(1, floors - 1), lit=6, bay=6, win_h=7,
                          trim='pierre')
    walls(x0, y0, Z0, w, d, h, mk, oid=oid)
    # bow-windows en pierre sur les deux façades
    for k in (0.3, 0.65):
        walls(x0 + w * k, y0 + d, Z0 + 2 * FH, 3, 0.7, (floors - 2) * FH,
              lambda s: facade('pierre', s, floors - 2, bay=5, win_h=7), flat_roof(3, 0.7, 'zinc'))
        walls(x0 + w, y0 + d * k, Z0 + 2 * FH, 0.7, 3, (floors - 2) * FH,
              lambda s: facade('pierre', s, floors - 2, bay=5, win_h=7), flat_roof(0.7, 3, 'zinc'))
    z = Z0 + h
    sbox(x0 - 0.2, y0 - 0.2, z - 0.25, w + 0.4, d + 0.4, 0.3, P['pierre'], oid=oid)
    ztop = mansard(x0, y0, w, d, z + 0.05, mat='ardoise', low='ardoise')
    chimney_stack(x0 + 2, y0 + d / 2, ztop - 0.3, 1.3, c='brique', pots=3)
    shadow(x0, y0, w, d, h + 3)


def c1b(v, rnd):
    lot('pave')
    if v == 0:  # boucherie : devanture rouge, store rayé rouge
        immeuble(2, 2, 11, 9, 2, 'gris', 'tuile', 0.55, 'v_gris', rdc_h=14, shop=('d_rouge', 'store_r'), ridge='x',
                 lit=1)
    elif v == 1:  # librairie : devanture bleu nuit, pierre
        immeuble(1.5, 2, 12, 10, 2, 'pierre', 'ardoise', 0.9, 'v_gris', rdc_h=14, shop=('d_bleu', 'store_b'),
                 ridge='x', lit=5)
    elif v == 2:  # bar des sports : devanture verte, terrasse
        immeuble(2, 2, 12, 8.5, 1, 'jaune', 'meca', 0.6, 'v_vert', rdc_h=14, shop=('d_vert', 'store_j'))
        patch(2, 11.4, 12, 3.8, 'terrasse')
        parasol(4.5, 13.3, 'store_j')
        parasol(9.5, 13.3, 'store_j')
    elif v == 3:  # salon de coiffure : devanture noire, maison de ville
        immeuble(2.5, 2, 10, 10, 2, 'rose', 'canal', 0.45, 'v_bleu', rdc_h=14, shop=('d_noir', 'store_w'), ridge='x',
                 lit=8)
    elif v == 4:  # station-service : auvent sur poteaux, pompes et boutique
        lot('asphalt')
        oid = nid()
        for x in (3, 10):
            for y in (5.5, 10):
                sbox(x, y, Z0, 0.4, 0.4, 4.0, P['metal'], oid=oid)
        C.cv.top(2, 4, 12, 12, Z0 + 4.4, flat_roof(10, 8), oid)
        box(2, 4, Z0 + 4.0, 10, 8, 0.4, solid(P['d_vert']), solid(dark(P['d_vert'])), None, oid)
        shadow(2, 4, 10, 8, 4.4)
        for y in (6.5, 10):
            for x in (5.2, 7.8):
                sbox(x, y, Z0, 0.7, 0.5, 1.4, P['sill'])
        walls(12.5, 1.5, Z0, 2.5, 5, 3.2, lambda s: (lambda c, r, n: shopfront(('d_vert', None), s, c, r, n, 11)),
              flat_roof(2.5, 5))
        car(6.5, 8.2, False)
    else:  # crêperie en longère, volets bleus, terrasse
        house(2, 2.5, 12, 7, 1, 'pierre', 'ardoise', 1.0, 'v_bleu', ridge='x', rdc_h=4)
        patch(2, 10.5, 12, 4.5, 'terrasse')
        for x in (4, 8, 12):
            parasol(x, 12.8, 'store_b')


def c2b(v, rnd):
    lot('pave')
    if v == 0:  # grand magasin de centre-ville R+3, enseigne jaune
        immeuble(1, 1, 14, 13, 3, 'blanc', 'flat', rdc_h=16, shop=('d_noir', 'store_j'), lit=4, bay=8, pattern='glass')
    elif v == 1:  # cinéma à marquise
        oid = nid()
        walls(1.5, 1.5, Z0, 13, 12, 8, lambda s: (lambda c, r, n: dark(P['d_bordeaux'], 1 if s == 'l' else 0.8)
                                                  if 12 <= r <= 18 else (shopfront(('d_noir', None), s, c, r, n, 11)
                                                                         if r < 11 else material('creme', s, c, r))),
              flat_roof(13, 12, 'gravier'), oid)
        sbox(3, 13.5, Z0 + 3.0, 9, 1.4, 0.4, P['or_'])
        for k in range(5):
            sbox(3.5 + k * 1.9, 13.6, Z0 + 3.4, 1.4, 0.1, 0.8, P['sill'])
        shadow(1.5, 1.5, 13, 12, 8)
    elif v == 2:  # hôtel-restaurant de la gare, pierre, R+3
        immeuble(1, 1.5, 14, 11, 3, 'pierre', 'ardoise', 0.7, 'v_vert', rdc_h=14, shop=('d_vert', 'store_v'),
                 lit=7, ridge='x', balconies=(0,))
        patch(1, 13.5, 14, 1.8, 'terrasse')
    elif v == 3:  # galerie marchande vitrée sous verrière
        oid = nid()
        walls(1, 1.5, Z0, 14, 12, 7, lambda s: facade('blanc', s, 1, rdc=16, shop=('d_bleu', 'store_b'), bay=8),
              None, oid)
        gable_end(1, 1.5, 14, 12, Z0 + 7, 0.5, lambda c, r, n: P['sky'] if c % 3 else P['iron'], 'x', oid)
        hip_roof(1, 1.5, 14, 12, Z0 + 7, 0.5, 'verre', over=0.3, gable_ridge='x', oid=oid)
        shadow(1, 1.5, 14, 12, 9)
    elif v == 4:  # immeuble de bureaux R+4 en pierre et verre
        z, _ = immeuble(1.5, 1.5, 13, 13, 4, 'pierre', 'flat', rdc_h=14, shop=('d_noir', None), lit=2, bay=6,
                        pattern='glass')
    else:  # immeuble crépi mauve avec restaurant asiatique, store rouge
        immeuble(1.5, 1.5, 13, 11, 3, 'mauve', 'tuile', 0.45, 'v_blanc', rdc_h=14, shop=('d_rouge', 'store_r'),
                 lit=9, ridge='x')
        patch(1.5, 13, 13, 2.2, 'terrasse')


def c3b(v, rnd):
    lot('pave')
    if v == 0:  # tour de bureaux cylindrique
        cylinder(8, 8, Z0, 16 * FH, 5.5, 'verre', rings=FLOOR_PX)
        cylinder(8, 8, Z0 + 16 * FH, 1.5, 4, 'bardage_g')
    elif v == 1:  # siège social Art déco, gradins
        h = 0
        for k, (m, n) in enumerate(((0.8, 9), (2.5, 5), (4.5, 4))):
            ww = 16 - 2 * m
            walls(m, m, Z0 + h, ww, ww, n * FH, lambda s: facade('pierre', s, n, bay=5, win_h=8, lit=k * 3,
                                                                rdc=14 if k == 0 else 0, shop=('d_noir', None) if k == 0 else None),
                  flat_roof(ww, ww, 'gravier'))
            shadow(m, m, ww, ww, h + n * FH + 2)
            h += n * FH + (14 / (2 * S) if k == 0 else 0)
        sbox(7.7, 7.7, Z0 + h, 0.6, 0.6, 5, P['metal'])
    elif v == 2:  # hôtel moderne : verre bleu sur socle de pierre
        z, _ = immeuble(1, 1, 14, 14, 2, 'pierre', 'flat', rdc_h=16, shop=('d_bois', 'store_w'), lit=1)
        walls(2.5, 2.5, z, 11, 11, 11 * FH, lambda s: facade('bardage_b', s, 11, pattern='glass'), flat_roof(11, 11))
        shadow(1, 1, 14, 14, z + 11 * FH)
    elif v == 3:  # tour pierre et verre avec attique en retrait
        office_tower(2, 2, 12, 12, 13, 'pierre')
        walls(4, 4, Z0 + 13 * FH + 14 / (2 * S), 8, 8, 2 * FH, lambda s: facade('ardoise', s, 2, pattern='glass'),
              flat_roof(8, 8))
    elif v == 4:  # haussmannien à brasserie d'angle
        haussmann(0.6, 0.6, 14.8, 14.8, 6, rdc_h=16, shop=('d_rouge', 'store_r'), lit=11)
    else:  # tour de bureaux sombre à couronne
        office_tower(3, 3, 10, 10, 19, 'ardoise', crown='tech')


def i1b(v, rnd):
    lot('yard')
    if v == 0:  # scierie : hangar ouvert et grumes
        hall(1.5, 1.5, 10, 8, 5, 'bois', 'gable', doors=2)
        for k in range(4):
            cylinder(3 + k * 1.2, 13, Z0, 0.0001 + 0.8, 0.5, 'bois')
            sbox(2, 11 + k * 0.0, Z0 + k * 0.5, 9, 0.9, 0.45, P['bois2'])
    elif v == 1:  # serres maraîchères
        lot('garden')
        for k in range(3):
            o = walls(1.5, 1.5 + k * 4.5, Z0, 13, 3.8, 2.2, lambda s: facade('verre', s, 0, pattern='glass'))
            gable_end(1.5, 1.5 + k * 4.5, 13, 3.8, Z0 + 2.2, 0.6, lambda c, r, n: P['verre_hi'] if c % 3 else P['metal'],
                      'x', o)
            hip_roof(1.5, 1.5 + k * 4.5, 13, 3.8, Z0 + 2.2, 0.6, 'verre', over=0.05, gable_ridge='x', oid=o)
            shadow(1.5, 1.5 + k * 4.5, 13, 3.8, 3)
    elif v == 2:  # carrosserie : hall et voitures en attente
        hall(1.5, 1.5, 12, 8, 5, 'bardage_r', 'flat', doors=2)
        for k in range(3):
            car(3 + k * 4.2, 13, True)
    elif v == 3:  # cave coopérative : chai en pierre et cuves
        hall(1.5, 1.5, 11, 9, 5, 'pierre', 'tuile', doors=1)
        for y in (3, 7.5):
            cylinder(13.5, y, Z0, 6, 1.4, 'inox', rings=6)
        for k in range(4):
            sbox(2 + k * 1.3, 13, Z0, 1.0, 1.0, 0.9, P['bois2'])  # tonneaux
    elif v == 4:  # brasserie artisanale : brique, cuves de cuivre
        hall(1.5, 2, 10, 9, 5, 'brique', 'tuile', doors=1)
        for x in (13, ):
            for y in (3.5, 7.5, 11.5):
                cylinder(x, y, Z0, 4.5, 1.2, 'pot', rings=5)
    else:  # entrepôt agricole en tôle, tracteur
        hall(1.5, 1.5, 12, 9, 6, 'bardage_v', 'gable', doors=1)
        sbox(5, 12.5, Z0, 2.5, 1.6, 1.4, P['d_rouge'])
        sbox(5.2, 12.7, Z0 + 1.4, 1.2, 1.2, 1.0, P['win'])


def i2b(v, rnd):
    lot('yard')
    if v == 0:  # laiterie : bâtiment blanc et cuves
        hall(1.5, 1.5, 9, 13, 6, 'bardage_w', 'flat', doors=2)
        for y in (3, 7.5):
            cylinder(13.2, y, Z0, 10, 1.7, 'cuve', rings=8)
        truck(12.5, 12.8, False, 'cab_b')
    elif v == 1:  # papeterie : long hall, cheminée de béton
        hall(1, 1, 14, 10, 8, 'bardage_g', 'gable', doors=2)
        stack(13.5, 13.5, Z0, 20, 0.8, 'beton')
        for k in range(3):
            sbox(2 + k * 2.6, 12.5, Z0, 2.2, 2.2, 1.6, P['cuve'])
    elif v == 2:  # filature en brique du Nord à étages
        o = walls(1, 1, Z0, 14, 9, 4 * FH, lambda s: facade('brique', s, 4, bay=5, win_h=7, trim='pierre', lit=3))
        gable_end(1, 1, 14, 9, Z0 + 4 * FH, 0.5, facade('brique', 'r', 0), 'x', o)
        hip_roof(1, 1, 14, 9, Z0 + 4 * FH, 0.5, 'ardoise', over=0.3, gable_ridge='x', oid=o)
        shadow(1, 1, 14, 9, 4 * FH + 3)
        stack(13, 13, Z0, 22, 0.9, 'brique')
    elif v == 3:  # dépôt pétrolier : cuves basses à toit plat
        for (x, y) in ((4, 4), (11, 4), (4, 11.5)):
            cylinder(x, y, Z0, 5, 3.0, 'cuve', rings=5)
        truck(11, 12.5, True, 'cab_r')
    elif v == 4:  # centre de tri : bardage vert, quais
        hall(1, 1, 14, 9, 7, 'bardage_v', 'flat', doors=4)
        truck(4, 12.8, True)
        sbox(9, 11.5, Z0, 5, 3, 1.4, P['metal_d'])
    else:  # verrerie : four, cheminée et hall
        hall(1, 5, 10, 10, 7, 'bardage_g', 'gable', doors=2)
        stack(13, 3, Z0, 18, 1.0, 'beton')
        sbox(11.5, 8, Z0, 3, 6, 4, P['rust'])


def i3b(v, rnd):
    lot('yard')
    if v == 0:  # usine à gaz : gazomètre à charpente
        cylinder(9, 9, Z0, 14, 5.5, 'bardage_g', rings=8)
        for k in range(8):
            a = k * math.pi / 4
            sbox(9 + 5.6 * math.cos(a) - 0.2, 9 + 5.6 * math.sin(a) - 0.2, Z0, 0.4, 0.4, 16, P['d_rouge'])
    elif v == 1:  # haut fourneau : tour, cowpers et halle
        hall(1, 8, 9, 7, 8, 'bardage_r', 'gable', doors=1)
        cylinder(5, 4, Z0, 22, 2.0, 'rust', rings=6)
        for k in range(3):
            cylinder(10 + k * 2.2, 4, Z0, 16, 1.0, 'metal', rings=4)
        stack(14, 12, Z0, 24, 0.7, 'beton')
    elif v == 2:  # usine aéronautique : hangar géant voûté
        o = walls(0.8, 0.8, Z0, 14.4, 14.4, 9, lambda s: (lambda c, r, n: P['door_ind'] if s == 'l' and 4 <= c <= n - 5
                                                          and r < 26 else material('bardage_w', s, c, r)))

        def zf(X, Y):
            t = (X - 0.8) / 14.4
            return Z0 + 9 + 4 * (1 - (2 * t - 1) ** 2)
        heightfield(0.8, 0.8, 15.2, 15.2, zf, roof_colors('zinc'), o)
        shadow(0.8, 0.8, 14.4, 14.4, 13)
    elif v == 3:  # cimenterie : tour de préchauffage et four rotatif
        sbox(2, 2, Z0, 5, 5, 26, P['beton'])
        sbox(2.5, 2.5, Z0 + 26, 4, 4, 3, P['metal_d'])
        shadow(2, 2, 5, 5, 29)
        for k in range(5):
            cylinder(8 + k * 1.4, 10 - k * 0.0, Z0 + 1 + k * 0.4, 1.6, 1.0, 'rust')
        for k in range(2):
            cylinder(11 + k * 3.5, 3.5, Z0, 16, 1.6, 'beton', rings=8)
    elif v == 4:  # usine pharmaceutique : blanche, propre, tuyauteries
        z, _ = immeuble(1, 1, 14, 9, 4, 'blanc', 'flat', lit=2, bay=8, pattern='glass')
        hall(1, 11, 9, 4, 5, 'bardage_w', 'flat', doors=1)
        for x in (12, 14):
            cylinder(x, 13, Z0, 7, 1.0, 'inox', rings=4)
        sbox(3, 3, z, 4, 3, 2, P['metal'])
    else:  # incinérateur / chaufferie urbaine : hall et haute cheminée rayée
        hall(1, 1, 11, 11, 12, 'bardage_b', 'flat', doors=2)
        stack(13.5, 13.5, Z0, 30, 1.0, 'beton')
        sbox(12.5, 2, Z0, 3, 3, 8, P['metal_d'])


def split(a, b):
    return lambda v, rnd: a(v, rnd) if v < 6 else b(v - 6, rnd)


BUILDERS = {('R', 1): split(r1, r1b), ('R', 2): split(r2, r2b), ('R', 3): split(r3, r3b),
            ('C', 1): split(c1, c1b), ('C', 2): split(c2, c2b), ('C', 3): split(c3, c3b),
            ('I', 1): split(i1, i1b), ('I', 2): split(i2, i2b), ('I', 3): split(i3, i3b)}


def make(zone, level, var):
    cv = Canvas(CELL_W, CELL_H, ox=OX, oy=OY, scale=S, bg=(0, 0, 0))
    C.cv = cv
    C.rnd = random.Random(ord(zone) * 100 + level * 10 + var)
    C.shadows = []
    BUILDERS[(zone, level)](var, C.rnd)
    # Ombres portées (soleil en haut à gauche), limitées à la case.
    shadow_m = np.zeros((cv.h, cv.w), bool)
    for (x0, y0, w, d, h) in C.shadows:
        L_ = h * 0.5

        def mark(u, v, px, py):
            if cv.ids[py, px] <= GROUND:
                shadow_m[py, px] = True
            return None
        xa, ya = max(0.0, x0), max(0.0, y0 - L_ * 0.5)
        xb, yb = min(TILE, x0 + w + L_), min(TILE, y0 + d)
        cv.top(xa, ya, xb, yb, 0.06, mark, GROUND)
    painted = cv.depth > -1e8
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c))
    rgba = np.zeros((cv.h, cv.w, 4), np.uint8)
    rgba[..., :3] = cv.rgb
    rgba[..., 3] = np.where(painted, 255, 0)
    lotm = painted & (cv.ids <= GROUND) & shadow_m
    rgba[lotm, :3] = (rgba[lotm, :3] * 0.7).astype(np.uint8)
    free = ~painted & shadow_m
    rgba[free] = (0, 0, 0, 80)
    return Image.fromarray(rgba, 'RGBA')


if __name__ == '__main__':
    OUT = sys.argv[1]
    cols = [(z, lv) for z in 'RCI' for lv in (1, 2, 3)]
    only = os.environ.get('ONLY')  # ex. ONLY=R1 pour itérer vite
    atlas = Image.new('RGBA', (CELL_W * len(cols), CELL_H * VARIANTS), (0, 0, 0, 0))
    for ci, (z, lv) in enumerate(cols):
        if only and only != f'{z}{lv}':
            continue
        for v in range(VARIANTS):
            atlas.paste(make(z, lv, v), (ci * CELL_W, v * CELL_H))
    atlas.save(OUT)
    print(atlas.size)
