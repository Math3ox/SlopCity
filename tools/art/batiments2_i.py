"""Industrie, variantes 13 à 24 (voir batiments2.py). Chaque fonction dessine la variante v (0 à 11)."""
from batiments import *  # noqa: F401,F403
from batiments import C, P, Z0, FH  # noqa: F401
from isopix import hexc
import math  # noqa: F401
import numpy as np


EXTRA = {
    'solaire': hexc('263b59'),
    'solaire_hi': hexc('466582'),
}


def _glass(side):
    def sh(col, row, n):
        c = P['metal'] if col % 6 == 0 or row % 6 == 0 else P['verre2']
        return dark(c, 1.0 if side == 'l' else 0.8)
    return sh


def _barrel_roof(x0, y0, w, d, z, rise, mat='zinc', end=None):
    """Toit en berceau, avec éventuellement un pignon vitré ou maçonné."""
    oid = nid()

    def top_z(Y):
        t = (Y - y0) / d
        return z + rise * (1 - (2 * t - 1) ** 2)

    if mat == 'verre':
        def sh(face, u, v, zz, px, py):
            c = P['metal'] if px % 7 == 0 else P['verre_hi'] if (px + py) % 5 == 0 else P['verre2']
            return dark(c, ROOF_SHADE[face])
    else:
        sh = roof_colors(mat)
    heightfield(x0, y0, x0 + w, y0 + d, lambda X, Y: top_z(Y), sh, oid)
    if end:
        C.cv.wall_x(x0 + w, y0, y0 + d, z, top_z, end, oid)
    return oid


def _greenhouse(x0, y0, w, d):
    oid = walls(x0, y0, Z0, w, d, 1.4, _glass)
    _barrel_roof(x0, y0, w, d, Z0 + 1.4, 0.9, 'verre', _glass('r'))
    shadow(x0, y0, w, d, 2.3)
    return oid


def _solar_panel(x0, y0, w, d, z, tilt=0.12):
    oid = nid()

    def sh(face, u, v, zz, px, py):
        if u < 0.12 or v < 0.12 or w - u < 0.12 or d - v < 0.12:
            return P['inox']
        c = EXTRA['solaire_hi'] if int(u * 3) % 4 == 0 or int(v * 3) % 4 == 0 else EXTRA['solaire']
        return dark(c, ROOF_SHADE[face])
    heightfield(x0, y0, x0 + w, y0 + d, lambda X, Y: z + tilt * (Y - y0), sh, oid)


def _fan_group(x0, y0, z, w=2.4, d=1.5):
    sbox(x0, y0, z, w, d, 0.65, P['inox_d'])
    for x in (x0 + 0.65, x0 + w - 0.65):
        cylinder(x, y0 + d / 2, z + 0.65, 0.15, 0.48, 'inox', top=P['stack_top'])


def _mound(x, y, r, h, c='gravel'):
    oid = nid()
    base = P[c] if isinstance(c, str) else c

    def zf(X, Y):
        q = np.sqrt((X - x) ** 2 + (Y - y) ** 2) / r
        return Z0 + h * np.maximum(0, 1 - q)

    def sh(face, u, v, z, px, py):
        if (u + x - r - x) ** 2 + (v + y - r - y) ** 2 > r * r:
            return None
        cc = dark(base, 0.86) if (px * 3 + py * 5) % 7 == 0 else base
        return dark(cc, ROOF_SHADE[face])
    heightfield(x - r, y - r, x + r, y + r, zf, sh, oid)
    shadow(x - r, y - r, 2 * r, 2 * r, h)


def _conveyor(x0, y0, w, d, z0, rise):
    """Tapis incliné selon +x, avec joues et deux supports."""
    oid = nid()

    def zf(X, Y):
        return z0 + rise * (X - x0) / w

    def sh(face, u, v, z, px, py):
        c = P['iron'] if int(u * 3) % 3 else P['metal_d']
        return dark(c, ROOF_SHADE[face])
    heightfield(x0, y0, x0 + w, y0 + d, zf, sh, oid)
    C.cv.wall_y(y0 + d, x0, x0 + w, min(z0, z0 + rise) - 0.25,
                lambda X: z0 + rise * (X - x0) / w,
                lambda c, r, n: P['rust'] if c % 5 == 0 else P['metal_d'], oid)
    for t in (0.25, 0.75):
        zz = z0 + rise * t
        sbox(x0 + w * t - 0.15, y0 + 0.15, Z0, 0.3, 0.3, max(0.2, zz - Z0), P['metal_d'])
    shadow(x0, y0, w, d, max(z0, z0 + rise))


def _open_shed(x0, y0, w, d, h, roof='zinc'):
    oid = nid()
    for x in (x0 + 0.25, x0 + w - 0.6):
        for y in (y0 + 0.25, y0 + d - 0.6):
            sbox(x, y, Z0, 0.35, 0.35, h, P['metal_d'], oid=oid)
    sbox(x0 + w / 2 - 0.18, y0 + d - 0.6, Z0, 0.35, 0.35, h, P['metal_d'], oid=oid)
    hip_roof(x0, y0, w, d, Z0 + h, 0.35, roof, over=0.2, gable_ridge='x', oid=oid)
    shadow(x0, y0, w, d, h + 1.5)


