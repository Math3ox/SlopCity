//! Filières industrielles selon le terrain : la carte cache des ressources (forêts à exploiter,
//! terres agricoles, gisements de pierre et de sable). Une usine posée sur une ressource, ou à
//! `REACH` cases d'elle, en devient la filière : scierie, agroalimentaire, carrière.
//!
//! - La zone industrielle pousse plus vite sur une ressource (`RESOURCE_BIAS`).
//! - Chaque filière exporte sa production : recette par emploi (`EXPORT`), une fois et demie plus
//!   si le port fluvial ou la gare de fret l'expédie (usine à portée de l'un d'eux).
//! - Les ressources sont tirées de la graine et du terrain : rien à sauvegarder.
//!
//! Le bois vient des forêts d'origine de la carte (pas des arbres restants) : raser la forêt pour
//! bâtir la scierie ne fait pas disparaître la filière.

use serde::Serialize;

use crate::consts::*;
use crate::js::{round, to_i32, Rng};
use crate::mapgen::{generate_trees, value_noise};
use crate::sim::Simulation;

pub const NONE: u8 = 0;
pub const WOOD: u8 = 1;
pub const FARM: u8 = 2;
pub const STONE: u8 = 3;
pub const KINDS: [u8; 3] = [WOOD, FARM, STONE];

/// Distance (cases, carré) à laquelle une usine profite d'une ressource.
pub const REACH: i64 = 1;
/// Demande en plus pour une zone industrielle sur une ressource.
pub const RESOURCE_BIAS: f64 = 0.2;
/// Exportations : § par emploi de la filière et par mois.
pub const EXPORT: f64 = 0.08;
/// Multiplicateur des exportations expédiées par le port fluvial.
pub const PORT_BONUS: f64 = 1.5;

pub fn name(kind: u8) -> &'static str {
    match kind {
        WOOD => "Scieries et bois",
        FARM => "Agroalimentaire",
        STONE => "Carrières et matériaux",
        _ => "",
    }
}

/// Carte des ressources (un octet par case), à partir de la graine et du terrain.
pub fn resource_map(seed: f64, terrain: &[u8], size: usize) -> Vec<u8> {
    let forest = generate_trees(seed, terrain, size);
    let mut rng = Rng::from_u32((to_i32(seed) ^ 0x0f17e5) as u32);
    let fertile = value_noise(size, 16, &mut rng);
    let rock_c = value_noise(size, 12, &mut rng);
    let rock_f = value_noise(size, 4, &mut rng);
    let mut out = vec![NONE; size * size];
    for i in 0..out.len() {
        let t = terrain[i];
        if t == terrain::WATER {
            continue;
        }
        let rock = rock_c[i] as f64 * 0.75 + rock_f[i] as f64 * 0.25;
        out[i] = if rock > 0.73 {
            STONE
        } else if t == terrain::GRASS && forest[i] >= 3 {
            WOOD
        } else if t == terrain::GRASS && fertile[i] > 0.68 {
            FARM
        } else {
            NONE
        };
    }
    out
}

/// Filière d'une case : ressource de la case, sinon la plus fréquente à `REACH` cases.
pub fn sector_at(resources: &[u8], size: usize, i: usize) -> u8 {
    if resources[i] != NONE {
        return resources[i];
    }
    let x = (i % size) as i64;
    let y = (i / size) as i64;
    let mut count = [0u32; 4];
    for dy in -REACH..=REACH {
        for dx in -REACH..=REACH {
            let (nx, ny) = (x + dx, y + dy);
            if in_bounds(nx, ny, size) {
                count[resources[ny as usize * size + nx as usize] as usize] += 1;
            }
        }
    }
    let mut best = NONE;
    for k in KINDS {
        if count[k as usize] > 0 && (best == NONE || count[k as usize] > count[best as usize]) {
            best = k;
        }
    }
    best
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Sector {
    pub kind: u8,
    pub name: &'static str,
    /// Emplois industriels de la filière.
    pub jobs: f64,
    /// Dont expédiés par le port fluvial ou la gare de fret.
    #[serde(rename = "portJobs")]
    pub port_jobs: f64,
    /// Exportations du mois (§).
    pub exports: f64,
}

/// Emplois et exportations de chaque filière.
pub fn sectors(sim: &Simulation) -> Vec<Sector> {
    let port = crate::freight::active_center(sim);
    let rail = crate::freight::rail_center(sim);
    let mut out: Vec<Sector> = KINDS
        .iter()
        .map(|&k| Sector {
            kind: k,
            name: name(k),
            ..Default::default()
        })
        .collect();
    for i in 0..sim.zones.len() {
        let level = sim.buildings[i];
        if level == 0 || sim.zones[i] != zone::INDUSTRIAL {
            continue;
        }
        let k = sector_at(&sim.resources, sim.size, i);
        if k == NONE {
            continue;
        }
        let jobs = capacity(zone::INDUSTRIAL, level);
        let s = &mut out[k as usize - 1];
        s.jobs += jobs;
        if crate::freight::shipped(port, rail, sim.size, i) {
            s.port_jobs += jobs;
        }
    }
    for s in &mut out {
        s.exports = round((s.jobs - s.port_jobs) * EXPORT + s.port_jobs * EXPORT * PORT_BONUS);
    }
    out
}
