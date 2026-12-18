//! Électricité, eau et bâtiments : placement, propagation des réseaux.

use crate::consts::*;
use crate::js::round;

/// Tuiles de l'emprise d'un bâtiment posé avec son coin en (x, y).
pub fn footprint(t: u8, x: i64, y: i64) -> Vec<(i64, i64)> {
    let n = structure_spec(t).map(|s| s.size).unwrap_or(0);
    let mut out = Vec::with_capacity((n * n) as usize);
    for dy in 0..n {
        for dx in 0..n {
            out.push((x + dx, y + dy));
        }
    }
    out
}

/// Raison pour laquelle on ne peut pas poser ce bâtiment ici, ou `None`.
pub fn placement_problem(
    t: u8,
    x: i64,
    y: i64,
    terrain_grid: &[u8],
    roads: &[u8],
    structures: &[u8],
    size: usize,
) -> Option<&'static str> {
    let tiles = footprint(t, x, y);
    let mut water = 0;
    for &(tx, ty) in &tiles {
        if !in_bounds(tx, ty, size) {
            return Some("Hors de la carte");
        }
        let i = ty as usize * size + tx as usize;
        if terrain_grid[i] == terrain::WATER {
            water += 1;
            if t == st::DAM {
                continue;
            }
            return Some("Impossible sur l’eau");
        }
        if roads[i] != 0 {
            return Some("Une route est sur le passage");
        }
        if structures[i] != 0 {
            return Some("Un bâtiment est déjà là");
        }
    }
    if t == st::DAM && water < 6 {
        return Some("Le barrage se pose en travers d’une rivière");
    }
    if t == st::DAM && tiles.len() - water < 3 {
        return Some("Le barrage doit s’appuyer sur la berge");
    }
    if t == st::WATER_PUMP {
        let near = tiles.iter().any(|&(tx, ty)| {
            [(tx + 1, ty), (tx - 1, ty), (tx, ty + 1), (tx, ty - 1)]
                .iter()
                .any(|&(nx, ny)| {
                    in_bounds(nx, ny, size)
                        && terrain_grid[ny as usize * size + nx as usize] == terrain::WATER
                })
        });
        if !near {
            return Some("La pompe doit toucher l’eau");
        }
    }
    None
}

/// Une ligne électrique ou un tuyau peut-il passer sur cette tuile ?
pub fn can_lay_net(
    bit: u8,
    x: i64,
    y: i64,
    terrain_grid: &[u8],
    structures: &[u8],
    size: usize,
) -> bool {
    if !in_bounds(x, y, size) {
        return false;
    }
    let i = y as usize * size + x as usize;
    if structures[i] != 0 {
        return false;
    }
    bit == net::WATER_PIPE || terrain_grid[i] != terrain::WATER
}

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize)]
pub struct NetworkStats {
    pub capacity: f64,
    pub demand: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub imported: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exported: Option<f64>,
}

/// Électricité ou eau échangée avec les villes voisines.
#[derive(Clone, Debug, Default)]
pub struct ExtraSupply {
    pub sources: Vec<usize>,
    pub imported: f64,
    pub exported: f64,
}

pub struct ServiceResult {
    pub service: Vec<u8>,
    pub power: NetworkStats,
    pub water: NetworkStats,
}

/// Propage l'électricité et l'eau depuis les bâtiments producteurs (voir `computeServices`).
#[allow(clippy::too_many_arguments)]
pub fn compute_services(
    nets: &[u8],
    zones: &[u8],
    structures: &[u8],
    modules: &[u8],
    size: usize,
    roads: &[u8],
    extra: Option<&(ExtraSupply, ExtraSupply)>,
    wind_power: f64,
) -> ServiceResult {
    let n = size * size;
    let mut service = vec![0u8; n];
    let mut one = |svc: u8, line_bit: u8, ext: Option<&ExtraSupply>| -> NetworkStats {
        let mut sources = Vec::new();
        let mut capacity = 0.0;
        for (i, &v) in structures.iter().enumerate() {
            if v == 0 || (v & 15) != 0 {
                continue;
            }
            let t = structure_type(v);
            // Une décharge avec incinérateur produit un peu d'électricité en brûlant les ordures.
            if t == st::LANDFILL {
                if svc == service::POWER && modules.get(i).copied().unwrap_or(0) & INCINERATOR != 0
                {
                    capacity += INCINERATOR_POWER;
                    sources.push(i);
                }
                continue;
            }
            let Some(spec) = structure_spec(t) else {
                continue;
            };
            if spec.service != svc {
                continue;
            }
            // Les éoliennes produisent selon le vent de la semaine.
            capacity += if t == st::WIND_TURBINE {
                round(spec.capacity * wind_power)
            } else {
                spec.capacity
            };
            sources.push(i);
        }
        let exported = ext.map(|e| e.exported).unwrap_or(0.0).min(capacity);
        let mut demand = exported;
        for &z in zones {
            if z != 0 {
                demand += 1.0;
            }
        }
        let conducts = |i: usize| {
            (nets[i] & line_bit) != 0
                || zones[i] != 0
                || structures[i] != 0
                || serves_buildings(roads[i])
        };
        let mut seen = vec![false; n];
        let mut queue: Vec<usize> = Vec::new();
        for &s in &sources {
            let ox = (s % size) as i64;
            let oy = (s / size) as i64;
            let t = structure_type(structures[s]);
            for (tx, ty) in footprint(t, ox, oy) {
                // Comme en TypeScript, une emprise qui dépasse du bord n'existe pas.
                let i = ty * size as i64 + tx;
                if i < 0 || i as usize >= n {
                    continue;
                }
                let i = i as usize;
                if !seen[i] {
                    seen[i] = true;
                    queue.push(i);
                }
            }
        }
        if let Some(e) = ext {
            if e.imported > 0.0 {
                capacity += e.imported;
                for &i in &e.sources {
                    if !seen[i] {
                        seen[i] = true;
                        queue.push(i);
                    }
                }
            }
        }
        let mut budget = capacity - exported;
        let mut head = 0;
        while head < queue.len() {
            let i = queue[head];
            head += 1;
            if zones[i] != 0 {
                if budget <= 0.0 {
                    continue;
                }
                budget -= 1.0;
            }
            service[i] |= svc;
            let x = (i % size) as i64;
            let y = (i / size) as i64;
            for (nx, ny) in [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)] {
                if !in_bounds(nx, ny, size) {
                    continue;
                }
                let j = ny as usize * size + nx as usize;
                if seen[j] || !conducts(j) {
                    continue;
                }
                seen[j] = true;
                queue.push(j);
            }
        }
        match ext {
            Some(e) => NetworkStats {
                capacity,
                demand,
                imported: Some(e.imported),
                exported: Some(exported),
            },
            None => NetworkStats {
                capacity,
                demand,
                imported: None,
                exported: None,
            },
        }
    };
    let power = one(service::POWER, net::POWER_LINE, extra.map(|e| &e.0));
    let water = one(service::WATER, net::WATER_PIPE, extra.map(|e| &e.1));
    ServiceResult {
        service,
        power,
        water,
    }
}
