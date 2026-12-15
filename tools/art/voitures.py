"""Planche des voitures de SlopCity, dessinées pixel par pixel avec isopix (même voiture que la scène de référence).

Grille : 4 colonnes (direction +x, -x, +y, -y) × 6 lignes (couleurs). Chaque case fait CELL_W × CELL_H px,
le centre de la voiture au sol est en (OX, OY) dans la case.

Usage : python3 tools/art/voitures.py src/assets/voitures.png  (numpy et Pillow requis)
"""
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from isopix import Canvas, hexc  # noqa: E402

S = 1.75  # 1 m = 3,5 px le long d'un axe
CELL_W, CELL_H = 32, 24
OX, OY = 16, 14
CARS = [hexc(c) for c in ("a3312a", "2f4f8f", "d2d0c8", "3e6b3a", "2a2a2c", "b38f2c")]
WIN = hexc("2f4058")
WIN_HI = hexc("7d97b3")
WHEEL = hexc("1c1a1e")
BG = (255, 0, 255)


def dark(c, f=0.75):
    return tuple(int(v * f) for v in c)


def solid(c):
    return lambda *a: c


def draw(color, direction):
    cv = Canvas(CELL_W, CELL_H, OX, OY, bg=BG, scale=S)
    along_x = direction in ('+x', '-x')
    sign = 1 if direction[0] == '+' else -1

    def box(x0, y0, z0, w, d, h, left, right, top, oid):
        x1, y1 = x0 + w, y0 + d
        cv.wall_x(x1, y0, y1, z0, lambda y: z0 + h, right, oid)
        cv.wall_y(y1, x0, x1, z0, lambda x: z0 + h, left, oid)
        if top:
            cv.top(x0, y0, x1, y1, z0 + h, top, oid)

    oid = cv.new_id()
    w, d = (4, 1.8) if along_x else (1.8, 4)
    box(-w / 2, -d / 2, 0.05, w, d, 0.8, solid(color), solid(dark(color)), solid(color), oid)
    cw, cd = (2.2, 1.6) if along_x else (1.6, 2.2)
    # L'habitacle est un peu en arrière : il montre le sens de la marche.
    back = -0.3 * sign
    cx, cy = (back, 0) if along_x else (0, back)
    # Vitre avant plus claire du côté où va la voiture.
    def glass(col, row, n):
        return WIN_HI if row >= 1 and col % 3 == 0 else WIN

    box(cx - cw / 2, cy - cd / 2, 0.85, cw, cd, 0.6, glass, glass, solid(dark(color, 0.9)), oid)
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c), min_jump=0.5)
    img = cv.image().convert('RGBA')
    px = img.load()
    for y in range(CELL_H):
        for x in range(CELL_W):
            if px[x, y][:3] == BG:
                px[x, y] = (0, 0, 0, 0)
    return img


if __name__ == '__main__':
    dirs = ['+x', '-x', '+y', '-y']
    sheet = Image.new('RGBA', (CELL_W * len(dirs), CELL_H * len(CARS)), (0, 0, 0, 0))
    for r, color in enumerate(CARS):
        for c, d in enumerate(dirs):
            sheet.paste(draw(color, d), (c * CELL_W, r * CELL_H))
    sheet.save(sys.argv[1])