def _drying_shed(x0, y0, w, d, h):
    oid = nid()

    def mk(side):
        def sh(col, row, n):
            if col % 4 in (0, 1) or row % 8 == 0:
                return dark(P['bois2'] if col % 4 == 0 else P['bois'], 1.0 if side == 'l' else 0.8)
            return None
        return sh
    walls(x0, y0, Z0, w, d, h, mk, oid=oid)
    gable_end(x0, y0, w, d, Z0 + h, 0.35, mk('r'), 'x', oid)
    hip_roof(x0, y0, w, d, Z0 + h, 0.35, 'zinc', over=0.25, gable_ridge='x', oid=oid)
    shadow(x0, y0, w, d, h + 2)


def _gantry(x0, y0, w, d, h, c='jaune_ind'):
    """Portique sur quatre pieds, avec chariot et spreader suspendu."""
    oid = nid()
    col = P[c]
    for x in (x0, x0 + w - 0.5):
        for y in (y0, y0 + d - 0.5):
            sbox(x, y, Z0, 0.5, 0.5, h, col, oid=oid)
    for y in (y0, y0 + d - 0.5):
        sbox(x0, y, Z0 + h, w, 0.5, 0.8, col, oid=oid)
    xm = x0 + w * 0.55
    sbox(xm, y0, Z0 + h + 0.2, 0.6, d, 0.65, col, oid=oid)
    sbox(xm - 0.5, y0 + d * 0.45, Z0 + h - 1.2, 1.6, 1.5, 1.2, P['metal_d'], oid=oid)
    sbox(xm + 0.15, y0 + d * 0.5, Z0 + 4.0, 0.15, 0.15, h - 4.0, P['iron'], oid=oid)
    sbox(xm - 1.5, y0 + d * 0.5 - 0.5, Z0 + 3.6, 3.4, 1.2, 0.4, col, oid=oid)
    shadow(x0, y0, w, d, h + 1)


def _container(x0, y0, z, c, w=4.2, d=2.0, h=2.2):
    base = P[c]

    def mk(side):
        def sh(col, row, n):
            cc = dark(base, 0.78) if col % 3 == 0 else base
            if row in (0, int(h * 2 * S) - 1):
                cc = dark(base, 0.7)
            return dark(cc, 1.0 if side == 'l' else 0.8)
        return sh
    walls(x0, y0, z, w, d, h, mk,
          lambda u, v, px, py: dark(base, 0.9) if int(u * 3) % 3 == 0 else dark(base, 1.06))
    shadow(x0, y0, w, d, z + h)


def _revolved(x, y, z, h, radius, c, n=12, top=None):
    """Volume de révolution à silhouette profilée (four, sphère, tour)."""
    oid = nid()
    for k in range(n):
        za = z + h * k / n
        zb = z + h * (k + 1) / n
        r = max(0.12, radius((k + 0.5) / n))

        def sh(t, row, k=k):
            if t == -1:
                if k != n - 1:
                    return None
                return top if top is not None else dark(P[c], 1.06)
            cc = P[c]
            if c == 'brique' and row % 3 == 0:
                cc = P['brique2']
            if row % 9 == 0:
                cc = dark(cc, 0.86)
            return cc if t < 0.45 else dark(cc, 0.86 if t < 0.7 else 0.7)
        C.cv.cylinder(x, y, za, zb, r, sh, oid)
    shadow(x - radius(0), y - radius(0), 2 * radius(0), 2 * radius(0), z + h)
    return oid


def _horizontal_tank(x0, y0, z, w, d, c='inox'):
    """Citerne horizontale selon x, posée sur son berceau."""
    oid = nid()
    r = d / 2
    zc = z + r

    def roof_z(Y):
        return zc + np.sqrt(np.maximum(0, r * r - (Y - y0 - r) ** 2))

    def sh(face, u, v, zz, px, py):
        cc = dark(P[c], 0.82) if int(u * 2) % 6 == 0 else P[c]
        return dark(cc, ROOF_SHADE[face])
    heightfield(x0, y0, x0 + w, y0 + d, lambda X, Y: roof_z(Y), sh, oid)
    C.cv.wall_y(y0 + d, x0, x0 + w, z, lambda X: zc,
                lambda col, row, n: P[c] if col % 8 else dark(P[c], 0.8), oid)
    C.cv.wall_x(x0 + w, y0, y0 + d, z, roof_z,
                lambda col, row, n: dark(P[c], 0.78), oid)
    shadow(x0, y0, w, d, z + d)
    return oid


