"""Planche du fret fluvial de SlopCity, au pixel près (primitives de batiments.py et grands_projets.py) :

- ligne 1 : port fluvial (3 × 3 cases), quai tourné vers l'eau au nord, à l'est, au sud, à l'ouest ;
  coin nord de l'emprise en (OX, OY), comme les monuments ;
- ligne 4 (en bas) : gare de fret (4 × 3), voies le long de x ;
- lignes 2 et 3 : péniches vues dans les quatre caps (+x, +y, -x, -y) : péniche Freycinet de 38 m
  chargée de sable, puis automoteur de 55 m chargé de conteneurs. Chaque case est recadrée ; le
  centre du bateau, au ras de l'eau, est en (ax, ay).

Les valeurs imprimées à la fin sont recopiées dans src/render/BargeRenderer.ts et
src/render/BuildingRenderer.ts (PORT_CELL).

Usage : python3 tools/art/fret.py src/assets/fret.png  (numpy et Pillow requis)
"""
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import batiments as B  # noqa: E402
from batiments import P, S, Z0, C, box, cylinder, dark, nid, sbox, shadow, solid, truck, tree, walls  # noqa: E402
import grands_projets as G  # noqa: E402
from isopix import Canvas, hexc  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
import services as SV  # noqa: E402

TILE = G.TILE
P.update({k: hexc(v) for k, v in dict(
    coque_n='2b2e33', coque_n2='3a3e44', liseret='b8322a', pont='6d6a62', sable='c9a86a', sable2='b8965a',
    timon='f0ece0', bache='35506e', vert_p='3d6b4a', silo='c8c4b8', silo_d='a8a498',
    ballast='8a8378', ballast2='77716a', rail_fer='c4c6cb', traverse='5a4a3a', loco='b8322a', loco_t='8e2a24',
    tremie='7a6a58', tremie_t='5e5246',
).items()})


def mound(x, y, r, h, c, z=Z0):
    """Tas de vrac en gradins (sable, gravier)."""
    oid = nid()
    n = 4
    for k in range(n):
        rr = r * (1 - k / n)
        sbox(x - rr, y - rr, z + k * h / n, 2 * rr, 2 * rr, h / n, dark(P[c], 0.96 + 0.04 * k), top=P[c], oid=oid)


# ---------------------------------------------------------------- port fluvial (3 × 3)
def river_port(side):
    W = H = 3 * TILE

    def to_quay(u, v):
        return {'n': v, 's': H - v, 'o': u, 'e': W - u}[side]

    def sol(u, v, px, py):
        q = to_quay(u, v)
        if q < 2.5:
            return P['quai2'] if (px + py) % 9 == 0 else P['quai']
        if q < 3.0:
            return P['balise']
        return SV.asphalt(u, v, px, py) if int(q) % 12 != 0 else P['paint']
    G.ground(3, 3, sol)

    def at(q, s):
        return {'n': (s, q), 's': (s, H - q), 'o': (q, s), 'e': (W - q, s)}[side]
    along_x = side in ('n', 's')

    # Bittes d'amarrage.
    for s_ in (5, 17, 31, 43):
        x, y = at(0.9, s_)
        sbox(x - 0.3, y - 0.3, Z0, 0.6, 0.6, 0.6, P['iron'])
    # Grue de quai sur rails : pied, cabine, flèche au-dessus de l'eau.
    cx, cy = at(5.5, 30)
    oid = nid()
    sbox(cx - 2.2, cy - 2.2, Z0, 4.4, 4.4, 1.0, P['grue_d'], oid=oid)
    for k in range(7):
        sbox(cx - 0.8, cy - 0.8, Z0 + 1.0 + k * 1.5, 1.6, 1.6, 1.3, P['grue'] if k % 2 == 0 else P['grue_d'], oid=oid)
    zt = Z0 + 11.5
    sbox(cx - 1.5, cy - 1.5, zt, 3.0, 3.0, 2.2, P['blanc'], top=P['grue'], oid=oid)
    jx, jy = at(-9, 30)
    bx0, by0 = min(cx, jx), min(cy, jy)
    if along_x:
        sbox(cx - 0.4, by0, zt + 2.2, 0.8, abs(cy - jy) + 4, 0.7, P['grue'], oid=oid)
    else:
        sbox(bx0, cy - 0.4, zt + 2.2, abs(cx - jx) + 4, 0.8, 0.7, P['grue'], oid=oid)
    shadow(cx - 2, cy - 2, 4, 4, 14)
    # Silos à grain (au fond, côté s faible).
    for k, s_ in enumerate((8, 15)):
        x, y = at(32, s_)
        cylinder(x, y, Z0, 16, 3.2, 'silo', rings=7, top=P['silo_d'])
    x, y = at(32, 11.5)
    sbox(x - 1.5, y - 1.5, Z0 + 16, 3, 3, 3, P['silo_d'], top=P['roof'])
    # Hangar de stockage.
    if along_x:
        B.hall(22, 26 if side == 'n' else 6, 22, 15, 7, 'bardage_v', roof='gable')
    else:
        x0 = 26 if side == 'o' else 6
        B.hall(x0, 22, 15, 22, 7, 'bardage_v', roof='gable')
    # Tas de sable et de gravier, conteneurs sur le quai.
    x, y = at(12, 8)
    mound(x, y, 3.6, 2.6, 'gravel')
    x, y = at(12, 16)
    mound(x, y, 3.0, 2.0, 'sable')
    cols = ['cont_r', 'cont_b', 'cont_v', 'cont_j']
    rnd = random.Random(3)
    for k, s_ in enumerate((38, 44)):
        for layer in range(1 + (k == 0)):
            x, y = at(10, s_)
            c = P[rnd.choice(cols)]
            if along_x:
                box(x - 1.2, y - 3, Z0 + layer * 2.6, 2.4, 6, 2.5, solid(c),
                    lambda cc, rr, nn, c=c: dark(c, 0.72) if cc % 2 else dark(c, 0.8), solid(dark(c, 1.08)))
            else:
                box(x - 3, y - 1.2, Z0 + layer * 2.6, 6, 2.4, 2.5, lambda cc, rr, nn, c=c: dark(c, 0.9) if cc % 2 else c,
                    solid(dark(c, 0.78)), solid(dark(c, 1.08)))
    x, y = at(19, 40)
    truck(x, y, not along_x, 'cab_r')
    x, y = at(42, 4)
    tree(x, y, 0.5)
    x, y = at(42, 44)
    tree(x, y, 0.5)



