"""Planche des réseaux de SlopCity, style français : centrale au charbon (3×3), station de pompage avec
château d'eau (2×2), centrale nucléaire (3×3) et éolienne (1×1), au pixel près (primitives de batiments.py).
Inspirées des vraies centrales françaises, sans logo ni marque.

Cases de CELL_W × CELL_H px, coin nord du bâtiment en (OX, OY) (même format que services.png) :
colonnes : charbon, pompe à eau, nucléaire, éolienne. Deuxième rangée : les ROTOR_FRAMES images de
l'éolienne dont le rotor tourne (pas de 120° / ROTOR_FRAMES, sens horaire), animées par BuildingRenderer.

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
    for (dx, dy, dz, rr) in ((0.3, -0.3, 2.0, min(r1, 4.5) * 1.0), (1.8, -1.8, 4.6, min(r1, 4.5) * 1.1), (3.6, -3.4, 7.0, min(r1, 4.5) * 0.85)):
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


def coal_heap(x, y, r, hgt=1.8):
    def zf(X, Y):
        return Z0 + np.maximum(0, hgt * (1 - np.sqrt((X - x) ** 2 + (Y - y) ** 2) / r))
    B.heightfield(x - r, y - r, x + r, y + r, zf,
                  lambda f, u, v, z, px, py: None if z < Z0 + 0.05 else (
                      dark((40, 38, 38), B.ROOF_SHADE[f]) if (px * 3 + py) % 5 else (66, 64, 62)),
                  nid())
    shadow(x - r, y - r, 2 * r, 2 * r, hgt)


def gantry(x, y0, y1, h=6):
    """Portique de poste électrique : poteaux et traverse."""
    for yy in (y0, y1):
        sbox(x, yy, Z0, 0.3, 0.3, h, P['metal'])
    sbox(x, y0, Z0 + h, 0.3, y1 - y0 + 0.3, 0.3, P['metal'])


def centrale():
    """Centrale thermique au charbon, d'après les grandes centrales d'estuaire : chaudières hautes
    en bardage, salle des machines, deux très hautes cheminées rayées, parc à charbon et convoyeur."""
    n = 3
    SV.lot(n, lambda u, v, px, py: SV.asphalt(u, v, px, py) if u > 30 and v > 26 else SV.pave(u, v, px, py))
    # Salle des machines en long, bardage gris clair à bandeau bleu.
    def machines(side):
        def sh(c, r, nn):
            if r in (18, 19):
                return dark(P['bleu_ind'], 1.0 if side == 'l' else 0.8)
            if side == 'l' and r in (12, 13, 14) and c % 4:
                return P['win']
            return B.material('bardage_w', side, c, r)
        return sh
    o = walls(3, 16, Z0, 24, 9, 7, machines, flat_roof(24, 9))
    shadow(3, 16, 24, 9, 7)
    # Deux chaudières : hautes boîtes en bardage gris-bleu, coursives sombres.
    for k, x in enumerate((5, 16)):
        def boiler(side):
            def sh(c, r, nn):
                if r % 12 in (0, 1):
                    return dark(P['iron'], 1.0 if side == 'l' else 0.85)
                return B.material('bardage_g', side, c, r)
            return sh
        walls(x, 4, Z0, 9, 11, 21, boiler, flat_roof(9, 11))
        sbox(x + 2, 6, Z0 + 21, 4, 5, 2, P['metal_d'])
        shadow(x, 4, 9, 11, 23)
    # Deux très hautes cheminées rayées rouge et blanc.
    stack(30, 5, Z0, 40, 1.4, 'beton')
    stack(38, 3, Z0, 38, 1.4, 'beton')
    # Parc à charbon et convoyeur sur pylônes.
    coal_heap(37, 33, 4.0, 4.0)
    coal_heap(42, 41, 3.0, 3.0)
    coal_heap(34, 42, 2.6, 2.6)
    for k in range(4):
        sbox(28 + k * 2.2, 29 - k * 1.6, Z0, 0.3, 0.3, 4 + k * 2.5, P['metal'])
    for k in range(9):
        sbox(27.5 + k * 1.0, 29.5 - k * 0.75, Z0 + 4 + k * 1.2, 1.2, 1.0, 0.6, P['metal_d'])
    # Poste de transformation.
    for k in range(3):
        sbox(6 + k * 4.5, 30, Z0, 2.4, 3, 2.2, P['metal_d'], top=P['metal'])
        gantry(5.5 + k * 4.5, 35, 39)
    SV.tricolore(3, 44, Z0)


def nucleaire():
    """Centrale nucléaire à la française : tour aéroréfrigérante, bâtiment réacteur à dôme,
    salle des machines en bardage, bâtiments annexes et poste électrique."""
    n = 3
    SV.lot(n, lambda u, v, px, py: B.grass(px, py) if (u > 38 or v > 40) and not (u > 30 and v > 30)
           else SV.pave(u, v, px, py))
    cooling_tower(13, 14, 8.6, 6.0, 6.6, 26)
    # Bâtiment réacteur : cylindre de béton et dôme.
    cx, cy, r = 31, 12, 4.6
    cylinder(cx, cy, Z0, 13, r, 'beton', rings=0)
    oid = nid()
    for k in range(8):
        rr = r * (1 - (k / 8) ** 2) ** 0.5
        C.cv.cylinder(cx, cy, Z0 + 13 + k * 0.45, Z0 + 13.46 + k * 0.45, max(rr, 0.8),
                      lambda tt, row: P['beton'] if tt == -1 or tt < 0.45 else (P['beton2'] if tt < 0.75 else dark(P['beton2'], 0.85)),
                      oid)
    shadow(cx - r, cy - r, 2 * r, 2 * r, 16)
    # Bâtiment combustible et auxiliaires.
    walls(37, 4, Z0, 6, 7, 10, lambda s: facade('beton', s, 0), flat_roof(6, 7))
    shadow(37, 4, 6, 7, 10)
    # Salle des machines : long volume en bardage bleu-vert, bandeau clair.
    def machines(side):
        def sh(c, r, nn):
            if r in (30, 31):
                return dark(P['blanc'], 1.0 if side == 'l' else 0.8)
            return B.material('bardage_v', side, c, r)
        return sh
    walls(22, 20, Z0, 20, 8, 10, machines, flat_roof(20, 8))
    shadow(22, 20, 20, 8, 10)
    walls(22, 29, Z0, 8, 5, 5, lambda s: facade('blanc', s, 1, bay=6), flat_roof(8, 5))
    # Poste électrique et pylônes.
    for k in range(3):
        sbox(33 + k * 3.5, 33, Z0, 2.2, 2.6, 2.2, P['metal_d'], top=P['metal'])
    for k in range(2):
        gantry(33 + k * 6, 38, 42, 9)
    for (tx, ty) in ((3, 40), (8, 44), (14, 41), (44, 20), (45, 8)):
        tree(tx, ty, 0.6)
    SV.tricolore(3, 30, Z0)


ROTOR_FRAMES = 8


def eolienne(turn=0.0):
    """Éolienne : mât blanc effilé, nacelle et rotor à trois pales (dessiné à l'écran), tourné de `turn` degrés."""
    n = 1
    SV.lot(n, lambda u, v, px, py: B.grass(px, py) if (u - 8) ** 2 + (v - 8) ** 2 > 9 else P['gravel'])
    h = 30
    oid = nid()
    steps = int(h * 2 * B.S)
    for k in range(steps):
        r = 0.9 - 0.45 * k / steps
        z = Z0 + h * k / steps
        C.cv.cylinder(8, 8, z, z + h / steps + 0.01, r,
                      lambda tt, row: P['blanc'] if tt == -1 or tt < 0.5 else dark(P['blanc'], 0.8), oid)
    shadow(7.5, 7.5, 1, 1, h)
    # Nacelle tournée vers +y (vers le bas à gauche de l'écran).
    sbox(7.5, 6.6, Z0 + h, 1.0, 2.6, 1.0, P['blanc'], oid=oid)
    cv = C.cv
    hx, hy = cv.proj(8, 9.4, Z0 + h + 0.5)
    d0 = cv.depth_of(8, 9.4, Z0 + h + 0.5) + 30
    L = 14 * 2 * B.S / 2.2
    import math as _m
    for a0 in (90, 210, 330):  # pales, sens horaire à l'écran
        a = a0 - turn
        # Ombre selon la direction (pale tournée vers le bas à droite plus sombre) : pas de saut d'une image à l'autre.
        shade = 1 - 0.12 * max(0.0, _m.cos(_m.radians(a - 330)))
        col = dark(P['blanc'], shade) if shade < 0.999 else P['blanc']
        for t in np.linspace(0, 1, 200):
            w = 2 if t < 0.3 else 1
            x = hx + _m.cos(_m.radians(a)) * L * t
            y = hy - _m.sin(_m.radians(a)) * L * t
            for dx in range(w):
                cv.put(int(round(x)) + dx, int(round(y)), d0, col, oid)
    cv.put(round(hx), round(hy), d0 + 1, P['metal_d'], oid)
    sbox(9.5, 9.5, Z0, 1.4, 1.0, 1.2, P['metal'])  # poste de livraison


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
    atlas = Image.new('RGBA', (SV.CELL_W * max(4, ROTOR_FRAMES), SV.CELL_H * 2), (0, 0, 0, 0))
    for k, (fn, n) in enumerate(((centrale, 3), (pompe, 2), (nucleaire, 3), (eolienne, 1))):
        atlas.paste(make(fn, n), (k * SV.CELL_W, 0))
    for f in range(ROTOR_FRAMES):
        atlas.paste(make(lambda f=f: eolienne(f * 120 / ROTOR_FRAMES), 1), (f * SV.CELL_W, SV.CELL_H))
    atlas.save(OUT)
    print(atlas.size)
