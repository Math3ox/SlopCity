"""Habitat, variantes 13 à 24 (voir batiments2.py). Chaque fonction dessine la variante v (0 à 11)."""
from batiments import *  # noqa: F401,F403  primitives, palette P, C, Z0, FH, S…
from batiments import C, P, Z0, FH, FLOOR_PX  # noqa: F401
from isopix import hexc

# Teintes propres à cette planche (ajoutées à la palette commune sans rien écraser).
for _k, _v in dict(granit='a9a69c', granit2='96938a', schiste='6d6a64', schiste2='5c5954', lauze='5a5650',
                   lauze2='4b4843', saumon='e0a98a', dore='d9b36a', rouge_nice='c8664a', canut='e8d9a8',
                   bleu_ciel='8fb8d0', orange_vif='d9803a', vert_pomme='8fb84a', solaire='243a5a',
                   solaire2='2f4c72', hortensia='8a7ab8', rosier='c25a7a').items():
    P.setdefault(_k, hexc(_v))


def _solar(x0, y0, w, d, z, slope):
    """Panneaux solaires posés sur un pan qui monte vers -x (pente slope m/m)."""
    def sh(face, u, v, zz, px, py):
        if (px + 2 * py) % 9 == 0 or py % 4 == 0:
            return P['metal']
        return P['solaire2'] if (px // 3 + py) % 5 == 0 else P['solaire']
    heightfield(x0, y0, x0 + w, y0 + d, lambda X, Y: z + 0.12 + slope * (x0 + w - X), sh, nid())


def _flowers(x0, y0, w, c):
    """Massif fleuri bas (hortensias, roses trémières)."""
    for k in range(int(w / 0.9)):
        sbox(x0 + k * 0.9, y0, Z0, 0.7, 0.6, 0.6, P['hedge'] if k % 2 else P[c], top=P[c])


def _rows(x0, y0, w, d, c='leaf2'):
    """Rangs de vigne ou de potager."""
    for k in range(int(d / 1.2)):
        sbox(x0, y0 + k * 1.2, Z0, w, 0.35, 0.7, P[c])


def _hay(x, y):
    cylinder(x, y, Z0, 1.2, 0.7, 'chaume', rings=3)


def _tower(x0, y0, w, z, h, mat, roof, pitch=1.6, bay=4):
    """Tour carrée (pigeonnier, tourelle) coiffée d'un toit pointu."""
    o = walls(x0, y0, z, w, w, h, lambda s: facade(mat, s, int(h / FH), bay=bay))
    hip_roof(x0, y0, w, w, z + h, pitch, roof, over=0.3, oid=o)
    shadow(x0, y0, w, w, z + h + pitch * w / 2)


def _monopitch(x0, y0, w, d, z, rise, mat):
    """Toit monopente qui monte vers -x."""
    heightfield(x0 - 0.3, y0 - 0.3, x0 + w + 0.3, y0 + d + 0.3, lambda X, Y: z + rise * (x0 + w + 0.3 - X) / (w + 0.6),
                roof_colors(mat), nid())


def _slab(x0, y0, w, d, z, mat='beton'):
    sbox(x0, y0, z, w, d, 0.35, P[mat])


def r1c(v, rnd):
    """Maisons (niveau 1), sur un lot de 16 × 16 m.
    0 longère bretonne en granit gris, ardoise, lucarnes, hortensias (haie)
    1 maison alsacienne à colombages colorés (crépi rose ou jaune), toit très raide de tuiles plates
    2 bastide provençale carrée, crépi ocre clair, tuiles canal, platane et allée de gravier
    3 maison landaise : colombages, crépi blanc, toit bas à large débord, pins (cyprès)
    4 maison de pêcheur de l'île de Ré : blanche, volets vert d'eau, toit de tuiles canal bas, rose trémière
    5 corps de ferme en U autour d'une cour (pierre, tuiles mécaniques), tas de foin
    6 maison en pierres dorées du Beaujolais, R+1, tuiles canal, vigne (rangs verts)
    7 maison à ossature bois contemporaine, toit monopente avec panneaux solaires (bleu foncé)
    8 pavillon de lotissement années 90 : crépi saumon, tuiles mécaniques, garage accolé, piscine
    9 maison de bourg en brique et pierre, petit toit d'ardoise
    10 maison cévenole en schiste (gris foncé), lauzes (ardoise sombre), terrasses
    11 maison avec pigeonnier du Sud-Ouest : corps crépi, tour carrée à toit pointu en tuiles
    """
    lot('garden')
    if v == 0:  # longère bretonne en granit gris, ardoise, lucarnes, hortensias
        house(2, 3.5, 12, 6, 1, 'granit', 'ardoise', 1.15, 'v_bleu', ridge='x', lit=1)
        for x in (4.5, 8, 11.5):
            dormer(x, 9.6, Z0 + FH + 0.1, 1.1, 'y', nid())
        _flowers(2, 11, 10, 'hortensia')
        patch(12.5, 10.5, 2, 4.5, 'gravel')
        tree(13.6, 13.8, 0.6)
    elif v == 1:  # maison alsacienne à colombages colorés, toit très raide de tuiles plates
        col = rnd.choice(['rose', 'jaune'])
        house(3.5, 3, 8, 8, 2, col, 'plate', 1.9, 'v_vertd', ridge='y', timber='colombage_r', lit=4)
        _flowers(3.5, 12, 6, 'rosier')
        patch(12.2, 3, 2.2, 11, 'gravel')
        tree(13.4, 13.6, 0.55)
    elif v == 2:  # bastide provençale carrée, crépi ocre clair, tuiles canal, platane, allée
        patch(7, 11.5, 2.2, 4.2, 'gravel')
        house(3, 3, 10, 8.5, 2, 'creme', 'canal', 0.45, 'v_bleu', lit=2)
        tree(3, 13, 0.95)
        tree(13.2, 13.4, 0.6, 'cypress')
        tree(14.3, 11.5, 0.55, 'cypress')
    elif v == 3:  # maison landaise : colombages, crépi blanc, toit bas à large débord, pins
        oid = nid()
        walls(3, 3, Z0, 10, 8, FH, lambda s: facade('blanc', s, 1, shutters='v_bordeaux', timber=True, lit=5), oid=oid)
        gable_end(3, 3, 10, 8, Z0 + FH, 0.45, facade('blanc', 'r', 0, timber=True), 'y', oid)
        hip_roof(3, 3, 10, 8, Z0 + FH, 0.45, 'canal', over=1.3, gable_ridge='y', oid=oid)
        shadow(3, 3, 10, 8, FH + 2)
        for (x, y) in ((1.8, 13.5), (13.8, 2.5), (14, 13.8), (8, 14.2)):
            tree(x, y, 0.75, 'cypress')
    elif v == 4:  # maison de pêcheur de l'île de Ré : blanche, volets vert d'eau, rose trémière
        house(2, 4, 11, 5.5, 1, 'blanc', 'canal', 0.4, 'vert_d', ridge='x', lit=3)
        sbox(10, 9.5, Z0, 3, 3, FH * 0.8, P['blanc'])
        hip_roof(10, 9.5, 3, 3, Z0 + FH * 0.8, 0.35, 'canal', over=0.2)
        _flowers(2, 10, 7, 'rosier')
        muret(0.8, 0.8, 14.4, 0.35, 'blanc', h=1.0)
        muret(0.8, 1.15, 0.35, 14, 'blanc', h=1.0)
    elif v == 5:  # corps de ferme en U autour d'une cour, tas de foin
        lot('yard')
        house(1.5, 1.5, 13, 4.5, 1, 'pierre', 'meca', 0.8, 'v_brun', ridge='x', lit=2)
        hall(1.5, 6.3, 4, 8, 4, 'pierre', 'tuile', doors=1, band=False)
        hall(11, 6.3, 3.5, 8, 4, 'bois', 'tuile', doors=1, band=False)
        patch(5.8, 6.5, 5, 8, 'gravel')
        _hay(7.5, 12.5)
        _hay(9.2, 13.4)
    elif v == 6:  # maison en pierres dorées du Beaujolais, R+1, tuiles canal, vigne
        house(2.5, 2.5, 9, 7, 2, 'dore', 'canal', 0.45, 'v_brun', ridge='x', lit=6)
        sbox(11.5, 3, Z0, 3, 3, 1.2, P['dore'])  # escalier extérieur
        _rows(2, 11, 12.5, 4.2)
    elif v == 7:  # maison à ossature bois contemporaine, toit monopente avec panneaux solaires
        oid = nid()
        walls(3, 3, Z0, 10, 7, 2 * FH, lambda s: facade('bois', s, 2, bay=6, win_h=7, lit=7), oid=oid)
        _monopitch(3, 3, 10, 7, Z0 + 2 * FH, 2.2, 'zinc')
        _solar(4.5, 3.5, 6, 6, Z0 + 2 * FH + 0.4, 2.2 / 10.6)
        shadow(3, 3, 10, 7, 2 * FH + 2.2)
        patch(3, 11, 10, 1.4, 'terrasse')
        tree(2, 13.8, 0.55)
        tree(14, 13.5, 0.6)
    elif v == 8:  # pavillon de lotissement années 90 : crépi saumon, garage accolé, piscine
        house(2.5, 2.5, 8.5, 7, 1, 'saumon', 'meca', 0.7, 'v_blanc', lit=8)
        sbox(11, 2.5, Z0, 3.5, 5.5, 2.5, P['saumon'])
        hip_roof(11, 2.5, 3.5, 5.5, Z0 + 2.5, 0.35, 'meca', over=0.2)
        patch(11, 8.3, 3.5, 7, 'asphalt')
        patch(3, 11, 5.5, 3.5, 'pool')
        hedge(0.8, 15, 9, 0.5)
    elif v == 9:  # maison de bourg en brique et pierre, petit toit d'ardoise
        house(3.5, 3, 7, 7, 2, 'brique', 'ardoise', 1.0, 'v_blanc', ridge='y', lit=9)
        sbox(10.5, 3, Z0, 2.8, 5, FH, P['pierre'])
        hip_roof(10.5, 3, 2.8, 5, Z0 + FH, 0.6, 'ardoise', over=0.2, gable_ridge='x')
        muret(0.8, 0.8, 14.4, 0.35, 'brique')
        tree(13.5, 13, 0.6)
        tree(3, 13.5, 0.55)
    elif v == 10:  # maison cévenole en schiste, lauzes, terrasses
        for k in range(3):
            sbox(0.8, 9.5 + k * 2, Z0, 14.4, 1.9, 0.9 - k * 0.3, P['schiste'])
        house(3, 2.5, 9, 6.5, 2, 'schiste', 'lauze', 0.6, 'v_brun', ridge='x', lit=10)
        _rows(2, 10, 6, 5, 'leaf1')
        tree(12, 12.5, 0.8)
    else:  # maison avec pigeonnier du Sud-Ouest
        house(2.5, 3, 9, 7, 1, 'creme', 'canal', 0.45, 'v_vert', ridge='x', lit=11)
        _tower(11.5, 3.5, 3, Z0, 2 * FH + 1, 'creme', 'canal', 1.6)
        patch(2.5, 11, 8, 3, 'gravel')
        tree(13.5, 13.5, 0.65)
        tree(2, 14, 0.5, 'cypress')


def r2c(v, rnd):
    """Petits collectifs et maisons de ville (niveau 2), lot pavé ou jardin.
    0 rangée de maisons de corons en brique, mitoyennes, petits jardins devant
    1 immeuble strasbourgeois à pans de bois R+3, toit très raide à lucarnes
    2 immeuble niçois R+3, façade rouge-ocre, volets verts, toit de tuiles canal bas
    3 immeuble de canuts lyonnais R+4, crépi jaune pâle, hautes fenêtres serrées
    4 villa Art nouveau en brique et pierre, bow-window, toit d'ardoise à épis
    5 petit HLM des années 50 en brique R+3, toit de tuiles à quatre pans
    6 maisons en bande contemporaines, enduit blanc, bardage bois, toits plats
    7 échoppes bordelaises : deux maisons basses en pierre blonde, toit caché derrière un parapet
    8 résidence étudiante R+4, bardage de couleurs vives par travées, toit plat
    9 immeuble à coursives extérieures R+3, béton clair, garde-corps métal
    10 immeuble de bourg breton en granit R+2, ardoise, lucarnes
    11 cité-jardin : deux maisons jumelles crépies, toit de tuiles, jardins et haies
    """
    lot('pave')
    if v == 0:  # rangée de maisons de corons en brique, petits jardins devant
        lot('garden')
        for k in range(4):
            house(1 + k * 3.5, 2, 3.5, 7, 2, 'brique', 'meca', 0.9, None, ridge='y', lit=k, chim=k % 2 == 0)
            hedge(1.2 + k * 3.5, 12.5, 3.1, 0.4, 0.7)
    elif v == 1:  # immeuble strasbourgeois à pans de bois R+3, toit très raide à lucarnes
        z, _ = immeuble(2, 2, 12, 10, 3, 'creme', None, rdc_h=12, timber=True, shutters='v_vertd', lit=1)
        oid = nid()
        gable_end(2, 2, 12, 10, z, 1.6, facade('creme', 'r', 0, timber=True), 'x', oid)
        hip_roof(2, 2, 12, 10, z, 1.6, 'plate', over=0.4, gable_ridge='x', oid=oid)
        for x in (4.5, 8, 11.5):
            dormer(x, 10.6, z + 0.3, 1.1, 'y', oid)
        shadow(2, 2, 12, 10, z + 6)
    elif v == 2:  # immeuble niçois R+3, façade rouge-ocre, volets verts, tuiles canal
        immeuble(1.5, 1.5, 13, 12, 3, 'rouge_nice', 'canal', 0.3, 'v_vert', rdc_h=12, lit=2, balconies=(1,),
                 trim='creme')
        tree(14.3, 14.3, 0.5)
    elif v == 3:  # immeuble de canuts lyonnais R+4, crépi jaune pâle, hautes fenêtres serrées
        immeuble(1.5, 1.5, 13, 11, 4, 'canut', 'canal', 0.3, None, rdc_h=12, lit=3, bay=5, win_h=8, ridge='x')
    elif v == 4:  # villa Art nouveau en brique et pierre, bow-window, toit d'ardoise à épis
        lot('garden')
        house(3, 3, 9, 8, 3, 'briquerose', 'ardoise', 1.4, None, ridge='y', lit=4)
        walls(6, 11, Z0 + FH, 3, 0.9, 2 * FH, lambda s: facade('pierre', s, 2, bay=5, win_h=7),
              flat_roof(3, 0.9, 'zinc'))
        sbox(7.4, 6.8, Z0 + 3 * FH + 5.6, 0.2, 0.2, 1.4, P['iron'])  # épi de faîtage
        muret(0.8, 0.8, 14.4, 0.35, 'pierre')
        tree(13.5, 13, 0.7)
    elif v == 5:  # petit HLM des années 50 en brique R+3, toit de tuiles à quatre pans
        lot('garden')
        immeuble(1.5, 3.5, 13, 8, 3, 'brique', 'meca', 0.5, None, rdc_h=10, lit=5, bay=6, trim='beton')
        patch(1.5, 12.5, 13, 2.5, 'gravel')
        tree(2, 2, 0.5)
    elif v == 6:  # maisons en bande contemporaines, enduit blanc, bardage bois, toits plats
        lot('garden')
        for k in range(3):
            x = 1 + k * 4.7
            walls(x, 2, Z0, 4.5, 8, 2 * FH, lambda s, k=k: facade('blanc' if k % 2 else 'bois', s, 2, bay=6, win_h=7,
                                                                   lit=k + 6), flat_roof(4.5, 8, 'gravier'))
            walls(x, 2, Z0 + 2 * FH, 2.5, 8, FH, lambda s: facade('bois', s, 1, bay=6), flat_roof(2.5, 8, 'vegetal'))
            shadow(x, 2, 4.5, 8, 3 * FH)
            patch(x + 0.3, 10.8, 3.9, 2, 'terrasse')
    elif v == 7:  # échoppes bordelaises : deux maisons basses en pierre blonde, parapet
        for x in (1, 8.2):
            o = walls(x, 1.5, Z0, 6.8, 11, FH + 0.9, lambda s: facade('creme', s, 1, rdc=0, shutters='v_gris', lit=7,
                                                                     win_h=7))
            hip_roof(x + 0.5, 2, 5.8, 10, Z0 + FH + 0.5, 0.35, 'canal', over=0, gable_ridge='y', oid=o)
            shadow(x, 1.5, 6.8, 11, FH + 2)
        patch(1, 13, 14, 2.2, 'garden')
    elif v == 8:  # résidence étudiante R+4, bardage de couleurs vives par travées, toit plat
        cols = ['orange_vif', 'vert_pomme', 'bleu_ciel', 'blanc']

        def mk(s):
            base = facade('blanc', s, 4, rdc=10, bay=5, lit=8)

            def sh(c, r, n):
                if r >= 10 and (c // 5) % 3 == 1:
                    col = P[cols[(c // 15 + (r - 10) // FLOOR_PX) % 4]]
                    if c % 5 in (2, 3) and 2 <= (r - 10) % FLOOR_PX <= 6:
                        return base(c, r, n)
                    return col if s == 'l' else dark(col, 0.8)
                return base(c, r, n)
            return sh
        walls(1.5, 2, Z0, 13, 10, 4 * FH + 10 / 3.5, mk, flat_roof(13, 10, 'gravier'))
        shadow(1.5, 2, 13, 10, 4 * FH + 3)
        for x in (3, 6, 9):
            sbox(x, 13.5, Z0, 1.8, 0.5, 0.5, P['metal_d'])  # arceaux vélos
    elif v == 9:  # immeuble à coursives extérieures R+3, béton clair, garde-corps métal
        lot('garden')
        z, _ = immeuble(1.5, 2, 13, 8, 4, 'beton', 'flat', rdc_h=0, lit=9, bay=6)
        for f in range(1, 4):
            _slab(1.5, 10, 13, 1.6, Z0 + f * FH - 0.35)
            sbox(1.5, 11.5, Z0 + f * FH, 13, 0.1, 0.9, P['metal'])
        for x in (1.6, 8, 14.3):
            sbox(x, 11.3, Z0, 0.25, 0.25, 4 * FH, P['beton2'])
        tree(3, 14, 0.5)
    elif v == 10:  # immeuble de bourg breton en granit R+2, ardoise, lucarnes
        z, _ = immeuble(1.5, 2, 13, 9, 2, 'granit', None, rdc_h=12, shutters='v_bleu', lit=10)
        oid = nid()
        gable_end(1.5, 2, 13, 9, z, 1.1, facade('granit', 'r', 0), 'x', oid)
        hip_roof(1.5, 2, 13, 9, z, 1.1, 'ardoise', over=0.3, gable_ridge='x', oid=oid)
        for x in (4, 8, 12):
            dormer(x, 10.3, z + 0.2, 1.1, 'y', oid)
        chimney_stack(2.2, 5.8, z, 6.2, c='granit', pots=2)
        shadow(1.5, 2, 13, 9, z + 5)
    else:  # cité-jardin : deux maisons jumelles crépies, toit de tuiles, jardins et haies
        lot('garden')
        house(2, 2, 12, 6.5, 2, 'creme', 'tuile', 0.8, 'v_vert', lit=11)
        hedge(0.8, 0.8, 14.4, 0.5)
        hedge(7.75, 9, 0.5, 6.2)
        _rows(2, 10.5, 4.5, 4.5, 'leaf3')
        tree(11.5, 12, 0.7)


def r3c(v, rnd):
    """Grands immeubles (niveau 3), lot pavé ou jardin.
    0 tour cylindrique de logements des années 70, balcons arrondis
    1 immeuble pyramide à gradins façon station balnéaire (balcons blancs en escalier)
    2 haussmannien d'angle à dôme d'ardoise
    3 immeuble Perret en béton classique (Le Havre), R+7, trame régulière, toit plat
    4 tour de logements récente en bois, R+10, balcons
    5 barre de grand ensemble en L, R+9, loggias
    6 immeuble coloré récent façon Confluence, volumes décalés, R+8
    7 tour en croix / étoile (plan en plusieurs ailes), R+12
    8 HBM parisien des années 30 en brique rouge R+7, bow-windows, cour
    9 tour aux jardins suspendus : balcons plantés d'arbres, R+12
    10 résidence seniors R+5, enduit crème, toit de tuiles, jardin
    11 immeuble de grande hauteur années 60 en mur-rideau, R+15
    """
    lot('pave')
    if v == 0:  # tour cylindrique de logements des années 70, balcons arrondis
        lot('garden')
        n = 14
        cylinder(8, 8, Z0, n * FH, 5.2, 'beton', rings=FLOOR_PX)
        for f in range(1, n):
            cylinder(8, 8, Z0 + f * FH - 0.3, 0.3, 5.7, 'blanc')
        cylinder(8, 8, Z0 + n * FH, 1.5, 2.5, 'beton2' if 'beton2' in P else 'beton')
        patch(1, 13.6, 5, 1.6, 'parking')
    elif v == 1:  # immeuble pyramide à gradins façon station balnéaire
        lot('garden')
        h = 0.0
        for k in range(7):
            m = 0.8 + k * 0.9
            w = 14.4 - k * 1.8
            walls(m, m, Z0 + h, w, w, FH, lambda s, k=k: facade('blanc', s, 1, bay=5, balconies=(0,), lit=k),
                  flat_roof(w, w, 'blanc'))
            h += FH
        shadow(0.8, 0.8, 14.4, 14.4, h)
    elif v == 2:  # haussmannien d'angle à dôme d'ardoise
        haussmann(0.6, 0.6, 14.8, 14.8, 6, rdc_h=14, lit=5)
        z = Z0 + 6 * FH + 14 / 3.5 + 4.5  # tambour qui dépasse du comble mansardé
        cylinder(12.6, 12.6, z - 4.5, 4.5, 2.2, 'pierre', rings=3)
        heightfield(10.4, 10.4, 14.8, 14.8,
                    lambda X, Y: z + 3.2 * np.sqrt(np.clip(1 - ((X - 12.6) ** 2 + (Y - 12.6) ** 2) / 4.84, 0, 1)),
                    roof_colors('ardoise'), nid())
        sbox(12.5, 12.5, z + 3.1, 0.2, 0.2, 1.2, P['iron'])
    elif v == 3:  # immeuble Perret en béton classique, R+7, trame régulière
        oid = nid()
        walls(0.8, 0.8, Z0, 14.4, 14.4, 8 * FH, lambda s: facade('beton', s, 8, bay=5, win_h=8, trim='beton2', lit=3,
                                                                  balconies=(1,)), flat_roof(14.4, 14.4, 'gravier'),
              oid)
        sbox(0.6, 0.6, Z0 + 8 * FH, 14.8, 14.8, 0.5, P['beton2'], oid=oid)
        shadow(0.8, 0.8, 14.4, 14.4, 8 * FH)
    elif v == 4:  # tour de logements récente en bois, R+10, balcons
        lot('garden')
        walls(3, 3, Z0, 10, 10, 11 * FH, lambda s: facade('bois', s, 11, bay=5, win_h=7, balconies=(1, 3, 5, 7, 9),
                                                          lit=4), flat_roof(10, 10, 'vegetal'))
        shadow(3, 3, 10, 10, 11 * FH)
        tree(1.8, 14, 0.6)
        tree(14.2, 1.8, 0.6)
    elif v == 5:  # barre de grand ensemble en L, R+9, loggias
        lot('garden')
        immeuble(0.8, 0.8, 5, 14.4, 10, 'beton', 'flat', rdc_h=0, loggia='jaune', bay=7, lit=5)
        immeuble(5.8, 0.8, 9.4, 5, 10, 'beton', 'flat', rdc_h=0, loggia='jaune', bay=7, lit=6)
        patch(7, 7.5, 7.5, 7.5, 'parking')
    elif v == 6:  # immeuble coloré récent façon Confluence, volumes décalés, R+8
        blocks = ((1, 1, 8, 8, 'orange_vif', 0, 5), (7, 4, 8, 8, 'blanc', 0, 8), (2, 9, 6, 6, 'vert_pomme', 0, 4),
                  (8, 2, 5, 5, 'bleu_ciel', 8 * FH, 1))
        for (x, y, w, d, c, z, n) in blocks:
            walls(x, y, Z0 + z, w, d, n * FH, lambda s, c=c, n=n: facade(c, s, n, bay=5, win_h=7, lit=n),
                  flat_roof(w, d, 'gravier'))
            shadow(x, y, w, d, z + n * FH)
    elif v == 7:  # tour en croix (plan à quatre ailes), R+12
        lot('garden')
        n = 13
        walls(5.5, 1, Z0, 5, 14, n * FH, lambda s: facade('beton', s, n, bay=6, loggia='bleu_ciel', lit=7),
              flat_roof(5, 14, 'gravier'))
        walls(1, 5.5, Z0, 14, 5, n * FH, lambda s: facade('beton', s, n, bay=6, loggia='bleu_ciel', lit=8),
              flat_roof(14, 5, 'gravier'))
        sbox(6.5, 6.5, Z0 + n * FH, 3, 3, 2, P['beton2'])
        shadow(1, 1, 14, 14, n * FH)
    elif v == 8:  # HBM parisien des années 30 en brique rouge R+7, bow-windows, cour
        oid = nid()
        mk = lambda s: facade('brique', s, 8, rdc=10, bay=6, win_h=7, trim='creme', lit=8, balconies=(6,))
        walls(0.8, 0.8, Z0, 14.4, 5, 8 * FH + 10 / 3.5, mk, flat_roof(14.4, 5, 'gravier'), oid)
        walls(0.8, 0.8, Z0, 5, 14.4, 8 * FH + 10 / 3.5, mk, flat_roof(5, 14.4, 'gravier'))
        walls(10.2, 0.8, Z0, 5, 14.4, 8 * FH + 10 / 3.5, mk, flat_roof(5, 14.4, 'gravier'))
        for x in (11.2, 13.2):
            walls(x, 15.2, Z0 + 2 * FH, 1.4, 0.6, 5 * FH, lambda s: facade('creme', s, 5, bay=4, win_h=7),
                  flat_roof(1.4, 0.6, 'zinc'))
        patch(5.8, 5.8, 4.4, 9.4, 'garden')
        shadow(0.8, 0.8, 14.4, 14.4, 8 * FH + 3)
    elif v == 9:  # tour aux jardins suspendus : balcons plantés d'arbres, R+12
        n = 13
        walls(3, 3, Z0, 10, 10, n * FH, lambda s: facade('blanc', s, n, bay=6, win_h=7, lit=9),
              flat_roof(10, 10, 'vegetal'))
        shadow(3, 3, 10, 10, n * FH)
        for f in range(1, n, 2):
            z = Z0 + f * FH
            for (x, y) in ((13.4, 5 + (f % 4)), (5 + (f % 3) * 2, 13.4)):
                tree(x, y, 0.35, z=z)
    elif v == 10:  # résidence seniors R+5, enduit crème, toit de tuiles, jardin
        lot('garden')
        immeuble(1, 1.5, 14, 8, 5, 'creme', 'tuile', 0.5, 'v_bleu', rdc_h=12, lit=10, balconies=(1, 2, 3), ridge='x')
        patch(1.5, 11, 6, 4, 'gravel')
        tree(10, 12.5, 0.6)
        tree(13.5, 13.8, 0.55)
        for x in (2, 4.5):
            sbox(x, 12.5, Z0, 1.4, 0.4, 0.45, P['bois'])  # bancs
    else:  # immeuble de grande hauteur années 60 en mur-rideau, R+15
        lot('garden')
        n = 16
        walls(2.5, 4, Z0, 11, 8, n * FH, lambda s: facade('bardage_g', s, n, pattern='glass'),
              flat_roof(11, 8, 'gravier'))
        sbox(5, 6, Z0 + n * FH, 5, 4, 2.2, P['beton'])
        shadow(2.5, 4, 11, 8, n * FH)
        patch(1, 13.2, 14, 2, 'parking')
