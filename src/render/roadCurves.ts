import { roadMask } from '../shared/roads';
import { Terrain } from '../shared/world';
import { TILE_M } from './iso';

/**
 * Deux marches d'escalier (virages de sens alternés) distantes d'au plus CURVE_GAP cases sont
 * lissées ensemble : c'est une diagonale ou une courbe douce, pas un coin de rue.
 */
export const CURVE_GAP = 16;
/** Écart maximal (m) entre l'axe lissé et le centre d'une case. */
export const MAX_SHIFT = 10;
/** Période des pointillés (m), multiple de toutes celles du shader (6 et 8 m). */
export const DASH_PERIOD = 24;

/** Pas en x et y de chaque bit de connexion (N, E, S, O). */
const STEPS: readonly (readonly [number, number, number])[] = [
  [1, 0, -1],
  [2, 1, 0],
  [4, 0, 1],
  [8, -1, 0],
];

/**
 * Routes courbes : la simulation garde ses cases et leurs quatre voisines, mais l'affichage
 * lisse l'axe des routes. Une suite de cases à deux branches (ni carrefour ni impasse) forme
 * une chaîne ; ses virages proches (escalier d'une diagonale, courbe tracée à la souris) sont
 * lissés ensemble, un virage isolé devient un coin arrondi, une ligne droite reste droite.
 *
 * Chaque case de chaîne reçoit un morceau de courbe de Bézier quadratique (spline quadratique
 * des centres lissés : la courbe est continue et sans cassure d'une case à l'autre). Le shader
 * du sol peint la chaussée autour de ces courbes, les voitures roulent dessus.
 */
export class RoadCurves {
  /** Par case : P0x, P0y, P1x, P1y, P2x, P2y en mètres (monde). */
  readonly points: Float32Array;
  /** Par case : 1 si la route y est dessinée en courbe. */
  readonly curved: Uint8Array;
  /** Par case : abscisse curviligne (m) au début du morceau, pour caler les pointillés. */
  readonly phase: Float32Array;
  /** Par case : longueur approchée du morceau de courbe (m). */
  readonly length: Float32Array;

  constructor(readonly size: number) {
    this.points = new Float32Array(size * size * 6);
    this.curved = new Uint8Array(size * size);
    this.phase = new Float32Array(size * size);
    this.length = new Float32Array(size * size);
  }

