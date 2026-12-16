"""Planche des véhicules de service de SlopCity : pompiers, police, ambulance, camion-poubelle.

Dessinés pixel par pixel avec isopix, à la même échelle que les voitures (voitures.py).

Grille : 8 colonnes (direction +x, -x, +y, -y, chacune en 2 images : gyrophare allumé puis éteint)
× 4 lignes (pompiers, police, ambulance, camion-poubelle). Chaque case fait CELL_W × CELL_H px,
le centre du véhicule au sol est en (OX, OY) dans la case.

Usage : python3 tools/art/secours.py src/assets/secours.png  (numpy et Pillow requis)
"""
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from isopix import Canvas, hexc  # noqa: E402

S = 1.75  # 1 m = 3,5 px le long d'un axe
CELL_W, CELL_H = 48, 36
OX, OY = 24, 22
BG = (255, 0, 255)

WIN = hexc("2f4058")
WIN_HI = hexc("7d97b3")
BLUE_ON = hexc("6fb7ff")
BLUE_ON2 = hexc("d8eeff")
BLUE_OFF = hexc("24366a")
ORANGE_ON = hexc("ffb43c")
ORANGE_OFF = hexc("7a4a1a")
GREY = hexc("8d8f94")
CHROME = hexc("c4c6cb")


def dark(c, f=0.75):
    return tuple(int(v * f) for v in c)


def light(c, f=1.15):
    return tuple(min(255, int(v * f)) for v in c)


def solid(c):
    return lambda *a: c


class Vehicle:
    """Pièces posées en coordonnées du véhicule : `a` le long de la marche (vers l'avant),
    `c` en travers. Elles sont tournées selon la direction au moment du dessin."""

    def __init__(self, direction):
        self.cv = Canvas(CELL_W, CELL_H, OX, OY, bg=BG, scale=S)
        self.oid = self.cv.new_id()
        self.along_x = direction in ('+x', '-x')
        self.sign = 1 if direction[0] == '+' else -1

    def rect(self, a0, a1, c0, c1):
        a0, a1 = sorted((a0 * self.sign, a1 * self.sign))
        if self.along_x:
            return a0, c0, a1, c1
        return c0, a0, c1, a1

    def box(self, a0, a1, c0, c1, z0, h, side, top=None, side_dark=None):
        """`side(z, front)` donne la couleur d'un mur à la hauteur z (m) ; front = face avant."""
        x0, y0, x1, y1 = self.rect(a0, a1, c0, c1)
        cv = self.cv

        def shader(face_front, shade):
            def f(col, row, n):
                z = row / (2 * S)
                c = side(z, face_front, col, n)
                return dark(c) if shade else c

            return f

        # Face de droite (+x) et face de gauche (+y) : laquelle est l'avant dépend du sens.
        right_front = self.along_x and self.sign > 0
        left_front = (not self.along_x) and self.sign > 0
        cv.wall_x(x1, y0, y1, z0, lambda y: z0 + h, shader(right_front, True), self.oid)
        cv.wall_y(y1, x0, x1, z0, lambda x: z0 + h, shader(left_front, False), self.oid)
        if top:
            cv.top(x0, y0, x1, y1, z0 + h, lambda *a: top, self.oid)

    def image(self):
        self.cv.outline(lambda c: tuple(int(v * 0.5) for v in c), min_jump=0.5)
        img = self.cv.image().convert('RGBA')
        px = img.load()
        for y in range(CELL_H):
            for x in range(CELL_W):
                if px[x, y][:3] == BG:
                    px[x, y] = (0, 0, 0, 0)
        return img


def lightbar(v, a0, a1, z, on, colors=(BLUE_ON, BLUE_OFF), width=0.7):
    """Rampe de gyrophares : deux feux qui s'allument l'un après l'autre."""
    lit, off = colors
    mid = (a0 + a1) / 2
    v.box(a0, mid, -width, width, z, 0.3, solid(lit if on else off), top=light(lit) if on else off)
    v.box(mid, a1, -width, width, z, 0.3, solid(off if on else lit), top=off if on else light(lit))