# ---------------------------------------------------------------- gare de fret (4 × 3)
def rail_yard():
    W, H = 4 * TILE, 3 * TILE
    tracks = (9.0, 16.0)

    def sol(u, v, px, py):
        for ty in tracks:
            if abs(v - ty) < 1.6:
                if abs(v - ty) > 0.55 and abs(v - ty) < 0.85:
                    return P['rail_fer']
                if int(u * 1.6) % 2 == 0 and abs(v - ty) < 1.25:
                    return P['traverse']
                return P['ballast2'] if (px + py) % 5 == 0 else P['ballast']
        if v < 4 or v > 21:
            return SV.asphalt(u, v, px, py) if int(u) % 16 != 0 or v < 22 else P['paint']
        return P['ballast'] if (px * 3 + py) % 7 else P['ballast2']
    G.ground(4, 3, sol)
    # Butoirs en bout de voie.
    for ty in tracks:
        sbox(W - 3.2, ty - 1.0, Z0, 0.8, 2.0, 1.1, P['d_rouge'])
    # Train de conteneurs sur la voie 1 : locomotive puis wagons plats.
    ty = tracks[0]
    oid = nid()
    sbox(4, ty - 1.4, Z0 + 0.5, 11, 2.8, 2.8, P['loco'], top=P['loco_t'], oid=oid)
    sbox(4.5, ty - 1.2, Z0 + 3.3, 2.0, 2.4, 0.6, P['metal_d'], oid=oid)
    box(13.6, ty - 1.4, Z0 + 1.6, 1.4, 2.8, 1.2, solid(P['verre']), solid(P['verre']), None, oid)
    cols = ['cont_r', 'cont_b', 'cont_v', 'cont_j', 'cont_g']
    rnd = random.Random(5)
    x = 16
    for k in range(3):
        sbox(x, ty - 1.3, Z0 + 0.5, 12.5, 2.6, 0.6, P['metal_d'])
        for j in range(2):
            c = P[rnd.choice(cols)]
            box(x + 0.2 + j * 6.2, ty - 1.2, Z0 + 1.1, 6.0, 2.4, 2.5, lambda cc, rr, nn, c=c: dark(c, 0.9) if cc % 2 else c,
                solid(dark(c, 0.78)), solid(dark(c, 1.08)))
        x += 13.2
    # Wagons trémies (céréales, granulats) sur la voie 2.
    ty = tracks[1]
    x = 8
    for k in range(4):
        sbox(x, ty - 1.4, Z0 + 0.5, 10, 2.8, 3.0, P['tremie'], top=P['tremie_t'])
        x += 10.8
    # Portique au-dessus des deux voies.
    oid = nid()
    gx = 34.0
    for yy in (3.0, 21.0):
        for dx in (-3.5, 3.5):
            sbox(gx + dx - 0.4, yy - 0.4, Z0, 0.8, 0.8, 10, P['grue'], oid=oid)
    sbox(gx - 4, 2.4, Z0 + 10, 8, 19.2, 1.2, P['grue_d'], top=P['grue'], oid=oid)
    sbox(gx - 1.4, 11, Z0 + 11.2, 2.8, 3, 1.8, P['blanc'], oid=oid)
    shadow(gx - 4, 2.4, 8, 19, 12)
    # Conteneurs en attente et entrepôt au fond (côté +y, vers l'avant de l'image).
    for k, xx in enumerate((4, 11, 18)):
        for layer in range(1 + (k % 2)):
            c = P[rnd.choice(cols)]
            box(xx, 24, Z0 + layer * 2.6, 6, 2.4, 2.5, lambda cc, rr, nn, c=c: dark(c, 0.9) if cc % 2 else c,
                solid(dark(c, 0.78)), solid(dark(c, 1.08)))
    B.hall(30, 28, 26, 14, 7, 'bardage_b', roof='gable', doors=3)
    walls(4, 31, Z0, 9, 8, 2 * B.FH, lambda s: B.facade('blanc', s, 2, bay=6), B.flat_roof(9, 8))
    shadow(4, 31, 9, 8, 2 * B.FH)
    truck(20, 36, True, 'cab_b')
    truck(20, 41, True, 'cab_r')


