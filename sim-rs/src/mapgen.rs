//! Génération du terrain et des forêts, identique à `src/sim/mapgen.ts`
//! (que l'écran de la région utilise encore pour dessiner les villes pas encore fondées).

use crate::consts::terrain;
use crate::js::{round, to_i32, Rng};

/// Bruit de valeur lissé : grille aléatoire grossière interpolée (valeurs en `f32` comme le `Float32Array` d'origine).
pub fn value_noise(size: usize, cell: usize, rng: &mut Rng) -> Vec<f32> {
    let grid = size.div_ceil(cell) + 2;
    let mut lattice = vec![0f32; grid * grid];
    for v in lattice.iter_mut() {
        *v = rng.next() as f32;
    }
    let mut out = vec![0f32; size * size];
    let smooth = |t: f64| t * t * (3.0 - 2.0 * t);
    let cf = cell as f64;
    for y in 0..size {
        let gy = y / cell;
        let ty = smooth((y % cell) as f64 / cf);
        for x in 0..size {
            let gx = x / cell;
            let tx = smooth((x % cell) as f64 / cf);
            let v00 = lattice[gy * grid + gx] as f64;
            let v10 = lattice[gy * grid + gx + 1] as f64;
            let v01 = lattice[(gy + 1) * grid + gx] as f64;
            let v11 = lattice[(gy + 1) * grid + gx + 1] as f64;
            let top = v00 + (v10 - v00) * tx;
            let bottom = v01 + (v11 - v01) * tx;
            out[y * size + x] = (top + (bottom - top) * ty) as f32;
        }
    }
    out
}

/// Sable sur les tuiles d'herbe qui touchent l'eau.
fn sand_banks(t: &mut [u8], size: usize) {
    let copy = t.to_vec();
    for y in 0..size {
        for x in 0..size {
            let i = y * size + x;
            if copy[i] != terrain::GRASS {
                continue;
            }
            let near = (x > 0 && copy[i - 1] == terrain::WATER)
                || (x < size - 1 && copy[i + 1] == terrain::WATER)
                || (y > 0 && copy[i - size] == terrain::WATER)
                || (y < size - 1 && copy[i + size] == terrain::WATER);
            if near {
                t[i] = terrain::SAND;
            }
        }
    }
}

/// Terrain d'une partie isolée : herbe, lacs, une rivière du nord au sud et du sable sur les berges.
pub fn generate_terrain(seed: f64, size: usize) -> Vec<u8> {
    let mut rng = Rng::new(seed);
    let coarse = value_noise(size, 32, &mut rng);
    let fine = value_noise(size, 8, &mut rng);
    let mut t = vec![0u8; size * size];
    for i in 0..t.len() {
        let h = coarse[i] as f64 * 0.75 + fine[i] as f64 * 0.25;
        t[i] = if h < 0.28 {
            terrain::WATER
        } else {
            terrain::GRASS
        };
    }
    let mut rx = (size as f64 * (0.3 + rng.next() * 0.4)).floor() as i64;
    for y in 0..size {
        rx += round((rng.next() - 0.5) * 2.0) as i64;
        rx = rx.clamp(3, size as i64 - 4);
        for dx in -1..=1 {
            // Comme en TypeScript : écrire hors du tableau ne fait rien.
            let i = y as i64 * size as i64 + rx + dx;
            if i >= 0 && (i as usize) < t.len() {
                t[i as usize] = terrain::WATER;
            }
        }
    }
    sand_banks(&mut t, size);
    t
}

/// Forêts sur l'herbe : 0 = aucun arbre, 1 à 3 = densité.
pub fn generate_trees(seed: f64, terrain_grid: &[u8], size: usize) -> Vec<u8> {
    let mut rng = Rng::from_u32((to_i32(seed) ^ 0x5eed7) as u32);
    let coarse = value_noise(size, 16, &mut rng);
    let fine = value_noise(size, 4, &mut rng);
    let mut trees = vec![0u8; size * size];
    for i in 0..trees.len() {
        if terrain_grid[i] != terrain::GRASS {
            continue;
        }
        let f = coarse[i] as f64 * 0.7 + fine[i] as f64 * 0.3;
        if f > 0.68 {
            trees[i] = 3;
        } else if f > 0.62 {
            trees[i] = 2;
        } else if f > 0.57 || rng.next() < 0.015 {
            trees[i] = 1;
        }
    }
    trees
}

