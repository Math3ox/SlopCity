"""Commerce, variantes 13 à 24 (voir batiments2.py). Chaque fonction dessine la variante v (0 à 11)."""
import math

import numpy as np

from batiments import *  # noqa: F401,F403
from batiments import C, P, Z0, FH, S  # noqa: F401
from isopix import hexc


# Quelques teintes propres à cette planche, sans modifier la palette commune.
Q = {k: hexc(v) for k, v in {
    'poste': 'e2b62e', 'glace': 'b9d9df', 'poisson': '789ca8',
    'verre_nuit': '293f50', 'verre_nuit2': '3d5869',
    'verre_vert': '4f827a', 'verre_vert2': '75a59a',
    'verre_pale': '8fb9b2', 'cuivre_vert': '557f70',
}.items()}


def _colour(name):
    return P[name] if name in P else Q[name]


def _curtain(side, floors, tint='verre', frame='metal', rdc=0, lit=0, ribbon=False):
    """Mur-rideau, ou bandeaux de fenêtres si ribbon est vrai."""
    top = rdc + floors * FLOOR_PX

    def sh(col, row, n):
        base = material(frame, side, col, row)
        if row >= top:
            return base
        f = 1.0 if side == 'l' else 0.82
        if row < rdc:
            if row < 2 or row >= rdc - 3 or col % 8 < 2:
                return base
            c = P['verre_hi'] if row == rdc - 4 else _colour(tint)
            return dark(c, f)
        r = (row - rdc) % FLOOR_PX
        fl = (row - rdc) // FLOOR_PX
        if ribbon and r in (0, 1, 7, 8, 9):
            return base
        if r == 0 or col % (5 if ribbon else 6) == 0:
            return dark(base, 0.9)
        if (col * 7 + fl * 13 + lit * 5) % 97 == 0:
            return P['win_lit']
        if (col + r) % 11 == 0:
            c = P['verre_hi'] if tint == 'verre' else Q.get('verre_pale', P['verre_hi'])
        elif r >= (5 if ribbon else 7):
            c = _colour(tint + '2') if tint + '2' in P or tint + '2' in Q else _colour(tint)
        else:
            c = _colour(tint)
        return dark(c, f)
    return sh


def _glass_block(x0, y0, z0, w, d, floors, tint='verre', frame='metal', rdc=0, lit=0, ribbon=False):
    oid = nid()
    h = floors * FH + rdc / (2 * S)
    walls(x0, y0, z0, w, d, h,
          lambda s: _curtain(s, floors, tint, frame, rdc, lit, ribbon), flat_roof(w, d), oid)
    shadow(x0, y0, w, d, z0 + h)
    return z0 + h


def _plain_awning(x0, y0, w, d, zt, color='store_w', depth=1.0, drop=0.55):
    oid = nid()

    def sh(face, u, v, z, px, py):
        c = P[color] if (px // 3) % 4 else dark(P[color], 0.94)
        return dark(c, ROOF_SHADE[face] if face != 'top' else 1.0)
    yf, xf = y0 + d, x0 + w
    heightfield(x0 + 0.5, yf, xf - 0.5, yf + depth,
                lambda X, Y: zt - drop * (Y - yf) / depth, sh, oid)
    heightfield(xf, y0 + 0.5, xf + depth, yf - 0.5,
                lambda X, Y: zt - drop * (X - xf) / depth, sh, oid)
    C.cv.wall_y(yf + depth, x0 + 0.5, xf - 0.5, zt - drop - 0.25,
                lambda x: zt - drop, solid(P[color]), oid)


def _glass_roof(x0, y0, w, d, z, pitch=0.45, ridge='x', over=0.15, oid=None):
    oid = oid or nid()
    xa, ya, xb, yb = x0 - over, y0 - over, x0 + w + over, y0 + d + over

    def zf(X, Y):
        dd = np.minimum(Y - ya, yb - Y) if ridge == 'x' else np.minimum(X - xa, xb - X)
        return z + pitch * dd

    def sh(face, u, v, zz, px, py):
        c = P['iron'] if px % 6 == 0 or py % 5 == 0 else (P['verre_hi'] if (px + py) % 7 == 0 else P['sky'])
        return dark(c, ROOF_SHADE[face])
    gable = lambda c, r, n: P['iron'] if c % 5 == 0 or r % 5 == 0 else P['sky']
    gable_end(x0, y0, w, d, z, pitch, gable, ridge, oid)
    heightfield(xa, ya, xb, yb, zf, sh, oid)
    return oid


def _vault(x0, y0, w, d, z, rise, mat='zinc', glazed=False, ribs=6, oid=None):
    """Voûte dont le faîtage suit y, avec remplissage du pignon visible."""
    oid = oid or nid()

    def height(X):
        t = np.clip((X - x0) / w, 0, 1)
        return z + rise * np.sin(math.pi * t)

    def zf(X, Y):
        return height(X)

    plain = roof_colors(mat)

    def sh(face, u, v, zz, px, py):
        phase = u * ribs / w
        rib = abs(phase - round(phase)) * w / ribs < 0.075
        if glazed:
            c = P['iron'] if rib or abs(v - round(v / 2.8) * 2.8) < 0.07 else (
                P['verre_hi'] if (px + py) % 9 == 0 else P['sky'])
            return dark(c, ROOF_SHADE[face])
        return dark(P['metal_d'], ROOF_SHADE[face]) if rib else plain(face, u, v, zz, px, py)

    def gable(c, r, n):
        if glazed:
            return P['iron'] if c % 5 == 0 or r % 5 == 0 else P['sky2']
        return material(mat if mat in P else 'beton', 'l', c, r)
    C.cv.wall_y(y0 + d, x0, x0 + w, z, height, gable, oid)
    heightfield(x0, y0, x0 + w, y0 + d, zf, sh, oid)
    return oid


def _dome(cx, cy, r, z, rise, mat='verre', ribs=10):
    oid = nid()
    plain = roof_colors(mat)
    glazed = mat == 'verre'

    def zf(X, Y):
        q = np.clip(1 - ((X - cx) ** 2 + (Y - cy) ** 2) / (r * r), 0, 1)
        return z + rise * np.sqrt(q)

    def sh(face, u, v, zz, px, py):
        x, y = u + cx - r, v + cy - r
        q = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r)
        if q > 1:
            return None
        if glazed:
            a = math.atan2(y - cy, x - cx)
            meridian = abs(math.sin(a * ribs / 2)) < 0.10
            ring = abs(math.sqrt(q) * 4 - round(math.sqrt(q) * 4)) < 0.035
            c = P['iron'] if meridian or ring else (P['verre_hi'] if (px + py) % 7 == 0 else P['sky'])
            return dark(c, ROOF_SHADE[face])
        return plain(face, u, v, zz, px, py)
    heightfield(cx - r, cy - r, cx + r, cy + r, zf, sh, oid)
    return oid