def _tanker(x0, y0):
    sbox(x0, y0 + 0.2, Z0 + 0.4, 8.3, 1.8, 0.4, P['metal_d'])
    _horizontal_tank(x0, y0, Z0 + 0.8, 6.0, 2.2, 'inox')
    box(x0 + 6.3, y0, Z0, 2.0, 2.2, 2.2, solid(P['cab_b']), solid(P['win']), solid(P['cab_b']))
    for x in (x0 + 1.0, x0 + 4.8, x0 + 7.1):
        for y in (y0 + 0.05, y0 + 1.75):
            sbox(x, y, Z0, 0.65, 0.4, 0.65, P['stack_top'])


def _water_wheel(x, y, zc, r=1.8):
    oid = nid()

    def sh(col, row, n):
        dx = (col - (n - 1) / 2) / (2 * r * S)
        dz = (row - 2 * r * S) / (2 * r * S)
        q = dx * dx + dz * dz
        if 0.68 <= q <= 1.08 or q <= 1 and (abs(dx) < 0.09 or abs(dz) < 0.09 or abs(abs(dx) - abs(dz)) < 0.1):
            return P['bois2'] if (col + row) % 3 else P['bois']
        return None
    C.cv.wall_y(y, x - r, x + r, zc - r, lambda X: zc + r, sh, oid)
    sbox(x - 0.25, y - 0.15, zc - 0.25, 0.5, 0.3, 0.5, P['iron'], oid=oid)


def _track(x0, y0, w):
    for k in range(int(w / 0.85)):
        sbox(x0 + k * 0.85, y0, Z0, 0.3, 1.8, 0.12, P['bois2'])
    sbox(x0, y0 + 0.25, Z0 + 0.12, w, 0.12, 0.12, P['iron'])
    sbox(x0, y0 + 1.43, Z0 + 0.12, w, 0.12, 0.12, P['iron'])


def _wagon(x0, y0, w, c):
    for x in (x0 + 0.6, x0 + w - 1.1):
        for y in (y0 + 0.05, y0 + 1.35):
            sbox(x, y, Z0 + 0.15, 0.55, 0.4, 0.55, P['stack_top'])
    sbox(x0, y0, Z0 + 0.65, w, 1.8, 1.8, P[c])
    sbox(x0 + 0.15, y0 + 0.15, Z0 + 2.45, w - 0.3, 1.5, 0.18, dark(P[c], 0.8))