fn hash01(seed: i32, gx: i32, gy: i32, salt: i32) -> f64 {
    let mut h = (gx as u32).wrapping_mul(0x27d4eb2d)
        ^ (gy as u32).wrapping_mul(0x165667b1)
        ^ (seed as u32).wrapping_mul(0x9e3779b1);
    h ^= (salt as u32).wrapping_mul(0x85ebca6b);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a2d39);
    (h ^ (h >> 15)) as f64 / 4294967296.0
}

fn region_noise(seed: i32, x0: i64, y0: i64, w: usize, cell: f64, salt: i32) -> Vec<f32> {
    let mut out = vec![0f32; w * w];
    let smooth = |t: f64| t * t * (3.0 - 2.0 * t);
    for y in 0..w {
        let gyf = (y0 + y as i64) as f64 / cell;
        let gy = gyf.floor();
        let ty = smooth(gyf - gy);
        let gy = gy as i32;
        for x in 0..w {
            let gxf = (x0 + x as i64) as f64 / cell;
            let gx = gxf.floor();
            let tx = smooth(gxf - gx);
            let gx = gx as i32;
            let v00 = hash01(seed, gx, gy, salt);
            let v10 = hash01(seed, gx + 1, gy, salt);
            let v01 = hash01(seed, gx, gy + 1, salt);
            let v11 = hash01(seed, gx + 1, gy + 1, salt);
            let top = v00 + (v10 - v00) * tx;
            let bottom = v01 + (v11 - v01) * tx;
            out[y * w + x] = (top + (bottom - top) * ty) as f32;
        }
    }
    out
}

/// Tracé de la rivière de la région : abscisse pour chaque ligne.
pub fn region_river(seed: f64, height: usize) -> Vec<i32> {
    let mut rng = Rng::from_u32((to_i32(seed) ^ 0x51f3a) as u32);
    let mut xs = vec![0i32; height];
    let base = height as f64 * (0.3 + rng.next() * 0.4);
    let phase = rng.next() * std::f64::consts::PI * 2.0;
    let mut drift = 0.0;
    for (y, slot) in xs.iter_mut().enumerate() {
        drift += round((rng.next() - 0.5) * 2.0);
        drift = drift.clamp(-40.0, 40.0);
        *slot = to_i32(round(base + (y as f64 / 70.0 + phase).sin() * 26.0 + drift));
    }
    xs
}

/// Terrain d'une ville de région en case (cx, cy) : lacs et rivière se prolongent chez les voisines.
pub fn generate_region_terrain(seed: f64, cx: i64, cy: i64, size: usize) -> Vec<u8> {
    let region_tiles = size * 4;
    let w = size + 2;
    let x0 = cx * size as i64 - 1;
    let y0 = cy * size as i64 - 1;
    let s = to_i32(seed);
    let coarse = region_noise(s, x0, y0, w, 32.0, 1);
    let fine = region_noise(s, x0, y0, w, 8.0, 2);
    let river = region_river(seed, region_tiles);
    let mut big = vec![0u8; w * w];
    for y in 0..w {
        let ry = (y0 + y as i64).clamp(0, region_tiles as i64 - 1) as usize;
        let rx = river[ry] as i64;
        for x in 0..w {
            let i = y * w + x;
            let h = coarse[i] as f64 * 0.75 + fine[i] as f64 * 0.25;
            let gx = x0 + x as i64;
            big[i] = if h < 0.28 || (gx - rx).abs() <= 1 {
                terrain::WATER
            } else {
                terrain::GRASS
            };
        }
    }
    let mut t = vec![0u8; size * size];
    for y in 0..size {
        for x in 0..size {
            let bi = (y + 1) * w + (x + 1);
            let mut v = big[bi];
            if v == terrain::GRASS
                && (big[bi - 1] == terrain::WATER
                    || big[bi + 1] == terrain::WATER
                    || big[bi - w] == terrain::WATER
                    || big[bi + w] == terrain::WATER)
            {
                v = terrain::SAND;
            }
            t[y * size + x] = v;
        }
    }
    t
}
