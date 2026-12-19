//! Fret fluvial : un port fluvial posé au bord d'une eau navigable (reliée au bord de la carte)
//! fait venir des péniches qui emportent la production des usines voisines.
//!
//! Le port est un monument hors liste (genre `PORT`, après les monuments des paliers) : il occupe
//! 3 × 3 tuiles du calque `structures`, son quai est le côté de l'emprise qui touche le plus
//! d'eau. Desservi par une route, il donne :
//! - de la demande industrielle à toute la ville (marchés à l'export) ;
//! - un bonus de demande aux zones industrielles à moins de `RADIUS` tuiles ;
//! - des droits de quai au budget, selon les emplois industriels desservis.
//!
//! Un seul port par ville. Les péniches sont dessinées par l'affichage (BargeRenderer), qui
//! trouve leur chemin sur l'eau ; la simulation ne donne que leur nombre.
//!
//! La gare de fret (genre `RAIL`, 4 × 3) fait la même chose sans rivière : un embranchement
//! ferroviaire relié au réseau national, posé n'importe où pourvu qu'une route le dessert. Un peu
//! moins de capacité et de portée que le port ; les deux se cumulent.

use serde::Serialize;

use crate::consts::*;
use crate::progress::{landmark_origin, landmark_spec, reaches_road};
use crate::sim::Simulation;

/// Genre de monument du port fluvial (hors `LANDMARK_COUNT` : disponible dès le hameau).
pub const PORT: u8 = 7;
/// Côté de l'emprise 3 × 3 qui doit toucher l'eau : au moins autant de tuiles d'eau.
pub const MIN_QUAY_WATER: usize = 2;
/// Rayon (tuiles, depuis le centre du port) des usines desservies.
pub const RADIUS: f64 = 24.0;
/// Emplois industriels que le port peut desservir au plus.
pub const CAPACITY: f64 = 3000.0;
/// Droits de quai : § par emploi industriel desservi et par mois.
pub const FEE: f64 = 0.1;
/// Demande industrielle de la ville entière quand le port tourne à plein.
pub const DEMAND_I: f64 = 0.15;
/// Demande en plus pour une zone industrielle proche du port.
pub const LOCAL_BIAS: f64 = 0.25;
/// Emplois desservis par péniche (une péniche au moins dès que le port tourne).
pub const JOBS_PER_BARGE: f64 = 500.0;
pub const MAX_BARGES: u32 = 6;

/// Côtés : 0 = nord (y - 1), 1 = est (x + w), 2 = sud (y + h), 3 = ouest (x - 1).
pub fn side_tiles(o: (i64, i64), w: i64, h: i64, side: u8) -> Vec<(i64, i64)> {
    match side {
        0 => (o.0..o.0 + w).map(|x| (x, o.1 - 1)).collect(),
        1 => (o.1..o.1 + h).map(|y| (o.0 + w, y)).collect(),
        2 => (o.0..o.0 + w).map(|x| (x, o.1 + h)).collect(),
        _ => (o.1..o.1 + h).map(|y| (o.0 - 1, y)).collect(),
    }
}

fn is_water(terrain: &[u8], size: usize, (x, y): (i64, i64)) -> bool {
    in_bounds(x, y, size) && terrain[y as usize * size + x as usize] == terrain::WATER
}

/// Côté du quai : celui qui touche le plus d'eau (au moins `MIN_QUAY_WATER` tuiles).
pub fn quay_side(terrain: &[u8], size: usize, o: (i64, i64)) -> Option<u8> {
    let s = landmark_spec(PORT)?;
    let mut best: Option<(u8, usize)> = None;
    for side in 0..4u8 {
        let n = side_tiles(o, s.w, s.h, side)
            .into_iter()
            .filter(|&t| is_water(terrain, size, t))
            .count();
        if n >= MIN_QUAY_WATER && best.is_none_or(|b| n > b.1) {
            best = Some((side, n));
        }
    }
    best.map(|b| b.0)
}

