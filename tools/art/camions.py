"""Planche des camions de marchandises de SlopCity (semi-remorques), dessinés comme les véhicules de
secours (secours.py, même classe Vehicle) mais dans des cases plus grandes.

Grille : 4 colonnes (direction +x, -x, +y, -y) × 3 lignes (porte-conteneur, bâché, citerne).
Chaque case fait CELL_W × CELL_H px, le centre du camion au sol est en (OX, OY).

Usage : python3 tools/art/camions.py src/assets/camions.png  (Pillow requis)
"""
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import secours as SC  # noqa: E402
from isopix import hexc  # noqa: E402

SC.CELL_W, SC.CELL_H = 72, 52
SC.OX, SC.OY = 36, 32
Vehicle, solid, cab_side, dark = SC.Vehicle, SC.solid, SC.cab_side, SC.dark
TYRE = hexc("2a2526")
CHASSIS = hexc("3a3c40")


def tractor(v, color):
    """Tracteur à l'avant (a de 4,2 à 6,6), cabine haute."""
    v.box(4.2, 6.6, -1.2, 1.2, 0.15, 2.5, cab_side(color, 1.5), top=dark(color, 0.9))
    v.box(4.4, 6.0, -1.1, 1.1, 2.65, 0.35, solid(dark(color, 0.85)), top=dark(color, 0.8))


def container_truck(direction):
    v = Vehicle(direction)
    red = hexc("a8402e")
    v.box(-6.6, 4.0, -1.0, 1.0, 0.15, 0.6, solid(CHASSIS), top=CHASSIS)

    def box_side(z, front, col, n):
        return dark(red, 0.88) if col % 2 else red
    v.box(-6.4, 3.6, -1.2, 1.2, 0.75, 2.6, box_side, top=hexc("8e3424"))
    tractor(v, hexc("2f5f8f"))
    return v.image()


def tarp_truck(direction):
    v = Vehicle(direction)
    blue = hexc("35506e")
    v.box(-6.6, 4.0, -1.0, 1.0, 0.15, 0.6, solid(CHASSIS), top=CHASSIS)

    def tarp(z, front, col, n):
        return hexc("d8d4c8") if 1.6 <= z < 1.9 else blue
    v.box(-6.4, 3.6, -1.2, 1.2, 0.75, 2.7, tarp, top=hexc("2c445e"))
    tractor(v, hexc("e8e6df"))
    return v.image()


def tanker(direction):
    v = Vehicle(direction)
    steel = hexc("c4c6cb")
    v.box(-6.6, 4.0, -1.0, 1.0, 0.15, 0.6, solid(CHASSIS), top=CHASSIS)

    def tank(z, front, col, n):
        if z < 0.95 or z > 2.55:
            return dark(steel, 0.85)
        return hexc("e0b030") if 1.6 <= z < 1.8 else steel
    v.box(-6.2, 3.4, -1.05, 1.05, 0.75, 2.0, tank, top=hexc("d8dade"))
    tractor(v, hexc("b8322a"))
    return v.image()


KINDS = [container_truck, tarp_truck, tanker]

if __name__ == '__main__':
    dirs = ['+x', '-x', '+y', '-y']
    sheet = Image.new('RGBA', (SC.CELL_W * len(dirs), SC.CELL_H * len(KINDS)), (0, 0, 0, 0))
    for r, draw in enumerate(KINDS):
        for c, d in enumerate(dirs):
            sheet.paste(draw(d), (c * SC.CELL_W, r * SC.CELL_H))
    sheet.save(sys.argv[1])
    print(sheet.size)