def _pediment(x, y, w, z, rise, mat='pierre'):
    oid = nid()
    C.cv.wall_y(y, x, x + w, z,
                lambda X: z + rise * (1 - abs(2 * (X - x) / w - 1)), facade(mat, 'l', 0), oid)
    sbox(x - 0.15, y - 0.18, z - 0.22, w + 0.3, 0.4, 0.28, P[mat], oid=oid)
    return oid


def _stall(x, y, produce='leaf3', cloth=None):
    oid = nid()
    sbox(x, y, Z0, 1.8, 0.9, 0.75, P['d_bois'], oid=oid)
    sbox(x + 0.08, y + 0.08, Z0 + 0.75, 1.64, 0.74, 0.18, P[produce], oid=oid)
    if cloth:
        sbox(x - 0.08, y - 0.08, Z0 + 2.0, 1.96, 1.06, 0.18, P[cloth], oid=oid)
        for xx in (x, x + 1.65):
            sbox(xx, y, Z0 + 0.8, 0.12, 0.12, 1.2, P['bois2'], oid=oid)


def _plant(x, y, z=Z0, sc=0.24):
    sbox(x - 0.34, y - 0.34, z, 0.68, 0.68, 0.45, P['pot'])
    tree(x, y, sc, z=z + 0.45)


def _car_z(x, y, z, along_x=True, col=None):
    c = col or P['cab_b']
    w, d = (3.8, 1.7) if along_x else (1.7, 3.8)
    oid = nid()
    box(x - w / 2, y - d / 2, z, w, d, 0.65, solid(c), solid(dark(c)), solid(c), oid)
    cw, cd = (2.0, 1.5) if along_x else (1.5, 2.0)
    box(x - cw / 2, y - cd / 2, z + 0.65, cw, cd, 0.55,
        solid(P['win']), solid(P['win']), solid(dark(c, 0.9)), oid)


def _flag(x, y, z):
    sbox(x, y, z, 0.09, 0.09, 2.5, P['iron'])
    for k, c in enumerate(('v_bleu', 'sill', 'd_rouge')):
        box(x + 0.09 + k * 0.38, y, z + 1.35, 0.38, 0.08, 1.0,
            solid(P[c]), solid(dark(P[c], 0.8)), None)


