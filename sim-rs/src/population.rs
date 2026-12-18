//! Les habitants, simulés par foyers (1 à 5 personnes). Chaque foyer a un logement,
//! un lieu de travail, un bonheur de 0 à 100 et une humeur qu'il exprime dans la fiche
//! du bâtiment. Les gens arrivent quand la ville attire et repartent malheureux.

use std::collections::HashMap;

use serde::Serialize;

use crate::consts::*;
use crate::js::{round, to_u16, Rng};
use crate::sim::Simulation;
use crate::traffic::Commute;

pub const LEAVE_THRESHOLD: i32 = 35;
pub const GRACE_DAYS: i64 = 90;
const HAPPINESS_PERIOD: i64 = 7;
const JOB_SEARCHES_PER_DAY: usize = 1000;
const JOB_CELL: usize = 8;
const ARRIVAL_RATE: f64 = 0.05;
const NEUTRAL: i32 = 255;
const PRAISE: i32 = 128;
pub const HOUSEHOLDS_SHOWN: usize = 8;

/// Un critère du bonheur (dans l'ordre où la version TypeScript les rangeait :
/// le numéro est écrit dans les sauvegardes comme humeur du foyer).
pub struct Factor {
    pub label: &'static str,
    pub weight: f64,
    pub per_home: bool,
    pub complaint: &'static str,
    pub praise: &'static str,
}

pub const FACTORS: [Factor; 15] = [
    Factor {
        label: "Pas de courant",
        weight: 2.0,
        per_home: true,
        complaint: "On n’a plus de courant, on dîne à la bougie.",
        praise: "Tout marche à la maison, rien à redire.",
    },
    Factor {
        label: "Pas d’eau courante",
        weight: 1.5,
        per_home: true,
        complaint: "Pas d’eau au robinet, on se lave à la bassine.",
        praise: "Bonne pression au robinet, douche chaude tous les matins.",
    },
    Factor {
        label: "Pas de travail",
        weight: 3.0,
        per_home: false,
        complaint: "Impossible de trouver du travail dans cette ville.",
        praise: "Le boulot est stable, on ne se plaint pas.",
    },
    Factor {
        label: "Trajet trop long",
        weight: 1.5,
        per_home: false,
        complaint: "Le trajet jusqu’au travail est interminable.",
        praise: "Le travail est à deux pas, on y va à pied.",
    },
    Factor {
        label: "Air pollué",
        weight: 1.5,
        per_home: true,
        complaint: "L’air pique les yeux, on ne peut plus ouvrir les fenêtres.",
        praise: "L’air est bon dans le quartier.",
    },
    Factor {
        label: "Pas de commerces",
        weight: 1.0,
        per_home: true,
        complaint: "Pas un seul magasin dans le coin, même pas une boulangerie.",
        praise: "Boulangerie, épicerie, tout est à portée de main.",
    },
    Factor {
        label: "Impôts trop lourds",
        weight: 1.0,
        per_home: true,
        complaint: "Les impôts sont bien trop lourds pour ce qu’on a.",
        praise: "Les impôts restent raisonnables.",
    },
    Factor {
        label: "Délinquance",
        weight: 1.2,
        per_home: true,
        complaint: "Encore un cambriolage dans l’immeuble, on n’ose plus sortir le soir.",
        praise: "Le quartier est calme, la patrouille passe souvent.",
    },
    Factor {
        label: "Pompiers trop loin",
        weight: 0.5,
        per_home: true,
        complaint: "S’il y a le feu, les pompiers mettront une heure à venir.",
        praise: "La caserne est tout près, on dort tranquilles.",
    },
    Factor {
        label: "Pas de médecin",
        weight: 1.0,
        per_home: true,
        complaint: "Pas un médecin à des kilomètres à la ronde.",
        praise: "Le centre de santé est à côté, on est bien soignés.",
    },
    Factor {
        label: "Pas d’école",
        weight: 1.0,
        per_home: false,
        complaint: "Les enfants font une heure de car pour aller à l’école.",
        praise: "L’école du quartier est excellente.",
    },
    Factor {
        label: "Ordures pas ramassées",
        weight: 1.0,
        per_home: true,
        complaint: "Les poubelles débordent, les sacs s’entassent sur le trottoir.",
        praise: "Les éboueurs passent tous les matins, c’est propre.",
    },
    Factor {
        label: "Pas de verdure",
        weight: 0.8,
        per_home: true,
        complaint: "Pas un banc, pas un arbre : les enfants jouent sur le parking.",
        praise: "Le jardin public est juste en bas, on y passe nos dimanches.",
    },
    Factor {
        label: "Loin des transports en commun",
        weight: 0.6,
        per_home: true,
        complaint: "Sans voiture, on est coincés : pas un bus dans le quartier.",
        praise: "L’arrêt est au coin de la rue, on se passe de la voiture.",
    },
    Factor {
        label: "Eau du robinet polluée",
        weight: 1.2,
        per_home: true,
        complaint: "L’eau du robinet a un drôle de goût, on achète des bouteilles.",
        praise: "L’eau du robinet est bonne, pas besoin d’en acheter.",
    },
];