def i1c(v, rnd):
    """Petite industrie et artisanat (niveau 1), lot de cour.
    0 forge / ferronnerie : petit atelier de pierre, cheminée de brique, grilles
    1 distillerie : chai en pierre, alambics de cuivre (cylindres 'pot'), tonneaux
    2 atelier de poterie avec four-bouteille en brique
    3 imprimerie : atelier à sheds, palettes de papier
    4 garage de poids lourds : grand hall, camions
    5 pépinière : serres basses, rangs d'arbustes
    6 moulin à eau / minoterie ancienne : bâtiment haut en pierre, toit de tuiles
    7 atelier de mécanique : bardage gris, voitures sur cour
    8 entrepôt frigorifique : bardage blanc lisse, groupes froids sur le toit
    9 recyclerie : hangar ouvert, bennes colorées
    10 fabrique de meubles : hall en bois, planches
    11 petite fromagerie industrielle : bâtiment blanc, cuves inox, camion-citerne
    """
    lot('yard')
    if v == 0:  # forge / ferronnerie : petit atelier de pierre, cheminée de brique, grilles
        hall(2, 2, 9, 8, 4.2, 'meuliere', 'gable', doors=1, band=False)
        sbox(11.6, 2.2, Z0, 2.0, 2.2, 3.0, P['brique'])
        stack(12.8, 3.1, Z0 + 2.8, 8.0, 0.65, 'brique')
        for k in range(8):
            sbox(2.0 + k * 1.15, 12.6, Z0, 0.12, 0.12, 1.25, P['iron'])
        sbox(2.0, 12.6, Z0 + 0.35, 8.2, 0.12, 0.12, P['iron'])
        sbox(2.0, 12.6, Z0 + 1.0, 8.2, 0.12, 0.12, P['iron'])
        sbox(11.8, 11.8, Z0, 1.6, 1.1, 0.8, P['metal_d'])
    elif v == 1:  # distillerie : chai en pierre, alambics de cuivre (cylindres 'pot'), tonneaux
        hall(1.2, 1.5, 9, 8, 4.5, 'pierre', 'tuile', doors=1, band=False)
        for x, y, h in ((12.8, 3.5, 4.6), (13.2, 8.0, 3.6)):
            cylinder(x, y, Z0, h, 1.1, 'pot', rings=5)
            cylinder(x, y, Z0 + h, 0.8, 0.45, 'pot')
            sbox(x - 0.15, y - 1.5, Z0 + h + 0.45, 0.3, 1.5, 0.3, P['pot'])
        for x in (2.5, 4.5, 6.5):
            cylinder(x, 13.0, Z0, 1.1, 0.55, 'bois', rings=4)
    elif v == 2:  # atelier de poterie avec four-bouteille en brique
        hall(1.5, 8.0, 10, 6, 4.0, 'creme', 'tuile', doors=1, band=False)
        _revolved(4.0, 4.0, Z0, 8.5,
                  lambda t: 1.8 if t < 0.45 else 1.8 - 1.15 * (t - 0.45) / 0.55,
                  'brique', n=14, top=P['stack_top'])
        for x, y in ((8.5, 4.0), (11.0, 4.5), (13.5, 12.5)):
            cylinder(x, y, Z0, 0.8, 0.5, 'pot', rings=3)
        sbox(7.5, 11.8, Z0, 3.0, 1.5, 0.7, P['bois2'])
    elif v == 3:  # imprimerie : atelier à sheds, palettes de papier
        hall(1.2, 1.2, 13, 9, 4.8, 'bardage_b', 'sheds', doors=2)
        for x in (2.0, 5.8, 9.6):
            sbox(x, 12.0, Z0, 2.8, 2.0, 0.25, P['bois2'])
            for k in range(4):
                sbox(x + 0.15, 12.15, Z0 + 0.25 + k * 0.3, 2.5, 1.7, 0.28,
                     P['blanc'] if k % 2 else P['sill'])
    elif v == 4:  # garage de poids lourds : grand hall, camions
        lot('asphalt')
        hall(1.0, 1.0, 14, 8.5, 5.5, 'bardage_g', 'flat', doors=3, band=False)
        box(1.0, 9.5, Z0 + 4.2, 14, 0.12, 0.8, solid(P['jaune_ind']), solid(P['jaune_ind']), None)
        truck(4.0, 12.0, True, 'cab_r')
        truck(11.0, 14.0, True, 'cab_b')
    elif v == 5:  # pépinière : serres basses, rangs d'arbustes
        lot('garden')
        _greenhouse(1.5, 1.5, 9.0, 3.4)
        _greenhouse(1.5, 6.0, 9.0, 3.4)
        for y in (2.0, 5.0, 8.0, 11.0, 14.0):
            tree(13.4, y, rnd.uniform(0.25, 0.34))
        for x in (2.0, 5.0, 8.0):
            hedge(x, 11.5, 1.8, 1.2, 0.8)
            hedge(x, 13.5, 1.8, 1.2, 0.8)
    elif v == 6:  # moulin à eau / minoterie ancienne : bâtiment haut en pierre, toit de tuiles
        lot('garden')
        patch(1.0, 11.2, 14.0, 3.5, 'pool')
        house(4.0, 2.0, 8.0, 8.0, 2, 'pierre', 'tuile', 0.65, 'v_gris', ridge='x', chim=False)
        sbox(2.0, 5.0, Z0, 2.0, 5.0, 3.2, P['pierre'])
        hip_roof(2.0, 5.0, 2.0, 5.0, Z0 + 3.2, 0.45, 'tuile', over=0.2)
        _water_wheel(5.0, 10.25, 2.2, 1.8)
        sbox(3.0, 10.8, Z0 + 0.2, 4.0, 0.5, 0.45, P['bois2'])
    elif v == 7:  # atelier de mécanique : bardage gris, voitures sur cour
        lot('asphalt')
        hall(1.2, 1.5, 10, 8, 4.5, 'bardage_g', 'gable', doors=2)
        walls(11.7, 2.0, Z0, 3.0, 6.0, 3.0,
              lambda s: facade('blanc', s, 1, bay=6, win_h=6), flat_roof(3.0, 6.0))
        shadow(11.7, 2.0, 3.0, 6.0, 3.0)
        car(3.0, 12.5, True)
        car(8.0, 13.2, True)
        car(13.0, 12.2, True)
    elif v == 8:  # entrepôt frigorifique : bardage blanc lisse, groupes froids sur le toit
        hall(1.0, 2.0, 14, 10, 5.5, 'bardage_w', 'flat', doors=2, band=False)
        for x in (2.5, 6.5, 10.5):
            _fan_group(x, 4.5, Z0 + 5.55)
        sbox(1.0, 12.0, Z0, 14, 1.0, 0.7, P['brut'])
        truck(4.0, 14.0, True)
    elif v == 9:  # recyclerie : hangar ouvert, bennes colorées
        _open_shed(1.5, 1.5, 9.5, 8.0, 4.2, 'zinc')
        _mound(13.2, 5.0, 1.6, 2.0, 'rust')
        for x, c in ((1.5, 'bleu_ind'), (5.5, 'bardage_v'), (9.5, 'orange')):
            sbox(x, 12.0, Z0, 3.2, 2.5, 1.7, P[c])
            sbox(x + 0.25, 12.25, Z0 + 1.7, 2.7, 2.0, 0.12, P['stack_top'])
    elif v == 10:  # fabrique de meubles : hall en bois, planches
        hall(1.0, 1.5, 10, 8, 5.0, 'bois', 'sheds', doors=1)
        walls(11.5, 2.0, Z0, 3.0, 6.0, 3.2,
              lambda s: facade('bois', s, 1, bay=6, win_h=7), flat_roof(3.0, 6.0, 'zinc'))
        shadow(11.5, 2.0, 3.0, 6.0, 3.2)
        for x in (1.5, 5.5, 9.5):
            for k in range(4):
                sbox(x, 11.8 + (k % 2) * 0.25, Z0 + k * 0.38, 3.2, 2.0, 0.34,
                     P['bois'] if k % 2 else P['bois2'])
    else:  # petite fromagerie industrielle : bâtiment blanc, cuves inox, camion-citerne
        hall(1.5, 1.5, 9, 8, 4.5, 'bardage_w', 'flat', doors=2)
        for y in (3.0, 7.0):
            cylinder(13.0, y, Z0, 4.8, 1.2, 'inox', rings=5)
        _tanker(3.0, 12.0)


