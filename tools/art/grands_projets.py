"""Planche des grands projets régionaux de SlopCity, style français, au pixel près (primitives de
batiments.py) : grand aéroport (10 × 5 cases), port de commerce (6 × 4, quai tourné vers l'eau de
chacun des quatre côtés) et université (5 × 5), chacun en chantier puis terminé.

Une ligne par genre ; chaque case fait CW × CH px pour ce genre, coin nord de l'emprise en (OX, OY)
(valeurs imprimées à la fin, recopiées dans src/render/BuildingRenderer.ts) :
- aéroport : chantier, terminé ;
- port : pour les côtés n, e, s, o de l'eau : chantier, terminé (8 cases) ;
- université : chantier, terminé ;
- barrage hydroélectrique (4 × 4, bâtiment de service, pas un grand projet) : mur selon x, mur selon y.

Usage : python3 tools/art/grands_projets.py src/assets/grands-projets.png  (numpy et Pillow requis)
"""
import math
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import (FH, P, S, Z0, C, box, cylinder, dark, facade, flat_roof, gable_end, grass,  # noqa: E402
                       heightfield, hip_roof, mansard, nid, sbox, shadow, solid, tree, walls, car, truck)
from isopix import Canvas, hexc  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
import services as SV  # noqa: E402

TILE = 16.0
GROUND = 1
HALF = 56
M = 8

P.update({k: hexc(v) for k, v in dict(
    piste='4a4b4f', piste2='434448', marque='ece8da', balise='e0b030', herbe_a='5a7a32',
    avion='eeeeea', avion_d='c9cbcf', queue_b='2c4f8c', queue_r='b8322a', terre='9a7a52', terre2='8a6a44',
    eau='2d5d8c', eau_l='4a7fae', quai='a8a397', quai2='989387', grue='d0a030', grue_d='9a7420',
    cont_r='a8402e', cont_b='2f5f8f', cont_v='3f7a4a', cont_j='d0a030', cont_g='8a8f94', coque='3a4450',
    coque_r='8e2a24', grillage='b8b4a8', echafaud='c8a050',
).items()})


# ---------------------------------------------------------------- outils communs
def ground(w, h, inner):
    """Sol de l'emprise (w × h cases), bordure de trottoir."""
    W, H = w * TILE, h * TILE

    def sh(u, v, px, py):
        if u < 0.5 or v < 0.5 or W - 1 - u < 0.5 or H - 1 - v < 0.5:
            return P['curb']
        return inner(u, v, px, py)
    C.cv.top(0.5, 0.5, W - 0.5, H - 0.5, 0.0, sh, GROUND)


def dirt(u, v, px, py):
    return P['terre2'] if (px * 5 + py * 3) % 23 == 0 or (px + py * 7) % 31 == 0 else P['terre']


def fence(x0, y0, x1, y1):
    """Palissade de chantier (grillage sur plots) le long d'un segment."""
    n = max(1, int(math.hypot(x1 - x0, y1 - y0) / 2.5))
    for k in range(n + 1):
        t = k / n
        sbox(x0 + (x1 - x0) * t - 0.1, y0 + (y1 - y0) * t - 0.1, Z0, 0.2, 0.2, 2.0, P['grillage'])


def crane(x, y, h, jib_dir=1, jib=18):
    """Grue à tour jaune : mât en treillis, flèche et contre-flèche."""
    oid = nid()
    sbox(x - 1.2, y - 1.2, Z0, 2.4, 2.4, 0.8, P['beton2'], oid=oid)
    for k in range(int(h / 1.5)):
        z = Z0 + 0.8 + k * 1.5
        sbox(x - 0.6, y - 0.6, z, 1.2, 1.2, 1.3, P['grue'] if k % 2 == 0 else P['grue_d'], oid=oid)
    zt = Z0 + 0.8 + int(h / 1.5) * 1.5
    sbox(x - 0.8, y - 0.8, zt, 1.6, 1.6, 1.4, P['grue_d'], top=P['grue'], oid=oid)
    if jib_dir > 0:
        sbox(x - 0.4, y - jib * 0.25, zt + 1.4, 0.8, jib, 0.6, P['grue'], oid=oid)
        sbox(x - 0.7, y - jib * 0.25 - 0.1, zt + 0.6, 1.4, 2.0, 0.9, P['beton'], oid=oid)
    else:
        sbox(x - jib * 0.25, y - 0.4, zt + 1.4, jib, 0.8, 0.6, P['grue'], oid=oid)
        sbox(x - jib * 0.25 - 0.1, y - 0.7, zt + 0.6, 2.0, 1.4, 0.9, P['beton'], oid=oid)
    shadow(x - 1, y - 1, 2, 2, h)


