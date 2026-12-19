//! Croissance des bâtiments et demande RCI.

use crate::consts::*;
use crate::js::Rng;

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize)]
pub struct CityStats {
    pub population: f64,
    #[serde(rename = "commercialJobs")]
    pub commercial_jobs: f64,
    #[serde(rename = "industrialJobs")]
    pub industrial_jobs: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize)]
pub struct Demand {
    pub r: f64,
    pub c: f64,
    pub i: f64,
}

pub fn city_stats(zones: &[u8], buildings: &[u8]) -> CityStats {
    let mut s = CityStats::default();
    for k in 0..zones.len() {
        let level = buildings[k];
        if level == 0 {
            continue;
        }
        let z = zones[k];
        let n = capacity(z, level);
        match z {
            zone::RESIDENTIAL => s.population += n,
            zone::COMMERCIAL => s.commercial_jobs += n,
            zone::INDUSTRIAL => s.industrial_jobs += n,
            _ => {}
        }
    }
    s
}

#[derive(Clone, Copy, Debug, Default)]
pub struct RegionalDemand {
    pub jobs: f64,
    pub workers: f64,
    pub trade_c: f64,
    pub trade_i: f64,
}

/// Part des habitants qui travaillent.
pub const WORKER_SHARE: f64 = 0.5;
/// Emplois commerciaux et industriels visés par habitant. Leur somme doit
/// égaler `WORKER_SHARE` : avec moins (0,18 + 0,30 = 0,48 auparavant), la
/// demande R et la demande C/I ne pouvaient plus être positives ensemble
/// au-delà d'environ 5 000 habitants, et la ville se figeait.
pub const COMMERCIAL_PER_HAB: f64 = 0.18;
pub const INDUSTRIAL_PER_HAB: f64 = WORKER_SHARE - COMMERCIAL_PER_HAB;

pub fn compute_demand(s: &CityStats, region: &RegionalDemand) -> Demand {
    let workers = s.population * WORKER_SHARE;
    let jobs = s.commercial_jobs + s.industrial_jobs;
    let r = jobs + region.jobs - workers + 60.0;
    let c = s.population * COMMERCIAL_PER_HAB - s.commercial_jobs + 10.0 + region.trade_c;
    let i = s.population * INDUSTRIAL_PER_HAB + region.workers * 0.6 - s.industrial_jobs
        + 30.0
        + region.trade_i;
    let squash = |v: f64| crate::js::tanh(v / 80.0);
    Demand {
        r: squash(r),
        c: squash(c),
        i: squash(i),
    }
}

pub fn demand_for(z: u8, d: &Demand) -> f64 {
    match z {
        zone::RESIDENTIAL => d.r,
        zone::COMMERCIAL => d.c,
        zone::INDUSTRIAL => d.i,
        _ => 0.0,
    }
}

/// Une rue ou une avenue se trouve-t-elle à moins de ROAD_REACH tuiles ?
pub fn has_road_access(roads: &[u8], x: i64, y: i64, size: usize) -> bool {
    for dy in -ROAD_REACH..=ROAD_REACH {
        for dx in -ROAD_REACH..=ROAD_REACH {
            let nx = x + dx;
            let ny = y + dy;
            if in_bounds(nx, ny, size) && serves_buildings(roads[ny as usize * size + nx as usize])
            {
                return true;
            }
        }
    }
    false
}

pub const DECLINE_LAND_VALUE: f64 = 35.0;

#[derive(Default)]
pub struct GrowthResult {
    pub building_changes: Vec<i32>,
    pub tree_changes: Vec<i32>,
}

/// Règles locales lues tuile par tuile pendant la croissance.
pub trait GrowthRules {
    fn blocked(&self, i: usize) -> bool;
    fn demand_bias(&self, i: usize, z: u8) -> f64;
    fn max_level(&self, i: usize) -> u8;
    fn dense_value(&self, i: usize) -> f64;
    /// Une usine de niveau 3 peut-elle passer high-tech ici (écoles, valeur du terrain, ville) ?
    fn tech_ok(&self, _i: usize) -> bool {
        false
    }
}

