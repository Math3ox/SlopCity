"""Hôtel de ville agrandi (niveaux 2 à 5 de l'hôtel de ville, voir sim-rs/src/cityhall.rs).

Le niveau 1 reste le dessin de monuments.py. Chaque niveau garde tout ce qu'ajoutent les précédents :
- 2 « Aile des finances » : ailes en retour surélevées d'un étage, perron élargi, deux réverbères ;
- 3 « Coupole du conseil » : coupole de cuivre sur le pavillon central à la place du campanile ;
- 4 « Pavillon du trésor » : deux pavillons d'angle à toit pointu, fontaine et rangée de drapeaux ;
- 5 « Beffroi » : beffroi de pierre à l'arrière, lanterne dorée, statues sur la place.

Une ligne par niveau, toutes de la même taille ; coin nord de l'emprise en (OX, OY) (valeurs imprimées
à la fin, recopiées dans HALL_CELL de src/render/BuildingRenderer.ts).

Usage : python3 tools/art/mairie_niveaux.py src/assets/mairie-niveaux.png  (numpy et Pillow requis)
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import monuments as M  # noqa: E402
from batiments import (FH, P, Z0, C, facade, hip_roof, mansard, nid, sbox, shadow, tree,  # noqa: E402
                       walls)
import grands_projets as G  # noqa: E402
import services as SV  # noqa: E402

TOP = 300


def town_hall(level):
    def sol(u, v, px, py):
        if v > 26:
            return M.pave_place(u, v, px, py)
        if u < 5 or u > 43:
            return M.grass(px, py)
        return SV.pave(u, v, px, py)
    G.ground(3, 3, sol)
    hh = 3 * FH + 1.5
    mk = lambda s: facade('pierre', s, 3, rdc=12, lit=3, bay=7, win_h=7)
    mk4 = lambda s: facade('pierre', s, 4, rdc=12, lit=4, bay=7, win_h=7)

    # Beffroi à l'arrière (niveau 5), dessiné d'abord : le corps principal passe devant.
    if level >= 5:
        hb = hh + 20
        ob = walls(21, 1, Z0, 6, 6, hb, lambda s: facade('pierre', s, 7, rdc=10, lit=2, bay=6, win_h=8))
        sbox(20.6, 0.6, Z0 + hb, 6.8, 6.8, 0.8, M.P['pierre2'], oid=ob)
        sbox(21.6, 1.6, Z0 + hb + 0.8, 4.8, 4.8, 4.0, M.P['pierre'], top=M.P['zinc'])
        sbox(23.3, 6.45, Z0 + hb + 2.0, 1.4, 0.05, 1.4, M.P['sill'])  # cadran
        sbox(23.8, 6.5, Z0 + hb + 2.5, 0.4, 0.05, 0.4, M.P['iron'])
        hip_roof(21.6, 1.6, 4.8, 4.8, Z0 + hb + 4.8, 1.9, 'ardoise', over=0.3)
        M.dome(24, 4, Z0 + hb + 9.0, 1.3, 2.4, 'dore')
        sbox(23.9, 3.9, Z0 + hb + 11.4, 0.2, 0.2, 2.2, M.P['iron'])
        shadow(21, 1, 6, 6, hb + 14)

    # Corps principal.
    o = walls(6, 8, Z0, 36, 14, hh, mk)
    mansard(6, 8, 36, 14, Z0 + hh, oid=o)
    shadow(6, 8, 36, 14, hh + 4)

    # Ailes en retour : un étage de plus dès le niveau 2.
    wing_h = hh + FH if level >= 2 else hh
    for x0 in (6, 34):
        ow = walls(x0, 22, Z0, 8, 6, wing_h, mk4 if level >= 2 else mk)
        mansard(x0, 22, 8, 6, Z0 + wing_h, oid=ow, dormers=level >= 2)
        if level >= 2:
            shadow(x0, 22, 8, 6, wing_h + 3)

    # Pavillons d'angle à toit pointu (niveau 4), au bout des ailes.
    if level >= 4:
        for x0 in (4, 38):
            hp = wing_h + FH
            op = walls(x0, 24, Z0, 6, 5, hp, lambda s: facade('pierre', s, 5, rdc=12, lit=2, bay=6, win_h=7))
            hip_roof(x0, 24, 6, 5, Z0 + hp, 2.2, 'ardoise', over=0.3, oid=op)
            sbox(x0 + 2.9, 26.4, Z0 + hp + 4.2, 0.2, 0.2, 1.6, M.P['iron'])
            shadow(x0, 24, 6, 5, hp + 6)

    # Pavillon central en avant-corps.
    oc = walls(19, 20, Z0, 10, 8, hh + 2.5,
               lambda s: facade('pierre', s, 3, rdc=14, lit=0, bay=5, win_h=8))
    if level >= 3:
        # Coupole du conseil : tambour, dôme de cuivre, lanterne.
        sbox(19, 20, Z0 + hh + 2.5, 10, 8, 0.8, M.P['pierre2'], oid=oc)
        M.C.cv.cylinder(24, 24, Z0 + hh + 3.3, Z0 + hh + 6.0, 3.6,
                        lambda t, row: M.P['zinc'] if t == -1 else
                        (M.P['win_lit'] if (int(t * 24)) % 4 == 1 and row == 1 else
                         (M.P['pierre'] if t < 0.5 else M.P['pierre2'])), nid())
        M.dome(24, 24, Z0 + hh + 6.0, 3.8, 4.6, 'cuivre')
        sbox(23.4, 23.4, Z0 + hh + 10.4, 1.2, 1.2, 1.4, M.P['pierre'], top=M.P['dore'])
        sbox(23.9, 23.9, Z0 + hh + 11.8, 0.2, 0.2, 1.8, M.P['iron'])
        shadow(19, 20, 10, 8, hh + 13)
    else:
        hip_roof(19, 20, 10, 8, Z0 + hh + 2.5, 0.7, 'ardoise', over=0.2, oid=oc)
        sbox(21.5, 22.5, Z0 + hh + 4.5, 5, 4, 4.5, M.P['pierre'], top=M.P['zinc'])
        sbox(23.3, 26.55, Z0 + hh + 6.2, 1.4, 0.05, 1.4, M.P['sill'])  # cadran
        sbox(23.8, 26.6, Z0 + hh + 6.7, 0.4, 0.05, 0.4, M.P['iron'])
        hip_roof(21.5, 22.5, 5, 4, Z0 + hh + 9.0, 1.6, 'ardoise', over=0.3)
        sbox(23.9, 24.4, Z0 + hh + 12, 0.2, 0.2, 1.8, M.P['iron'])
        shadow(19, 20, 10, 8, hh + 14)

    # Perron (élargi au niveau 2), drapeaux, réverbères, arbres taillés, bancs.
    if level >= 2:
        sbox(17, 28, Z0, 14, 2.2, 0.6, M.P['pierre2'])
    else:
        sbox(20, 28, Z0, 8, 1.6, 0.5, M.P['pierre2'])
    flags = (22, 26) if level < 4 else (14, 18, 22, 26, 30, 34)
    for x in flags:
        M.flag(x, 30.5, Z0)
    if level >= 4:
        # Fontaine au milieu de la place.
        M.C.cv.cylinder(24, 39, Z0, Z0 + 0.6, 3.2,
                        lambda t, row: M.P['eau'] if t == -1 else
                        (M.P['pierre'] if t < 0.5 else M.P['pierre2']), nid())
        M.cylinder(24, 39, Z0 + 0.6, 1.8, 0.5, 'pierre', top=M.P['eau_l'])
    for x in (8, 40):
        for y in (34, 44) if level >= 4 else (32, 42):
            tree(x, y, 0.55)
    lamps = (16, 32) if level < 2 else (12, 16, 32, 36)
    for x in lamps:
        M.lamp(x, 35)
    if level >= 5:
        M.statue(17, 40, Z0)
        M.statue(31, 40, Z0)
    M.bench(19 if level >= 4 else 20, 44 if level >= 4 else 42)
    M.bench(28 if level >= 4 else 27, 44 if level >= 4 else 42)


if __name__ == '__main__':
    OUT = sys.argv[1]
    rows = []
    for level in (2, 3, 4, 5):
        rows.append((level, G.render(3, 3, TOP, lambda lv=level: town_hall(lv), 200 + level)))
    from PIL import Image as Img
    width = max(c[1][0] for _, c in rows)
    height = sum(c[1][1] for _, c in rows)
    atlas = Img.new('RGBA', (width, height), (0, 0, 0, 0))
    y = 0
    for level, (img, (cw, ch, ox, oy)) in rows:
        atlas.paste(img, (0, y))
        print(f"niveau {level}: y={y} cw={cw} ch={ch} ox={ox} oy={oy}")
        y += ch
    atlas.save(OUT)
    print(atlas.size)