def skeleton(x0, y0, w, d, floors, done=1.0):
    """Ossature en béton d'un bâtiment en chantier : dalles, poteaux, une partie des murs."""
    zf = 3.0
    for f in range(floors):
        z = Z0 + f * zf
        sbox(x0, y0, z, w, d, 0.4, P['beton2'])
        if f == floors - 1:
            break
        for xx in np.arange(x0 + 0.3, x0 + w, 4.0):
            for yy in (y0 + 0.3, y0 + d - 0.7):
                sbox(xx, yy, z + 0.4, 0.4, 0.4, zf - 0.4, P['beton'])
        for yy in np.arange(y0 + 0.3, y0 + d, 4.0):
            sbox(x0 + w - 0.7, yy, z + 0.4, 0.4, 0.4, zf - 0.4, P['beton'])
    shadow(x0, y0, w, d, floors * zf)


def scaffold(x0, y0, w, d, h):
    """Échafaudage sur les deux faces visibles."""
    oid = nid()
    for xx in np.arange(x0, x0 + w + 0.1, 2.5):
        sbox(xx, y0 + d + 0.6, Z0, 0.15, 0.15, h, P['echafaud'], oid=oid)
    for yy in np.arange(y0, y0 + d + 0.1, 2.5):
        sbox(x0 + w + 0.6, yy, Z0, 0.15, 0.15, h, P['echafaud'], oid=oid)
    for z in np.arange(Z0 + 2.0, Z0 + h, 2.0):
        sbox(x0, y0 + d + 0.5, z, w + 0.8, 0.9, 0.12, P['bois'], oid=oid)
        sbox(x0 + w + 0.5, y0, z, 0.9, d + 0.8, 0.12, P['bois'], oid=oid)


def heap(x, y, r, h, c='gravel'):
    def zf(X, Y):
        return Z0 + np.maximum(0, h * (1 - np.sqrt((X - x) ** 2 + (Y - y) ** 2) / r))
    heightfield(x - r, y - r, x + r, y + r, zf,
                lambda f, u, v, z, px, py: None if z < Z0 + 0.05 else dark(P[c], B.ROOF_SHADE[f]), nid())


def bungalow(x, y):
    """Baraque de chantier blanche, deux étages empilés."""
    for k in range(2):
        box(x, y, Z0 + k * 2.6, 6, 2.4, 2.5,
            lambda c, r, n: P['win'] if 4 <= r <= 6 and c % 5 in (1, 2) else P['blanc'],
            solid(dark(P['blanc'], 0.8)), solid(P['roof_hi']))
    shadow(x, y, 6, 2.4, 5.2)


