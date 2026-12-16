"""Planche des transports en commun de SlopCity, dessinée pixel par pixel avec isopix.

Ligne 0 : arrêts, cases STOP_W × STOP_H, pied au sol en (STOP_OX, STOP_OY) :
  0 arrêt de bus (poteau et abribus), 1 station de tram (quai et abri), 2 bouche de métro.
Lignes 1-2 : véhicules, cases VEH_W × VEH_H, centre au sol en (VEH_OX, VEH_OY),
  colonnes = direction (+x, -x, +y, -y) : ligne 1 bus (12 m), ligne 2 voiture de tram (14 m).

Usage : python3 tools/art/transports.py src/assets/transports.png  (numpy et Pillow requis)
"""
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from isopix import Canvas, hexc  # noqa: E402

S = 1.75  # 1 m = 3,5 px le long d'un axe
STOP_W, STOP_H, STOP_OX, STOP_OY = 48, 64, 24, 50
VEH_W, VEH_H, VEH_OX, VEH_OY = 64, 48, 32, 30
BG = (255, 0, 255)

GREY = hexc("8d8f93")
DARK = hexc("3a3d44")
GLASS = hexc("9ec3d6")
GLASS_D = hexc("6f97ad")
WHITE = hexc("eeeae0")
BUS_BLUE = hexc("2f62b0")
TRAM = hexc("3b9a7e")
TRAM_D = hexc("2a705c")
METRO_Y = hexc("e6bf3a")
METRO_G = hexc("4f8a5c")
PLATFORM = hexc("b9b3a6")
WIN = hexc("2f4058")
WIN_HI = hexc("7d97b3")


def dark(c, f=0.75):
    return tuple(int(v * f) for v in c)


def solid(c):
    return lambda *a: c


def box(cv, x0, y0, z0, w, d, h, col, oid, top=None, right=None):
    x1, y1 = x0 + w, y0 + d
    cv.wall_x(x1, y0, y1, z0, lambda y: z0 + h, solid(right or dark(col)), oid)
    cv.wall_y(y1, x0, x1, z0, lambda x: z0 + h, solid(col), oid)
    cv.top(x0, y0, x1, y1, z0 + h, solid(top or col), oid)


def finish(cv):
    cv.outline(lambda c: tuple(int(v * 0.5) for v in c), min_jump=0.5)
    img = cv.image().convert('RGBA')
    px = img.load()
    for y in range(img.height):
        for x in range(img.width):
            if px[x, y][:3] == BG:
                px[x, y] = (0, 0, 0, 0)
    return img


def stop_canvas():
    return Canvas(STOP_W, STOP_H, STOP_OX, STOP_OY, bg=BG, scale=S)


def shelter(cv, x0, length, roof):
    """Abri vitré : dos vitré côté -y, toit plat, deux montants."""
    oid = cv.new_id()
    box(cv, x0, -0.7, 0, length, 0.12, 2.2, GLASS, oid, right=GLASS_D)
    for x in (x0, x0 + length - 0.12):
        box(cv, x, -0.7, 0, 0.12, 1.2, 2.2, DARK, cv.new_id())
    box(cv, x0 - 0.1, -0.8, 2.2, length + 0.2, 1.5, 0.15, roof, cv.new_id())


def totem(cv, x, y, height, col, band=WHITE):
    totem_z(cv, x, y, 0, height, col)


def bus_stop():
    cv = stop_canvas()
    shelter(cv, -1.2, 2.6, GREY)
    totem(cv, 2.0, 0.2, 2.8, BUS_BLUE)
    return finish(cv)


def tram_stop():
    cv = stop_canvas()
    box(cv, -3.2, -1.0, 0, 6.4, 2.0, 0.25, PLATFORM, cv.new_id())
    oid = cv.new_id()
    # Bande d'éveil blanche au bord du quai.
    cv.top(-3.2, 0.75, 3.2, 1.0, 0.26, solid(WHITE), oid)
    cv.wall_y(1.0, -3.2, 3.2, 0, lambda x: 0.25, solid(dark(PLATFORM)), cv.new_id())
    shelter_z(cv, -1.5, 3.0, 0.25, TRAM_D)
    totem_z(cv, 2.5, 0.3, 0.25, 3.0, TRAM)
    return finish(cv)


def shelter_z(cv, x0, length, z, roof):
    oid = cv.new_id()
    box(cv, x0, -0.8, z, length, 0.12, 2.2, GLASS, oid, right=GLASS_D)
    for x in (x0, x0 + length - 0.12):
        box(cv, x, -0.8, z, 0.12, 1.2, 2.2, DARK, cv.new_id())
    box(cv, x0 - 0.1, -0.9, z + 2.2, length + 0.2, 1.5, 0.15, roof, cv.new_id())


