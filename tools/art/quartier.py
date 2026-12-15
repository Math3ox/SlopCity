"""Quartier dense de SlopCity, dessiné pixel par pixel avec isopix."""
import random
import sys

from isopix import Canvas, hexc

rnd = random.Random(5)
OUT = sys.argv[1]

# ---------------------------------------------------------------- palette choisie à la main
P = {k: hexc(v) for k, v in dict(
    grass0="3f5a23", grass1="4a6a29", grass2="56782f", grass3="35501e",
    road="3a3b3e", road2="434448", line="d8d2b8", yellow="c9a227",
    walk="9c968a", walk2="8a8478", curb="b3ad9f",
    brick_l="9b4a32", brick_l2="8c3f2b", brick_r="74331f", brick_r2="6a2d1b",
    brick2_l="a65f3d", brick2_l2="975534", brick2_r="7d4428", brick2_r2="723c23",
    stuc_l="d9c49a", stuc_r="b39f78", stuc2_l="c9b39f", stuc2_r="a38f7c",
    off_l="a7a9a6", off_r="868884",
    win="2f4058", win_hi="7d97b3", win_lit="e5c46a", frame="e2ddcf", frame_r="b9b4a6",
    roof="7d7b76", roof2="716f6a", roof_hi="a8a59d", parapet_r="8f8c85",
    tile_l="a2452b", tile_l2="8e3a23", tile_r="7a3220", tile_r2="6c2b1b",
    tank="9c7550", tank_d="7a5a3d", tank_l="b58c63", metal="9ea2a3", metal_d="777b7d",
    awn_g="2f6b45", awn_g2="245536", awn_r="8e2a24", awn_r2="74211c", awn_s="c7c1ad", awn_s2="a8a290",
    shop_band="3b3530", dump="2e5a35",
    leaf0="2a4a1c", leaf1="36602a", leaf2="4a7a33", leaf3="5f9140", trunk="4b3320",
    shadow="000000",
    water="2d5d78", water_d="244e66", water_l="5f93ad", water_e="3c7290",
    quay="8d877c", quay_d="76716a", quay_top="aaa395",
).items()}
CARS = [hexc(c) for c in ("a3312a", "2f4f8f", "d2d0c8", "3e6b3a", "2a2a2c", "b38f2c")]


def dark(c, f=0.75):
    return tuple(int(v * f) for v in c)


S = 1.75  # densité de pixels : 1 m = 3,5 px le long d'un axe (case de 16 m = 112 px)
FLOOR_PX = 10  # un étage fait 10 px de haut
FH = FLOOR_PX / (2 * S)  # hauteur d'étage en mètres
cv = Canvas(1120, 700, ox=525, oy=262, scale=S)
GROUND = 1

# ---------------------------------------------------------------- sol : herbe, rues, trottoirs
R0, R1 = 80, 98  # rivière entre y = 80 et y = 98
WZ = -2.4  # niveau de l eau sous le sol