# ---------------------------------------------------------------- avions
def plane(x, y, along='y', scale=1.0, tail='queue_b'):
    """Avion de ligne garé : fuselage blanc, ailes en flèche, dérive colorée (sans compagnie)."""
    oid = nid()
    L, Wf, H = 30 * scale, 3.6 * scale, 3.6 * scale
    span, chord = 28 * scale, 5 * scale
    zf = Z0 + 1.4 * scale
    if along == 'y':  # nez vers +y (vers l'avant de l'image, côté terminal)
        def fus(c, r, n):
            if r in (int(H * S * 2 * 0.62), int(H * S * 2 * 0.62) + 1) and c % 3 != 0:
                return P['win']
            return P['avion']
        box(x - Wf / 2, y - L / 2, zf, Wf, L, H, fus, solid(P['avion_d']), solid(P['avion']), oid)
        box(x - Wf / 2 + 0.5, y + L / 2, zf + 0.5, Wf - 1.0, 1.4 * scale, H - 1.2,
            solid(P['win']), solid(P['avion_d']), solid(P['avion']), oid)  # nez
        box(x - span / 2, y - chord / 2, zf + 0.6, span, chord, 0.35, solid(P['avion_d']), solid(P['avion_d']),
            solid(P['avion']), oid)
        for s_ in (-1, 1):
            cylinder(x + s_ * 6 * scale, y + 1.0, zf - 0.8, 1.6 * scale, 1.0 * scale, 'inox')
        box(x - 5 * scale, y - L / 2, zf + H - 0.6, 10 * scale, 3 * scale, 0.3, solid(P['avion_d']),
            solid(P['avion_d']), solid(P['avion']), oid)
        box(x - 0.3, y - L / 2, zf + H, 0.6, 4.5 * scale, 5.5 * scale, solid(P[tail]), solid(dark(P[tail])),
            solid(P[tail]), oid)
        shadow(x - span / 2, y - L / 2, span, L, 3)
    else:  # roulant sur la piste, nez vers +x
        def fus(c, r, n):
            if r in (int(H * S * 2 * 0.62), int(H * S * 2 * 0.62) + 1) and c % 3 != 0:
                return dark(P['win'], 0.85)
            return P['avion_d']
        box(x - L / 2, y - Wf / 2, zf, L, Wf, H, solid(P['avion']), fus, solid(P['avion']), oid)
        box(x - chord / 2, y - span / 2, zf + 0.6, chord, span, 0.35, solid(P['avion_d']), solid(P['avion_d']),
            solid(P['avion']), oid)
        box(x - L / 2, y - 0.3, zf + H, 4.5 * scale, 0.6, 5.5 * scale, solid(P[tail]), solid(dark(P[tail])),
            solid(P[tail]), oid)
        box(x - L / 2, y - 5 * scale, zf + H - 0.6, 3 * scale, 10 * scale, 0.3, solid(P['avion_d']),
            solid(P['avion_d']), solid(P['avion']), oid)
        shadow(x - L / 2, y - span / 2, L, span, 3)