const SURNAMES: [&str; 64] = [
    "Martin",
    "Bernard",
    "Dubois",
    "Thomas",
    "Robert",
    "Richard",
    "Petit",
    "Durand",
    "Leroy",
    "Moreau",
    "Simon",
    "Laurent",
    "Lefèvre",
    "Michel",
    "Garcia",
    "David",
    "Bertrand",
    "Roux",
    "Vincent",
    "Fournier",
    "Morel",
    "Girard",
    "André",
    "Lefebvre",
    "Mercier",
    "Dupont",
    "Lambert",
    "Bonnet",
    "François",
    "Martinez",
    "Legrand",
    "Garnier",
    "Faure",
    "Rousseau",
    "Blanc",
    "Guerin",
    "Muller",
    "Henry",
    "Roussel",
    "Nicolas",
    "Perrin",
    "Morin",
    "Mathieu",
    "Clément",
    "Gauthier",
    "Dumont",
    "Lopez",
    "Fontaine",
    "Chevalier",
    "Robin",
    "Masson",
    "Sanchez",
    "Gérard",
    "Nguyen",
    "Boyer",
    "Denis",
    "Lemaire",
    "Duval",
    "Joly",
    "Gautier",
    "Roger",
    "Roche",
    "Roy",
    "Noël",
];

pub fn household_name(seed: i32, size: i32) -> String {
    let surname = SURNAMES[seed.rem_euclid(SURNAMES.len() as i32) as usize];
    let surname = if seed < 0 { "Martin" } else { surname };
    match size {
        1 => format!(
            "{} {surname}",
            if (seed >> 8) & 1 != 0 { "Mme" } else { "M." }
        ),
        2 => format!("Couple {surname}"),
        _ => format!("Famille {surname}"),
    }
}

fn clamp01(v: f64) -> f64 {
    v.max(0.0).min(1.0)
}

/// Ce qu'un critère peut savoir d'un foyer.
#[derive(Clone, Copy)]
pub(crate) struct Facts {
    pub(crate) size: i32,
    pub(crate) workers: i32,
    pub(crate) job: i32,
    pub(crate) commute: f64,
}

const NO_FACTS: Facts = Facts {
    size: 0,
    workers: 0,
    job: -1,
    commute: -1.0,
};

#[derive(Clone, Copy, Default)]
struct Household {
    home: i32,
    size: i32,
    workers: i32,
    job: i32,
    happy: i32,
    mood: i32,
    since: i32,
    seed: i32,
}

#[derive(Serialize)]
pub struct JobView {
    pub x: i64,
    pub y: i64,
    pub zone: u8,
}

#[derive(Serialize)]
pub struct HouseholdView {
    pub name: String,
    pub size: i32,
    pub workers: i32,
    pub job: Option<JobView>,
    pub commute: Option<f64>,
    pub happiness: i32,
    pub opinion: String,
    #[serde(rename = "daysInCity")]
    pub days_in_city: i64,
}

#[derive(Serialize)]
pub struct Grievance {
    pub label: &'static str,
    pub households: i32,
}

#[derive(Serialize)]
#[serde(tag = "kind")]
pub enum TileReport {
    #[serde(rename = "home")]
    Home {
        x: i64,
        y: i64,
        level: u8,
        capacity: f64,
        residents: u16,
        happiness: Option<f64>,
        households: Vec<HouseholdView>,
        #[serde(rename = "totalHouseholds")]
        total_households: i32,
        grievances: Vec<Grievance>,
    },
    #[serde(rename = "work")]
    Work {
        x: i64,
        y: i64,
        zone: u8,
        level: u8,
        capacity: f64,
        employees: u16,
        /// Filière d'une usine (voir industry.rs) : nom, ou absent.
        #[serde(skip_serializing_if = "Option::is_none")]
        sector: Option<&'static str>,
    },
}