/// L'eau devant le quai mène-t-elle au bord de la carte (rivière, lac ouvert) ?
pub fn navigable(terrain: &[u8], size: usize, o: (i64, i64), side: u8) -> bool {
    let Some(s) = landmark_spec(PORT) else {
        return false;
    };
    let mut seen = vec![false; size * size];
    let mut stack: Vec<(i64, i64)> = side_tiles(o, s.w, s.h, side)
        .into_iter()
        .filter(|&t| is_water(terrain, size, t))
        .collect();
    for &(x, y) in &stack {
        seen[y as usize * size + x as usize] = true;
    }
    let last = size as i64 - 1;
    while let Some((x, y)) = stack.pop() {
        if x == 0 || y == 0 || x == last || y == last {
            return true;
        }
        for (nx, ny) in [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)] {
            if is_water(terrain, size, (nx, ny)) {
                let i = ny as usize * size + nx as usize;
                if !seen[i] {
                    seen[i] = true;
                    stack.push((nx, ny));
                }
            }
        }
    }
    false
}

/// Raison de refuser un port à cet endroit (eau, navigabilité), en plus des règles des monuments.
pub fn placement_problem(terrain: &[u8], size: usize, o: (i64, i64)) -> Option<String> {
    let Some(side) = quay_side(terrain, size, o) else {
        return Some("Le quai doit border l’eau (un côté entier ou presque)".into());
    };
    if !navigable(terrain, size, o, side) {
        return Some("Cette eau ne mène nulle part : posez le port sur la rivière".into());
    }
    None
}

pub fn port_origin(sim: &Simulation) -> Option<(i64, i64)> {
    landmark_origin(&sim.structures, sim.size, PORT)
}

/// Centre du port, s'il tourne (route, quai navigable).
pub fn active_center(sim: &Simulation) -> Option<(f64, f64)> {
    let o = port_origin(sim)?;
    let s = landmark_spec(PORT)?;
    let side = quay_side(&sim.terrain, sim.size, o)?;
    if !reaches_road(sim, PORT, o) || !navigable(&sim.terrain, sim.size, o, side) {
        return None;
    }
    Some((o.0 as f64 + s.w as f64 / 2.0, o.1 as f64 + s.h as f64 / 2.0))
}

/// Une tuile est-elle à portée du port (centre donné) ?
#[inline]
pub fn in_reach(center: (f64, f64), size: usize, i: usize) -> bool {
    let x = (i % size) as f64 + 0.5;
    let y = (i / size) as f64 + 0.5;
    let (dx, dy) = (x - center.0, y - center.1);
    dx * dx + dy * dy <= RADIUS * RADIUS
}

/// État du port fluvial, envoyé à l'affichage et au panneau.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Freight {
    /// Un port est posé.
    pub built: bool,
    /// Il tourne (desservi par une route, eau navigable).
    pub active: bool,
    /// Côté du quai (0 n, 1 e, 2 s, 3 o), pour le dessin.
    #[serde(rename = "quaySide")]
    pub quay_side: u8,
    /// Emplois industriels desservis (plafonnés à `CAPACITY`).
    #[serde(rename = "servedJobs")]
    pub served_jobs: f64,
    /// Péniches à faire naviguer.
    pub barges: u32,
    /// Droits de quai du mois (§) et entretien.
    pub income: f64,
    pub upkeep: f64,
    /// Demande industrielle ajoutée à la ville.
    #[serde(rename = "demandI")]
    pub demand_i: f64,
}