# ---------------------------------------------------------------- péniches
def hull_box(heading, cx, cy, s0, s1, t0, t1, z, h, c, top=None, oid=None, front=None):
    """Boîte décrite dans le repère du bateau (s vers l'avant, t vers bâbord)."""
    pts = []
    for s_ in (s0, s1):
        for t_ in (t0, t1):
            pts.append({0: (cx + s_, cy + t_), 1: (cx - t_, cy + s_), 2: (cx - s_, cy - t_), 3: (cx + t_, cy - s_)}[heading])
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    x0, y0 = min(xs), min(ys)
    if front:
        return box(x0, y0, z, max(xs) - x0, max(ys) - y0, h, front, solid(dark(c, 0.8)), solid(top or dark(c, 1.08)), oid)
    return sbox(x0, y0, z, max(xs) - x0, max(ys) - y0, h, c, top=top, oid=oid)


def barge(heading, kind):
    cx = cy = 32.0
    L, Bw = (38.0, 5.0) if kind == 'freycinet' else (55.0, 6.6)
    hb = Bw / 2
    zw = Z0  # ligne de flottaison
    oid = nid()
    fb = 1.1  # franc-bord
    # Coque : corps droit, puis avant en deux retraits.
    hull_box(heading, cx, cy, -L / 2, L / 2 - 3, -hb, hb, zw, fb, P['coque_n'], top=P['pont'], oid=oid)
    hull_box(heading, cx, cy, L / 2 - 3, L / 2 - 1.2, -hb + 0.6, hb - 0.6, zw, fb + 0.2, P['coque_n'], top=P['pont'], oid=oid)
    hull_box(heading, cx, cy, L / 2 - 1.2, L / 2, -hb + 1.4, hb - 1.4, zw, fb + 0.3, P['coque_n'], top=P['pont'], oid=oid)
    # Liseret rouge.
    hull_box(heading, cx, cy, -L / 2, L / 2 - 3, -hb, hb, zw + fb - 0.25, 0.25, P['liseret'], top=P['pont'], oid=oid)
    # Cale et cargaison.
    hold0, hold1 = -L / 2 + 7.5, L / 2 - 4
    if kind == 'freycinet':
        hull_box(heading, cx, cy, hold0, hold1, -hb + 0.5, hb - 0.5, zw + fb, 0.5, P['coque_n2'], top=P['coque_n2'])
        for k, (dt, dz) in enumerate(((1.6, 0.45), (1.0, 0.4), (0.4, 0.35))):
            hull_box(heading, cx, cy, hold0 + 0.6 + k * 0.6, hold1 - 0.6 - k * 0.6, -dt - 0.6, dt + 0.6,
                     zw + fb + 0.5 + k * 0.42, dz, P['sable2'], top=P['sable'])
    else:
        cols = ['cont_r', 'cont_b', 'cont_v', 'cont_j', 'cont_g']
        rnd = random.Random(11)
        s_ = hold0 + 0.2
        while s_ + 6 <= hold1:
            for t_ in (-2.6, 0.2):
                for layer in range(rnd.choice((1, 2, 2))):
                    c = P[rnd.choice(cols)]
                    hull_box(heading, cx, cy, s_, s_ + 5.9, t_, t_ + 2.4, zw + fb + layer * 2.5, 2.4, c)
            s_ += 6.1
    # Logement et timonerie à l'arrière, voiture sur le pont.
    hull_box(heading, cx, cy, -L / 2 + 0.6, -L / 2 + 5.2, -hb + 0.6, hb - 0.6, zw + fb, 2.0, P['timon'], top=P['roof'])
    wh = nid()
    hull_box(heading, cx, cy, -L / 2 + 3.2, -L / 2 + 5.4, -hb + 1.0, hb - 1.0, zw + fb + 2.0, 1.6, P['verre'],
             top=P['bache'], oid=wh)
    hull_box(heading, cx, cy, -L / 2 + 3.0, -L / 2 + 5.6, -hb + 0.8, hb - 0.8, zw + fb + 3.6, 0.25, P['bache'],
             top=P['bache'], oid=wh)
    if kind == 'freycinet':
        hull_box(heading, cx, cy, -L / 2 + 5.4, -L / 2 + 7.2, -0.9, 0.9, zw + fb, 0.8, P['d_rouge'], top=P['d_rouge'])
    # Mât de pavillon à la poupe.
    hull_box(heading, cx, cy, -L / 2 + 0.2, -L / 2 + 0.4, -0.1, 0.1, zw + fb, 2.8, P['metal'])