pub struct Population {
    list: Vec<Household>,
    pub residents: Vec<u16>,
    pub employees: Vec<u16>,
    pub average_happiness: Option<f64>,
    pub people: f64,
    pub unemployed: f64,
    pub arrivals: f64,
    pub departures: f64,
    access: Vec<i32>,
    access_dirty: bool,
    search_cursor: u64,
    sums: Vec<Vec<i32>>,
    sums_day: i64,
    day: i64,
    rng: Rng,
    size: usize,
}

impl Default for Population {
    fn default() -> Self {
        Population::new(0, 0.0)
    }
}

impl Population {
    pub fn new(size: usize, seed: f64) -> Self {
        Population {
            list: Vec::with_capacity(64),
            residents: vec![0; size * size],
            employees: vec![0; size * size],
            average_happiness: None,
            people: 0.0,
            unemployed: 0.0,
            arrivals: 0.0,
            departures: 0.0,
            access: vec![-1; size * size],
            access_dirty: true,
            search_cursor: 0,
            sums: Vec::new(),
            sums_day: -1,
            day: 0,
            rng: Rng::new(seed * 104_729.0 + 3.0),
            size,
        }
    }

    pub fn count(&self) -> usize {
        self.list.len()
    }

    pub fn mark_roads_dirty(&mut self) {
        self.access_dirty = true;
    }

    fn distance(&self, a: i32, b: i32) -> f64 {
        let s = self.size as i32;
        ((a % s - b % s).abs() + (a / s - b / s).abs()) as f64
    }

    /// Bonheur moyen des habitants d'une tuile, ou `None` si personne n'y vit.
    pub fn happiness_at(&self, tile: usize) -> Option<f64> {
        let mut sum = 0.0;
        let mut n = 0.0;
        for h in &self.list {
            if h.home as usize != tile || h.home < 0 {
                continue;
            }
            sum += (h.happy * h.size) as f64;
            n += h.size as f64;
        }
        if n != 0.0 {
            Some(round(sum / n))
        } else {
            None
        }
    }

    /// Trajets domicile-travail, regroupés par paire logement / lieu de travail.
    pub fn commutes(&self) -> Vec<Commute> {
        let n = (self.size * self.size) as i64;
        let mut index: HashMap<i64, usize> = HashMap::new();
        let mut out: Vec<Commute> = Vec::new();
        for h in &self.list {
            if h.job < 0 {
                continue;
            }
            let key = h.home as i64 * n + h.job as i64;
            match index.get(&key) {
                Some(&k) => out[k].people += h.workers as f64,
                None => {
                    index.insert(key, out.len());
                    out.push(Commute {
                        home: h.home as i64,
                        work: h.job as i64,
                        people: h.workers as f64,
                    });
                }
            }
        }
        out
    }

    /// Somme des niveaux des bâtiments d'une zone autour d'une tuile (tables de sommes cumulées).
    fn levels_around(&mut self, sim: &Simulation, tile: usize, z: u8, radius: i64) -> f64 {
        let n = self.size;
        if self.sums_day != self.day {
            self.sums_day = self.day;
            self.sums = [zone::RESIDENTIAL, zone::COMMERCIAL, zone::INDUSTRIAL]
                .iter()
                .map(|&zz| {
                    let mut t = vec![0i32; (n + 1) * (n + 1)];
                    for y in 0..n {
                        let mut row = 0i32;
                        for x in 0..n {
                            let i = y * n + x;
                            if sim.zones[i] == zz {
                                row += sim.buildings[i] as i32;
                            }
                            t[(y + 1) * (n + 1) + x + 1] = t[y * (n + 1) + x + 1] + row;
                        }
                    }
                    t
                })
                .collect();
        }
        let Some(t) = self.sums.get(z as usize - 1) else {
            return 0.0;
        };
        let ni = n as i64;
        let x = (tile % n) as i64;
        let y = (tile / n) as i64;
        let x0 = (x - radius).max(0) as usize;
        let y0 = (y - radius).max(0) as usize;
        let x1 = (x + radius + 1).min(ni) as usize;
        let y1 = (y + radius + 1).min(ni) as usize;
        let w = n + 1;
        (t[y1 * w + x1] - t[y0 * w + x1] - t[y1 * w + x0] + t[y0 * w + x0]) as f64
    }

    pub fn housing(sim: &Simulation, i: usize) -> f64 {
        if sim.zones[i] != zone::RESIDENTIAL {
            return 0.0;
        }
        capacity(zone::RESIDENTIAL, sim.buildings[i])
    }