pub fn freight(sim: &Simulation) -> Freight {
    let Some(o) = port_origin(sim) else {
        return Freight::default();
    };
    let upkeep = landmark_spec(PORT).map(|s| s.upkeep).unwrap_or(0.0);
    let side = quay_side(&sim.terrain, sim.size, o);
    let mut f = Freight {
        built: true,
        quay_side: side.unwrap_or(0),
        upkeep,
        ..Freight::default()
    };
    let Some(center) = active_center(sim) else {
        return f;
    };
    let mut jobs = 0.0;
    for i in 0..sim.zones.len() {
        let level = sim.buildings[i];
        if level == 0 || sim.zones[i] != zone::INDUSTRIAL || !in_reach(center, sim.size, i) {
            continue;
        }
        jobs += capacity(zone::INDUSTRIAL, level);
    }
    let served = jobs.min(CAPACITY);
    let load = served / CAPACITY;
    f.active = true;
    f.served_jobs = served;
    f.barges = ((served / JOBS_PER_BARGE).ceil() as u32).clamp(1, MAX_BARGES);
    f.income = crate::js::round(served * FEE);
    // La moitié de la demande vient du port lui-même (les armateurs cherchent du fret), le reste
    // grandit avec l'activité.
    f.demand_i = DEMAND_I * (0.5 + 0.5 * load);
    f
}

// ------------------------------------------------------------------ gare de fret

/// Genre de monument de la gare de fret (hors `LANDMARK_COUNT`).
pub const RAIL: u8 = 8;
pub const RAIL_RADIUS: f64 = 20.0;
pub const RAIL_CAPACITY: f64 = 2500.0;
pub const RAIL_FEE: f64 = 0.08;
pub const RAIL_DEMAND_I: f64 = 0.12;
pub const RAIL_LOCAL_BIAS: f64 = 0.2;

/// Centre de la gare de fret, si elle est desservie par une route.
pub fn rail_center(sim: &Simulation) -> Option<(f64, f64)> {
    let o = landmark_origin(&sim.structures, sim.size, RAIL)?;
    let s = landmark_spec(RAIL)?;
    if !reaches_road(sim, RAIL, o) {
        return None;
    }
    Some((o.0 as f64 + s.w as f64 / 2.0, o.1 as f64 + s.h as f64 / 2.0))
}

#[inline]
pub fn in_rail_reach(center: (f64, f64), size: usize, i: usize) -> bool {
    let x = (i % size) as f64 + 0.5;
    let y = (i / size) as f64 + 0.5;
    let (dx, dy) = (x - center.0, y - center.1);
    dx * dx + dy * dy <= RAIL_RADIUS * RAIL_RADIUS
}

/// État de la gare de fret (même forme que le port ; `barges` = trains par mois, pour l'affichage).
pub fn rail(sim: &Simulation) -> Freight {
    if landmark_origin(&sim.structures, sim.size, RAIL).is_none() {
        return Freight::default();
    }
    let mut f = Freight {
        built: true,
        upkeep: landmark_spec(RAIL).map(|s| s.upkeep).unwrap_or(0.0),
        ..Freight::default()
    };
    let Some(center) = rail_center(sim) else {
        return f;
    };
    let mut jobs = 0.0;
    for i in 0..sim.zones.len() {
        let level = sim.buildings[i];
        if level == 0 || sim.zones[i] != zone::INDUSTRIAL || !in_rail_reach(center, sim.size, i) {
            continue;
        }
        jobs += capacity(zone::INDUSTRIAL, level);
    }
    let served = jobs.min(RAIL_CAPACITY);
    f.active = true;
    f.served_jobs = served;
    f.barges = ((served / JOBS_PER_BARGE).ceil() as u32).clamp(1, MAX_BARGES);
    f.income = crate::js::round(served * RAIL_FEE);
    f.demand_i = RAIL_DEMAND_I * (0.5 + 0.5 * served / RAIL_CAPACITY);
    f
}

/// La case est-elle expédiée par le port ou par la gare (pour les exportations des filières) ?
pub fn shipped(port: Option<(f64, f64)>, rail: Option<(f64, f64)>, size: usize, i: usize) -> bool {
    port.is_some_and(|c| in_reach(c, size, i)) || rail.is_some_and(|c| in_rail_reach(c, size, i))
}