def c1c(v, rnd):
    """Petits commerces (niveau 1).
    0 fromagerie : devanture vert sapin, immeuble crépi R+1
    1 poissonnerie : devanture bleu, store bleu et blanc, étal
    2 petite halle de marché ouverte à charpente et tuiles, étals colorés
    3 pizzeria avec terrasse et parasols rouges
    4 bureau de poste de village : jaune sur le bandeau, pierre, ardoise (sans logo)
    5 laverie automatique : devanture blanche vitrée, maison de ville
    6 caviste : devanture bordeaux, immeuble de pierre
    7 agence immobilière / auto-école : devanture bleu nuit, immeuble crème
    8 kiosque à journaux et food-truck sur une placette pavée, arbres
    9 jardinerie : petite serre, plantes en pots, parking
    10 boulangerie-pâtisserie de quartier, devanture rose, store blanc, R+2
    11 bar-restaurant routier à toit plat, parking avec un camion
    """
    lot('pave')
    if v == 0:  # fromagerie : devanture vert sapin, immeuble crépi R+1
        immeuble(2, 2, 11, 9, 1, 'creme', 'meca', 0.55, 'v_vert', rdc_h=14,
                 shop=('d_vert', 'store_v'), ridge='x', lit=2)
        patch(2, 11.6, 11, 3.0, 'terrasse')
        for k, c in enumerate(('jaune', 'sill', 'jaune')):
            _stall(3 + k * 3.1, 12.4, c)
            cylinder(3.7 + k * 3.1, 12.8, Z0 + 0.95, 0.18, 0.28, 'jaune')
    elif v == 1:  # poissonnerie : devanture bleu, store bleu et blanc, étal
        immeuble(1.5, 1.5, 12, 9, 1, 'blanc', 'ardoise', 0.65, 'v_bleu', rdc_h=14,
                 shop=('d_bleu', 'store_b'), ridge='x', lit=4)
        for k in range(4):
            x = 2.3 + k * 2.8
            sbox(x, 11.9, Z0, 2.1, 1.0, 0.7, P['d_bleu'])
            sbox(x + 0.08, 11.98, Z0 + 0.7, 1.94, 0.84, 0.15, Q['glace'])
            for j in range(3):
                sbox(x + 0.2 + j * 0.58, 12.18, Z0 + 0.86, 0.42, 0.18, 0.10, Q['poisson'])
    elif v == 2:  # petite halle de marché ouverte à charpente et tuiles, étals colorés
        oid = nid()
        for x in (2, 7.8, 13.6):
            for y in (2, 6.4, 10.8):
                sbox(x, y, Z0, 0.35, 0.35, 3.4, P['bois2'], oid=oid)
        for x, c in ((3, 'store_r'), (7, 'store_j'), (11, 'store_v')):
            _stall(x, 4.0, 'leaf3' if x != 7 else 'jaune', c)
            _stall(x, 8.4, 'tuile' if x == 3 else 'leaf2', c)
        gable_end(2, 2, 12, 9, Z0 + 3.4, 0.48, facade('bois', 'r', 0, timber=True), 'y', oid)
        hip_roof(2, 2, 12, 9, Z0 + 3.4, 0.48, 'canal', over=0.55, gable_ridge='y', oid=oid)
        shadow(2, 2, 12, 9, 5.5)
    elif v == 3:  # pizzeria avec terrasse et parasols rouges
        lot('garden')
        immeuble(2, 2, 10, 7, 1, 'ocre', 'flat', rdc_h=14, shop=('d_rouge', 'store_r'), lit=3)
        sbox(12, 3, Z0, 2.2, 3.0, 2.6, P['brique'])
        hip_roof(12, 3, 2.2, 3.0, Z0 + 2.6, 0.45, 'tuile', over=0.2)
        chimney_stack(13.1, 4.0, Z0 + 2.6, 2.3, c='brique', pots=1)
        patch(2, 9.6, 12, 5.0, 'terrasse')
        parasol(4.2, 12.3, 'store_r')
        parasol(9.4, 12.3, 'store_r')
    elif v == 4:  # bureau de poste de village : jaune sur le bandeau, pierre, ardoise (sans logo)
        immeuble(2, 2, 11, 9, 1, 'pierre', 'ardoise', 0.85, 'v_gris', rdc_h=14,
                 shop=('d_bleu', None), ridge='x', lit=1)
        box(3, 11.03, Z0 + 3.05, 8, 0.12, 0.72, solid(Q['poste']), solid(dark(Q['poste'], 0.8)), None)
        box(13.03, 4, Z0 + 3.05, 0.12, 5, 0.72, solid(dark(Q['poste'], 0.8)), solid(Q['poste']), None)
        sbox(12.2, 12.2, Z0, 0.75, 0.65, 1.25, Q['poste'])
        sbox(12.28, 12.78, Z0 + 0.85, 0.58, 0.08, 0.12, P['d_bleu'])
    elif v == 5:  # laverie automatique : devanture blanche vitrée, maison de ville
        immeuble(2.5, 1.5, 10, 10, 1, 'blanc', 'flat', rdc_h=15,
                 shop=('blanc', None), bay=8, lit=7)
        for x in (3.5, 5.7, 7.9, 10.1):
            sbox(x, 11.53, Z0 + 0.35, 1.15, 0.10, 1.15, P['sill'])
            sbox(x + 0.29, 11.64, Z0 + 0.60, 0.57, 0.08, 0.57, P['verre'])
        box(3.2, 11.55, Z0 + 3.35, 8.6, 0.10, 0.55, solid(P['blanc']), solid(P['v_bleu']), None)
    elif v == 6:  # caviste : devanture bordeaux, immeuble de pierre
        immeuble(1.5, 1.5, 12, 10, 1, 'pierre', 'ardoise', 0.55, 'v_bordeaux', rdc_h=14,
                 shop=('d_bordeaux', None), ridge='x', lit=6)
        for x in (3, 5):
            cylinder(x, 12.7, Z0, 1.1, 0.55, 'bois', rings=4)
        _stall(8, 12.1, 'd_vert')
        for k in range(5):
            sbox(8.2 + k * 0.28, 12.35, Z0 + 0.94, 0.14, 0.14, 0.45, P['d_vert'])
    elif v == 7:  # agence immobilière / auto-école : devanture bleu nuit, immeuble crème
        immeuble(2, 1.5, 11, 9, 1, 'creme', 'meca', 0.55, 'v_bleu', rdc_h=14,
                 shop=('d_bleu', None), ridge='x', lit=8)
        for k in range(4):
            sbox(3 + k * 2.1, 10.54, Z0 + 1.1, 1.0, 0.09, 0.75, P['sill'])
            sbox(3.1 + k * 2.1, 10.64, Z0 + 1.2, 0.8, 0.05, 0.15, P['v_bleu'] if k % 2 else P['d_rouge'])
        car(11.3, 13.1, True, P['blanc'])
        sbox(10.6, 12.95, Z0 + 1.3, 1.3, 0.6, 0.12, P['d_bleu'])
    elif v == 8:  # kiosque à journaux et food-truck sur une placette pavée, arbres
        cylinder(4.2, 5.2, Z0, 2.8, 1.6, 'd_vert', rings=10)
        _dome(4.2, 5.2, 1.9, Z0 + 2.8, 1.0, 'd_vert', ribs=8)
        for k in range(4):
            sbox(2.9 + k * 0.75, 6.65, Z0 + 0.55, 0.55, 0.10, 0.8,
                 P[['sill', 'store_j', 'v_bleu', 'briquerose'][k]])
        truck(10.4, 10.6, True, 'cab_r')
        box(7.2, 11.82, Z0 + 1.0, 4.5, 0.12, 1.25, solid(P['sill']), solid(P['win']), None)
        sbox(7.0, 11.8, Z0 + 2.55, 5.0, 0.9, 0.20, P['store_j'])
        tree(13.4, 3.0, rnd.uniform(0.52, 0.62))
        tree(3.0, 13.5, rnd.uniform(0.50, 0.60))
    elif v == 9:  # jardinerie : petite serre, plantes en pots, parking
        lot('asphalt')
        patch(9.5, 8.5, 5.5, 6.5, 'parking')
        oid = walls(1.5, 1.5, Z0, 8, 8, 2.3,
                    lambda s: _curtain(s, 1, 'verre', 'metal'), None)
        _glass_roof(1.5, 1.5, 8, 8, Z0 + 2.3, 0.45, 'x', oid=oid)
        shadow(1.5, 1.5, 8, 8, 4.2)
        sbox(10.2, 1.5, Z0, 4.3, 5.0, 2.8, P['bois'])
        hip_roof(10.2, 1.5, 4.3, 5.0, Z0 + 2.8, 0.4, 'meca', over=0.25)
        for y in (10.8, 13.3):
            for x in (2.0, 4.0, 6.0, 8.0):
                _plant(x, y, sc=rnd.uniform(0.20, 0.28))
        car(12.4, 12.3, False)
    elif v == 10:  # boulangerie-pâtisserie de quartier, devanture rose, store blanc, R+2
        immeuble(1.5, 1.5, 13, 10, 2, 'rose', 'canal', 0.45, 'v_blanc', rdc_h=14,
                 shop=('rose', None), ridge='x', lit=5)
        _plain_awning(1.5, 1.5, 13, 10, Z0 + 4.0 - 0.9)
        for k in range(3):
            _stall(3 + k * 3.4, 12.4, 'sill')
            sbox(3.3 + k * 3.4, 12.65, Z0 + 0.95, 0.55, 0.35, 0.28,
                 P['or_'] if k % 2 else P['briquerose'])
    else:  # bar-restaurant routier à toit plat, parking avec un camion
        lot('asphalt')
        oid = nid()
        walls(2, 2, Z0, 11, 6, 3.8,
              lambda s: (lambda c, r, n: shopfront(('d_rouge', None), s, c, r, n, 12)
                         if r < 12 else material('creme', s, c, r)), flat_roof(11, 6), oid)
        box(2, 8.02, Z0 + 2.9, 11, 0.12, 0.65, solid(P['d_rouge']), solid(P['d_rouge']), None)
        shadow(2, 2, 11, 6, 3.8)
        patch(1, 9, 14, 6, 'parking')
        truck(9.7, 12.7, True, 'cab_b')
        car(3.0, 12.6, False, P['cab_r'])
        parasol(14.0, 8.8, 'store_r')


