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

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.max(lo).min(hi)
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
    pub parks: Vec<u8>,
    pub version: u32,
    pub stats: LifeStats,
    pub events: Vec<CityEvent>,
    fill: HashMap<usize, f64>,
    rng: Rng,
    size: usize,
    n: usize,
    kernels: HashMap<i64, Vec<(i64, i64, f32)>>,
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
                if self.rng.next() < 0.012 * (1.0 - 0.8 * cj) {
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

    fn compute_pollution(&mut self, sim: &Simulation) {
        let size = self.size;
        let mut acc = vec![0f32; self.n];
        for r in [1, 3, 4, 6, 7] {
            self.kernels.entry(r).or_insert_with(|| cone(r));
        }
        let kernels = &self.kernels;
        let mut emit = |x: i64, y: i64, s: f64, r: i64| {
            let s = s * sim
                .district_rules
                .at(&sim.districts, y as usize * size + x as usize)
                .pollution;
            for &(dx, dy, w) in &kernels[&r] {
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
                emit(x, y, 12.0, 7);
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