def render_barge(heading, kind):
    w = h = 4
    top = 60
    cw = (w + h) * G.HALF + 2 * G.M
    ch = top + (w + h) * G.HALF // 2 + G.M
    ox, oy = G.M + h * G.HALF, top
    cv = Canvas(cw, ch, ox=ox, oy=oy, scale=S, bg=(0, 0, 0))
    C.cv = cv
    C.rnd = random.Random(heading)
    C.shadows = []
    barge(heading, kind)
    painted = cv.depth > -1e8
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c))
    rgba = np.zeros((cv.h, cv.w, 4), np.uint8)
    rgba[..., :3] = cv.rgb
    rgba[..., 3] = np.where(painted, 255, 0)
    ax, ay = cv.proj(32.0, 32.0, Z0)
    ys, xs = np.nonzero(rgba[..., 3])
    x0, x1, y0, y1 = xs.min() - 1, xs.max() + 2, ys.min() - 1, ys.max() + 2
    img = Image.fromarray(rgba[y0:y1, x0:x1], 'RGBA')
    return img, (int(round(ax)) - x0, int(round(ay)) - y0)


if __name__ == '__main__':
    OUT = sys.argv[1]
    ports = [G.render(3, 3, 130, lambda s=s: river_port(s), 50 + k) for k, s in enumerate('neso')]
    boats = {kind: [render_barge(hd, kind) for hd in range(4)] for kind in ('freycinet', 'conteneurs')}
    pw = sum(c[0].width for c in ports)
    ph = ports[0][0].height
    rows_h = [max(b[0].height for b in boats[k]) for k in boats]
    width = max(pw, max(sum(b[0].width for b in boats[k]) for k in boats))
    atlas = Image.new('RGBA', (width, ph + sum(rows_h)), (0, 0, 0, 0))
    x = 0
    for img, _ in ports:
        atlas.paste(img, (x, 0))
        x += img.width
    cw, ch, ox, oy = ports[0][1]
    print(f"port: y=0 cw={cw} ch={ch} ox={ox} oy={oy}")
    y = ph
    for (kind, cells), rh in zip(boats.items(), rows_h):
        x = 0
        out = []
        for img, (ax, ay) in cells:
            atlas.paste(img, (x, y))
            out.append(f"{{ x: {x}, y: {y}, w: {img.width}, h: {img.height}, ax: {ax}, ay: {ay} }}")
            x += img.width
        print(f"{kind}: [{', '.join(out)}]")
        y += rh
    yard_img, (cw, ch, ox, oy) = G.render(4, 3, 110, rail_yard, 77)
    y_yard = atlas.height
    grown = Image.new('RGBA', (max(atlas.width, yard_img.width), y_yard + yard_img.height), (0, 0, 0, 0))
    grown.paste(atlas, (0, 0))
    grown.paste(yard_img, (0, y_yard))
    print(f"gare: y={y_yard} cw={cw} ch={ch} ox={ox} oy={oy}")
    grown.save(OUT)
    print(grown.size)