def i2c(v, rnd):
    """Industrie moyenne (niveau 2).
    0 briqueterie : four Hoffmann long et bas, haute cheminée en brique, piles de briques
    1 minoterie industrielle : tour de meunerie en béton et silos
    2 fonderie : halle sombre, cheminées, lingots
    3 tannerie au bord de l'eau : séchoirs à claire-voie en bois
    4 usine textile à sheds en brique
    5 conserverie : bâtiment crépi, cuves, camions
    6 plateforme de recyclage : tas de ferraille, grue, bennes
    7 usine d'électronique propre : volume blanc, verre, parking
    8 imprimerie industrielle : long hall bardé, quais
    9 usine de pneus : hall noir et gris, cheminée
    10 scierie industrielle : grand hangar, piles de grumes, séchoir
    11 usine de panneaux solaires : toit couvert de panneaux, bardage blanc
    """
    lot('yard')
    if v == 0:  # briqueterie : four Hoffmann long et bas, haute cheminée en brique, piles de briques
        oid = walls(1.0, 4.0, Z0, 14, 7, 3.2,
                    lambda s: (lambda c, r, n: material('brique', s, c, r)))
        _barrel_roof(1.0, 4.0, 14, 7, Z0 + 3.2, 1.3, 'meca', material('brique', 'r', 0, 0) and facade('brique', 'r', 0))
        shadow(1.0, 4.0, 14, 7, 4.5)
        for x in (3.0, 6.0, 9.0, 12.0):
            cylinder(x, 7.5, Z0 + 4.1, 1.1, 0.35, 'brique')
        stack(2.0, 2.0, Z0, 23.0, 0.85, 'brique')
        for x in (2.0, 5.5, 9.0, 12.5):
            for k in range(3):
                sbox(x, 12.2, Z0 + k * 0.45, 2.2, 2.0, 0.42, P['brique'] if k % 2 else P['brique2'])
        _ = oid
    elif v == 1:  # minoterie industrielle : tour de meunerie en béton et silos
        h = 5 * FH
        walls(1.5, 1.5, Z0, 5, 6, h,
              lambda s: facade('beton', s, 5, bay=6, win_h=6, trim='pierre'), flat_roof(5, 6))
        sbox(2.0, 2.0, Z0 + h, 4.0, 4.0, 2.0, P['metal_d'])
        shadow(1.5, 1.5, 5, 6, h + 2)
        for x, y in ((8.5, 3.5), (12.5, 3.5), (8.5, 8.0), (12.5, 8.0)):
            cylinder(x, y, Z0, 12.0, 1.55, 'beton', rings=7)
        hall(6.5, 11.5, 8.5, 3.5, 4.0, 'bardage_g', 'flat', doors=2, band=False)
    elif v == 2:  # fonderie : halle sombre, cheminées, lingots
        hall(1.0, 1.0, 11, 10, 7.5, 'metal_d', 'gable', doors=2)
        stack(13.5, 2.5, Z0, 18.0, 0.8, 'brique')
        stack(13.5, 7.0, Z0, 14.0, 0.65, 'beton')
        for x in (2.0, 5.0, 8.0):
            for k in range(3):
                sbox(x + 0.25 * (k % 2), 12.5, Z0 + k * 0.55, 2.2, 1.5, 0.5,
                     P['rust'] if k == 0 else P['metal'])
    elif v == 3:  # tannerie au bord de l'eau : séchoirs à claire-voie en bois
        patch(0.8, 13.0, 14.4, 2.2, 'pool')
        _drying_shed(1.0, 1.0, 6.5, 10.5, 5.5)
        _drying_shed(8.5, 1.0, 6.5, 10.5, 5.5)
        for x in (2.0, 5.0, 9.5, 12.5):
            sbox(x, 11.7, Z0, 1.8, 0.8, 0.8, P['bois2'])
    elif v == 4:  # usine textile à sheds en brique
        hall(1.0, 1.0, 14, 10, 6.0, 'brique', 'sheds', doors=2)
        immeuble(1.5, 11.5, 5.0, 3.5, 3, 'brique', 'flat', trim='pierre', bay=5, win_h=7, lit=2)
        for x in (8.0, 11.0):
            sbox(x, 12.5, Z0, 2.0, 1.5, 1.0, P['d_bois'])
            sbox(x + 0.15, 12.65, Z0 + 1.0, 1.7, 1.2, 0.25, P['mauve'])
    elif v == 5:  # conserverie : bâtiment crépi, cuves, camions
        hall(1.0, 1.0, 10, 9, 6.0, 'creme', 'tuile', doors=2)
        for y in (3.0, 8.0):
            cylinder(13.0, y, Z0, 7.0, 1.5, 'inox', rings=6)
        truck(4.0, 12.0, True, 'cab_r')
        truck(11.0, 14.0, True, 'cab_b')
    elif v == 6:  # plateforme de recyclage : tas de ferraille, grue, bennes
        lot('asphalt')
        hall(1.0, 1.0, 6.5, 5.5, 5.0, 'bardage_v', 'flat', doors=1, band=False)
        _mound(11.5, 4.0, 2.2, 3.2, 'rust')
        _mound(4.0, 10.0, 2.0, 2.4, 'metal_d')
        _gantry(8.0, 7.0, 6.5, 6.0, 8.0, 'jaune_ind')
        for x, c in ((1.0, 'bleu_ind'), (4.5, 'orange')):
            sbox(x, 13.0, Z0, 3.0, 2.0, 1.5, P[c])
    elif v == 7:  # usine d'électronique propre : volume blanc, verre, parking
        lot('asphalt')
        patch(1.0, 11.0, 14.0, 4.0, 'parking')
        immeuble(1.0, 1.0, 9.0, 8.0, 4, 'blanc', 'flat', rdc_h=10, pattern='glass', bay=8, lit=3)
        hall(10.5, 1.5, 4.5, 8.5, 5.5, 'bardage_w', 'flat', doors=1, band=False)
        for x in (3.0, 7.5, 12.0):
            car(x, 13.0, False)
    elif v == 8:  # imprimerie industrielle : long hall bardé, quais
        hall(1.0, 1.0, 14, 9, 7.0, 'bardage_b', 'flat', doors=4)
        sbox(1.0, 10.0, Z0, 14, 1.0, 0.8, P['brut'])
        for x in (2.0, 4.5):
            cylinder(x, 13.0, Z0, 1.8, 0.8, 'cuve', rings=4)
            cylinder(x, 13.0, Z0 + 1.8, 0.08, 0.25, 'stack_top')
        truck(11.0, 13.0, True)
    elif v == 9:  # usine de pneus : hall noir et gris, cheminée
        hall(1.0, 1.0, 14, 11, 7.5, 'metal_d', 'sheds', doors=3, band=False)
        stack(14.0, 14.0, Z0, 20.0, 0.8, 'beton')
        for x in (2.0, 4.5, 7.0):
            cylinder(x, 14.0, Z0, 1.4, 0.85, 'stack_top', rings=3)
        sbox(9.0, 13.0, Z0, 3.0, 2.0, 1.5, P['door_ind'])
    elif v == 10:  # scierie industrielle : grand hangar, piles de grumes, séchoir
        hall(1.0, 1.0, 14, 8, 6.5, 'bois', 'sheds', doors=2)
        hall(10.0, 10.0, 5.0, 4.5, 4.0, 'bardage_r', 'flat', doors=1, band=False)
        for y in (10.5, 12.0, 13.5):
            for k in range(3):
                sbox(1.2, y, Z0 + k * 0.48, 7.5, 0.75, 0.44, P['bois'] if k % 2 else P['bois2'])
                sbox(8.7, y + 0.08, Z0 + k * 0.48 + 0.06, 0.15, 0.58, 0.3, P['meuliere3'])
    else:  # usine de panneaux solaires : toit couvert de panneaux, bardage blanc
        hall(1.0, 1.0, 14, 11, 6.0, 'bardage_w', 'flat', doors=2)
        for x in (2.0, 5.3, 8.6, 11.9):
            for y in (2.0, 5.0, 8.0):
                _solar_panel(x, y, 2.6, 2.2, Z0 + 6.12)
        car(4.0, 14.0, True)