# ---------------------------------------------------------------- grand aéroport (10 × 5)
def airport(done):
    W, H = 160.0, 80.0

    def sol(u, v, px, py):
        if 6 <= u <= 154 and 6 <= v <= 20 and (done or u < 90):  # piste
            if abs(v - 13) < 0.35 and int(u) % 10 < 6 and 14 < u < 146:
                return P['marque']
            if (u < 12 or u > 148) and int(v) % 3 == 0:
                return P['marque']
            if abs(v - 6.6) < 0.35 or abs(v - 19.4) < 0.35:
                return P['marque']
            return P['piste2'] if (px * 3 + py) % 19 == 0 else P['piste']
        if 6 <= u <= 154 and 6 <= v <= 20:
            return P['gravel'] if (px + py) % 7 else P['gravel2']
        if (20 <= u <= 140 and 25 <= v <= 30) or (28 <= u <= 33 and 20 <= v <= 30) or (127 <= u <= 132 and 20 <= v <= 30):
            if abs(v - 27.5) < 0.3 and done:
                return P['balise']
            return P['piste'] if done else dirt(u, v, px, py)
        if 34 <= u <= 124 and 32 <= v <= 52:  # tarmac
            if not done and u > 80:
                return dirt(u, v, px, py)
            if done and abs((u - 34) % 25 - 12.5) < 0.25 and v > 36:
                return P['balise']
            return P['beton2'] if (px + 2 * py) % 29 == 0 else P['beton']
        if 128 <= u <= 156 and 32 <= v <= 52:
            return P['beton'] if done else dirt(u, v, px, py)
        if v >= 68 and 30 <= u <= 150:  # parking et voie d'accès
            if done and int(u) % 5 == 0 and v < 76:
                return P['paint']
            return SV.asphalt(u, v, px, py) if done else dirt(u, v, px, py)
        if not done and 30 <= u <= 130 and 52 <= v <= 68:
            return dirt(u, v, px, py)
        return grass(px, py)
    ground(10, 5, sol)

    if done:
        # Aérogare : long volume vitré, toit en vague de zinc, auvent côté ville.
        x0, y0, w, d, h = 40, 54, 80, 13, 8.5

        def term(side):
            def sh(c, r, n):
                if r < 2:
                    return dark(P['beton'], 1.0 if side == 'l' else 0.8)
                if r % 7 == 0 or c % 6 == 0:
                    return dark(P['inox_d'], 1.0 if side == 'l' else 0.82)
                return P['verre_hi'] if (side == 'l' and r > 20) else (P['verre'] if side == 'l' else P['verre2'])
            return sh
        ot = walls(x0, y0, Z0, w, d, h, term, flat_roof(w, d, 'zinc', 'zinc'))

        def zf(X, Y):
            return Z0 + h + 1.4 * np.sin((X - x0) / w * math.pi * 3) ** 2 + 0.6
        heightfield(x0 - 0.5, y0 - 0.5, x0 + w + 0.5, y0 + d + 0.5, zf, B.roof_colors('zinc'), ot)
        shadow(x0, y0, w, d, h + 2)
        # Jetées vers les avions.
        for k, xx in enumerate((56, 80, 104)):
            sbox(xx - 1.5, 44, Z0 + 3.5, 3, 10, 2.6, P['inox'], top=P['zinc'])
            sbox(xx - 0.4, 50, Z0, 0.8, 0.8, 3.5, P['metal_d'])
        for k, xx in enumerate((56, 80, 104)):
            plane(xx, 33.5, 'y', 0.75, 'queue_b' if k != 1 else 'queue_r')
        # Avion qui roule vers la piste.
        plane(64, 13, 'x', 0.8, 'queue_r')
        # Tour de contrôle : fût de béton, vigie vitrée, toit.
        cylinder(132, 60, Z0, 22, 1.8, 'beton', rings=10)
        oid = nid()
        C.cv.cylinder(132, 60, Z0 + 22, Z0 + 25, 3.4,
                      lambda t, row: P['verre_hi'] if t == -1 else (P['verre'] if t < 0.5 else P['verre2']), oid)
        C.cv.cylinder(132, 60, Z0 + 25, Z0 + 25.8, 3.8, lambda t, row: P['zinc'] if t < 0.6 else P['zinc2'], oid)
        sbox(131.8, 59.8, Z0 + 25.8, 0.4, 0.4, 3, P['metal_d'])
        # Hangar de maintenance à voûte.
        hx, hy, hw, hd, hh = 132, 33, 22, 18, 7

        def hg(side):
            def sh(c, r, n):
                if side == 'l' and r < 16 and 3 < c < n - 3:
                    return P['door_ind'] if r % 4 else P['door_ind2']
                return B.material('bardage_g', side, c, r)
            return sh
        oh = walls(hx, hy, Z0, hw, hd, hh, hg)

        def zh(X, Y):
            t = (Y - hy) / hd
            return Z0 + hh + 4 * (1 - (2 * t - 1) ** 2)
        heightfield(hx, hy, hx + hw, hy + hd, zh, B.roof_colors('zinc'), oh)
        shadow(hx, hy, hw, hd, hh + 4)
        # Réservoir de kérosène et camion-citerne.
        cylinder(150, 60, Z0, 4, 3.2, 'cuve')
        truck(110, 49, True, 'cab_r')
        for k in range(14):
            car(40 + k * 7.5, 72.5, False)
        for (tx, ty) in ((26, 58), (24, 66), (150, 72), (155, 66), (12, 72), (18, 77)):
            tree(tx, ty, 0.7)
        # Feux de piste.
        for xx in range(10, 152, 12):
            sbox(xx, 5.0, Z0, 0.4, 0.4, 0.5, P['balise'])
    else:
        # Chantier : piste à moitié coulée, ossature de l'aérogare, tour à mi-hauteur, grues.
        skeleton(40, 54, 40, 13, 3)
        skeleton(80, 56, 22, 10, 2)
        cylinder(132, 60, Z0, 11, 1.8, 'beton', rings=10)
        scaffold(129.5, 57.5, 5, 5, 11)
        crane(62, 50, 26, 1, 22)
        crane(104, 52, 22, -1, 20)
        heap(110, 40, 6, 3, 'gravel')
        heap(96, 44, 4, 2.2, 'terre')
        heap(140, 42, 5, 2.4, 'gravel2')
        bungalow(140, 66)
        truck(118, 47, True, 'cab_b')
        truck(98, 14, True, 'cab_r')
        fence(30, 52.5, 130, 52.5)
        fence(130, 52.5, 130, 78)
        for (tx, ty) in ((26, 58), (24, 66), (12, 72)):
            tree(tx, ty, 0.7)