/// Industrie high-tech : une usine de niveau 3 devient un site high-tech (laboratoires, centres
/// de données, électronique) si la case est bien desservie par les écoles, que le terrain vaut
/// cher et que la ville a assez d'habitants pour fournir des ingénieurs. Moins d'emplois, très
/// peu de pollution, et une valeur ajoutée taxée en plus (ligne du budget).
pub const TECH_SCHOOL: f64 = 35.0;
pub const TECH_LAND_VALUE: f64 = 55.0;
pub const TECH_POPULATION: f64 = 2000.0;
/// Chance par tirage qu'une usine qui remplit les conditions passe high-tech.
pub const TECH_RATE: f64 = 0.08;
/// Valeur ajoutée : part de l'impôt industriel payée en plus par un emploi high-tech.
pub const TECH_TAX: f64 = 1.0;

pub struct GrowthInput<'a> {
    pub size: usize,
    pub zones: &'a [u8],
    pub roads: &'a [u8],
    pub services: &'a [u8],
    pub land_value: &'a [u8],
}

/// Fait évoluer un échantillon de tuiles zonées (voir `growthStep`).
pub fn growth_step(
    w: &GrowthInput,
    buildings: &mut [u8],
    trees: &mut [u8],
    rules: &dyn GrowthRules,
    demand: &Demand,
    rng: &mut Rng,
    samples: usize,
) -> GrowthResult {
    let mut out = GrowthResult::default();
    let n = (w.size * w.size) as f64;
    for _ in 0..samples {
        let i = (rng.next() * n).floor() as usize;
        let z = w.zones[i];
        if z == 0 || rules.blocked(i) {
            continue;
        }
        let level = buildings[i];
        let svc = w.services[i];
        let powered = svc & service::POWER != 0;
        let watered = svc & service::WATER != 0;
        let x = (i % w.size) as i64;
        let y = (i / w.size) as i64;
        let road = has_road_access(w.roads, x, y, w.size);
        let d = demand_for(z, demand) + rules.demand_bias(i, z);
        let value = w.land_value[i] as f64;
        let attract = 0.5 + value / 100.0;
        let dense_value = rules.dense_value(i);
        let dense = value >= dense_value;
        let decline_value = DECLINE_LAND_VALUE.min(dense_value);
        let top = rules.max_level(i);
        let mut next = level;
        if z == zone::INDUSTRIAL && level == TECH_LEVEL {
            // Site high-tech : redescend au niveau 3 s'il perd ses atouts, comme une usine sinon.
            if !powered || !road || d < -0.3 {
                if rng.next() < 0.25 {
                    next = MAX_LEVEL;
                }
            } else if (!rules.tech_ok(i) || top < MAX_LEVEL) && rng.next() < 0.05 {
                next = MAX_LEVEL;
            }
        } else if !powered || !road || d < -0.3 {
            if level > 0 && rng.next() < 0.25 {
                next = level - 1;
            }
        } else if level > top {
            if rng.next() < 0.05 {
                next = level - 1;
            }
        } else if level == MAX_LEVEL && value < decline_value {
            if rng.next() < 0.05 {
                next = level - 1;
            }
        } else if z == zone::INDUSTRIAL
            && level == MAX_LEVEL
            && top >= MAX_LEVEL
            && watered
            && d > -0.3
            && rules.tech_ok(i)
        {
            if rng.next() < TECH_RATE {
                next = TECH_LEVEL;
            }
        } else if d > 0.0
            && level < top
            && (level == 0 || watered)
            && (level < MAX_LEVEL - 1 || dense)
            && rng.next() < d * 0.6 * attract
        {
            next = level + 1;
        }
        if next == level {
            continue;
        }
        buildings[i] = next;
        out.building_changes.push(i as i32);
        out.building_changes.push(next as i32);
        if next > 0 && trees[i] != 0 {
            trees[i] = 0;
            out.tree_changes.push(i as i32);
            out.tree_changes.push(0);
        }
    }
    out
}