def c2c(v, rnd):
    """Commerces moyens (niveau 2).
    0 halle de marché en fer et verre (style Baltard)
    1 brasserie Art nouveau d'angle, R+3, grande terrasse
    2 magasin de bricolage : hall bardé, parking
    3 hôtel 2 étoiles R+3, crépi, enseigne, volets
    4 immeuble de bureaux années 70 en béton, bandeaux de fenêtres, R+5
    5 théâtre à l'italienne : façade de pierre, colonnes, toit d'ardoise
    6 concession automobile vitrée, voitures exposées dehors
    7 restaurant rapide avec drive (toit plat, couleurs vives, parking)
    8 banque régionale en pierre, fronton, R+3
    9 bowling / salle de sport : grand volume bardé, enseigne
    10 immeuble mixte R+4 : commerces au rez-de-chaussée, bureaux vitrés au-dessus
    11 marché couvert en béton des années 30, voûte
    """
    lot('pave')
    if v == 0:  # halle de marché en fer et verre (style Baltard)
        oid = nid()
        walls(1.5, 2, Z0, 13, 11, 4.5,
              lambda s: _curtain(s, 2, 'verre', 'v_vertd', lit=2), None, oid)
        for k in range(3):
            _vault(1.5 + k * 13 / 3, 2, 13 / 3, 11, Z0 + 4.5, 2.2,
                   glazed=True, ribs=4, oid=oid)
        for x in (1.5, 5.8, 10.1, 14.1):
            for y in (2, 7.4, 12.7):
                sbox(x, y, Z0, 0.28, 0.28, 4.5, P['v_vertd'], oid=oid)
        for x, c in ((2.2, 'leaf3'), (6.4, 'tuile'), (10.6, 'jaune')):
            _stall(x, 13.6, c)
        shadow(1.5, 2, 13, 11, 6.8)
    elif v == 1:  # brasserie Art nouveau d'angle, R+3, grande terrasse
        z, _ = immeuble(1, 1, 12, 10, 3, 'pierre', None, rdc_h=15,
                        shop=('d_vert', 'store_v'), balconies=(0, 2), bay=6, win_h=7, lit=4)
        sbox(0.8, 0.8, z - 0.22, 12.4, 10.4, 0.28, P['pierre'])
        mansard(1, 1, 12, 10, z + 0.03, mat='zinc', low='ardoise', hm=2.0, steep=2.2)
        cylinder(12.3, 10.2, Z0, z - Z0 + 0.4, 1.55, 'pierre', rings=FLOOR_PX)
        _dome(12.3, 10.2, 1.85, z + 0.4, 2.1, 'd_vert', ribs=8)
        for x in (3, 6, 9):
            sbox(x, 11.05, Z0 + 3.7, 0.12, 0.12, 1.0, P['or_'])
        patch(1, 11.8, 14, 3.2, 'terrasse')
        for x in (3.2, 7.4, 11.5):
            parasol(x, 13.6, 'store_v')
        shadow(1, 1, 12, 10, z + 2)
    elif v == 2:  # magasin de bricolage : hall bardé, parking
        lot('asphalt')
        hall(1, 1, 14, 8.5, 5.5, 'bardage_b', 'flat', doors=2)
        box(2.5, 9.52, Z0 + 3.8, 10, 0.12, 1.0, solid(P['store_j']), solid(P['d_bleu']), None)
        patch(8, 10, 7, 5, 'parking')
        for k in range(3):
            sbox(1.5 + k * 2.0, 10.2, Z0, 1.6, 3.2, 0.35 + k * 0.15, P['bois2'])
            sbox(1.5 + k * 2.0, 13.7, Z0, 1.6, 0.8, 0.8, P['gravier'])
        car(10.0, 12.5, False)
        car(13.2, 12.5, False, P['cab_r'])
    elif v == 3:  # hôtel 2 étoiles R+3, crépi, enseigne, volets
        immeuble(2, 1, 12, 11, 3, 'jaune', 'flat', shutters='v_bleu', rdc_h=14,
                 balconies=(1,), lit=5, bay=7)
        sbox(5, 12, Z0 + 3.0, 4.2, 1.2, 0.28, P['d_bleu'])
        box(14.03, 3.5, Z0 + 4.0, 0.16, 1.1, 5.2, solid(P['d_bleu']), solid(P['d_bleu']), None)
        for z in (5.0, 6.4, 7.8):
            sbox(14.15, 3.75, Z0 + z, 0.10, 0.6, 0.45, P['or_'])
        car(12.7, 13.6, True)
    elif v == 4:  # immeuble de bureaux années 70 en béton, bandeaux de fenêtres, R+5
        z = _glass_block(1.5, 1.5, Z0, 13, 12, 5, 'verre', 'beton', rdc=12, lit=3, ribbon=True)
        walls(4, 3, z, 6, 5, 2.0, lambda s: solid(material('brut', s, 0, 0)), flat_roof(6, 5))
        for x in (2.0, 13.8):
            sbox(x, 2, Z0, 0.35, 11, z - Z0, P['beton2'])
        shadow(1.5, 1.5, 13, 12, z + 2)
    elif v == 5:  # théâtre à l'italienne : façade de pierre, colonnes, toit d'ardoise
        oid = nid()
        walls(1.5, 2, Z0, 13, 11, 7.5,
              lambda s: facade('pierre', s, 2, rdc=15, bay=8, win_h=7, lit=3), None, oid)
        hip_roof(1.5, 2, 13, 11, Z0 + 7.5, 0.38, 'ardoise', over=0.35, oid=oid)
        for x in (3.2, 6.1, 9.0, 11.9):
            sbox(x, 13.1, Z0, 0.48, 0.60, 4.6, P['pierre'], oid=oid)
            sbox(x - 0.12, 13.0, Z0 + 4.4, 0.72, 0.8, 0.25, P['pierre2'], oid=oid)
        sbox(2.8, 13.0, Z0 + 4.65, 10.1, 0.9, 0.42, P['pierre'], oid=oid)
        _pediment(3.0, 13.85, 9.7, Z0 + 5.05, 2.0)
        for x in (3.5, 7.0, 10.5):
            sbox(x, 13.02, Z0, 1.5, 0.10, 3.1, P['door'])
        shadow(1.5, 2, 13, 11, 10)
    elif v == 6:  # concession automobile vitrée, voitures exposées dehors
        lot('asphalt')
        oid = walls(1.5, 1.5, Z0, 10, 7.5, 4.2,
                    lambda s: _curtain(s, 2, 'verre', 'blanc', lit=2), flat_roof(10, 7.5, 'roof'))
        sbox(1.2, 1.2, Z0 + 4.2, 10.6, 8.1, 0.3, P['blanc'], oid=oid)
        walls(12, 1.5, Z0, 2.5, 7.5, 3.2,
              lambda s: solid(material('bardage_w', s, 0, 0)), flat_roof(2.5, 7.5))
        box(3, 9.04, Z0 + 3.1, 7, 0.10, 0.65, solid(P['d_bleu']), solid(P['d_bleu']), None)
        shadow(1.5, 1.5, 13, 7.5, 4.5)
        car(3.7, 11.6, True, P['cab_r'])
        car(8.7, 12.2, True, P['blanc'])
        car(13.1, 12.3, False, P['v_vert'])
    elif v == 7:  # restaurant rapide avec drive (toit plat, couleurs vives, parking)
        lot('asphalt')
        oid = nid()
        walls(2, 2, Z0, 9, 7, 2 * FH,
              lambda s: (lambda c, r, n: shopfront(('d_rouge', None), s, c, r, n, 12)
                         if r < 12 else facade('blanc', s, 1, bay=8)(c, r, n)), flat_roof(9, 7), oid)
        box(2, 9.03, Z0 + 3.2, 9, 0.12, 0.65, solid(P['store_j']), solid(P['d_rouge']), None)
        for y in (3.2, 7.2):
            sbox(13.6, y, Z0, 0.3, 0.3, 3.1, P['metal'])
        sbox(11, 2.8, Z0 + 3.1, 3.0, 5.0, 0.35, P['d_rouge'])
        sbox(13.2, 5.0, Z0, 0.35, 0.35, 1.2, P['d_noir'])
        sbox(13.1, 4.85, Z0 + 1.2, 0.55, 0.65, 0.5, P['store_j'])
        shadow(2, 2, 12, 7, 6)
        patch(1, 10, 14, 5, 'parking')
        car(4, 12.5, False)
        car(9.5, 12.5, False, P['cab_r'])
    elif v == 8:  # banque régionale en pierre, fronton, R+3
        z, _ = immeuble(2, 1.5, 12, 11, 3, 'pierre', 'flat', rdc_h=15,
                        bay=6, win_h=7, balconies=(0,), lit=5)
        for x in (3.3, 6.5, 9.7, 12.4):
            sbox(x, 12.55, Z0, 0.45, 0.55, 4.0, P['pierre'])
        sbox(5.8, 12.53, Z0, 2.0, 0.10, 3.1, P['door2'])
        _pediment(4.2, 12.85, 7.6, z + 0.55, 2.1)
        cylinder(8, 12.72, z + 0.85, 0.12, 0.48, 'or_')
    elif v == 9:  # bowling / salle de sport : grand volume bardé, enseigne
        lot('asphalt')
        oid = nid()
        walls(1.5, 2, Z0, 13, 10, 6.5,
              lambda s: (lambda c, r, n: P['verre'] if 8 <= r <= 12 and c % 5 else material('bardage_g', s, c, r)),
              None, oid)
        _vault(1.5, 2, 13, 10, Z0 + 6.5, 2.1, 'zinc', ribs=7, oid=oid)
        box(3, 12.03, Z0 + 3.6, 9, 0.12, 1.2, solid(P['d_bleu']), solid(P['d_bleu']), None)
        for x in (3.5, 5.5, 7.5, 9.5, 11.5):
            sbox(x, 12.12, Z0 + 3.8, 0.45, 0.08, 0.75, P['store_j'] if int(x) % 2 else P['d_rouge'])
        cylinder(13.4, 12.8, Z0, 7.0, 1.15, 'verre', rings=8)
        shadow(1.5, 2, 13, 10, 8.6)
        car(3.5, 13.8, True)
        car(8.5, 13.8, True, P['cab_r'])
    elif v == 10:  # immeuble mixte R+4 : commerces au rez-de-chaussée, bureaux vitrés au-dessus
        oid = nid()
        walls(1, 1, Z0, 14, 13, 4.5,
              lambda s: (lambda c, r, n: shopfront(('d_noir', None), s, c, r, n, 16)), flat_roof(14, 13), oid)
        awnings(1, 1, 14, 13, Z0 + 3.6, 'store_j', depth=0.8, drop=0.5)
        _glass_block(2, 2, Z0 + 4.5, 11, 10, 4, 'verre', 'blanc', lit=6)
        sbox(1.2, 13.4, Z0 + 4.5, 12.8, 0.3, 0.65, P['pierre'])
        shadow(1, 1, 14, 13, 4.5 + 4 * FH)
    else:  # marché couvert en béton des années 30, voûte
        oid = nid()
        walls(2, 2, Z0, 12, 11, 4.5,
              lambda s: facade('beton', s, 1, rdc=14, bay=9, win_h=5), None, oid)
        _vault(2, 2, 12, 11, Z0 + 4.5, 4.0, 'beton', ribs=6, oid=oid)
        for x in (3.0, 6.7, 10.4):
            sbox(x, 13.02, Z0, 2.4, 0.12, 3.4, P['verre'])
            sbox(x - 0.18, 13.0, Z0, 0.22, 0.35, 4.2, P['beton2'])
        sbox(2, 13.0, Z0 + 4.0, 12, 0.35, 0.45, P['beton2'])
        for x in (3.0, 7.0, 11.0):
            _stall(x, 13.8, 'leaf3' if x != 7 else 'tuile')
        shadow(2, 2, 12, 11, 8.5)


