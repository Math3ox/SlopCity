//! Services publics : police, pompiers, santé, écoles, décharges.

use crate::consts::*;
use crate::js::{hypot, round};

#[derive(Clone, Copy, Debug)]
pub struct CivicBuilding {
    pub t: u8,
    pub x: i64,
    pub y: i64,
    pub modules: u8,
}

pub struct CivicStats {
    pub radius: f64,
    pub strength: f64,
    pub upkeep: f64,
}

/// Ce qu'un bâtiment de service donne avec ses modules installés.
pub fn civic_stats(t: u8, modules: u8) -> CivicStats {
    let spec = civic_spec(t).expect("bâtiment de service");
    let mut radius = spec.radius;
    let mut strength = spec.strength;
    let mut upkeep = structure_spec(t).map(|s| s.upkeep).unwrap_or(0.0);
    for (k, m) in spec.modules.iter().enumerate() {
        if modules & (1 << k) == 0 {
            continue;
        }
        radius += m.radius;
        strength += m.strength;
        upkeep += m.upkeep;
    }
    CivicStats {
        radius,
        strength: strength.min(100.0),
        upkeep,
    }
}

/// Une rue ou une avenue touche-t-elle l'emprise (y compris en diagonale) ?
pub fn touches_road(t: u8, x0: i64, y0: i64, roads: &[u8], size: usize) -> bool {
    let n = structure_spec(t).map(|s| s.size).unwrap_or(0);
    for y in y0 - 1..=y0 + n {
        for x in x0 - 1..=x0 + n {
            if in_bounds(x, y, size) && serves_buildings(roads[y as usize * size + x as usize]) {
                return true;
            }
        }
    }
    false
}

/// Raison pour laquelle le bâtiment ne fonctionne pas, ou `None` s'il fonctionne.
pub fn civic_problem(
    b: &CivicBuilding,
    services: &[u8],
    roads: &[u8],
    size: usize,
    stock: Option<&[u8]>,
    modules: &[u8],
) -> Option<&'static str> {
    let i = b.y as usize * size + b.x as usize;
    if services[i] & service::POWER == 0 {
        return Some("Pas de courant");
    }
    if !touches_road(b.t, b.x, b.y, roads, size) {
        return Some("Aucune route ne le dessert");
    }
    if b.t == st::LANDFILL {
        if let Some(stock) = stock {
            let burns = modules[i] & INCINERATOR != 0;
            if !burns && stock[i] >= LANDFILL_FULL {
                return Some("Décharge pleine");
            }
        }
    }
    None
}

/// Tous les bâtiments de service, repérés par leur tuile d'origine.
pub fn civic_buildings(structures: &[u8], modules: &[u8], size: usize) -> Vec<CivicBuilding> {
    let mut out = Vec::new();
    for (i, &v) in structures.iter().enumerate() {
        if v == 0 || (v & 15) != 0 {
            continue;
        }
        let t = structure_type(v);
        if !is_civic(t) {
            continue;
        }
        out.push(CivicBuilding {
            t,
            x: (i % size) as i64,
            y: (i / size) as i64,
            modules: modules[i],
        });
    }
    out
}

/// Couverture des services : CIVIC_COUNT grilles de size² octets mises bout à bout.
pub fn compute_coverage(
    structures: &[u8],
    modules: &[u8],
    services: &[u8],
    roads: &[u8],
    size: usize,
    stock: Option<&[u8]>,
    funding: &[f64; CIVIC_STRUCTURES.len()],
) -> Vec<u8> {
    let n = size * size;
    let mut out = vec![0u8; CIVIC_COUNT * n];
    for b in civic_buildings(structures, modules, size) {
        if civic_problem(&b, services, roads, size, stock, modules).is_some() {
            continue;
        }
        let s = civic_stats(b.t, b.modules);
        let (mut radius, mut strength) = (s.radius, s.strength);
        // Budget poste par poste (hôtel de ville niveau 3) : un service mieux payé couvre mieux.
        let pct = CIVIC_STRUCTURES
            .iter()
            .position(|&c| c == b.t)
            .map(|k| funding[k])
            .unwrap_or(100.0);
        if pct != 100.0 {
            let (fs, fr) = crate::cityhall::funding_effect(pct);
            strength = (strength * fs).min(100.0);
            radius *= fr;
        }
        let half = structure_spec(b.t).unwrap().size as f64 / 2.0;
        let cx = b.x as f64 + half;
        let cy = b.y as f64 + half;
        let base = civic_spec(b.t).unwrap().service * n;
        let r = radius.ceil();
        let sz = size as f64;
        let y_start = (cy - r).floor().max(0.0) as i64;
        let y_end = (cy + r).ceil().min(sz) as i64;
        let x_start = (cx - r).floor().max(0.0) as i64;
        let x_end = (cx + r).ceil().min(sz) as i64;
        for y in y_start..y_end {
            for x in x_start..x_end {
                let d = hypot(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy);
                if d > radius {
                    continue;
                }
                let f = if d <= radius / 2.0 {
                    1.0
                } else {
                    1.0 - (0.6 * (d - radius / 2.0)) / (radius / 2.0)
                };
                let v = round(strength * f);
                let k = base + y as usize * size + x as usize;
                if v > out[k] as f64 {
                    out[k] = v as u8;
                }
            }
        }
    }
    out
}

/// Valeur du terrain de chaque tuile (0 à 100), d'après la couverture des services.
pub fn compute_land_value(coverage: &[u8], size: usize) -> Vec<u8> {
    let n = size * size;
    let mut out = vec![0u8; n];
    for (i, o) in out.iter_mut().enumerate() {
        let mut v = BASE_LAND_VALUE;
        for (s, w) in VALUE_WEIGHTS.iter().enumerate() {
            v += coverage[s * n + i] as f64 * w;
        }
        *o = round(v).min(100.0) as u8;
    }
    out
}
