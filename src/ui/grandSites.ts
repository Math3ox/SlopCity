import { type GrandKey, THUMB } from '../shared/region';

/**
 * Dessin d'un grand projet qui occupe une case entière de la région : une vignette de
 * ville factice (mêmes classes que THUMB) posée sur le terrain naturel de la case, que la
 * carte de la région peint comme une ville. L'eau reste de l'eau ; pendant le chantier,
 * l'emprise est en terre et les bâtiments apparaissent au fil des contributions.
 */

const level = (k: number, l: number) => k | (l << 4);
/** Enrobé (pistes, tarmac) : grand projet de niveau 0. */
const TARMAC = level(THUMB.Grand, 0);
/** Conteneurs et quais bas : grand projet de niveau 1. */
const CONTAINERS = level(THUMB.Grand, 1);
/** Pierre et ardoise (aérogare, facultés) : grand projet de niveau 2. */
const STONE = level(THUMB.Grand, 2);

function hash(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Distance (4-voisinage, en cases) à l'eau la plus proche, plafonnée à `cap`. */
function waterDistance(natural: Uint8Array, n: number, cap: number): Uint8Array {
  const d = new Uint8Array(n * n).fill(cap);
  const queue: number[] = [];
  for (let i = 0; i < n * n; i++) {
    if (((natural[i] ?? 0) & 15) === THUMB.Water) {
      d[i] = 0;
      queue.push(i);
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q] ?? 0;
    const v = (d[i] ?? 0) + 1;
    if (v >= cap) continue;
    const x = i % n;
    const y = (i - x) / n;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
      const j = ny * n + nx;
      if ((d[j] ?? 0) > v) {
        d[j] = v;
        queue.push(j);
      }
    }
  }
  return d;
}

/** Vignette d'une case occupée par un grand projet (`progress` : avancement du chantier, 0 à 1). */
export function grandSiteThumb(
  type: GrandKey,
  natural: Uint8Array,
  n: number,
  progress: number,
): Uint8Array {
  const out = Uint8Array.from(natural);
  const done = progress >= 1;
  const k = n / 128;
  const S = (v: number) => Math.round(v * k);
  const isWater = (x: number, y: number) => ((natural[y * n + x] ?? 0) & 15) === THUMB.Water;
  /** Pose une case du projet ; en chantier, terre battue tant que l'argent manque. */
  const put = (x: number, y: number, v: number) => {
    if (x < 0 || y < 0 || x >= n || y >= n || isWater(x, y)) return;
    const flat = v === TARMAC || (v & 15) === THUMB.Road || (v & 15) === THUMB.Highway;
    out[y * n + x] =
      done || (flat ? hash(x, y, 7) < progress : hash(x, y, 9) < progress * 0.8) ? v : THUMB.Sand;
  };
  const rect = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    v: number | ((x: number, y: number) => number),
  ) => {
    for (let y = S(y0); y < S(y1); y++)
      for (let x = S(x0); x < S(x1); x++) put(x, y, typeof v === 'number' ? v : v(x, y));
  };
  /** Route d'accès jusqu'au bord sud de la case (vers les villes voisines). */
  const access = (x: number, y0: number) => {
    for (let y = S(y0); y < n; y++) put(S(x), y, level(THUMB.Highway, 0));
  };

  if (type === 'aeroport') {
    // Les pistes cherchent la terre ferme : sens (le long de x ou de y) et décalage qui
    // laissent le moins d'eau sous l'emprise.
    let best = { water: Infinity, dy: 0, flip: false };
    for (const flip of [false, true]) {
      for (let dy = -34; dy <= 28; dy += 2) {
        let water = 0;
        for (let y = 40 + dy; y < 96 + dy; y += 2)
          for (let x = 8; x < 120; x += 2) {
            const [tx, ty] = flip ? [S(y), S(x)] : [S(x), S(y)];
            if (isWater(Math.min(n - 1, tx), Math.min(n - 1, ty))) water++;
          }
        if (water < best.water) best = { water, dy, flip };
      }
    }
    const { dy, flip } = best;
    const at = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      v: number | ((x: number, y: number) => number),
    ) => {
      for (let y = y0 + dy; y < y1 + dy; y++)
        for (let x = x0; x < x1; x++) {
          const value = typeof v === 'number' ? v : v(x, y);
          if (flip) put(S(y), S(x), value);
          else put(S(x), S(y), value);
        }
    };
    // Emprise clôturée en herbe rase, deux pistes parallèles, voies de circulation, aérogare.
    at(6, 40, 122, 98, THUMB.Grass);
    at(10, 48, 118, 53, TARMAC);
    at(20, 88, 108, 93, TARMAC);
    at(14, 58, 114, 60, TARMAC);
    at(18, 80, 110, 82, TARMAC);
    for (const x of [16, 44, 76, 104]) at(x, 53, x + 2, 88, TARMAC);
    // Tarmac devant l'aérogare, aérogare en pierre, hangars et fret, tour de contrôle.
    at(30, 60, 90, 64, TARMAC);
    at(32, 64, 88, 70, STONE);
    at(92, 62, 108, 70, level(THUMB.Industrial, 2));
    at(20, 62, 28, 70, level(THUMB.Industrial, 3));
    at(89, 61, 90, 62, level(THUMB.Commercial, 3));
    // Parkings, hôtels et route d'accès vers la ville voisine.
    at(32, 71, 88, 73, THUMB.Road);
    at(34, 74, 86, 79, (x, y) => ((x + y) % 3 ? THUMB.Road : THUMB.Park));
    at(40, 74, 46, 77, level(THUMB.Commercial, 2));
    at(74, 74, 80, 77, level(THUMB.Commercial, 2));
    for (let y = 98 + dy; y < 128; y++) {
      if (flip) put(S(y), S(60), level(THUMB.Highway, 0));
      else put(S(60), S(y), level(THUMB.Highway, 0));
    }
  } else if (type === 'port') {
    // Quais le long de l'eau, grues, piles de conteneurs, entrepôts plus loin.
    const d = waterDistance(natural, n, 14);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const v = d[y * n + x] ?? 14;
        if (v === 0 || v >= 14) continue;
        const grid = x % 9 === 0 || y % 9 === 0;
        if (v === 1) put(x, y, (x + y) % 7 === 0 ? level(THUMB.Commercial, 2) : THUMB.Road);
        else if (v <= 7) put(x, y, grid ? THUMB.Road : CONTAINERS);
        else if (v <= 11) put(x, y, grid ? THUMB.Road : level(THUMB.Industrial, v <= 9 ? 2 : 1));
        else put(x, y, THUMB.Road);
      }
    }
  } else {
    // Campus : îlots de facultés autour de pelouses, allées, grande bibliothèque au centre.
    const c = 64;
    const R = 34;
    for (let y = c - R; y < c + R; y++) {
      for (let x = c - R; x < c + R; x++) {
        const bx = (((x - c + R) % 12) + 12) % 12;
        const by = (((y - c + R) % 12) + 12) % 12;
        if (bx === 0 || by === 0) put(S(x), S(y), THUMB.Road);
        else if (bx <= 3 || by <= 3 || bx >= 10 || by >= 10) {
          put(S(x), S(y), hash(x, y, 3) < 0.15 ? THUMB.Park : STONE);
        } else put(S(x), S(y), THUMB.Park);
      }
    }
    rect(58, 58, 70, 70, THUMB.Park);
    rect(61, 61, 67, 67, level(THUMB.Civic, 0));
    rect(63, 63, 64, 64, level(THUMB.Commercial, 2));
    access(c, c + R);
  }
  return out;
}