def c3c(v, rnd):
    """Grands commerces et bureaux (niveau 3).
    0 tour de bureaux triangulaire / en biseau (gradins de verre)
    1 deux tours jumelles de bureaux sur un socle
    2 grand magasin Art nouveau à coupole de verre
    3 centre commercial avec parking sur le toit
    4 palais des congrès : grand volume de verre et toit en porte-à-faux
    5 tour de bureaux à flèche
    6 tour de verre vert d'eau à angles coupés, R+20
    7 immeuble de bureaux haussmannien rénové avec verrière en toit
    8 palace : grand hôtel de luxe en pierre, coupoles, drapeaux
    9 tour de bureaux à couronne illuminée
    10 siège de banque années 70 en béton brut, volumes empilés
    11 tour de bureaux à terrasses végétalisées en gradins
    """
    lot('pave')
    if v == 0:  # tour de bureaux triangulaire / en biseau (gradins de verre)
        z = Z0
        tiers = ((1.2, 1.2, 13.6, 13.6, 3), (1.2, 2.0, 11.8, 12.8, 3),
                 (1.2, 2.8, 10.0, 12.0, 3), (1.2, 3.6, 8.2, 11.2, 3),
                 (1.2, 4.4, 6.4, 10.4, 3), (1.2, 5.2, 4.6, 9.6, 2))
        for k, (x, y, w, d, floors) in enumerate(tiers):
            z = _glass_block(x, y, z, w, d, floors, 'verre', 'metal', rdc=14 if k == 0 else 0, lit=k * 2)
            if k < len(tiers) - 1:
                sbox(x + w - 0.25, y + 1, z, 0.25, d - 1.5, 0.55, P['metal'])
        sbox(1.2, 14.3, Z0, 0.35, 0.35, 4.0, P['metal'])
    elif v == 1:  # deux tours jumelles de bureaux sur un socle
        z, _ = immeuble(1, 1, 14, 13, 2, 'pierre', 'flat', rdc_h=16,
                        shop=('d_noir', None), pattern='glass', lit=2)
        for k, x in enumerate((2.0, 9.0)):
            zt = _glass_block(x, 2, z, 4.5, 9, 13, 'verre', 'metal', lit=4 + k)
            walls(x + 0.7, 3.2, zt, 3.1, 5.5, 1.5,
                  lambda s: solid(material('metal', s, 0, 0)), flat_roof(3.1, 5.5))
        patch(6.8, 12.8, 2.4, 2.0, 'garden')
        _plant(8.0, 13.8, sc=0.34)
    elif v == 2:  # grand magasin Art nouveau à coupole de verre
        z, _ = immeuble(1, 1.5, 14, 12, 5, 'pierre', 'flat', rdc_h=18,
                        shop=('d_vert', 'store_j'), balconies=(1, 4), bay=6, win_h=7, lit=4)
        for x in (2.0, 5.0, 8.0, 11.0, 14.0):
            sbox(x, 13.52, Z0 + 4.8, 0.18, 0.15, z - Z0 - 5.0, P['or_'])
        cylinder(8, 7.2, z, 1.8, 3.0, 'pierre', rings=8)
        _dome(8, 7.2, 3.35, z + 1.8, 3.2, 'verre', ribs=12)
        sbox(7.9, 7.1, z + 5.0, 0.2, 0.2, 1.0, P['or_'])
        sbox(5.0, 13.5, Z0 + 3.6, 6.0, 1.0, 0.25, P['d_vert'])
        shadow(1, 1.5, 14, 12, z + 5)
    elif v == 3:  # centre commercial avec parking sur le toit
        lot('asphalt')
        oid = nid()
        walls(1, 3, Z0, 14, 10, 7.2,
              lambda s: facade('beton', s, 2, rdc=15, shop=('d_bleu', None), pattern='glass', lit=2),
              None, oid)
        z = Z0 + 7.2

        def roof_parking(u, v, px, py):
            if u < 0.35 or v < 0.35 or 14 - u < 0.35 or 10 - v < 0.35:
                return P['roof_hi']
            if (abs((u % 3.0) - 0.2) < 0.10 and 1 < v < 8.8) or abs(v - 5.0) < 0.08:
                return P['paint']
            return P['asphalt2'] if (px + py) % 17 == 0 else P['asphalt']
        C.cv.top(1, 3, 15, 13, z, roof_parking, oid)
        for x, y, col in ((3.5, 5.5, P['cab_r']), (7.0, 5.5, P['blanc']), (11.5, 5.5, P['v_vert']),
                          (4.5, 10.2, P['cab_b']), (10.0, 10.2, P['sill'])):
            _car_z(x, y, z + 0.03, True, col)
        for x in (2, 7, 12):
            sbox(x, 12.5, z, 0.18, 0.18, 2.0, P['metal'])
            sbox(x - 0.25, 12.35, z + 2.0, 0.7, 0.5, 0.15, P['sill'])
        box(3, 13.03, Z0 + 4.8, 10, 0.12, 1.1, solid(P['d_bleu']), solid(P['d_bleu']), None)
        car(4, 14.3, True)
        shadow(1, 3, 14, 10, 7.2)
    elif v == 4:  # palais des congrès : grand volume de verre et toit en porte-à-faux
        oid = nid()
        walls(1.5, 2, Z0, 13, 11, 11.4,
              lambda s: _curtain(s, 4, 'verre', 'blanc', lit=5), None, oid)
        for x in (2.0, 6.0, 10.0, 14.0):
            sbox(x, 13.8, Z0, 0.35, 0.35, 11.5, P['blanc'], oid=oid)
        sbox(0.7, 1.2, Z0 + 11.5, 14.6, 13.2, 0.55, P['beton'], oid=oid)
        sbox(3.0, 3.0, Z0 + 12.05, 8.0, 5.0, 1.3, P['verre2'])
        patch(2, 14.5, 12, 0.7, 'terrasse')
        for x in (3.5, 8.0, 12.5):
            _flag(x, 14.6, Z0)
        shadow(1.5, 2, 13, 11, 13.4)
    elif v == 5:  # tour de bureaux à flèche
        z = _glass_block(3, 3, Z0, 10, 10, 16, 'verre_nuit', 'metal', rdc=14, lit=3)
        z = _glass_block(4, 4, z, 8, 8, 2, 'verre', 'metal', lit=1)
        sbox(6, 6, z, 4, 4, 2.0, P['metal'])
        sbox(7.75, 7.75, z + 2.0, 0.5, 0.5, 7.0, P['inox'])
        sbox(7.86, 7.86, z + 9.0, 0.28, 0.28, 0.8, P['or_'])
    elif v == 6:  # tour de verre vert d'eau à angles coupés, R+20
        h = 20 * FH + 14 / (2 * S)
        oid = nid()
        mk = lambda s: _curtain(s, 20, 'verre_vert', 'metal', rdc=14, lit=4)
        walls(4.2, 3, Z0, 7.6, 10, h, mk, flat_roof(7.6, 10), oid)
        walls(3, 4.2, Z0, 10, 7.6, h, mk, flat_roof(10, 7.6), oid)
        for k in range(4):
            step = 0.3
            sbox(11.8 + k * step, 11.8, Z0, step, 1.2 - k * step, h, Q['verre_vert'], oid=oid)
        sbox(3.0, 3.0, Z0, 0.18, 10.0, h, P['metal'], oid=oid)
        shadow(3, 3, 10, 10, h)
    elif v == 7:  # immeuble de bureaux haussmannien rénové avec verrière en toit
        z, _ = immeuble(0.8, 0.8, 14.4, 13.8, 6, 'pierre', None, rdc_h=16,
                        shop=('d_noir', None), balconies=(1, 5), bay=6, win_h=7, lit=7)
        sbox(0.6, 0.6, z - 0.25, 14.8, 14.2, 0.3, P['pierre'])
        mansard(0.8, 0.8, 14.4, 13.8, z + 0.03, mat='zinc', low='ardoise', hm=1.8, steep=2.0)
        _glass_roof(3.0, 4.0, 10.0, 7.0, z + 2.2, 0.35, 'x', over=0.15)
        for x in (4.0, 11.0):
            sbox(x, 3.5, z + 2.0, 0.18, 8.0, 0.18, P['iron'])
        shadow(0.8, 0.8, 14.4, 13.8, z + 4)
    elif v == 8:  # palace : grand hôtel de luxe en pierre, coupoles, drapeaux
        z, _ = immeuble(1, 1, 14, 6, 6, 'pierre', None, rdc_h=16,
                        balconies=(1, 5), bay=6, win_h=7, lit=8)
        mansard(1, 1, 14, 6, z + 0.03, mat='zinc', low='ardoise', hm=2.2, steep=2.2)
        for x in (1, 11):
            zw, _ = immeuble(x, 7, 4, 7, 5, 'pierre', 'flat', rdc_h=16,
                             balconies=(1, 4), bay=6, win_h=7, lit=5)
            cylinder(x + 2, 12.1, zw, 1.3, 1.45, 'pierre', rings=6)
            _dome(x + 2, 12.1, 1.75, zw + 1.3, 2.2, 'd_vert', ribs=8)
            sbox(x + 1.92, 12.02, zw + 3.5, 0.16, 0.16, 0.8, P['or_'])
        patch(5.2, 7.5, 5.6, 6.7, 'garden')
        cylinder(8, 11.2, Z0, 0.45, 1.25, 'pierre', top=P['pool'])
        cylinder(8, 11.2, Z0 + 0.45, 0.8, 0.25, 'pierre', top=P['pool_l'])
        for x in (5.7, 8.0, 10.3):
            _flag(x, 7.05, Z0 + 4.6)
        awnings(1, 1, 14, 6, Z0 + 3.7, 'store_v', depth=0.8, drop=0.45)
        shadow(1, 1, 14, 13, z + 3)
    elif v == 9:  # tour de bureaux à couronne illuminée
        z = _glass_block(3, 3, Z0, 10, 10, 18, 'verre_nuit', 'metal', rdc=14, lit=9)
        oid = nid()
        walls(2.8, 2.8, z, 10.4, 10.4, 1.6,
              lambda s: (lambda c, r, n: P['win_lit'] if r in (3, 4, 5) or c % 5 else P['or_']),
              flat_roof(10.4, 10.4), oid)
        sbox(4.5, 4.5, z + 1.6, 7, 7, 1.6, P['metal_d'], oid=oid)
        for x, y in ((2.9, 2.9), (12.8, 2.9), (2.9, 12.8), (12.8, 12.8)):
            sbox(x, y, z, 0.25, 0.25, 3.0, P['or_'], oid=oid)
        for x in (3.1, 12.7):
            sbox(x, 3.0, Z0, 0.16, 10.0, z - Z0, P['metal'])
        shadow(3, 3, 10, 10, z + 3.2)
    elif v == 10:  # siège de banque années 70 en béton brut, volumes empilés
        z = Z0
        tiers = ((1, 1, 14, 13, 5), (3, 2, 10, 10, 4), (2, 4, 7, 8, 4), (5, 5, 5, 6, 2))
        for k, (x, y, w, d, floors) in enumerate(tiers):
            oid = nid()
            h = floors * FH + (14 / (2 * S) if k == 0 else 0)
            walls(x, y, z, w, d, h,
                  lambda s: _curtain(s, floors, 'verre_nuit', 'brut', rdc=14 if k == 0 else 0,
                                     lit=k, ribbon=True), flat_roof(w, d, 'brut'), oid)
            for yy in (y + 0.4, y + d - 0.7):
                sbox(x + 0.4, yy, z + h - 0.4, w - 0.8, 0.3, 0.4, P['brut'], oid=oid)
            shadow(x, y, w, d, z + h)
            z += h
        sbox(6.5, 6.5, z, 2.0, 2.0, 1.6, P['brut'])
    else:  # tour de bureaux à terrasses végétalisées en gradins
        z = Z0
        for k in range(6):
            m = 1.0 + k
            w = 16 - 2 * m
            zt = _glass_block(m, m, z, w, w, 3, 'verre_vert', 'blanc',
                              rdc=14 if k == 0 else 0, lit=k * 2)
            if k < 5:
                for x, y in ((m + 0.7, m + w - 0.7), (m + w - 0.7, m + w - 0.7),
                             (m + w - 0.7, m + 1.8)):
                    sbox(x - 0.45, y - 0.45, zt, 0.9, 0.9, 0.4, P['pierre'])
                    sbox(x - 0.38, y - 0.38, zt + 0.4, 0.76, 0.76, 0.25, P['vegetal'])
                    tree(x, y, rnd.uniform(0.22, 0.29), z=zt + 0.65)
            z = zt
        for x in (6.2, 9.5):
            sbox(x, 6.2, z, 0.18, 3.5, 2.0, P['bois'])
        sbox(6.2, 6.2, z + 2.0, 3.5, 3.5, 0.18, P['bois'])
