"""Moteur de dessin isométrique au pixel près pour SlopCity.

Projection 2:1 : 1 m le long de x ou y = 2*scale px horizontaux et scale px vertical ;
1 m de hauteur = 2*scale px. Les méthodes publiques prennent des mètres.
Chaque face est remplie colonne par colonne ou pixel par pixel, et ses motifs (fenêtres, briques)
sont définis en pixels de la face : ils tombent exactement sur la grille, sans filtre ni lissage.
"""
import math

import numpy as np
from PIL import Image


def hexc(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


class Canvas:
    def __init__(self, w, h, ox, oy, bg=(20, 26, 34), scale=1.0):
        self.s = scale
        self.w, self.h, self.ox, self.oy = w, h, ox, oy
        self.rgb = np.zeros((h, w, 3), np.uint8)
        self.rgb[:] = bg
        self.depth = np.full((h, w), -1e9)
        self.ids = np.zeros((h, w), np.int32)
        self.next_id = 1

    def new_id(self):
        self.next_id += 1
        return self.next_id

    def proj(self, x, y, z=0.0):
        x, y, z = x * self.s, y * self.s, z * self.s
        return self.ox + 2 * (x - y), self.oy + (x + y) - 2 * z

    def _proj(self, x, y, z=0.0):
        return self.ox + 2 * (x - y), self.oy + (x + y) - 2 * z

    def put(self, px, py, d, c, oid):
        if 0 <= px < self.w and 0 <= py < self.h and d >= self.depth[py, px]:
            self.depth[py, px] = d
            self.rgb[py, px] = c
            self.ids[py, px] = oid

    # ------------------------------------------------------------ faces
    def _wall_x(self, x, y0, y1, z0, ztop, shader, oid):
        """Mur à x constant (face de droite, tournée vers +x). ztop(y) donne le haut du mur."""
        sx0 = math.ceil(self.ox + 2 * (x - y1))
        sx1 = math.floor(self.ox + 2 * (x - y0))
        ncols = sx1 - sx0
        for sx in range(sx0, sx1):
            y = x - (sx + 0.5 - self.ox) / 2
            base = self.oy + x + y - 2 * z0
            top = self.oy + x + y - 2 * ztop(y)
            col = sx - sx0
            for sy in range(math.ceil(top), math.floor(base) + 1):
                row = math.floor(base) - sy
                z = z0 + (base - sy) / 2
                c = shader(col, row, ncols)
                if c is not None:
                    self.put(sx, sy, x + y + z, c, oid)

    def _wall_y(self, y, x0, x1, z0, ztop, shader, oid):
        """Mur à y constant (face de gauche, tournée vers +y)."""
        sx0 = math.ceil(self.ox + 2 * (x0 - y))
        sx1 = math.floor(self.ox + 2 * (x1 - y))
        ncols = sx1 - sx0
        for sx in range(sx0, sx1):
            x = y + (sx + 0.5 - self.ox) / 2
            base = self.oy + x + y - 2 * z0
            top = self.oy + x + y - 2 * ztop(x)
            col = sx - sx0
            for sy in range(math.ceil(top), math.floor(base) + 1):
                row = math.floor(base) - sy
                z = z0 + (base - sy) / 2
                c = shader(col, row, ncols)
                if c is not None:
                    self.put(sx, sy, x + y + z, c, oid)

    def _top(self, x0, y0, x1, y1, z, shader, oid):
        """Surface horizontale. shader(u, v, px, py) avec u, v en mètres depuis (x0, y0)."""
        corners = [self._proj(x, y, z) for x in (x0, x1) for y in (y0, y1)]
        sxs = [c[0] for c in corners]
        sys_ = [c[1] for c in corners]
        for sy in range(max(0, math.floor(min(sys_))), min(self.h, math.ceil(max(sys_)) + 1)):
            for sx in range(max(0, math.floor(min(sxs))), min(self.w, math.ceil(max(sxs)) + 1)):
                a = (sx + 0.5 - self.ox) / 2
                b = sy + 0.5 - self.oy + 2 * z
                x = (a + b) / 2
                y = (b - a) / 2
                if x0 <= x < x1 and y0 <= y < y1:
                    c = shader(x - x0, y - y0, sx, sy)
                    if c is not None:
                        self.put(sx, sy, x + y + z, c, oid)

    def _slope(self, x0, x1, y0, y1, ym, zb, h, shader, oid):
        """Pan de toit entre y0 et y1 (faîtage à ym), pente le long de y."""
        k = h / abs(ym - (y1 if y1 != ym else y0))
        front = y1 > ym
        corners = [self._proj(x, y, zb + (h if y == ym else 0)) for x in (x0, x1) for y in (y0, y1)]
        sxs = [c[0] for c in corners]
        sys_ = [c[1] for c in corners]
        for sy in range(math.floor(min(sys_)), math.ceil(max(sys_)) + 1):
            for sx in range(math.floor(min(sxs)), math.ceil(max(sxs)) + 1):
                a = (sx + 0.5 - self.ox) / 2
                bp = sy + 0.5 - self.oy
                if front:  # z = zb + h - k (y - ym)
                    c_ = bp + 2 * (zb + h + k * ym)
                    y = (c_ - a) / (2 + 2 * k)
                else:  # z = zb + h - k (ym - y)
                    c_ = bp + 2 * (zb + h - k * ym)
                    y = (c_ - a) / (2 - 2 * k)
                x = a + y
                lo, hi = min(y0, y1), max(y0, y1)
                if x0 <= x < x1 and lo <= y <= hi:
                    z = zb + h - k * abs(y - ym)
                    c = shader(x - x0, abs(y - ym), sx, sy)
                    if c is not None:
                        self.put(sx, sy, x + y + z, c, oid)

    def _cylinder(self, cx, cy, z0, z1, r, shader, oid):
        """Cylindre vertical vu de face ; shader(t, row) avec t de 0 (gauche) à 1 (droite)."""
        sxc = self.ox + 2 * (cx - cy)
        half = 2 * r * math.sqrt(2)
        for sx in range(math.ceil(sxc - half), math.floor(sxc + half) + 1):
            s = (sx + 0.5 - sxc) / half
            if abs(s) > 1:
                continue
            # Point avant du cercle pour cette colonne.
            # x - y = r*sqrt2*s ; x + y avant = r*sqrt2*sqrt(1-s^2)
            sm = r * math.sqrt(2) * math.sqrt(1 - s * s)
            xpy = cx + cy + sm
            base = self.oy + xpy - 2 * z0
            topy = self.oy + xpy - 2 * z1
            for sy in range(math.ceil(topy), math.floor(base) + 1):
                row = math.floor(base) - sy
                c = shader((s + 1) / 2, row)
                if c is not None:
                    self.put(sx, sy, xpy + (base - sy) / 2 + z0, c, oid)
        # Dessus (ellipse).
        for sy in range(math.floor(self.oy + cx + cy - r * 1.5 - 2 * z1), math.ceil(self.oy + cx + cy + r * 1.5 - 2 * z1) + 1):
            for sx in range(math.floor(sxc - half), math.ceil(sxc + half) + 1):
                a = (sx + 0.5 - self.ox) / 2
                b = sy + 0.5 - self.oy + 2 * z1
                x = (a + b) / 2
                y = (b - a) / 2
                if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                    c = shader(-1, 0)
                    if c is not None:
                        self.put(sx, sy, x + y + z1, c, oid)

    # ------------------------------------------------------------ entrées en mètres
    def wall_x(self, x, y0, y1, z0, ztop, shader, oid):
        k = self.s
        self._wall_x(x * k, y0 * k, y1 * k, z0 * k, lambda y: ztop(y / k) * k, shader, oid)

    def wall_y(self, y, x0, x1, z0, ztop, shader, oid):
        k = self.s
        self._wall_y(y * k, x0 * k, x1 * k, z0 * k, lambda x: ztop(x / k) * k, shader, oid)

    def top(self, x0, y0, x1, y1, z, shader, oid):
        k = self.s
        self._top(x0 * k, y0 * k, x1 * k, y1 * k, z * k,
                  lambda u, v, px, py: shader(u / k, v / k, px, py), oid)

    def slope(self, x0, x1, y0, y1, ym, zb, h, shader, oid):
        k = self.s
        self._slope(x0 * k, x1 * k, y0 * k, y1 * k, ym * k, zb * k, h * k,
                    lambda u, v, px, py: shader(u / k, v / k, px, py), oid)

    def cylinder(self, cx, cy, z0, z1, r, shader, oid):
        k = self.s
        self._cylinder(cx * k, cy * k, z0 * k, z1 * k, r * k, shader, oid)

    def depth_of(self, x, y, z):
        return (x + y + z) * self.s

    # ------------------------------------------------------------ finitions
    def outline(self, color_fn, min_jump=3.0):
        min_jump *= self.s
        """Contour d'un pixel sur le bord des objets qui se détachent de ce qui est derrière."""
        out = self.rgb.copy()
        H, W = self.ids.shape
        for y in range(1, H - 1):
            for x in range(1, W - 1):
                i = self.ids[y, x]
                if i <= 1:
                    continue
                d = self.depth[y, x]
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    j = self.ids[y + dy, x + dx]
                    if j != i and d - self.depth[y + dy, x + dx] > min_jump:
                        out[y, x] = color_fn(self.rgb[y, x])
                        break
        self.rgb = out

    def image(self):
        return Image.fromarray(self.rgb)