def i3c(v, rnd):
    """Grande industrie (niveau 3).
    0 terminal de conteneurs : piles de conteneurs colorés, portique
    1 pétrochimie : colonnes de distillation, torchère, sphères
    2 usine d'engrais : tour de granulation très haute, halls
    3 carrière et concasseur : tapis, tas de gravier, trémies
    4 papeterie géante : halls, cheminée, rouleaux
    5 usine ferroviaire : très long hall, wagons
    6 usine chimique avec tour de refroidissement
    7 gigafactory de batteries : immense hall blanc à toit plat, panneaux solaires
    8 usine d'aluminium : longues halles d'électrolyse, cheminées
    9 silos céréaliers géants en béton (alignés)
    10 laminoir : très longue halle rouillée, bobines d'acier
    11 data center : boîtes blanches, groupes de refroidissement, groupes électrogènes
    """
    lot('yard')
    if v == 0:  # terminal de conteneurs : piles de conteneurs colorés, portique
        lot('asphalt')
        colors = ('d_rouge', 'bleu_ind', 'jaune_ind', 'bardage_v', 'orange', 'bardage_b')
        for row, y in enumerate((2.0, 6.0)):
            for k, x in enumerate((1.0, 6.0, 11.0)):
                for level in range(2 + (k + row) % 2):
                    _container(x, y, Z0 + level * 2.2, colors[(k + 2 * row + level) % len(colors)], w=4.0)
        _gantry(1.0, 1.0, 14.0, 10.0, 12.0, 'jaune_ind')
        for k, x in enumerate((1.5, 6.5, 11.5)):
            _container(x, 13.0, Z0, colors[(k + 3) % len(colors)], w=3.8, d=2.0)
    elif v == 1:  # pétrochimie : colonnes de distillation, torchère, sphères
        for x, y, h in ((3.0, 3.0, 24.0), (6.0, 3.0, 20.0), (3.0, 7.0, 18.0)):
            cylinder(x, y, Z0, h, 0.9, 'inox', rings=6)
            sbox(x - 1.2, y - 0.15, Z0 + h * 0.55, 2.4, 0.3, 0.25, P['metal_d'])
        for x, y, r in ((11.0, 4.0, 2.1), (12.0, 10.0, 2.0)):
            for dx, dy in ((-0.9, -0.9), (0.9, -0.9), (-0.9, 0.9), (0.9, 0.9)):
                sbox(x + dx - 0.15, y + dy - 0.15, Z0, 0.3, 0.3, 2.0, P['metal_d'])
            _revolved(x, y, Z0 + 2.0, 2 * r,
                      lambda t, r=r: r * math.sqrt(max(0.01, 1 - (2 * t - 1) ** 2)), 'cuve', n=14)
        cylinder(2.0, 13.0, Z0, 32.0, 0.35, 'metal_d', rings=8)
        _revolved(2.0, 13.0, Z0 + 32.0, 2.5,
                  lambda t: 0.15 + 0.55 * math.sin(math.pi * t), 'orange', n=7, top=P['jaune_ind'])
        sbox(5.0, 10.0, Z0 + 5.0, 5.0, 0.4, 0.4, P['jaune_ind'])
        sbox(5.0, 10.0, Z0, 0.4, 4.0, 5.4, P['metal_d'])
    elif v == 2:  # usine d'engrais : tour de granulation très haute, halls
        def tower(side):
            def sh(col, row, n):
                if row > 126 and 2 <= col % 8 <= 4:
                    return P['win'] if side == 'l' else dark(P['win'], 0.8)
                return material('beton', side, col, row)
            return sh
        walls(2.0, 2.0, Z0, 5, 5, 40.0, tower, flat_roof(5, 5))
        walls(2.5, 2.5, Z0 + 40.0, 4, 4, 4.0,
              lambda s: solid(material('bardage_g', s, 0, 0)), flat_roof(4, 4))
        shadow(2.0, 2.0, 5, 5, 44.0)
        hall(8.0, 2.0, 7.0, 6.0, 8.0, 'bardage_w', 'gable', doors=1)
        hall(1.0, 10.0, 14.0, 5.0, 7.0, 'bardage_g', 'sheds', doors=3)
        _conveyor(6.5, 7.5, 5.0, 1.2, 5.0, 5.0)
    elif v == 3:  # carrière et concasseur : tapis, tas de gravier, trémies
        patch(0.8, 0.8, 14.4, 14.4, 'gravel')
        _mound(3.0, 3.0, 2.2, 3.2, 'gravel')
        _mound(12.0, 12.0, 2.5, 4.0, 'gravel')
        sbox(9.0, 2.0, Z0, 4.0, 4.0, 10.0, P['metal_d'])
        sbox(8.5, 1.5, Z0 + 10.0, 5.0, 5.0, 2.0, P['rust'])
        sbox(9.2, 2.2, Z0 + 12.0, 3.6, 3.6, 0.25, P['stack_top'])
        shadow(8.5, 1.5, 5.0, 5.0, 12.0)
        _conveyor(2.0, 7.5, 10.0, 1.5, 2.0, 7.0)
        truck(4.0, 14.0, True, 'cab_r')
    elif v == 4:  # papeterie géante : halls, cheminée, rouleaux
        hall(1.0, 1.0, 14, 9, 9.0, 'brique', 'sheds', doors=3)
        hall(1.0, 10.5, 9.0, 4.5, 6.0, 'bardage_w', 'flat', doors=2)
        stack(13.5, 13.0, Z0, 32.0, 0.9, 'beton')
        for x, y in ((11.0, 11.5), (12.5, 14.0), (10.5, 14.0)):
            cylinder(x, y, Z0, 2.0, 0.85, 'cuve', rings=4)
            cylinder(x, y, Z0 + 2.0, 0.08, 0.28, 'stack_top')
    elif v == 5:  # usine ferroviaire : très long hall, wagons
        hall(1.0, 1.0, 14, 9, 9.0, 'bardage_g', 'gable', doors=4)
        _track(1.0, 11.0, 14.0)
        _track(1.0, 13.5, 14.0)
        _wagon(1.5, 11.0, 5.2, 'd_rouge')
        _wagon(8.0, 11.0, 5.2, 'bardage_b')
        _wagon(4.5, 13.5, 6.0, 'metal_d')
    elif v == 6:  # usine chimique avec tour de refroidissement
        profile = lambda t: 2.0 + 1.35 * abs(2 * t - 1) ** 1.7
        _revolved(5.0, 5.0, Z0, 24.0, profile, 'beton', n=20, top=P['beton'])
        cylinder(5.0, 5.0, Z0 + 23.9, 0.18, profile(1.0) * 0.72, 'stack_top')
        hall(9.5, 1.5, 5.5, 7.0, 8.0, 'bardage_w', 'flat', doors=1)
        sbox(1.5, 11.0, Z0, 6.0, 3.5, 5.0, P['metal_d'])
        shadow(1.5, 11.0, 6.0, 3.5, 5.0)
        for x in (11.0, 14.0):
            cylinder(x, 12.0, Z0, 10.0, 0.9, 'inox', rings=5)
        sbox(7.5, 10.0, Z0 + 5.5, 7.0, 0.4, 0.4, P['jaune_ind'])
    elif v == 7:  # gigafactory de batteries : immense hall blanc à toit plat, panneaux solaires
        hall(1.0, 1.0, 14, 14, 10.0, 'bardage_w', 'flat', doors=4)
        for x in (2.0, 5.2, 8.4, 11.6):
            for y in (2.0, 5.2, 8.4, 11.6):
                _solar_panel(x, y, 2.6, 2.4, Z0 + 10.12)
        box(1.0, 15.0, Z0 + 8.0, 14, 0.1, 1.0,
            solid(P['bleu_ind']), solid(P['bleu_ind']), None)
    elif v == 8:  # usine d'aluminium : longues halles d'électrolyse, cheminées
        hall(1.0, 1.0, 14, 5, 8.0, 'bardage_r', 'flat', doors=2)
        hall(1.0, 9.0, 14, 5, 8.0, 'metal_d', 'gable', doors=2)
        stack(2.0, 7.5, Z0, 26.0, 0.7, 'beton')
        stack(14.0, 7.5, Z0, 23.0, 0.7, 'brique')
        sbox(3.0, 6.8, Z0 + 7.0, 10.0, 1.2, 1.0, P['metal_d'])
        for x in (5.0, 9.0, 12.0):
            _fan_group(x, 2.5, Z0 + 8.05, w=2.4, d=1.5)
    elif v == 9:  # silos céréaliers géants en béton (alignés)
        for x in (2.6, 6.1, 9.6, 13.1):
            cylinder(x, 5.0, Z0, 26.0, 1.6, 'beton', rings=8)
        sbox(1.2, 4.4, Z0 + 26.0, 13.6, 1.2, 1.5, P['metal'])
        shadow(1.0, 3.4, 14.0, 3.2, 27.5)
        hall(1.0, 10.0, 14, 5.0, 7.0, 'beton', 'flat', doors=2, band=False)
        _conveyor(7.0, 7.0, 1.5, 3.0, 7.0, 0.0)
    else:  # laminoir ou data center, réparti ci-dessous
        if v == 10:  # laminoir : très longue halle rouillée, bobines d'acier
            hall(1.0, 1.0, 14, 10, 10.0, 'bardage_r', 'sheds', doors=3)
            for x in (2.5, 6.0, 9.5, 13.0):
                cylinder(x, 13.5, Z0, 2.2, 1.15, 'inox', rings=5)
                cylinder(x, 13.5, Z0 + 2.2, 0.1, 0.35, 'stack_top')
            sbox(1.5, 11.5, Z0, 12.5, 0.5, 0.35, P['rust_d'])
        else:  # data center : boîtes blanches, groupes de refroidissement, groupes électrogènes
            lot('asphalt')

            def dc_wall(side):
                def sh(col, row, n):
                    if 4 <= row <= 22 and col % 3:
                        return P['metal_d'] if side == 'l' else dark(P['metal_d'], 0.8)
                    return material('bardage_w', side, col, row)
                return sh
            walls(1.0, 1.0, Z0, 9.0, 6.0, 8.0, dc_wall, flat_roof(9.0, 6.0))
            walls(1.0, 9.0, Z0, 9.0, 6.0, 8.0, dc_wall, flat_roof(9.0, 6.0))
            walls(11.5, 1.5, Z0, 3.5, 8.0, 6.0, dc_wall, flat_roof(3.5, 8.0))
            shadow(1.0, 1.0, 9.0, 6.0, 8.0)
            shadow(1.0, 9.0, 9.0, 6.0, 8.0)
            shadow(11.5, 1.5, 3.5, 8.0, 6.0)
            for y in (2.5, 10.5):
                for x in (2.0, 6.0):
                    _fan_group(x, y, Z0 + 8.05)
            for y in (11.0, 13.5):
                sbox(11.5, y, Z0, 3.5, 1.5, 2.0, P['bardage_g'])
                for k in range(4):
                    sbox(11.7 + k * 0.75, y + 1.5, Z0 + 0.3, 0.35, 0.1, 1.2, P['iron'])
