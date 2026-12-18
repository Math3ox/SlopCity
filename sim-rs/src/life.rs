//! Vie de la ville : incendies, délinquance, pollution, ordures et parcs.

use std::collections::HashMap;

use serde::Serialize;

use crate::civic::{civic_buildings, civic_problem, civic_stats, compute_land_value};
use crate::consts::*;
use crate::js::{hypot, round, Rng};
use crate::sim::Simulation;

pub const BURN_DAYS: u8 = 20;
pub const RUIN_DAYS: u8 = 90;
pub const FIRE_RISK: f64 = 1.0 / 30_000.0;
pub const LANDFILL_CAPACITY: f64 = 1_500_000.0;
const INCINERATED_SHARE: f64 = 0.15;
const CRIME_RATE: f64 = 0.003;
const WEEK: i64 = 7;
/// Distance (cases) jusqu'où les rejets d'une case vont à l'eau.
const WATER_REACH: i64 = 8;
/// Eaux usées d'une case habitée ou commerçante, par niveau.
const SEWAGE: f64 = 0.8;
/// Part de la pollution que la rivière emporte d'une case à la suivante.
const WATER_CARRY: f64 = 0.94;
/// Échelle de la pollution de l'eau (0 à 100).
const WATER_SCALE: f64 = 0.8;
/// Fumée qui reste avec les électrofiltres d'une centrale au charbon.
const FILTERED_SMOKE: f64 = 0.4;
/// Pollution qui reste dans l'eau du robinet après une usine de potabilisation.
const FILTERED_WATER: f64 = 0.15;

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.max(lo).min(hi)
}

/// Décalages (dx, dy, poids) autour d'une source.
type Kernel = Vec<(i64, i64, f32)>;

/// Panache de fumée de rayon r poussé par le vent : le cône s'allonge et glisse vers où va
/// l'air. `dir` = 0 à 7 (direction vers où va l'air, comme `wind_vector`), `force` = 0 (calme)
/// à 3 (grand vent). La fumée totale reste la même : un panache étiré est moins concentré.
fn plume(r: i64, dir: u8, force: u8) -> Vec<(i64, i64, f32)> {
    let base = cone(r);
    if force == 0 {
        return base;
    }
    let f = force as f64;
    let (ux, uy) = crate::weather::wind_vector((dir + 4) & 7);
    let shift = r as f64 * 0.28 * f;
    let along = 1.0 + 0.3 * f;
    let across = 1.0 - 0.08 * f;
    let reach = (r as f64 * along + shift).ceil() as i64 + 1;
    let mut out = Vec::new();
    for dy in -reach..=reach {
        for dx in -reach..=reach {
            let a = dx as f64 * ux + dy as f64 * uy - shift;
            let c = -(dx as f64) * uy + dy as f64 * ux;
            let d = hypot(a / along, c / across);
            if d > r as f64 + 0.01 {
                continue;
            }
            out.push((dx, dy, (1.0 - d / (r as f64 + 1.0)) as f32));
        }
    }
    let total = |k: &[(i64, i64, f32)]| k.iter().map(|e| e.2 as f64).sum::<f64>();
    let scale = total(&base) / total(&out).max(1e-6);
    for e in &mut out {
        e.2 = (e.2 as f64 * scale) as f32;
    }
    out
}

/// Décalages (dx, dy, poids) d'un noyau conique de rayon r.
fn cone(r: i64) -> Vec<(i64, i64, f32)> {
    let mut out = Vec::new();
    for dy in -r..=r {
        for dx in -r..=r {
            let d = hypot(dx as f64, dy as f64);
            if d > r as f64 + 0.01 {
                continue;
            }
            out.push((dx, dy, (1.0 - d / (r as f64 + 1.0)) as f32));
        }
    }
    out
}