def totem_z(cv, x, y, z, height, col):
    box(cv, x - 0.15, y - 0.15, z, 0.3, 0.3, height - 0.9, DARK, cv.new_id())
    box(cv, x - 0.5, y - 0.15, z + height - 1.0, 1.0, 0.3, 1.0, col, cv.new_id(), right=WHITE)


def metro_entrance():
    cv = stop_canvas()
    # Trémie de l'escalier : sol sombre en marches, entourée d'une balustrade verte.
    oid = cv.new_id()
    cv.top(-1.6, -0.9, 1.6, 0.9, 0.02,
           lambda u, v, px, py: dark(DARK, 0.6 + 0.4 * ((int((u + 1.6) * 3)) % 2)), oid)
    for x0, y0, w, d in ((-1.7, -1.0, 3.4, 0.1), (-1.7, -1.0, 0.1, 2.0), (-1.7, 0.9, 3.4, 0.1)):
        box(cv, x0, y0, 0, w, d, 0.9, METRO_G, cv.new_id())
    # Mât avec le grand panneau jaune « M ».
    box(cv, 2.1, 0.5, 0, 0.3, 0.3, 2.6, METRO_G, cv.new_id())
    oid = cv.new_id()

    def sign(col, row, n):
        # Panneau jaune et un « M » sombre au milieu (3 pixels de haut).
        mid = n // 2
        if 2 <= row <= 4 and col in (mid - 2, mid + 2):
            return DARK
        if row == 4 - abs(col - mid) and abs(col - mid) <= 1:
            return DARK
        return METRO_Y

    cv.wall_y(0.8, 1.0, 3.2, 2.2, lambda x: 4.4, sign, oid)
    cv.wall_x(3.2, 0.6, 0.8, 2.2, lambda y: 4.4, solid(dark(METRO_Y)), oid)
    cv.top(1.0, 0.6, 3.2, 0.8, 4.4, solid(METRO_Y), oid)
    return finish(cv)


def vehicle(kind, direction):
    cv = Canvas(VEH_W, VEH_H, VEH_OX, VEH_OY, bg=BG, scale=S)
    along_x = direction in ('+x', '-x')
    sign = 1 if direction[0] == '+' else -1
    if kind == 'bus':
        length, width, height, body, low = 12.0, 2.5, 3.0, BUS_BLUE, WHITE
    else:
        length, width, height, body, low = 14.0, 2.4, 3.2, TRAM, dark(TRAM)
    w, d = (length, width) if along_x else (width, length)
    x0, y0 = -w / 2, -d / 2
    oid = cv.new_id()

    def side(col, row, n):
        # Fenêtres en bandeau, porte plus claire à l'avant (côté où va le véhicule).
        if row < 4:
            return low
        if 6 <= row <= 9:
            return WIN_HI if col % 5 == 0 else WIN
        return body

    cv.wall_x(x0 + w, y0, y0 + d, 0.3, lambda y: 0.3 + height, side if not along_x else front(body), oid)
    cv.wall_y(y0 + d, x0, x0 + w, 0.3, lambda x: 0.3 + height, side if along_x else front(body), oid)
    roof = WHITE if kind == 'bus' else hexc("d8dcd6")
    cv.top(x0, y0, x0 + w, y0 + d, 0.3 + height, solid(roof), oid)
    if kind == 'tram':
        # Pantographe.
        px, py = (0, 0)
        box(cv, px - 0.6, py - 0.6, 0.3 + height, 1.2, 1.2, 0.5, DARK, cv.new_id())
    # Roues sombres sous la caisse.
    box(cv, x0 + 0.2, y0 + 0.2, 0, w - 0.4, d - 0.4, 0.3, hexc("1c1a1e"), cv.new_id())
    _ = sign
    return finish(cv)


def front(body):
    def shade(col, row, n):
        if 6 <= row <= 10 and 1 <= col <= n - 2:
            return WIN
        if row == 3 and (col <= 1 or col >= n - 2):
            return hexc("f2e6a0")
        return dark(body, 0.85)
    return shade


if __name__ == '__main__':
    dirs = ['+x', '-x', '+y', '-y']
    width = max(STOP_W * 3, VEH_W * 4)
    sheet = Image.new('RGBA', (width, STOP_H + 2 * VEH_H), (0, 0, 0, 0))
    for k, fn in enumerate((bus_stop, tram_stop, metro_entrance)):
        sheet.paste(fn(), (k * STOP_W, 0))
    for r, kind in enumerate(('bus', 'tram')):
        for c, d in enumerate(dirs):
            sheet.paste(vehicle(kind, d), (c * VEH_W, STOP_H + r * VEH_H))
    sheet.save(sys.argv[1])