# ---------------------------------------------------------------- port de commerce (6 × 4)
def port(side, done):
    """Terminal à conteneurs ; le quai et les portiques sont du côté `side` (n, e, s, o) de l'eau."""
    W, H = 96.0, 64.0
    # Distance au quai et coordonnée le long du quai.
    def to_quay(u, v):
        return {'n': v, 's': H - v, 'o': u, 'e': W - u}[side]

    def sol(u, v, px, py):
        q = to_quay(u, v)
        if q < 3:
            return P['quai2'] if (px + py) % 9 == 0 else P['quai']
        if q < 3.6:
            return P['balise']
        if not done and q > 30:
            return dirt(u, v, px, py)
        return SV.asphalt(u, v, px, py) if int(q) % 14 != 0 else P['paint']
    ground(6, 4, sol)

    def at(q, s):
        """Point à q m du quai et s m le long."""
        return {'n': (s, q), 's': (s, H - q), 'o': (q, s), 'e': (W - q, s)}[side]
    along = W if side in ('n', 's') else H

    # Bollards le long du quai.
    for s_ in np.arange(4, along - 2, 8):
        x, y = at(1.0, s_)
        sbox(x - 0.3, y - 0.3, Z0, 0.6, 0.6, 0.6, P['iron'])
    # Portiques à conteneurs.
    n_cranes = 2 if done else 1
    for k in range(n_cranes):
        s0 = along * (0.3 + 0.4 * k)
        x, y = at(6, s0)
        portal(x, y, side, done=True)
    # Piles de conteneurs.
    cols = ['cont_r', 'cont_b', 'cont_v', 'cont_j', 'cont_g']
    rnd = random.Random(7)
    rows = range(5) if done else range(1)
    for r in rows:
        for s_ in np.arange(6, along - 14, 7.0):
            for layer in range(rnd.randint(1, 3) if done else 1):
                q = 16 + r * 4
                x, y = at(q, s_)
                c = P[rnd.choice(cols)]
                if side in ('n', 's'):
                    box(x, y - 1.2, Z0 + layer * 2.6, 6, 2.4, 2.5, lambda cc, rr, nn, c=c: dark(c, 0.9) if cc % 2 else c,
                        solid(dark(c, 0.78)), solid(dark(c, 1.08)))
                else:
                    box(x - 1.2, y, Z0 + layer * 2.6, 2.4, 6, 2.5, solid(c),
                        lambda cc, rr, nn, c=c: dark(c, 0.72) if cc % 2 else dark(c, 0.8), solid(dark(c, 1.08)))
    # Entrepôt et capitainerie au fond.
    qx, qy = at(44, along * 0.15)
    wx, wy = (qx, qy - 6) if side in ('n', 's') else (qx - 6, qy)
    if side in ('n', 's'):
        wx, wy, ww, wd = 6, (44 if side == 'n' else 6), 52, 14
    else:
        wx, wy, ww, wd = (44 if side == 'o' else 6), 6, 14, 34
    if done:
        B.hall(wx, wy, ww, wd, 7, 'bardage_b', roof='gable')
        if side in ('n', 's'):
            ox_, oy_ = 66, (46 if side == 'n' else 6)
        else:
            ox_, oy_ = (46 if side == 'o' else 6), 46
        oc = walls(ox_, oy_, Z0, 10, 10, 3 * FH, lambda s: facade('blanc', s, 3, lit=3, bay=6))
        sbox(ox_ + 3, oy_ + 3, Z0 + 3 * FH, 4, 4, 3, P['verre'], top=P['zinc'])
        shadow(ox_, oy_, 10, 10, 3 * FH + 3)
        SV.tricolore(ox_ + 9, oy_ + 11, Z0)
        for k in range(3):
            x, y = at(30, along * (0.25 + 0.2 * k))
            truck(x, y, side in ('n', 's'), 'cab_b' if k % 2 else 'cab_r')
    else:
        skeleton(wx, wy, ww, wd, 2)
        bungalow(*((70, 50) if side == 'n' else (70, 6) if side == 's' else (50, 50) if side == 'o' else (8, 50)))
        x, y = at(40, along * 0.6)
        heap(x, y, 5, 2.5, 'gravel')