fn crimes_of(z: u8) -> [&'static str; 3] {
    match z {
        zone::COMMERCIAL => [
            "Vol à l’étalage",
            "Vol à l’arraché",
            "Braquage de la supérette",
        ],
        zone::INDUSTRIAL => ["Vol de matériel", "Vol de câbles de cuivre", "Vandalisme"],
        _ => ["Cambriolage", "Voiture fracturée", "Tags sur la façade"],
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct CityEvent {
    pub kind: &'static str,
    pub tile: usize,
    pub text: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct LifeStats {
    pub fires: f64,
    pub burned: f64,
    pub crimes: f64,
    pub arrests: f64,
    #[serde(rename = "garbageTiles")]
    pub garbage_tiles: f64,
    pub pollution: f64,
    /// Pollution moyenne des cases d'eau (0 à 100).
    #[serde(rename = "waterPollution")]
    pub water_pollution: f64,
    /// Pollution de l'eau du robinet (0 à 100), moyenne des pompes.
    #[serde(rename = "tapWater")]
    pub tap_water: f64,
    /// Part des eaux usées traitées par les stations d'épuration (%).
    #[serde(rename = "sewageTreated")]
    pub sewage_treated: f64,
    /// Vent de la semaine qui pousse les fumées : vers où (0 nord, 2 est…) et force (0 à 3).
    #[serde(rename = "windTo")]
    pub wind_to: f64,
    #[serde(rename = "windForce")]
    pub wind_force: f64,
}

#[derive(Default)]
pub struct LifeStepResult {
    pub building_changes: Vec<i32>,
    pub ruin_changes: Vec<i32>,
    pub coverage_changed: bool,
    pub layers_changed: bool,
}

pub struct CityLife {
    pub fire: Vec<u8>,
    pub ruins: Vec<u8>,
    pub garbage: Vec<u8>,
    pub stock: Vec<u8>,
    pub crime: Vec<u8>,
    pub pollution: Vec<u8>,
    /// Pollution de l'eau (sur les cases d'eau).
    pub water: Vec<u8>,
    /// Odeur de l'eau sale sur les berges (jusqu'à deux cases de l'eau).
    pub shore: Vec<u8>,
    pub parks: Vec<u8>,
    pub version: u32,
    pub stats: LifeStats,
    pub events: Vec<CityEvent>,
    fill: HashMap<usize, f64>,
    rng: Rng,
    size: usize,
    n: usize,
    kernels: HashMap<(i64, u8, u8), Kernel>,
}

impl Default for CityLife {
    fn default() -> Self {
        CityLife::new(0, 0.0)
    }
}

impl CityLife {
    pub fn new(size: usize, seed: f64) -> Self {
        let n = size * size;
        CityLife {
            fire: vec![0; n],
            ruins: vec![0; n],
            garbage: vec![0; n],
            stock: vec![0; n],
            crime: vec![0; n],
            pollution: vec![0; n],
            water: vec![0; n],
            shore: vec![0; n],
            parks: vec![0; n],
            version: 0,
            stats: LifeStats::default(),
            events: Vec::new(),
            fill: HashMap::new(),
            rng: Rng::new(seed * 31_337.0 + 11.0),
            size,
            n,
            kernels: HashMap::new(),
        }
    }

    pub fn burning(&self) -> Vec<usize> {
        (0..self.n).filter(|&i| self.fire[i] != 0).collect()
    }

    pub fn blocks(&self, i: usize) -> bool {
        self.fire[i] > 0 || self.ruins[i] > 0
    }

    /// Bâtiments posés, démolis ou améliorés : parcs et décharges.
    pub fn structures_changed(&mut self, sim: &Simulation) {
        self.compute_parks(sim);
        let gone: Vec<usize> = self
            .fill
            .keys()
            .copied()
            .filter(|&o| structure_type(sim.structures[o]) != st::LANDFILL)
            .collect();
        for o in gone {
            self.fill.remove(&o);
            self.stock[o] = 0;
        }
    }

    /// Recalcule ce qui ne dépend que de l'état de la carte (après un chargement).
    pub fn compute_now(&mut self, sim: &Simulation) {
        self.compute_parks(sim);
        self.compute_crime(sim);
        self.compute_pollution(sim);
        self.update_stats(sim);
        self.version += 1;
    }

    /// Relit une grille d'une sauvegarde.
    pub fn load_layer(&mut self, name: &str, g: &[u8]) {
        if g.len() != self.n {
            return;
        }
        match name {
            "fire" => self.fire.copy_from_slice(g),
            "ruins" => self.ruins.copy_from_slice(g),
            "garbage" => self.garbage.copy_from_slice(g),
            "stock" => self.stock.copy_from_slice(g),
            _ => {}
        }
    }

    /// Remplissage des décharges d'après le calque `stock` (après le chargement des grilles).
    pub fn rebuild_fill(&mut self) {
        self.fill.clear();
        for i in 0..self.n {
            let s = self.stock[i];
            if s != 0 {
                self.fill
                    .insert(i, (s as f64 / LANDFILL_FULL as f64) * LANDFILL_CAPACITY);
            }
        }
    }

    /// Corrige la valeur du terrain : parcs (+), pollution, délinquance et ordures (−).
    pub fn adjust_land_value(&self, value: &mut [u8]) {
        for i in 0..self.n {
            let mut v = value[i] as f64;
            v += self.parks[i] as f64 * 0.25;
            v -= self.pollution[i] as f64 * 0.35;
            v -= self.crime[i] as f64 * 0.2;
            v -= self.shore[i] as f64 * 0.15;
            if self.garbage[i] >= GARBAGE_VISIBLE {
                v -= 12.0;
            }
            value[i] = clamp(round(v), 0.0, 100.0) as u8;
        }
    }

    /// Un jour passe.
    pub fn step(&mut self, sim: &mut Simulation, day: i64) -> LifeStepResult {
        self.events.clear();
        if day % 30 == 1 {
            self.stats.burned = 0.0;
            self.stats.crimes = 0.0;
            self.stats.arrests = 0.0;
        }
        let mut out = LifeStepResult::default();
        self.clear_ruins(sim, &mut out);
        self.fires(sim, &mut out);
        out.coverage_changed = self.collect_garbage(sim, day);
        self.crimes(sim);
        if day % WEEK == 0 {
            self.compute_crime(sim);
            self.compute_pollution(sim);
            self.update_stats(sim);
            self.version += 1;
            out.layers_changed = true;
        }
        self.stats.fires = self.fire.iter().filter(|&&f| f != 0).count() as f64;
        out
    }

    fn coverage(&self, sim: &Simulation, s: usize, i: usize) -> f64 {
        sim.coverage[s * self.n + i] as f64
    }

    fn fires(&mut self, sim: &mut Simulation, out: &mut LifeStepResult) {
        let size = self.size;
        let today = sim.weather.today;
        let (wx, wy) = crate::weather::wind_vector(today.dir);
        let wind = (wx * today.wind, wy * today.wind);
        for i in self.burning() {
            let c = self.coverage(sim, civic::FIRE, i) / 100.0;
            if self.rng.next() < 0.012 + 0.22 * c {
                self.fire[i] = 0;
                if c > 0.0 {
                    self.events.push(CityEvent {
                        kind: "out",
                        tile: i,
                        text: "Les pompiers ont éteint le feu".into(),
                    });
                }
                continue;
            }
            let days = self.fire[i] as u32 + 1;
            let x = (i % size) as i64;
            let y = (i / size) as i64;
            for (nx, ny) in [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)] {
                if !in_bounds(nx, ny, size) {
                    continue;
                }
                let j = ny as usize * size + nx as usize;
                if sim.buildings[j] == 0 || self.fire[j] != 0 || self.ruins[j] != 0 {
                    continue;
                }
                let cj = self.coverage(sim, civic::FIRE, j) / 100.0;
                // Le vent pousse les flammes : bien plus de risque sous le vent qu'au vent.
                let push = (nx - x) as f64 * wind.0 + (ny - y) as f64 * wind.1;
                let gust = (1.0 + 2.5 * push).max(0.2);
                if self.rng.next() < 0.012 * gust * (1.0 - 0.8 * cj) {
                    self.fire[j] = 1;
                }
            }
            if days > BURN_DAYS as u32 {
                self.fire[i] = 0;
                sim.buildings[i] = 0;
                self.ruins[i] = RUIN_DAYS;
                out.building_changes.extend([i as i32, 0]);
                out.ruin_changes.extend([i as i32, RUIN_DAYS as i32]);
                self.stats.burned += 1.0;
                self.events.push(CityEvent {
                    kind: "burned",
                    tile: i,
                    text: "Un bâtiment a brûlé".into(),
                });
            } else {
                self.fire[i] = days as u8;
            }
        }
        for i in 0..self.n {
            let level = sim.buildings[i];
            if level == 0 || self.fire[i] != 0 {
                continue;
            }
            let kind = if sim.zones[i] == zone::INDUSTRIAL && level != TECH_LEVEL {
                2.5
            } else {
                1.0
            };
            let c = self.coverage(sim, civic::FIRE, i) / 100.0;
            let rules = sim.district_rules.at(&sim.districts, i);
            let risk = FIRE_RISK
                * kind
                * (1.0 + 0.3 * (level as f64 - 1.0))
                * (1.0 - 0.8 * c)
                * rules.fire
                * sim.weather.fire_factor();
            if self.rng.next() < risk {
                self.fire[i] = 1;
                self.events.push(CityEvent {
                    kind: "fire",
                    tile: i,
                    text: "Incendie !".into(),
                });
            }
        }
    }

    fn clear_ruins(&mut self, sim: &Simulation, out: &mut LifeStepResult) {
        for i in 0..self.n {
            let r = self.ruins[i];
            if r == 0 {
                continue;
            }
            let next = if sim.zones[i] != 0 { r - 1 } else { 0 };
            self.ruins[i] = next;
            if next == 0 {
                out.ruin_changes.extend([i as i32, 0]);
            }
        }
        for i in 0..self.n {
            if self.fire[i] != 0 && sim.buildings[i] == 0 {
                self.fire[i] = 0;
            }
        }
    }

    /// Ramassage des ordures. Renvoie vrai si une décharge vient de se remplir.
    fn collect_garbage(&mut self, sim: &Simulation, day: i64) -> bool {
        let size = self.size;
        struct Center {
            origin: usize,
            x: f64,
            y: f64,
            burns: bool,
            r: f64,
        }
        let centers: Vec<Center> = civic_buildings(&sim.structures, &sim.modules, size)
            .into_iter()
            .filter(|b| {
                b.t == st::LANDFILL
                    && civic_problem(
                        b,
                        &sim.services,
                        &sim.roads,
                        size,
                        Some(&self.stock),
                        &sim.modules,
                    )
                    .is_none()
            })
            .map(|b| {
                let half = structure_spec(b.t).unwrap().size as f64 / 2.0;
                Center {
                    origin: b.y as usize * size + b.x as usize,
                    x: b.x as f64 + half,
                    y: b.y as f64 + half,
                    burns: b.modules & INCINERATOR != 0,
                    r: civic_stats(b.t, b.modules).radius,
                }
            })
            .collect();
        let mut exporter = sim.region.garbage_exporter(sim, &self.stock);
        for i in 0..self.n {
            let mut g = self.garbage[i] as f64;
            let level = sim.buildings[i];
            if sim.zones[i] == 0 {
                if g != 0.0 {
                    self.garbage[i] = 0;
                }
                continue;
            }
            if level != 0 && day % 2 == 0 {
                let mut bags = level as f64
                    + if sim.zones[i] == zone::INDUSTRIAL {
                        1.0
                    } else {
                        0.0
                    };
                let sorting = sim.district_rules.at(&sim.districts, i).garbage;
                if sorting < 1.0 {
                    bags = (bags * sorting + self.rng.next()).floor();
                }
                g = (g + bags).min(255.0);
            }
            let c = self.coverage(sim, civic::GARBAGE, i);
            if c > 0.0 && g > 0.0 && !centers.is_empty() {
                let take = g.min(2.0 + (c / 8.0).floor());
                g -= take;
                let x = (i % size) as f64 + 0.5;
                let y = (i / size) as f64 + 0.5;
                let mut best = &centers[0];
                let mut best_d = f64::INFINITY;
                for d in &centers {
                    let dist = hypot(d.x - x, d.y - y);
                    if dist < best_d && dist <= d.r {
                        best = d;
                        best_d = dist;
                    }
                }
                let added = take * if best.burns { INCINERATED_SHARE } else { 1.0 };
                *self.fill.entry(best.origin).or_insert(0.0) += added;
            } else if g > 0.0 && exporter.as_mut().is_some_and(|e| e.take(sim, i)) {
                g -= g.min(3.0);
            }
            self.garbage[i] = g as u8;
        }
        if let Some(imported) = sim.region.garbage_imports(sim, &self.stock) {
            if let Some(dump) = centers.iter().find(|d| d.origin == imported.0) {
                let units = imported.1 * if dump.burns { INCINERATED_SHARE } else { 1.0 };
                *self.fill.entry(dump.origin).or_insert(0.0) += units;
            }
        }
        let mut filled = false;
        for d in &centers {
            let units = self.fill.get(&d.origin).copied().unwrap_or(0.0);
            let s = (LANDFILL_FULL as f64)
                .min(((units / LANDFILL_CAPACITY) * LANDFILL_FULL as f64).floor());
            if s >= LANDFILL_FULL as f64 && self.stock[d.origin] < LANDFILL_FULL && !d.burns {
                filled = true;
                self.events.push(CityEvent {
                    kind: "full",
                    tile: d.origin,
                    text: "La décharge est pleine : construisez-en une autre ou un incinérateur"
                        .into(),
                });
            }
            self.stock[d.origin] = s as u8;
        }
        filled
    }

    fn compute_crime(&mut self, sim: &Simulation) {
        let n = self.n;
        let size = self.size;
        let base = compute_land_value(&sim.coverage, size);
        let actives = sim.stats.population * 0.5;
        let jobless = if actives > 0.0 {
            clamp(sim.population.unemployed / actives, 0.0, 1.0)
        } else {
            0.0
        };
        let mut raw = vec![0f32; n];
        let mut built = vec![false; n];
        for i in 0..n {
            let level = sim.buildings[i];
            if level == 0 {
                continue;
            }
            let z = sim.zones[i];
            let density = if z == zone::COMMERCIAL {
                7.0
            } else if z == zone::INDUSTRIAL {
                4.0
            } else {
                5.0
            };
            let mut v = density * level as f64;
            v += (55.0 - base[i] as f64).max(0.0) * 0.6;
            v += jobless * 40.0;
            if self.garbage[i] >= GARBAGE_VISIBLE {
                v += 8.0;
            }
            raw[i] = v as f32;
            built[i] = true;
        }
        let r: i64 = 2;
        for y in 0..size as i64 {
            for x in 0..size as i64 {
                let i = y as usize * size + x as usize;
                if !built[i] {
                    self.crime[i] = 0;
                    continue;
                }
                let mut sum = 0.0f64;
                let mut count = 0.0f64;
                for dy in -r..=r {
                    let yy = y + dy;
                    if yy < 0 || yy >= size as i64 {
                        continue;
                    }
                    for dx in -r..=r {
                        let xx = x + dx;
                        if xx < 0 || xx >= size as i64 {
                            continue;
                        }
                        let j = yy as usize * size + xx as usize;
                        if !built[j] {
                            continue;
                        }
                        sum += raw[j] as f64;
                        count += 1.0;
                    }
                }
                let v = 0.5 * raw[i] as f64 + (0.5 * sum) / count.max(1.0);
                let police = self.coverage(sim, civic::POLICE, i);
                let local = sim.district_rules.at(&sim.districts, i).crime;
                self.crime[i] = clamp(round((v - police * 0.85) * local), 0.0, 100.0) as u8;
            }
        }
    }

    fn crimes(&mut self, sim: &Simulation) {
        for i in 0..self.n {
            let c = self.crime[i];
            if c == 0 || sim.buildings[i] == 0 {
                continue;
            }
            if self.rng.next() >= (c as f64 / 100.0) * CRIME_RATE {
                continue;
            }
            let list = crimes_of(sim.zones[i]);
            let what = list[(self.rng.next() * list.len() as f64).floor() as usize];
            self.stats.crimes += 1.0;
            let police = self.coverage(sim, civic::POLICE, i) / 100.0;
            if self.rng.next() < police {
                self.stats.arrests += 1.0;
                self.events.push(CityEvent {
                    kind: "arrest",
                    tile: i,
                    text: format!("{what} : suspect arrêté"),
                });
            } else {
                self.events.push(CityEvent {
                    kind: "crime",
                    tile: i,
                    text: what.to_string(),
                });
            }
        }
    }

    /// Vent de la semaine pour les panaches : direction (0 à 7, vers où va l'air) et force (0 à 3).
    fn plume_wind(sim: &Simulation) -> (u8, u8, crate::weather::WeekAir) {
        // Semaine du dernier recalcul (tous les 7 jours), pour retrouver la même après un chargement.
        let week = sim.tick_count - sim.tick_count.rem_euclid(WEEK);
        let air = sim.weather.week_air(week);
        let m = hypot(air.vx, air.vy);
        let force = if m < 0.06 {
            0
        } else if m < 0.15 {
            1
        } else if m < 0.3 {
            2
        } else {
            3
        };
        let angle = air.vx.atan2(-air.vy);
        let to = (angle / std::f64::consts::FRAC_PI_4)
            .round()
            .rem_euclid(8.0) as u8;
        (to, force, air)
    }

    fn compute_pollution(&mut self, sim: &Simulation) {
        let size = self.size;
        let mut acc = vec![0f32; self.n];
        let (to, force, air) = Self::plume_wind(sim);
        self.stats.wind_to = to as f64;
        self.stats.wind_force = force as f64;
        for r in [1, 3, 4, 6, 7] {
            self.kernels
                .entry((r, to, force))
                .or_insert_with(|| plume(r, to, force));
        }
        // Air immobile : la fumée stagne. Pluie : elle lave l'air.
        let weather = if force == 0 { 1.2 } else { 1.0 } * (1.0 - (air.rain * 0.25).min(0.3));
        let kernels = &self.kernels;
        let mut emit = |x: i64, y: i64, s: f64, r: i64| {
            let s = s
                * weather
                * sim
                    .district_rules
                    .at(&sim.districts, y as usize * size + x as usize)
                    .pollution;
            for &(dx, dy, w) in &kernels[&(r, to, force)] {
                let xx = x + dx;
                let yy = y + dy;
                if xx < 0 || yy < 0 || xx >= size as i64 || yy >= size as i64 {
                    continue;
                }
                let j = yy as usize * size + xx as usize;
                acc[j] = (acc[j] as f64 + s * w as f64) as f32;
            }
        };
        let traffic = &sim.traffic.levels;
        let smoke = sim.city_hall.industry_pollution();
        for i in 0..self.n {
            let x = (i % size) as i64;
            let y = (i / size) as i64;
            let level = sim.buildings[i] as f64;
            let z = sim.zones[i];
            if level == TECH_LEVEL as f64 && z == zone::INDUSTRIAL {
                // Site high-tech : à peine plus qu'un commerce.
                emit(x, y, 1.0, 1);
            } else if level != 0.0 && z == zone::INDUSTRIAL {
                emit(x, y, 7.0 * level * smoke, 4);
            } else if level != 0.0 && z == zone::COMMERCIAL {
                emit(x, y, 0.6 * level, 1);
            }
            let t = if sim.roads[i] != 0 {
                traffic[i] as f64
            } else {
                0.0
            };
            if t > 40.0 {
                emit(x, y, (t / 255.0) * 8.0, 1);
            }
            if self.garbage[i] >= GARBAGE_VISIBLE {
                emit(x, y, 4.0, 1);
            }
            let v = sim.structures[i];
            if v == 0 {
                continue;
            }
            let t = structure_type(v);
            if t == st::COAL_PLANT {
                let (ox, oy) = structure_origin(v, x, y);
                let filtered = sim.modules[oy as usize * size + ox as usize] & ELECTROSTATIC != 0;
                emit(
                    x,
                    y,
                    if filtered {
                        12.0 * FILTERED_SMOKE
                    } else {
                        12.0
                    },
                    7,
                );
            } else if t == st::GRAND && v & 15 != crate::grand::UNIVERSITY {
                // Bruit et fumées des avions, des navires et des camions.
                emit(x, y, 3.0, 4);
            } else if t == st::LANDFILL {
                let (ox, oy) = structure_origin(v, x, y);
                let burns = sim.modules[oy as usize * size + ox as usize] & INCINERATOR != 0;
                emit(
                    x,
                    y,
                    if burns { 9.0 } else { 4.0 },
                    if burns { 6 } else { 3 },
                );
            }
        }
        for i in 0..self.n {
            let mut v = acc[i] as f64;
            v -= sim.trees[i] as f64 * 4.0;
            v -= self.parks[i] as f64 * 0.25;
            self.pollution[i] = clamp(round(v), 0.0, 100.0) as u8;
        }
        self.compute_water(sim);
    }

    /// Pollution de l'eau : eaux usées des maisons et des commerces, rejets des usines, jus des
    /// décharges et cendres des centrales vont à l'eau la plus proche, puis la rivière les
    /// emporte vers l'aval (vers +y, le sud) en les diluant. Les lacs les gardent.
    fn compute_water(&mut self, sim: &Simulation) {
        let size = self.size;
        let n = self.n;
        let water = |i: usize| sim.terrain[i] == terrain::WATER;
        // Eau la plus proche de chaque case (largeur d'abord depuis toutes les cases d'eau).
        let mut dist = vec![u8::MAX; n];
        let mut outlet = vec![usize::MAX; n];
        let mut queue = std::collections::VecDeque::new();
        for i in 0..n {
            if water(i) {
                dist[i] = 0;
                outlet[i] = i;
                queue.push_back(i);
            }
        }
        while let Some(i) = queue.pop_front() {
            if dist[i] as i64 >= WATER_REACH {
                continue;
            }
            let x = i % size;
            let y = i / size;
            let mut visit = |j: usize| {
                if dist[j] == u8::MAX {
                    dist[j] = dist[i] + 1;
                    outlet[j] = outlet[i];
                    queue.push_back(j);
                }
            };
            if x > 0 {
                visit(i - 1);
            }
            if x + 1 < size {
                visit(i + 1);
            }
            if y > 0 {
                visit(i - size);
            }
            if y + 1 < size {
                visit(i + size);
            }
        }

        // Ce que rejette chaque case, et les eaux usées traitées par les stations d'épuration.
        let mut sewage = 0.0;
        let mut treatment = 0.0;
        for i in 0..n {
            let v = sim.structures[i];
            if v != 0 && v & 15 == 0 && structure_type(v) == st::WATER_PUMP {
                if sim.modules[i] & SEWAGE_PLANT != 0 {
                    treatment += SEWAGE_CAPACITY;
                }
            } else if sim.buildings[i] != 0
                && matches!(sim.zones[i], zone::RESIDENTIAL | zone::COMMERCIAL)
            {
                sewage += sim.buildings[i] as f64;
            }
        }
        let treated = if sewage > 0.0 {
            (treatment / sewage).min(1.0)
        } else {
            1.0
        };
        let smoke = sim.city_hall.industry_pollution();
        let mut flux = vec![0f64; n];
        for i in 0..n {
            if outlet[i] == usize::MAX {
                continue;
            }
            let level = sim.buildings[i] as f64;
            let mut out = 0.0;
            match sim.zones[i] {
                zone::INDUSTRIAL if level > 0.0 => out += 3.0 * level * smoke,
                zone::RESIDENTIAL | zone::COMMERCIAL if level > 0.0 => {
                    out += SEWAGE * level * (1.0 - 0.9 * treated)
                }
                _ => {}
            }
            let v = sim.structures[i];
            match structure_type(v) {
                st::LANDFILL => out += 2.0,
                st::COAL_PLANT => out += 1.5,
                _ => {}
            }
            if out == 0.0 {
                continue;
            }
            let rules = sim.district_rules.at(&sim.districts, i);
            // Le sol filtre un peu ce qui vient de loin.
            let soil = 1.0 - dist[i] as f64 / (WATER_REACH as f64 + 2.0);
            flux[outlet[i]] += out * soil * rules.pollution;
        }

        // La rivière emporte tout vers l'aval, ligne par ligne.
        for y in 0..size.saturating_sub(1) {
            for x in 0..size {
                let i = y * size + x;
                if !water(i) || flux[i] == 0.0 {
                    continue;
                }
                let below = i + size;
                // Tout droit surtout, un peu en biais : le panache s'élargit vers l'aval.
                let mut targets = [(0usize, 0.0f64); 3];
                let mut total = 0.0;
                for (k, (dx, w)) in [(-1i64, 0.2), (0, 0.6), (1, 0.2)].into_iter().enumerate() {
                    let xx = x as i64 + dx;
                    if xx < 0 || xx >= size as i64 {
                        continue;
                    }
                    let j = below - x + xx as usize;
                    if water(j) {
                        targets[k] = (j, w);
                        total += w;
                    }
                }
                if total == 0.0 {
                    continue;
                }
                let carried = flux[i] * WATER_CARRY / total;
                for (j, w) in targets {
                    if w > 0.0 {
                        flux[j] += carried * w;
                    }
                }
            }
        }
        // Mélange d'une rive à l'autre et dans les lacs.
        for _ in 0..4 {
            let prev = flux.clone();
            for i in 0..n {
                if !water(i) {
                    continue;
                }
                let x = i % size;
                let mut sum = 0.0;
                let mut k = 0.0;
                for j in [
                    (x > 0).then(|| i - 1),
                    (x + 1 < size).then(|| i + 1),
                    (i >= size).then(|| i - size),
                    (i + size < n).then(|| i + size),
                ]
                .into_iter()
                .flatten()
                {
                    if water(j) {
                        sum += prev[j];
                        k += 1.0;
                    }
                }
                if k > 0.0 {
                    flux[i] = prev[i] * 0.5 + sum / k * 0.5;
                }
            }
        }
        for i in 0..n {
            self.water[i] = if water(i) {
                clamp(round(flux[i] * WATER_SCALE), 0.0, 100.0) as u8
            } else {
                0
            };
        }

        // Berges : l'eau sale se sent jusqu'à deux cases.
        self.shore.fill(0);
        for i in 0..n {
            let w = self.water[i];
            if w == 0 {
                continue;
            }
            let x = (i % size) as i64;
            let y = (i / size) as i64;
            for dy in -2..=2 {
                for dx in -2..=2 {
                    let (xx, yy) = (x + dx, y + dy);
                    if xx < 0 || yy < 0 || xx >= size as i64 || yy >= size as i64 {
                        continue;
                    }
                    let j = yy as usize * size + xx as usize;
                    if !water(j) && self.shore[j] < w {
                        self.shore[j] = w;
                    }
                }
            }
        }

        // Eau du robinet : ce que puisent les pompes, filtré par les usines de potabilisation.
        let mut tap = 0.0;
        let mut pumps = 0.0;
        for i in 0..n {
            let v = sim.structures[i];
            if v == 0 || v & 15 != 0 || structure_type(v) != st::WATER_PUMP {
                continue;
            }
            let intake = self.pump_intake(sim, i) as f64;
            let filtered = sim.modules[i] & DRINKING_PLANT != 0;
            tap += if filtered {
                intake * FILTERED_WATER
            } else {
                intake
            };
            pumps += 1.0;
        }
        self.stats.tap_water = if pumps > 0.0 { round(tap / pumps) } else { 0.0 };
        self.stats.sewage_treated = round(treated * 100.0);
        let (mut sum, mut cnt) = (0.0, 0.0);
        for i in 0..n {
            if water(i) {
                sum += self.water[i] as f64;
                cnt += 1.0;
            }
        }
        self.stats.water_pollution = if cnt > 0.0 { round(sum / cnt) } else { 0.0 };
    }

    /// Pollution de l'eau que puise la pompe dont la tuile d'origine est `o` (la pire au contact).
    pub fn pump_intake(&self, sim: &Simulation, o: usize) -> u8 {
        let size = self.size as i64;
        let (ox, oy) = ((o as i64) % size, (o as i64) / size);
        let mut worst = 0;
        for y in oy - 1..=oy + 2 {
            for x in ox - 1..=ox + 2 {
                if x < 0 || y < 0 || x >= size || y >= size {
                    continue;
                }
                let j = (y * size + x) as usize;
                if sim.terrain[j] == terrain::WATER {
                    worst = worst.max(self.water[j]);
                }
            }
        }
        worst
    }

    fn compute_parks(&mut self, sim: &Simulation) {
        let size = self.size;
        self.parks.fill(0);
        for o in 0..self.n {
            let v = sim.structures[o];
            if v == 0 {
                continue;
            }
            let t = structure_type(v);
            let ox = (o % size) as f64;
            let oy = (o / size) as f64;
            let (spec, hw, hh) = if t == st::LANDMARK {
                // Monument : agrément comme un parc, compté depuis son coin (première tuile).
                let x = o % size;
                if (x > 0 && sim.structures[o - 1] == v)
                    || (o >= size && sim.structures[o - size] == v)
                {
                    continue;
                }
                let Some(s) = crate::progress::landmark_spec(v & 15) else {
                    continue;
                };
                (
                    ParkSpec {
                        radius: s.radius,
                        strength: s.strength,
                    },
                    s.w as f64 / 2.0,
                    s.h as f64 / 2.0,
                )
            } else {
                if (v & 15) != 0 {
                    continue;
                }
                let Some(spec) = park_spec(t) else { continue };
                let half = structure_spec(t).unwrap().size as f64 / 2.0;
                (spec, half, half)
            };
            let cx = ox + hw;
            let cy = oy + hh;
            let r = spec.radius;
            let sz = size as f64;
            let y_start = (cy - r).floor().max(0.0) as i64;
            let y_end = (cy + r).ceil().min(sz) as i64;
            let x_start = (cx - r).floor().max(0.0) as i64;
            let x_end = (cx + r).ceil().min(sz) as i64;
            for y in y_start..y_end {
                for x in x_start..x_end {
                    let d = hypot(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy);
                    if d > r {
                        continue;
                    }
                    let f = if d <= r / 2.0 {
                        1.0
                    } else {
                        1.0 - (0.6 * (d - r / 2.0)) / (r / 2.0)
                    };
                    let k = y as usize * size + x as usize;
                    let add = spec.strength * f;
                    let cur = self.parks[k] as f64;
                    self.parks[k] =
                        clamp(round(cur.max(add) + cur.min(add) * 0.3), 0.0, 100.0) as u8;
                }
            }
        }
    }

    fn update_stats(&mut self, sim: &Simulation) {
        let mut garbage_tiles = 0.0;
        let mut sum = 0.0;
        let mut homes = 0.0;
        for i in 0..self.n {
            if self.garbage[i] >= GARBAGE_VISIBLE {
                garbage_tiles += 1.0;
            }
            if sim.zones[i] == zone::RESIDENTIAL && sim.buildings[i] != 0 {
                sum += self.pollution[i] as f64;
                homes += 1.0;
            }
        }
        self.stats.garbage_tiles = garbage_tiles;
        self.stats.pollution = if homes != 0.0 {
            round(sum / homes)
        } else {
            0.0
        };
    }
}