    pub fn jobs(sim: &Simulation, i: usize) -> f64 {
        let gate = sim.region.gate_jobs[i];
        if gate != 0 {
            return gate as f64;
        }
        let z = sim.zones[i];
        if z != zone::COMMERCIAL && z != zone::INDUSTRIAL {
            return 0.0;
        }
        capacity(z, sim.buildings[i])
    }

    /// Un jour passe.
    pub fn step(&mut self, sim: &Simulation, day: i64) {
        self.day = day;
        if day % 30 == 1 {
            self.arrivals = 0.0;
            self.departures = 0.0;
        }
        if self.access_dirty {
            self.compute_access(sim);
        }
        self.enforce_capacity(sim);
        self.move_in(sim, day);
        self.find_jobs(sim);
        self.update_happiness(sim, day);
        self.leave(day);
        self.update_totals();
    }

    /// Relie chaque tuile zonée à la composante routière la plus proche.
    fn compute_access(&mut self, sim: &Simulation) {
        self.access_dirty = false;
        let n = self.size;
        let mut comp = vec![-1i32; n * n];
        let mut next = 0;
        let mut stack: Vec<usize> = Vec::new();
        for s in 0..n * n {
            if sim.roads[s] == 0 || comp[s] != -1 {
                continue;
            }
            comp[s] = next;
            stack.push(s);
            while let Some(i) = stack.pop() {
                let x = (i % n) as i64;
                let y = (i / n) as i64;
                for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    let nx = x + dx;
                    let ny = y + dy;
                    if !in_bounds(nx, ny, n) {
                        continue;
                    }
                    let j = ny as usize * n + nx as usize;
                    if comp[j] == -1 && roads_connect(sim.roads[i], sim.roads[j]) {
                        comp[j] = next;
                        stack.push(j);
                    }
                }
            }
            next += 1;
        }
        self.access.fill(-1);
        for i in 0..n * n {
            if sim.zones[i] == 0 {
                continue;
            }
            let x = (i % n) as i64;
            let y = (i / n) as i64;
            let mut best = -1;
            let mut best_d = i64::MAX;
            for dy in -ROAD_REACH..=ROAD_REACH {
                for dx in -ROAD_REACH..=ROAD_REACH {
                    let nx = x + dx;
                    let ny = y + dy;
                    if !in_bounds(nx, ny, n) {
                        continue;
                    }
                    let j = ny as usize * n + nx as usize;
                    let c = if serves_buildings(sim.roads[j]) {
                        comp[j]
                    } else {
                        -1
                    };
                    let d = dx.abs() + dy.abs();
                    if c >= 0 && d < best_d {
                        best = c;
                        best_d = d;
                    }
                }
            }
            self.access[i] = best;
        }
        for i in 0..n * n {
            if sim.region.gate_jobs[i] != 0 {
                self.access[i] = comp[i];
            }
        }
    }

    fn enforce_capacity(&mut self, sim: &Simulation) {
        let n = self.size * self.size;
        let mut over_housing = false;
        let mut over_jobs = false;
        for i in 0..n {
            if self.residents[i] as f64 > Self::housing(sim, i) {
                over_housing = true;
            }
            if self.employees[i] as f64 > Self::jobs(sim, i) {
                over_jobs = true;
            }
            if over_housing && over_jobs {
                break;
            }
        }
        if over_jobs {
            for k in 0..self.list.len() {
                let job = self.list[k].job;
                if job >= 0 && self.employees[job as usize] as f64 > Self::jobs(sim, job as usize) {
                    self.quit_job(k);
                }
            }
        }
        if over_housing {
            let mut k = self.list.len();
            while k > 0 {
                k -= 1;
                let home = self.list[k].home as usize;
                if self.residents[home] as f64 > Self::housing(sim, home) {
                    self.remove(k);
                }
            }
        }
    }

    /// Attractivité de la ville, de 0 à 1.
    pub fn attractiveness(&self, sim: &Simulation) -> f64 {
        let from_demand = clamp01(0.35 + 0.65 * ((sim.demand.r + 1.0) / 2.0));
        let from_mood = match self.average_happiness {
            None => 1.0,
            Some(h) => (h / 65.0).max(0.15).min(1.2),
        };
        clamp01(from_demand * from_mood)
    }

    fn move_in(&mut self, sim: &Simulation, day: i64) {
        let n = self.size * self.size;
        let mut vacant: Vec<usize> = Vec::new();
        let mut free = 0.0;
        for i in 0..n {
            let cap = Self::housing(sim, i);
            let left = cap - self.residents[i] as f64;
            if left <= 0.0 || self.access[i] < 0 {
                continue;
            }
            if sim.services[i] & service::POWER == 0 {
                continue;
            }
            vacant.push(i);
            free += left;
        }
        if vacant.is_empty() {
            return;
        }
        let wanted = free * ARRIVAL_RATE * self.attractiveness(sim);
        let mut people = wanted.floor()
            + if self.rng.next() < wanted % 1.0 {
                1.0
            } else {
                0.0
            };
        let mut tries = 0;
        while people > 0.0 && !vacant.is_empty() && {
            tries += 1;
            tries <= 500
        } {
            let v = (self.rng.next() * vacant.len() as f64).floor() as usize;
            let home = vacant[v];
            let left = Self::housing(sim, home) - self.residents[home] as f64;
            let size = self.random_size().min(left).min(people.max(1.0));
            self.add(home, size as i32, day);
            people -= size;
            if left - size <= 0.0 {
                let last = vacant.len() - 1;
                vacant[v] = vacant[last];
                vacant.pop();
            }
        }
    }

    fn random_size(&mut self) -> f64 {
        let r = self.rng.next();
        if r < 0.28 {
            1.0
        } else if r < 0.61 {
            2.0
        } else if r < 0.77 {
            3.0
        } else if r < 0.92 {
            4.0
        } else {
            5.0
        }
    }

    fn random_workers(&mut self, size: i32) -> i32 {
        let r = self.rng.next();
        match size {
            1 => {
                if r < 0.8 {
                    1
                } else {
                    0
                }
            }
            2 => {
                if r < 0.6 {
                    2
                } else if r < 0.85 {
                    1
                } else {
                    0
                }
            }
            _ => {
                if r < 0.65 {
                    2
                } else {
                    1
                }
            }
        }
    }

    /// Installe un foyer. Renvoie son indice.
    pub fn add(&mut self, home: usize, size: i32, day: i64) -> usize {
        let workers = self.random_workers(size);
        let seed = (self.rng.next() * 2147483647.0).floor() as i32;
        self.list.push(Household {
            home: home as i32,
            size,
            workers,
            job: -1,
            happy: 60,
            mood: NEUTRAL,
            since: day as i32,
            seed,
        });
        self.residents[home] = to_u16(self.residents[home] as f64 + size as f64);
        self.arrivals += size as f64;
        self.list.len() - 1
    }

    /// Le foyer quitte la ville. Le dernier foyer prend sa place.
    fn remove(&mut self, k: usize) {
        self.quit_job(k);
        let h = self.list[k];
        let home = h.home as usize;
        self.residents[home] = (self.residents[home] as i32 - h.size).max(0) as u16;
        self.departures += h.size as f64;
        self.list.swap_remove(k);
    }

    fn quit_job(&mut self, k: usize) {
        let job = self.list[k].job;
        if job < 0 {
            return;
        }
        let j = job as usize;
        self.employees[j] = (self.employees[j] as i32 - self.list[k].workers).max(0) as u16;
        self.list[k].job = -1;
    }

    fn find_jobs(&mut self, sim: &Simulation) {
        let count = self.list.len();
        if count == 0 {
            return;
        }
        let mut openings: Option<Vec<Vec<usize>>> = None;
        let budget = count.min(JOB_SEARCHES_PER_DAY);
        for _ in 0..budget {
            let k = (self.search_cursor % count as u64) as usize;
            self.search_cursor += 1;
            let h = self.list[k];
            if h.workers == 0 {
                continue;
            }
            let home = h.home;
            let current = h.job;
            if current >= 0 && (self.distance(home, current) < 20.0 || self.rng.next() > 0.05) {
                continue;
            }
            if self.access[home as usize] < 0 {
                continue;
            }
            if openings.is_none() {
                openings = Some(self.openings(sim));
            }
            let best =
                self.nearest_opening(sim, openings.as_ref().unwrap(), home as usize, h.workers);
            if best < 0 {
                continue;
            }
            if current >= 0 && self.distance(home, best) >= self.distance(home, current) - 4.0 {
                continue;
            }
            self.quit_job(k);
            self.list[k].job = best;
            let b = best as usize;
            self.employees[b] = to_u16(self.employees[b] as f64 + h.workers as f64);
        }
    }

    fn nearest_opening(
        &self,
        sim: &Simulation,
        cells: &[Vec<usize>],
        home: usize,
        workers: i32,
    ) -> i32 {
        let n = self.size;
        let per = n.div_ceil(JOB_CELL) as i64;
        let area = self.access[home];
        let cx = ((home % n) / JOB_CELL) as i64;
        let cy = ((home / n) / JOB_CELL) as i64;
        let mut best = -1i32;
        let mut best_d = f64::INFINITY;
        let mut stop_at = per;
        let mut ring = 0;
        while ring <= stop_at {
            for y in cy - ring..=cy + ring {
                for x in cx - ring..=cx + ring {
                    if (x - cx).abs().max((y - cy).abs()) != ring {
                        continue;
                    }
                    if x < 0 || y < 0 || x >= per || y >= per {
                        continue;
                    }
                    for &w in &cells[(y * per + x) as usize] {
                        if self.access[w] != area {
                            continue;
                        }
                        if Self::jobs(sim, w) - (self.employees[w] as f64) < workers as f64 {
                            continue;
                        }
                        let d = self.distance(home as i32, w as i32);
                        if d < best_d {
                            best = w as i32;
                            best_d = d;
                        }
                    }
                }
            }
            if best >= 0 && stop_at == per {
                stop_at = ring + 1;
            }
            ring += 1;
        }
        best
    }

    fn openings(&self, sim: &Simulation) -> Vec<Vec<usize>> {
        let n = self.size;
        let per = n.div_ceil(JOB_CELL);
        let mut cells: Vec<Vec<usize>> = vec![Vec::new(); per * per];
        for i in 0..n * n {
            if self.access[i] < 0 || Self::jobs(sim, i) <= self.employees[i] as f64 {
                continue;
            }
            let x = (i % n) / JOB_CELL;
            let y = (i / n) / JOB_CELL;
            cells[y * per + x].push(i);
        }
        cells
    }

    /// Note d'un critère pour un foyer, ou `None` s'il ne le concerne pas.
    pub(crate) fn score(
        &mut self,
        sim: &Simulation,
        idx: usize,
        home: usize,
        h: &Facts,
    ) -> Option<f64> {
        let n = self.size * self.size;
        let covered = |s: usize| 0.4 + (0.6 * sim.coverage[s * n + home] as f64) / 100.0;
        Some(match idx {
            0 => {
                if sim.services[home] & service::POWER != 0 {
                    1.0
                } else {
                    0.0
                }
            }
            1 => {
                if sim.services[home] & service::WATER != 0 {
                    1.0
                } else {
                    0.3
                }
            }
            2 => {
                if h.workers == 0 {
                    return None;
                }
                if h.job >= 0 {
                    1.0
                } else {
                    0.0
                }
            }
            3 => {
                if h.job < 0 {
                    return None;
                }
                clamp01(1.0 - (h.commute - 8.0) / 40.0)
            }
            4 => clamp01(1.0 - sim.life.pollution[home] as f64 / 70.0),
            5 => clamp01(self.levels_around(sim, home, zone::COMMERCIAL, 8) / 6.0),
            6 => clamp01(
                1.0 - (sim.district_rules.tax_rate(sim, home, zone::RESIDENTIAL) - 6.0) / 12.0,
            ),
            7 => clamp01(1.0 - sim.life.crime[home] as f64 / 60.0),
            8 => covered(civic::FIRE),
            9 => covered(civic::HEALTH),
            10 => {
                if h.workers > 0 && h.size > h.workers {
                    covered(civic::SCHOOL)
                } else {
                    return None;
                }
            }
            11 => clamp01(1.0 - (sim.life.garbage[home] as f64 - 20.0) / 120.0),
            12 => 0.55 + (0.45 * sim.life.parks[home] as f64) / 100.0,
            // Seulement en bien : un arrêt à portée de marche.
            13 => {
                if sim.transit.serves(home) {
                    1.0
                } else {
                    return None;
                }
            }
            // L'eau que puisent les pompes dans une rivière sale.
            _ => {
                if sim.services[home] & service::WATER == 0 {
                    return None;
                }
                clamp01(1.0 - sim.life.stats.tap_water / 60.0)
            }
        })
    }

    fn facts(&self, k: usize) -> Facts {
        let h = &self.list[k];
        Facts {
            size: h.size,
            workers: h.workers,
            job: h.job,
            commute: if h.job >= 0 {
                self.distance(h.home, h.job)
            } else {
                -1.0
            },
        }
    }

    /// Recalcule le bonheur d'un septième des foyers chaque jour.
    fn update_happiness(&mut self, sim: &Simulation, day: i64) {
        let mut cache: HashMap<usize, Vec<Option<f64>>> = HashMap::new();
        for k in 0..self.list.len() {
            let first = self.list[k].since as i64 == day;
            if !first && (k as i64) % HAPPINESS_PERIOD != day % HAPPINESS_PERIOD {
                continue;
            }
            let home = self.list[k].home as usize;
            if !cache.contains_key(&home) {
                let scores: Vec<Option<f64>> = (0..FACTORS.len())
                    .map(|idx| {
                        if FACTORS[idx].per_home {
                            self.score(sim, idx, home, &NO_FACTS)
                        } else {
                            None
                        }
                    })
                    .collect();
                cache.insert(home, scores);
            }
            let (score, mood) = self.judge(sim, k, &cache[&home]);
            let old = self.list[k].happy;
            self.list[k].happy = if first {
                score
            } else {
                round(old as f64 * 0.6 + score as f64 * 0.4) as i32
            };
            self.list[k].mood = mood;
        }
    }

    fn judge(&mut self, sim: &Simulation, k: usize, home_scores: &[Option<f64>]) -> (i32, i32) {
        let facts = self.facts(k);
        let home = self.list[k].home as usize;
        let mut sum = 0.0;
        let mut weights = 0.0;
        let mut worst: i32 = -1;
        let mut worst_loss = 0.0;
        let mut bad: Vec<i32> = Vec::new();
        let mut good: Vec<i32> = Vec::new();
        for (idx, f) in FACTORS.iter().enumerate() {
            let s = if f.per_home {
                home_scores[idx]
            } else {
                self.score(sim, idx, home, &facts)
            };
            let Some(s) = s else { continue };
            sum += f.weight * s;
            weights += f.weight;
            if s < 0.6 {
                bad.push(idx as i32);
                if f.weight * (1.0 - s) > worst_loss {
                    worst = idx as i32;
                    worst_loss = f.weight * (1.0 - s);
                }
            } else if s >= 0.8 {
                good.push(idx as i32);
            }
        }
        let score = if weights != 0.0 {
            round((100.0 * sum) / weights) as i32
        } else {
            60
        };
        let mut mood = NEUTRAL;
        if !bad.is_empty() && (score < 70 || self.rng.next() < 0.3) {
            mood = if self.rng.next() < 0.6 {
                worst
            } else {
                self.pick(&bad)
            };
        } else if !good.is_empty() && score >= 60 {
            mood = PRAISE + self.pick(&good);
        }
        (score, mood)
    }

    fn pick(&mut self, list: &[i32]) -> i32 {
        let k = (self.rng.next() * list.len() as f64).floor() as usize;
        list.get(k).copied().unwrap_or(0)
    }

    fn bad_factors(&mut self, sim: &Simulation, k: usize) -> Vec<usize> {
        let facts = self.facts(k);
        let home = self.list[k].home as usize;
        let mut out = Vec::new();
        for idx in 0..FACTORS.len() {
            if let Some(s) = self.score(sim, idx, home, &facts) {
                if s < 0.6 {
                    out.push(idx);
                }
            }
        }
        out
    }

    fn leave(&mut self, day: i64) {
        let mut k = self.list.len();
        while k > 0 {
            k -= 1;
            let h = self.list[k];
            if h.happy >= LEAVE_THRESHOLD {
                continue;
            }
            if day - (h.since as i64) < GRACE_DAYS {
                continue;
            }
            let p = ((LEAVE_THRESHOLD - h.happy) as f64 / LEAVE_THRESHOLD as f64) * 0.03;
            if self.rng.next() < p {
                self.remove(k);
            }
        }
    }

    fn update_totals(&mut self) {
        let mut people = 0.0;
        let mut happy = 0.0;
        let mut unemployed = 0.0;
        for h in &self.list {
            people += h.size as f64;
            happy += (h.happy * h.size) as f64;
            if h.job < 0 {
                unemployed += h.workers as f64;
            }
        }
        self.people = people;
        self.unemployed = unemployed;
        self.average_happiness = if people != 0.0 {
            Some(round(happy / people))
        } else {
            None
        };
    }

    /// Fiche d'une tuile pour le joueur, ou `None` si elle n'a pas de bâtiment.
    pub fn inspect(&mut self, sim: &Simulation, x: i64, y: i64, day: i64) -> Option<TileReport> {
        if !in_bounds(x, y, self.size) {
            return None;
        }
        let i = y as usize * self.size + x as usize;
        let level = sim.buildings[i];
        let z = sim.zones[i];
        if level == 0 || z == 0 {
            return None;
        }
        if z != zone::RESIDENTIAL {
            return Some(TileReport::Work {
                x,
                y,
                zone: z,
                level,
                capacity: Self::jobs(sim, i),
                employees: self.employees[i],
                sector: (z == zone::INDUSTRIAL)
                    .then(|| crate::industry::sector_at(&sim.resources, sim.size, i))
                    .filter(|&k| k != crate::industry::NONE)
                    .map(crate::industry::name),
            });
        }
        let mut households = Vec::new();
        let mut complaints: Vec<(usize, i32)> = Vec::new();
        let mut total = 0;
        for k in 0..self.list.len() {
            if self.list[k].home as usize != i {
                continue;
            }
            total += 1;
            for f in self.bad_factors(sim, k) {
                match complaints.iter_mut().find(|c| c.0 == f) {
                    Some(c) => c.1 += 1,
                    None => complaints.push((f, 1)),
                }
            }
            if households.len() < HOUSEHOLDS_SHOWN {
                households.push(self.view(sim, k, day));
            }
        }
        complaints.sort_by(|a, b| b.1.cmp(&a.1));
        let grievances = complaints
            .iter()
            .map(|&(f, n)| Grievance {
                label: FACTORS[f].label,
                households: n,
            })
            .collect();
        Some(TileReport::Home {
            x,
            y,
            level,
            capacity: Self::housing(sim, i),
            residents: self.residents[i],
            happiness: self.happiness_at(i),
            households,
            total_households: total,
            grievances,
        })
    }

    fn view(&self, sim: &Simulation, k: usize, day: i64) -> HouseholdView {
        let h = self.list[k];
        let mut opinion = "Ça va, ça pourrait être mieux.";
        if h.mood < PRAISE {
            if let Some(f) = FACTORS.get(h.mood as usize) {
                opinion = f.complaint;
            }
        } else if h.mood != NEUTRAL {
            if let Some(f) = FACTORS.get((h.mood - PRAISE) as usize) {
                opinion = f.praise;
            }
        }
        if h.workers > 0 && h.job < 0 && self.access[h.home as usize] < 0 {
            opinion = "Aucune route ne mène au travail depuis chez nous.";
        }
        let s = self.size as i64;
        HouseholdView {
            name: household_name(h.seed, h.size),
            size: h.size,
            workers: h.workers,
            job: if h.job >= 0 {
                Some(JobView {
                    x: h.job as i64 % s,
                    y: h.job as i64 / s,
                    zone: sim.zones[h.job as usize],
                })
            } else {
                None
            },
            commute: if h.job >= 0 {
                Some(self.distance(h.home, h.job))
            } else {
                None
            },
            happiness: h.happy,
            opinion: opinion.to_string(),
            days_in_city: day - h.since as i64,
        }
    }

    /// Foyers en octets, pour la sauvegarde (8 entiers 32 bits par foyer).
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(self.list.len() * 32);
        for h in &self.list {
            for v in [
                h.home, h.size, h.workers, h.job, h.happy, h.mood, h.since, h.seed,
            ] {
                out.extend_from_slice(&v.to_le_bytes());
            }
        }
        out
    }

    /// Relit les foyers sauvegardés (les tuiles inconnues sont ignorées).
    pub fn load_bytes(&mut self, bytes: &[u8]) {
        let ints: Vec<i32> = bytes
            .chunks_exact(4)
            .map(|c| i32::from_le_bytes([c[0], c[1], c[2], c[3]]))
            .collect();
        let n = ints.len() / 8;
        self.list.clear();
        self.residents.fill(0);
        self.employees.fill(0);
        for k in 0..n {
            let f = &ints[k * 8..k * 8 + 8];
            let home = f[0];
            if home < 0 || home as usize >= self.residents.len() {
                continue;
            }
            let mut h = Household {
                home,
                size: f[1],
                workers: f[2],
                job: f[3],
                happy: f[4],
                mood: f[5],
                since: f[6],
                seed: f[7],
            };
            let hm = home as usize;
            self.residents[hm] = to_u16(self.residents[hm] as f64 + h.size as f64);
            if h.job >= self.employees.len() as i32 {
                h.job = -1;
            } else if h.job >= 0 {
                let j = h.job as usize;
                self.employees[j] = to_u16(self.employees[j] as f64 + h.workers as f64);
            }
            self.list.push(h);
        }
        self.arrivals = 0.0;
        self.departures = 0.0;
        self.access_dirty = true;
        self.update_totals();
    }
}