def portal(x, y, side, done=True):
    """Portique de quai : quatre pieds, poutre haute qui avance au-dessus de l'eau."""
    oid = nid()
    hgt = 20
    if side in ('n', 's'):
        dir_ = -1 if side == 'n' else 1
        for dx in (-4, 4):
            for dq in (0, 10):
                sbox(x + dx - 0.4, y - dir_ * dq - 0.4, Z0, 0.8, 0.8, hgt, P['grue'], oid=oid)
        y0 = min(y - dir_ * 12, y + dir_ * 14)
        sbox(x - 4.5, y0, Z0 + hgt, 9, 26, 1.6, P['grue_d'], top=P['grue'], oid=oid)
        sbox(x - 2, y - dir_ * 6 - 2, Z0 + hgt + 1.6, 4, 4, 2.4, P['blanc'], oid=oid)
    else:
        dir_ = -1 if side == 'o' else 1
        for dy in (-4, 4):
            for dq in (0, 10):
                sbox(x - dir_ * dq - 0.4, y + dy - 0.4, Z0, 0.8, 0.8, hgt, P['grue'], oid=oid)
        x0 = min(x - dir_ * 12, x + dir_ * 14)
        sbox(x0, y - 4.5, Z0 + hgt, 26, 9, 1.6, P['grue_d'], top=P['grue'], oid=oid)
        sbox(x - dir_ * 6 - 2, y - 2, Z0 + hgt + 1.6, 4, 4, 2.4, P['blanc'], oid=oid)
    shadow(x - 4, y - 4, 8, 8, hgt)