def cab_side(body, glass_from=0.55):
    """Cabine : carrosserie en bas, vitres en haut (pare-brise plus clair à l'avant)."""

    def f(z, front, col, n):
        if z >= glass_from:
            return WIN_HI if front or col % 3 == 0 else WIN
        return body

    return f


def fire_truck(direction, on):
    """Fourgon pompe-tonne rouge, bandes blanches, échelle sur le toit."""
    v = Vehicle(direction)
    red = hexc("c0262a")
    white = hexc("e8e6df")

    def body(z, front, col, n):
        if 0.55 <= z < 0.75:
            return white
        if z < 0.2:
            return hexc("2a2526")
        return red

    v.box(-3.4, 1.6, -1.1, 1.1, 0.15, 2.0, body, top=hexc("a62126"))
    v.box(1.6, 3.4, -1.1, 1.1, 0.15, 1.9, cab_side(red, 0.95), top=red)
    # Échelle repliée sur le caisson.
    v.box(-3.2, 1.4, -0.6, -0.25, 2.15, 0.18, solid(CHROME), top=CHROME)
    v.box(-3.2, 1.4, 0.25, 0.6, 2.15, 0.18, solid(CHROME), top=CHROME)
    lightbar(v, 2.0, 3.0, 2.05, on)
    return v.image()


def police_car(direction, on):
    """Berline blanche, bande bleue et liseré rouge, rampe bleue."""
    v = Vehicle(direction)
    white = hexc("eceae4")
    blue = hexc("2b4c9b")
    red = hexc("c33a32")

    def body(z, front, col, n):
        if 0.35 <= z < 0.6:
            return blue
        if 0.6 <= z < 0.7:
            return red
        return white

    v.box(-2.2, 2.2, -0.9, 0.9, 0.05, 0.85, body, top=white)
    v.box(-1.4, 0.9, -0.8, 0.8, 0.9, 0.6, cab_side(white, 0.0), top=hexc("d7d5ce"))
    lightbar(v, -0.6, 0.3, 1.5, on)
    return v.image()


def ambulance(direction, on):
    """Fourgon blanc, bandes orange et rouges (SAMU), rampe bleue."""
    v = Vehicle(direction)
    white = hexc("efede7")
    orange = hexc("e07a1f")
    red = hexc("c0302a")

    def body(z, front, col, n):
        if 0.4 <= z < 0.65:
            return orange if (col // 3) % 2 == 0 else red
        if z < 0.15:
            return hexc("2a2526")
        return white

    v.box(-2.8, 1.2, -1.0, 1.0, 0.1, 2.1, body, top=hexc("dedcd5"))
    v.box(1.2, 2.8, -1.0, 1.0, 0.1, 1.55, cab_side(white, 0.85), top=white)
    lightbar(v, 0.2, 1.1, 2.2, on)
    return v.image()


def garbage_truck(direction, on):
    """Benne à ordures blanche et verte, gyrophare orange."""
    v = Vehicle(direction)
    white = hexc("e6e4dc")
    green = hexc("3f7f3a")

    def body(z, front, col, n):
        if z < 0.2:
            return hexc("2a2526")
        if 1.4 <= z < 1.6:
            return white
        return green

    v.box(-3.4, 1.4, -1.15, 1.15, 0.15, 2.3, body, top=hexc("356d31"))
    # Lève-conteneur à l'arrière.
    v.box(-3.8, -3.4, -1.0, 1.0, 0.25, 1.2, solid(GREY), top=GREY)
    v.box(1.4, 3.3, -1.1, 1.1, 0.15, 1.85, cab_side(white, 0.95), top=white)
    lightbar(v, 1.9, 2.7, 2.0, on, colors=(ORANGE_ON, ORANGE_OFF), width=0.5)
    return v.image()


KINDS = [fire_truck, police_car, ambulance, garbage_truck]

if __name__ == '__main__':
    dirs = ['+x', '-x', '+y', '-y']
    sheet = Image.new('RGBA', (CELL_W * len(dirs) * 2, CELL_H * len(KINDS)), (0, 0, 0, 0))
    for r, draw in enumerate(KINDS):
        for c, d in enumerate(dirs):
            for f, on in enumerate((True, False)):
                sheet.paste(draw(d, on), ((c * 2 + f) * CELL_W, r * CELL_H))
    sheet.save(sys.argv[1])