def grass(u, v, px, py):
    h = (px * 7919 + py * 104729 + (px // 3) * 31 + (py // 2) * 17) % 97
    if h < 6:
        return P["grass2"]
    if h < 12:
        return P["grass3"]
    return P["grass0"] if ((px // 4 + py // 2) * 13 + px * py) % 11 else P["grass1"]


cv.top(-60, -60, 160, 160, 0, lambda u, v, px, py: None if R0 <= v - 60 < R1 else grass(u, v, px, py), GROUND)

def road_x(yc):
    def sh(u, v, px, py):
        y = v - 4
        if abs(y) < 0.3 and (int(u) % 6) < 3:
            return P["line"]
        return P["road2"] if (px + py * 3) % 17 == 0 else P["road"]
    cv.top(-60, yc - 4, 160, yc + 4, 0.01, sh, GROUND)

def road_y(xc):
    def sh(u, v, px, py):
        if R0 - 1 <= v - 60 < R1 + 1:
            return None  # remplacé par le pont
        x = u - 4
        if abs(x) < 0.3 and (int(v) % 6) < 3:
            return P["yellow"]
        return P["road2"] if (px + py * 3) % 17 == 0 else P["road"]
    cv.top(xc - 4, -60, xc + 4, 160, 0.02, sh, GROUND)

for yc in (-8, 40):
    road_x(yc)
for xc in (-8, 56):
    road_y(xc)

def sidewalk(x0, y0, x1, y1):
    def sh(u, v, px, py):
        if u < 0.6 or v < 0.6 or x1 - x0 - u < 0.6 or y1 - y0 - v < 0.6:
            return P["curb"]
        inner = 3.5 < u < x1 - x0 - 3.5 and 3.5 < v < y1 - y0 - 3.5
        if inner:
            return grass(u, v, px, py)
        if (px + 2 * py) % 28 == 0:
            return P["walk2"]  # joints de dalles, un tous les 8 px
        return P["walk"]
    oid = cv.new_id()
    cv.top(x0, y0, x1, y1, 0.25, sh, GROUND)
    cv.wall_x(x1, y0, y1, 0, lambda y: 0.25, lambda c, r, n: P["walk2"], GROUND)
    cv.wall_y(y1, x0, x1, 0, lambda x: 0.25, lambda c, r, n: P["walk2"], GROUND)

for b in [(-4, -4, 52, 36), (60, -4, 116, 36), (-4, 44, 52, 76), (-4, 102, 52, 130), (-60, -4, -12, 36), (-4, -60, 52, -12), (60, 44, 116, 76), (60, 102, 116, 130), (-60, 44, -12, 76), (-60, 102, -12, 130), (60, -60, 116, -12)]:
    sidewalk(*b)

Z = 0.25
SHADOWS = []


# ---------------------------------------------------------------- façades en pixels
def facade(kind, side, floors_px=FLOOR_PX, lit_seed=0):
    """Renvoie un shader de mur. side = 'l' (face éclairée) ou 'r' (face à l'ombre)."""
    if kind.startswith("brick"):
        pre = "brick_" if kind == "brick" else "brick2_"
        base, base2 = P[pre + side], P[pre + side + "2"]
    elif kind == "stucco":
        base = base2 = P["stuc_" + side]
    elif kind == "stucco2":
        base = base2 = P["stuc2_" + side]
    else:
        base = base2 = P["off_" + side]
    frame = P["frame"] if side == "l" else P["frame_r"]

    def sh(col, row, n):
        fl, r = divmod(row, floors_px)
        if kind == "office":
            # Bandeau vitré de 4 px par étage, meneau tous les 4 px.
            if 2 <= r <= 6 and col % 4 != 0:
                return P["win_hi"] if r == 6 else P["win"]
            if r == 1:
                return dark(base, 0.9)
            return base
        # Fenêtres : 2 px de large, 4 px de haut, une par travée de 5 px, appui et linteau clairs.
        c = col % 5
        if 2 <= c <= 3 and 2 <= r <= 6:
            if ((col // 5) * 7 + fl * 13 + lit_seed) % 11 == 0:
                return P["win_lit"]
            return P["win_hi"] if r == 6 else P["win"]
        if 2 <= c <= 3 and r == 1:
            return frame
        if r == 9 and kind.startswith("stucco"):
            return dark(base, 0.92)  # corniche fine entre étages
        if kind.startswith("brick"):
            # Rangs de briques : une ligne de joint sombre tous les 2 px, décalée.
            return base2 if (r % 2 == 0 and (col + (row // 2) * 3) % 4 == 0) else base
        return base
    return sh


def shopfront(side, awning):
    a, a2 = P[awning], P[awning + "2"]
    def sh(col, row, n):
        if row >= 11:
            return a if (col // 2) % 2 else a2  # auvent rayé sur 3 px
        if row == 10:
            return P["shop_band"]
        if 1 <= row <= 9 and col % 9 != 0:
            if col % 9 == 5 and row <= 7:
                return dark(P["shop_band"], 1.2)  # porte
            return P["win_hi"] if row == 9 else (P["win_lit"] if (col * 5 + row) % 23 == 0 else P["win"])
        return dark(P["shop_band"], 1.3 if side == "l" else 1.0)
    return sh


def flat_roof(u, v, px, py, w, d):
    if u < 0.5 or v < 0.5 or w - u < 0.5 or d - v < 0.5:
        return P["roof_hi"]
    return P["roof2"] if (px * 3 + py * 5) % 13 == 0 else P["roof"]


def box(x0, y0, z0, w, d, h, left_sh, right_sh, top_sh, oid=None):
    oid = oid or cv.new_id()
    x1, y1 = x0 + w, y0 + d
    cv.wall_x(x1, y0, y1, z0, lambda y: z0 + h, right_sh, oid)
    cv.wall_y(y1, x0, x1, z0, lambda x: z0 + h, left_sh, oid)
    if top_sh:
        cv.top(x0, y0, x1, y1, z0 + h, top_sh, oid)
    return oid


def solid(c):
    return lambda *a: c


def water_tank(x, y, z):
    oid = cv.new_id()
    for lx, ly in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
        box(x + lx - 0.15, y + ly - 0.15, z, 0.3, 0.3, 2.5, solid(P["metal_d"]), solid(P["metal_d"]), None, oid)
    def sh(t, row):
        if t == -1:
            return P["tank_l"]
        if t is None:
            return P["tank"]
        if row % 3 == 0:
            return P["tank_d"]  # cerclages
        return P["tank_l"] if t < 0.4 else (P["tank"] if t < 0.75 else P["tank_d"])
    cv.cylinder(x, y, z + 2.5, z + 5.0, 1.5, sh, oid)
    cv.cylinder(x, y, z + 5.0, z + 5.6, 1.0, sh, oid)


def rooftop(x0, y0, w, d, z):
    for _ in range(rnd.randint(1, 3)):
        aw, ad = rnd.choice([1.5, 2, 2.5]), rnd.choice([1.5, 2])
        ax, ay = x0 + rnd.uniform(1, w - aw - 1), y0 + rnd.uniform(1, d - ad - 1)
        box(ax, ay, z, aw, ad, 1.0, solid(P["metal"]), solid(P["metal_d"]), solid(P["roof_hi"]))
    if rnd.random() < 0.7:
        water_tank(x0 + rnd.uniform(2.5, w - 2.5), y0 + rnd.uniform(2.5, d - 2.5), z)
    box(x0 + 1, y0 + 1, z, 2.5, 2.5, 2.0, facade("office", "l"), facade("office", "r"), solid(P["roof_hi"]))


def building(x0, y0, w, d, floors, kind, shop=None, roof="flat"):
    oid = cv.new_id()
    lit = rnd.randint(0, 10)
    z = Z
    h_total = floors * FH + (4 if shop else 0)
    SHADOWS.append((x0, y0, w, d, h_total))
    if shop:
        box(x0, y0, z, w, d, 4, shopfront("l", shop), shopfront("r", shop), None, oid)
        z += 4
    box(x0, y0, z, w, d, floors * FH, facade(kind, "l", 6, lit), facade(kind, "r", 6, lit),
        None if roof != "flat" else (lambda u, v, px, py: flat_roof(u, v, px, py, w, d)), oid)
    z += floors * FH
    if roof == "flat":
        rooftop(x0, y0, w, d, z)
    else:
        ym, hh = y0 + d / 2, 3.0
        tl = lambda u, v, px, py: P["tile_l2"] if py % 2 == 0 else P["tile_l"]
        tr = lambda u, v, px, py: P["tile_r2"] if py % 2 == 0 else P["tile_r"]
        cv.slope(x0 - 0.3, x0 + w + 0.3, ym, y0 + d + 0.4, ym, z, hh, tl, oid)
        cv.slope(x0 - 0.3, x0 + w + 0.3, y0 - 0.4, ym, ym, z, hh, tr, oid)
        k = hh / (d / 2)
        cv.wall_x(x0 + w, y0, y0 + d, z, lambda y: z + hh - k * abs(y - ym), facade(kind, "r"), oid)


def tree(x, y, s=1.0):
    oid = cv.new_id()
    px, py = cv.proj(x, y, Z)
    s *= S
    d0 = cv.depth_of(x, y, Z)
    for i in range(int(4 * s)):
        cv.put(round(px), round(py) - i, d0 + 0.5 * S, P["trunk"], oid)
    r = int(5 * s)
    cyy = round(py) - int(4 * s) - r + 1
    for yy in range(-r, r + 1):
        for xx in range(-r - 1, r + 2):
            if (xx / (r + 1.2)) ** 2 + (yy / r) ** 2 <= 1:
                t = (xx + yy) / (2 * r)  # lumière en haut à gauche
                n = (xx * 7 + yy * 13 + int(x * 3)) % 5
                c = P["leaf3"] if t < -0.45 else P["leaf2"] if t < -0.05 + n * 0.04 else P["leaf1"] if t < 0.4 else P["leaf0"]
                cv.put(round(px) + xx, cyy + yy, d0 + S + (r - yy) * 0.01, c, oid)
    SHADOWS.append((x - 1, y - 1, 2, 2, 5 * s / S))


def car(x, y, along_x=True):
    c = rnd.choice(CARS)
    w, d = (4, 1.8) if along_x else (1.8, 4)
    oid = cv.new_id()
    box(x - w / 2, y - d / 2, 0.05, w, d, 0.8, solid(c), solid(dark(c)), solid(c), oid)
    cw, cd = (2.2, 1.6) if along_x else (1.6, 2.2)
    box(x - cw / 2 - (0.2 if along_x else 0), y - cd / 2, 0.85, cw, cd, 0.6, solid(P["win"]), solid(P["win"]), solid(dark(c, 0.9)), oid)



# ---------------------------------------------------------------- rivière, quais et ponts
def water(u, v, px, py):
    if v < 1.0:
        return P["water_d"]  # ombre du quai
    if v < 1.4 or R1 - R0 - v < 0.4:
        return P["water_e"]
    k = (px + 2 * py) % 19
    if k < 3 and (py * 7 + px // 6) % 5 == 0:
        return P["water_l"]  # vaguelettes : petits traits clairs dans le sens du courant
    if k == 9 and (py * 3 + px // 4) % 7 == 0:
        return P["water_d"]
    return P["water"]


cv.top(-60, R0, 160, R1, WZ, water, GROUND)


def quay(col, row, n):
    if row <= 1:
        return P["water_d"] if row == 0 else P["quay_d"]  # ligne humide au pied du quai
    return P["quay_d"] if (row % 3 == 0 or (col + (row // 3) * 4) % 8 == 0) else P["quay"]


# Seul le quai nord se voit depuis la caméra : il tombe dans l'eau.
cv.wall_y(R0, -60, 160, WZ, lambda x: 0, lambda c, r, n: quay(c, r, n) if r < int(-WZ * 2 * S) - 1 else P["quay_top"], GROUND)


def bridge(xc):
    oid = cv.new_id()
    y0, y1 = R0 - 1, R1 + 1
    for py_ in (R0 + 3, R1 - 3):  # piles
        box(xc - 3, py_ - 0.8, WZ, 6, 1.6, -WZ - 0.3, solid(P["quay"]), solid(P["quay_d"]), None, oid)
    def deck(u, v, px, py):
        x = u - 4
        if abs(x) < 0.3 and (int(v) % 6) < 3:
            return P["yellow"]
        return P["road2"] if (px + py * 3) % 17 == 0 else P["road"]
    cv.top(xc - 4, y0, xc + 4, y1, 0.3, deck, oid)
    edge = lambda c, r, n: P["quay_d"] if r < 2 else P["quay"]
    cv.wall_x(xc + 4, y0, y1, -0.5, lambda y: 0.3, edge, oid)
    cv.wall_y(y1, xc - 4, xc + 4, -0.5, lambda x: 0.3, edge, oid)
    # Garde-corps : un pixel clair, poteau sombre tous les 4 px.
    rail = lambda c, r, n: P["metal_d"] if c % 4 == 0 else (P["frame"] if r >= 2 else None)
    for xr in (xc - 3.7, xc + 4):
        cv.wall_x(xr, y0, y1, 0.3, lambda y: 1.3, rail, oid)
    # Ombre du tablier sur l'eau.
    def sh(u, v, px, py):
        if cv.ids[py, px] == GROUND:
            cv.rgb[py, px] = (cv.rgb[py, px] * 0.65).astype("uint8")
        return None
    cv.top(xc - 4 + 1.5, R0, xc + 4 + 1.5, R1, WZ + 0.01, sh, GROUND)


for xc in (-8, 56):
    bridge(xc)

# ---------------------------------------------------------------- quartier (mêmes îlots que le test 3D)
B = building
B(-2, -2, 15, 15, 4, "brick", shop="awn_g")
B(13, -2, 9, 12, 2, "stucco", shop="awn_r", roof="gable")
B(22, -2, 9, 12, 3, "stucco2", roof="gable")
B(31, -2, 21, 15, 6, "office", shop="awn_s")
B(-2, 22, 12, 12, 3, "brick2")
B(38, 24, 12, 10, 2, "brick", shop="awn_g")
B(62, -2, 14, 14, 5, "brick2", shop="awn_r")
B(76, -2, 10, 12, 2, "stucco", roof="gable")
B(62, 20, 18, 14, 3, "office")
B(-2, 46, 12, 12, 2, "stucco2", shop="awn_g", roof="gable")
B(10, 46, 15, 14, 4, "brick")
B(25, 46, 12, 12, 3, "stucco", shop="awn_s")
B(-26, -2, 12, 14, 3, "brick2", shop="awn_s")
B(-26, 20, 14, 14, 2, "stucco2", roof="gable")
B(-2, -26, 18, 12, 4, "office")
B(22, -26, 12, 12, 3, "brick", shop="awn_r")
B(62, 46, 14, 12, 3, "brick", shop="awn_g")
B(80, 46, 10, 10, 2, "stucco", roof="gable")
B(88, -2, 12, 14, 4, "brick", shop="awn_s")
B(100, -2, 12, 12, 2, "stucco2", roof="gable")
B(-2, 62, 14, 12, 3, "brick2", shop="awn_r")
B(16, 64, 10, 10, 2, "stucco", roof="gable")
B(30, 62, 16, 14, 5, "office")
B(-50, -2, 12, 12, 2, "stucco", roof="gable")
B(-36, -2, 9, 10, 2, "brick", roof="gable")
B(-50, 20, 20, 14, 4, "brick", shop="awn_g")
B(22, -50, 14, 14, 3, "stucco2", roof="gable")
B(38, -50, 12, 22, 7, "office", shop="awn_s")
B(-2, -50, 20, 18, 5, "brick2", shop="awn_r")
B(62, -26, 16, 12, 3, "brick")
B(80, -26, 14, 12, 2, "stucco", roof="gable")
# Rive sud de la rivière.
B(-2, 104, 10, 10, 2, "stucco", roof="gable")
B(10, 104, 14, 12, 3, "brick2", shop="awn_g")
B(28, 104, 10, 10, 2, "stucco2", roof="gable")
B(62, 104, 16, 12, 4, "brick", shop="awn_r")
B(-26, 104, 12, 10, 2, "stucco", roof="gable")

# Parking de la cour.
def lot(u, v, px, py):
    if 9 <= v <= 14 and abs((u % 3.6) - 0.1) < 0.2:
        return P["line"]
    return P["road2"] if (px + py) % 9 == 0 else P["road"]
cv.top(10, 15, 37, 33, Z + 0.01, lot, GROUND)
for cx in (13, 20.2, 27.4):
    car(cx, 26.5, along_x=False)
car(23.8, 20)
for xd in (31.5, 34):
    box(xd, 30, Z, 2, 1.4, 1.2, solid(P["dump"]), solid(dark(P["dump"])), solid(dark(P["dump"], 0.85)))
for _ in range(40):
    tx, ty = rnd.uniform(-58, 114), rnd.uniform(44, 100)
    if R0 - 4 < ty < R1 + 5:
        continue
    if not (-6 < tx < 50 and 44 < ty < 80) and not (60 < tx < 95 and 44 < ty < 60):
        tree(tx, ty, rnd.uniform(0.7, 1.1))
for t in [(12, 17, 0.8), (35, 17, 0.7), (43, 49, 1.0), (48, 52, 0.9), (44, 56, 1.0), (50, 58, 0.9), (-6, 60, 1), (90, 30, 1)]:
    tree(*t)
cv.top(40, 46, 52, 60, Z + 0.01, grass, GROUND)
for (cx, cy, ax) in [(5, -10, True), (18, -6, True), (40, -10, True), (-6, 12, False), (58, 25, False), (30, 42, True), (-10, 30, False)]:
    car(cx, cy, ax)

# Une péniche sur la rivière.
bo = cv.new_id()
box(14, R0 + 6.5, WZ, 14, 3.4, 1.0, solid(hexc("3d3a36")), solid(hexc("2c2a27")), solid(hexc("6b4a2e")), bo)
box(24, R0 + 7, WZ + 1.0, 3.5, 2.4, 1.6, solid(P["stuc_l"]), solid(P["stuc_r"]), solid(P["roof_hi"]), bo)

# ---------------------------------------------------------------- ombres portées (soleil en haut à gauche)
import numpy as np  # noqa: E402

shadow_mask = np.zeros((cv.h, cv.w), bool)
for (x0, y0, w, d, h) in SHADOWS:
    L = h * 0.5
    # L'ombre est le volume projeté au sol vers +x et -y : on marque les pixels du sol
    # dont la position (x, y) tombe dans la projection.
    def mark(u, v, px, py, x0=x0, y0=y0, w=w, d=d, L=L):
        if cv.ids[py, px] == GROUND:
            shadow_mask[py, px] = True
        return None
    cv.top(x0, y0 - L * 0.5, x0 + w + L, y0 + d, Z + 0.02, mark, GROUND)
cv.rgb[shadow_mask] = (cv.rgb[shadow_mask] * 0.68).astype(np.uint8)

# Contours sombres sur les silhouettes, façon jeux de gestion des années 90.
img0 = None
cv.outline(lambda c: tuple(int(v * 0.5) for v in c))
img = cv.image().crop((70, 35, 1050, 578))
img.save(OUT)
print(img.size)