  /**
   * Recalcule toutes les courbes. `bridges` (facultatif) : cases de pont, toujours droites.
   * Une carte de 128 × 128 se refait en une à deux millisecondes.
   */
  rebuild(roads: Uint8Array, terrain: Uint8Array, bridges?: Uint8Array): void {
    const n = this.size;
    this.curved.fill(0);
    const mask = new Uint8Array(n * n);
    const eligible = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        if (!roads[i]) continue;
        const m = roadMask(roads, x, y, n);
        mask[i] = m;
        const arms = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
        // Cases à deux branches, et impasses (bout de chaîne libre de suivre la courbe).
        if (arms <= 2 && arms > 0 && terrain[i] !== Terrain.Water && !bridges?.[i]) eligible[i] = 1;
      }
    }
    // Voisine d'une case de chaîne dans le sens d'un bit, ou -1.
    const next = (i: number, bit: number) => {
      const s = STEPS.find((d) => d[0] === bit);
      if (!s) return -1;
      const x = (i % n) + s[1];
      const y = Math.floor(i / n) + s[2];
      return x < 0 || y < 0 || x >= n || y >= n ? -1 : y * n + x;
    };
    // Dans la même chaîne : case de chaîne du même type.
    const linked = (a: number, b: number) => b >= 0 && eligible[b] === 1 && roads[a] === roads[b];

    const visited = new Uint8Array(n * n);
    for (let start = 0; start < n * n; start++) {
      if (!eligible[start] || visited[start]) continue;
      // On remonte jusqu'au début de la chaîne (ou on fait le tour d'une boucle).
      let first = start;
      let from = -1;
      let cyclic = false;
      for (;;) {
        const m = mask[first] ?? 0;
        let back = -1;
        for (const [bit] of STEPS) {
          if (!(m & bit)) continue;
          const j = next(first, bit);
          if (j !== from && linked(first, j)) {
            back = j;
            break;
          }
        }
        if (back < 0) break;
        from = first;
        first = back;
        if (first === start) {
          cyclic = true;
          break;
        }
      }
      // Puis on la parcourt dans l'autre sens.
      const chain: number[] = [];
      let cur = first;
      let prev = -1;
      for (;;) {
        chain.push(cur);
        visited[cur] = 1;
        const m = mask[cur] ?? 0;
        let fwd = -1;
        for (const [bit] of STEPS) {
          if (!(m & bit)) continue;
          const j = next(cur, bit);
          if (j !== prev && linked(cur, j) && !visited[j]) {
            fwd = j;
            break;
          }
        }
        if (fwd < 0) break;
        prev = cur;
        cur = fwd;
      }
      this.smoothChain(chain, cyclic, mask, next);
    }
  }

  private smoothChain(
    chain: number[],
    cyclic: boolean,
    mask: Uint8Array,
    next: (i: number, bit: number) => number,
  ): void {
    const n = this.size;
    const len = chain.length;
    const cx = (i: number) => ((i % n) + 0.5) * TILE_M;
    const cy = (i: number) => (Math.floor(i / n) + 0.5) * TILE_M;
    // Centres des cases, avec aux deux bouts le centre de la case voisine hors chaîne (fixe).
    const ends = (i: number, other: number | undefined) => {
      const m = mask[i] ?? 0;
      for (const [bit] of STEPS) {
        if (!(m & bit)) continue;
        const j = next(i, bit);
        if (j >= 0 && j !== other) return j;
      }
      return i;
    };
    const ox: number[] = [];
    const oy: number[] = [];
    const ghostA = cyclic ? -1 : ends(chain[0] as number, chain[1]);
    const ghostB = cyclic ? -1 : ends(chain[len - 1] as number, len > 1 ? chain[len - 2] : ghostA);
    if (!cyclic) {
      ox.push(cx(ghostA));
      oy.push(cy(ghostA));
    }
    for (const i of chain) {
      ox.push(cx(i));
      oy.push(cy(i));
    }
    if (!cyclic) {
      ox.push(cx(ghostB));
      oy.push(cy(ghostB));
    }
    const m = ox.length;
    const off = cyclic ? 0 : 1;
    const get = (a: number[], k: number) =>
      cyclic ? (a[((k % m) + m) % m] as number) : (a[Math.max(0, Math.min(m - 1, k))] as number);

    // Virages : cases dont les deux branches ne sont pas alignées.
    const corner = chain.map((i) => {
      const mk = mask[i] ?? 0;
      return mk === 3 || mk === 6 || mk === 12 || mk === 9;
    });
    // Sens de chaque virage (+1 à gauche, -1 à droite, 0 tout droit).
    const turn = chain.map((_, k) => {
      const ax = get(ox, k + off) - get(ox, k + off - 1);
      const ay = get(oy, k + off) - get(oy, k + off - 1);
      const bx = get(ox, k + off + 1) - get(ox, k + off);
      const by = get(oy, k + off + 1) - get(oy, k + off);
      return Math.sign(ax * by - ay * bx);
    });
    // Points libres, lissés : entre deux virages proches, ou entre deux marches d'escalier
    // (virages de sens alternés, comme le long d'une diagonale ou d'une courbe douce).
    // Un angle droit isolé (coin de pâté de maisons) reste un simple coin arrondi.
    const free = new Uint8Array(len);
    const corners = corner.flatMap((c, k) => (c ? [k] : []));
    const joined = (p: number, q: number, gap: number) =>
      gap <= 3 || (gap <= CURVE_GAP && turn[p] !== turn[q]);
    for (let a = 0; a + 1 < corners.length; a++) {
      const p = corners[a] as number;
      const q = corners[a + 1] as number;
      if (joined(p, q, q - p)) for (let k = p; k <= q; k++) free[k] = 1;
    }
    if (cyclic && corners.length > 1) {
      const p = corners[corners.length - 1] as number;
      const q = (corners[0] as number) + len;
      if (joined(p, corners[0] as number, q - p)) for (let k = p; k <= q; k++) free[k % len] = 1;
    }
    // La courbe s'amorce dans la ligne droite qui la précède et qui la suit (moitié de la
    // ligne droite au plus) : sinon un angle marquerait l'entrée dans la courbe.
    const grown = free.slice();
    for (let k = 0; k < len; k++) {
      if (!free[k]) continue;
      for (const dir of [-1, 1]) {
        if (free[k + dir] || k + dir < 0 || k + dir >= len) continue;
        let run = 0;
        while (
          k + dir * (run + 1) >= 0 &&
          k + dir * (run + 1) < len &&
          !corner[k + dir * (run + 1)]
        )
          run++;
        const reach = Math.min(4, Math.floor(run / 2));
        for (let d = 1; d <= reach; d++) grown[k + dir * d] = 1;
      }
    }
    free.set(grown);
    if (!cyclic) {
      // Les deux bouts restent en place : ils doivent rejoindre le carrefour bien droit.
      free[0] = 0;
      free[len - 1] = 0;
    }

    // Filtres successifs qui effacent exactement les marches d'escalier de période 2, 3, 4
    // à 7 cases (diagonales à 1/1, 1/2… 1/6) tout en gardant les droites droites.
    const kernels = [
      [1, 2, 1],
      [1, 1, 1],
      [0.5, 1, 1, 1, 0.5],
      [1, 1, 1, 1, 1],
      [0.5, 1, 1, 1, 1, 1, 0.5],
      [1, 1, 1, 1, 1, 1, 1],
    ];
    let sx = ox.slice();
    let sy = oy.slice();
    for (const kernel of kernels) {
      const r = (kernel.length - 1) / 2;
      const total = kernel.reduce((a, b) => a + b, 0);
      const nx = sx.slice();
      const ny = sy.slice();
      for (let k = 0; k < len; k++) {
        if (!free[k]) continue;
        let ax = 0;
        let ay = 0;
        for (let d = -r; d <= r; d++) {
          const w = kernel[d + r] as number;
          ax += w * get(sx, k + off + d);
          ay += w * get(sy, k + off + d);
        }
        nx[k + off] = ax / total;
        ny[k + off] = ay / total;
      }
      sx = nx;
      sy = ny;
    }
    // On ne s'écarte jamais trop du centre de la case.
    for (let k = 0; k < len; k++) {
      const dx = (sx[k + off] as number) - (ox[k + off] as number);
      const dy = (sy[k + off] as number) - (oy[k + off] as number);
      const d = Math.hypot(dx, dy);
      if (d > MAX_SHIFT) {
        sx[k + off] = (ox[k + off] as number) + (dx * MAX_SHIFT) / d;
        sy[k + off] = (oy[k + off] as number) + (dy * MAX_SHIFT) / d;
      }
    }

    // Morceaux de spline : de mi-chemin avec la précédente à mi-chemin avec la suivante.
    let s = 0;
    for (let k = 0; k < len; k++) {
      const i = chain[k] as number;
      const p1x = get(sx, k + off);
      const p1y = get(sy, k + off);
      const p0x = (get(sx, k + off - 1) + p1x) / 2;
      const p0y = (get(sy, k + off - 1) + p1y) / 2;
      const p2x = (get(sx, k + off + 1) + p1x) / 2;
      const p2y = (get(sy, k + off + 1) + p1y) / 2;
      this.points.set([p0x, p0y, p1x, p1y, p2x, p2y], i * 6);
      const chord = Math.hypot(p2x - p0x, p2y - p0y);
      const poly = Math.hypot(p1x - p0x, p1y - p0y) + Math.hypot(p2x - p1x, p2y - p1y);
      const l = (chord + poly) / 2;
      this.phase[i] = s % DASH_PERIOD;
      this.length[i] = l;
      s += l;
      // Une case droite dont la courbe n'a pas bougé garde le dessin habituel du shader.
      const near = (ax: number, ay: number, bx: number, by: number) =>
        Math.abs(ax - bx) + Math.abs(ay - by) < 0.05;
      const ix = get(ox, k + off);
      const iy = get(oy, k + off);
      const straight =
        !corner[k] &&
        near(p1x, p1y, ix, iy) &&
        near(p0x, p0y, (get(ox, k + off - 1) + ix) / 2, (get(oy, k + off - 1) + iy) / 2) &&
        near(p2x, p2y, (get(ox, k + off + 1) + ix) / 2, (get(oy, k + off + 1) + iy) / 2);
      this.curved[i] = straight ? 0 : 1;
    }
  }

  /**
   * Point de l'axe (m) sur la case `i`, entre son milieu (f = 0) et son bord du côté
   * de la case voisine `toward` (f = 1). Hors courbe : ligne droite du centre au bord.
   */
  point(i: number, toward: number, f: number): { x: number; y: number } {
    const n = this.size;
    const cx = ((i % n) + 0.5) * TILE_M;
    const cy = (Math.floor(i / n) + 0.5) * TILE_M;
    const tx = ((toward % n) + 0.5) * TILE_M;
    const ty = (Math.floor(toward / n) + 0.5) * TILE_M;
    if (!this.curved[i]) return { x: cx + ((tx - cx) / 2) * f, y: cy + ((ty - cy) / 2) * f };
    const p = this.points;
    const o = i * 6;
    // Le bout du morceau le plus proche de la voisine.
    const d0 = Math.hypot((p[o] as number) - tx, (p[o + 1] as number) - ty);
    const d2 = Math.hypot((p[o + 4] as number) - tx, (p[o + 5] as number) - ty);
    const t = d2 <= d0 ? 0.5 + 0.5 * f : 0.5 - 0.5 * f;
    const u = 1 - t;
    return {
      x: u * u * (p[o] as number) + 2 * u * t * (p[o + 2] as number) + t * t * (p[o + 4] as number),
      y:
        u * u * (p[o + 1] as number) +
        2 * u * t * (p[o + 3] as number) +
        t * t * (p[o + 5] as number),
    };
  }

  /**
   * Position (en cases, comme tileToWorld) d'un véhicule allant du centre de `a` au centre de
   * `b` (voisines), à la fraction f du trajet, décalé de `lane` cases sur sa droite. Donne aussi
   * le sens de marche (dx, dy) pour choisir l'image du véhicule.
   */
  travel(
    a: number,
    b: number,
    f: number,
    lane: number,
  ): { x: number; y: number; dx: number; dy: number } {
    const at = (g: number) => (g < 0.5 ? this.point(a, b, 2 * g) : this.point(b, a, 2 - 2 * g));
    const p = at(f);
    const q = at(Math.min(1, f + 0.02));
    const r = at(Math.max(0, f - 0.02));
    let dx = q.x - r.x;
    let dy = q.y - r.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    // Voie de droite : perpendiculaire à droite du sens de marche (y vers le bas).
    return {
      x: p.x / TILE_M - dy * lane,
      y: p.y / TILE_M + dx * lane,
      dx,
      dy,
    };
  }
}