# ---------------------------------------------------------------- université (5 × 5)
def university(done):
    W = 80.0

    def sol(u, v, px, py):
        if 22 <= u <= 58 and 30 <= v <= 62:  # cour d'honneur
            if not done:
                return dirt(u, v, px, py)
            if abs(u - 40) < 2.5 or abs(v - 46) < 1.5:
                return P['gravel'] if (px + py) % 5 else P['gravel2']
            return grass(px, py)
        if v > 66:
            return SV.pave(u, v, px, py)
        if not done and u > 56:
            return dirt(u, v, px, py)
        return SV.pave(u, v, px, py) if (u < 64 or v > 30) else grass(px, py)
    ground(5, 5, sol)
    hh = 3 * FH + 0.8
    mk = lambda s: facade('pierre', s, 3, lit=5, bay=6, win_h=7)
    if done:
        # Bâtiment principal au fond (côté -y), deux ailes, pavillon central à dôme.
        o1 = walls(10, 8, Z0, 60, 14, hh, mk)
        mansard(10, 8, 60, 14, Z0 + hh, oid=o1)
        shadow(10, 8, 60, 14, hh + 4)
        for (x0, y0, w, d) in ((10, 22, 12, 40), (58, 22, 12, 40)):
            o = walls(x0, y0, Z0, w, d, hh, mk)
            mansard(x0, y0, w, d, Z0 + hh, oid=o)
            shadow(x0, y0, w, d, hh + 4)
        # Pavillon central plus haut, fronton et dôme.
        oc = walls(32, 6, Z0, 16, 18, hh + 3, lambda s: facade('pierre', s, 3, rdc=14, lit=0, bay=8, win_h=9))
        cx, cy, r = 40, 15, 5.5
        cylinder(cx, cy, Z0 + hh + 3, 3.2, r, 'pierre', rings=0)
        for k in range(9):
            rr = r * (1 - (k / 9) ** 2) ** 0.5
            C.cv.cylinder(cx, cy, Z0 + hh + 6.2 + k * 0.55, Z0 + hh + 6.8 + k * 0.55, max(rr, 0.6),
                          lambda t, row: P['ardoise'] if t == -1 or t < 0.45 else
                          (P['ardoise2'] if t < 0.75 else dark(P['ardoise2'], 0.85)), oc)
        sbox(cx - 0.6, cy - 0.6, Z0 + hh + 11, 1.2, 1.2, 2.4, P['zinc'])
        shadow(32, 6, 16, 18, hh + 12)
        # Horloge sur le pavillon.
        sbox(39.0, 23.95, Z0 + hh + 0.5, 2.0, 0.1, 2.0, P['sill'])
        # Bibliothèque moderne en verre, à droite.
        ob = walls(64, 64 - 22, Z0, 12, 20, 2 * FH + 1,
                   lambda s: (lambda c, r, n: dark(P['inox_d'], 1.0 if s == 'l' else 0.82) if c % 5 == 0 or r % 8 == 0
                              else (P['verre'] if s == 'l' else P['verre2'])), flat_roof(12, 20))
        shadow(64, 42, 12, 20, 2 * FH + 1)
        SV.tricolore(38, 68, Z0)
        for (tx, ty) in ((26, 36), (26, 50), (54, 36), (54, 50), (4, 70), (76, 70), (40, 75), (70, 28)):
            tree(tx, ty, 0.7)
        for k in range(4):
            car(10 + k * 5, 74, False)
    else:
        skeleton(10, 8, 60, 14, 4)
        skeleton(10, 22, 12, 30, 3)
        scaffold(10, 8, 60, 14, 9)
        crane(40, 34, 24, 1, 20)
        heap(48, 50, 5, 2.4, 'gravel')
        bungalow(62, 62)
        truck(30, 72, True, 'cab_r')
        fence(4, 66, 76, 66)


# ---------------------------------------------------------------- barrage (4 × 4, bâtiment de service)
def dam(wall_x):
    """Barrage au fil de l'eau : mur de béton à vannes en travers de la rivière, usine à un bout.
    wall_x : le mur suit l'axe x (la rivière coule selon y), sinon il suit l'axe y."""
    W = 64.0

    def sol(u, v, px, py):
        a, b = (u, v) if wall_x else (v, u)  # a le long du mur, b le long de la rivière
        if 10 <= a <= 54:
            if b < 26:
                return P['eau_l'] if (px * 7 + py * 13) % 37 == 0 else P['eau']
            if b > 36:
                foam = b < 44 and ((px * 3 + py * 5) % 7 < (3 if b < 40 else 1))
                return P['marque'] if foam else (P['eau_l'] if (px * 5 + py * 11) % 19 == 0 else P['eau'])
        if 8 <= a <= 56 and 24 <= b <= 38:
            return P['beton2']
        return grass(px, py)
    ground(4, 4, sol)

    def at(a, b, la, lb):
        return (a, b, la, lb) if wall_x else (b, a, lb, la)
    # Mur et piles des vannes.
    x, y, w, d = at(8, 26, 48, 8)
    sbox(x, y, Z0, w, d, 4.5, P['beton'])
    for k in range(6):
        px_, py_, pw, pd = at(10 + k * 8.4, 25, 2.2, 10)
        sbox(px_, py_, Z0 + 4.5, pw, pd, 3.0, P['beton2'])
        gx, gy, gw, gd = at(12.2 + k * 8.4, 27.5, 6.2, 0.6)
        if k < 5:
            sbox(gx, gy, Z0 + 1.0, gw, gd, 5.5, P['metal_d'])
    # Passerelle au sommet.
    x, y, w, d = at(8, 27, 48, 3)
    sbox(x, y, Z0 + 7.5, w, d, 0.6, P['beton2'], top=P['beton'])
    shadow(*at(8, 26, 48, 8), 8)
    # Usine : halle en béton et verre sur une berge, transformateurs.
    x, y, w, d = at(48, 36, 12, 12)
    walls(x, y, Z0, w, d, 2 * FH + 2, lambda s: facade('beton', s, 2, lit=2, bay=6))
    sbox(x + 1, y + 1, Z0 + 2 * FH + 2, w - 2, d - 2, 0.6, P['roof'])
    shadow(x, y, w, d, 2 * FH + 2)
    for k in range(2):
        tx, ty, tw, td = at(50 + k * 5, 14, 3, 3)
        sbox(tx, ty, Z0, tw, td, 2.4, P['metal_d'], top=P['metal'])
    for (tx, ty) in (at(3, 8, 0, 0)[:2], at(4, 50, 0, 0)[:2], at(60, 4, 0, 0)[:2], at(2, 58, 0, 0)[:2]):
        tree(tx, ty, 0.6)
    SV.tricolore(*at(58, 52, 0, 0)[:2], Z0)


# ---------------------------------------------------------------- planche
KINDS = [
    # (nom, w, h, place en haut en px, cases)
    ('aeroport', 10, 5, 140, [lambda: airport(False), lambda: airport(True)]),
    ('port', 6, 4, 130, [lambda s=s, d=d: port(s, d) for s in 'neso' for d in (False, True)]),
    ('universite', 5, 5, 140, [lambda: university(False), lambda: university(True)]),
    ('barrage', 4, 4, 80, [lambda: dam(True), lambda: dam(False)]),
]


def render(w, h, top, fn, seed):
    cw = (w + h) * HALF + 2 * M
    ch = top + (w + h) * HALF // 2 + M
    ox, oy = M + h * HALF, top
    cv = Canvas(cw, ch, ox=ox, oy=oy, scale=S, bg=(0, 0, 0))
    C.cv = cv
    C.rnd = random.Random(seed)
    C.shadows = []
    fn()
    sh = np.zeros((cv.h, cv.w), bool)
    for (x0, y0, ww, d, hh) in C.shadows:
        L_ = hh * 0.5

        def mark(u, v, px, py):
            if cv.ids[py, px] <= GROUND:
                sh[py, px] = True
            return None
        xa, ya = max(0.0, x0), max(0.0, y0 - L_ * 0.5)
        xb, yb = min(w * TILE, x0 + ww + L_), min(h * TILE, y0 + d)
        cv.top(xa, ya, xb, yb, 0.06, mark, GROUND)
    painted = cv.depth > -1e8
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c))
    rgba = np.zeros((cv.h, cv.w, 4), np.uint8)
    rgba[..., :3] = cv.rgb
    rgba[..., 3] = np.where(painted, 255, 0)
    on_lot = painted & (cv.ids <= GROUND) & sh
    rgba[on_lot, :3] = (rgba[on_lot, :3] * 0.7).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA'), (cw, ch, ox, oy)


if __name__ == '__main__':
    OUT = sys.argv[1]
    rows = []
    for k, (name, w, h, top, fns) in enumerate(KINDS):
        cells = [render(w, h, top, fn, k * 10 + i) for i, fn in enumerate(fns)]
        rows.append((name, cells))
    width = max(sum(c[1][0] for c in cells) for _, cells in rows)
    height = sum(cells[0][1][1] for _, cells in rows)
    atlas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    y = 0
    for name, cells in rows:
        x = 0
        for img, _ in cells:
            atlas.paste(img, (x, y))
            x += img.width
        cw, ch, ox, oy = cells[0][1]
        print(f"{name}: y={y} cw={cw} ch={ch} ox={ox} oy={oy} cases={len(cells)}")
        y += ch
    atlas.save(OUT)
    print(atlas.size)
