//! Météo, saisons et catastrophes : pluie, neige, orages, canicules, crues et tempêtes.
//!
//! Le temps qu'il fait est une fonction pure de la graine et du jour : il n'a pas besoin
//! d'être sauvegardé, et recharger une partie redonne la même météo. Seuls les réglages
//! (catastrophes activées) et les catastrophes déclenchées à la main sont gardés.

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::js::to_i32;
use crate::life::{CityEvent, RUIN_DAYS};
use crate::sim::Simulation;

/// Types de temps (mêmes valeurs que `WeatherKind` dans `src/shared/weather.ts`).
pub mod kind {
    pub const CLEAR: u8 = 0;
    pub const CLOUDY: u8 = 1;
    pub const RAIN: u8 = 2;
    pub const STORM: u8 = 3;
    pub const SNOW: u8 = 4;
    pub const HEAT: u8 = 5;
}

/// Saisons : 0 hiver, 1 printemps, 2 été, 3 automne.
pub mod season {
    pub const WINTER: u8 = 0;
    pub const SPRING: u8 = 1;
    pub const SUMMER: u8 = 2;
    pub const AUTUMN: u8 = 3;
}

/// Durée d'un épisode de temps (jours).
pub const EPISODE_DAYS: i64 = 3;
/// Pas de catastrophe naturelle pendant les premiers mois d'une ville.
pub const GRACE_DAYS: i64 = 180;
/// Hauteur de crue maximale (en cases depuis la berge).
pub const FLOOD_MAX: u8 = 4;
/// Humidité du sol (pluie des deux dernières semaines) à partir de laquelle la rivière déborde.
pub const FLOOD_START: f64 = 5.0;
/// Humidité à ajouter pour chaque case de crue en plus.
pub const FLOOD_STEP: f64 = 0.9;
/// Jours pour que la crue redescende d'une case.
pub const RECEDE_DAYS: i64 = 3;
/// Risque par jour qu'un bâtiment sous l'eau soit perdu, par case de profondeur.
pub const FLOOD_DAMAGE: f64 = 0.012;
/// Coups de foudre par jour d'orage (au plus).
pub const STRIKES: u32 = 3;
/// Risque d'incendie multiplié pendant une canicule.
pub const HEAT_FIRE: f64 = 3.0;
/// Durée d'une crue déclenchée à la main, et de la décrue qui suit (jours).
const FORCED_FLOOD_DAYS: i64 = 6;
const FORCED_STORM_DAYS: i64 = 2;

/// Températures moyennes du mois (°C), climat du nord de la France.
const MONTH_TEMP: [f64; 12] = [
    4.0, 5.0, 8.5, 11.5, 15.5, 19.0, 21.5, 21.0, 17.5, 13.0, 8.0, 5.0,
];

/// Chances (sur 100) de chaque temps par saison : clair, nuageux, pluie, orage, neige, canicule.
const ODDS: [[u32; 6]; 4] = [
    [32, 30, 16, 2, 20, 0],
    [42, 26, 28, 4, 0, 0],
    [56, 16, 14, 5, 0, 9],
    [34, 30, 31, 5, 0, 0],
];

/// Petit hachage stable : nombre entre 0 et 1 pour (graine, a, b).
pub fn h01(seed: u32, a: i64, b: u32) -> f64 {
    let mut h = (a as u32).wrapping_mul(0x27d4_eb2d)
        ^ ((a >> 32) as u32).wrapping_mul(0x1656_67b1)
        ^ seed.wrapping_mul(0x9e37_79b1)
        ^ b.wrapping_mul(0x85eb_ca6b);
    h = (h ^ (h >> 15)).wrapping_mul(0x2c1b_3c6d);
    h = (h ^ (h >> 12)).wrapping_mul(0x297a_2d39);
    (h ^ (h >> 15)) as f64 / 4_294_967_296.0
}

/// Mois (0 à 11) du jour donné.
pub fn month_of(day: i64) -> usize {
    let mut rest = day.max(0) % DAYS_PER_YEAR;
    let mut month = 0usize;
    while month < 11 && rest >= MONTH_DAYS[month] {
        rest -= MONTH_DAYS[month];
        month += 1;
    }
    month
}

pub fn season_of(day: i64) -> u8 {
    match month_of(day) {
        11 | 0 | 1 => season::WINTER,
        2..=4 => season::SPRING,
        5..=7 => season::SUMMER,
        _ => season::AUTUMN,
    }
}

/// Le temps d'un jour.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Day {
    pub kind: u8,
    /// Température (°C, arrondie au degré).
    pub temp: f64,
    /// Pluie (0 à 1,5 ; la neige compte un peu).
    pub rain: f64,
    /// Vent (0 à 1).
    pub wind: f64,
    /// D'où vient le vent : 0 nord, 1 nord-est, 2 est… 7 nord-ouest (le nord est vers -y).
    pub dir: u8,
}

/// Directions d'où le vent peut souffler selon le temps (le vent d'ouest domine).
const WIND_DIRS: [[u8; 8]; 6] = [
    [6, 6, 5, 7, 0, 2, 1, 4], // clair
    [6, 6, 5, 5, 7, 0, 4, 1], // nuageux
    [5, 5, 6, 6, 4, 4, 7, 3], // pluie : du sud-ouest, l'air de l'Atlantique
    [5, 6, 6, 6, 7, 5, 4, 7], // tempête
    [1, 1, 0, 0, 2, 1, 7, 2], // neige : la bise du nord-est
    [4, 3, 3, 2, 4, 5, 2, 4], // canicule : de l'est et du sud
];

/// Vecteur (x, y) de la carte vers lequel souffle un vent venu de `dir`.
pub fn wind_vector(dir: u8) -> (f64, f64) {
    const D: f64 = std::f64::consts::FRAC_1_SQRT_2;
    let from = match dir & 7 {
        0 => (0.0, -1.0),
        1 => (D, -D),
        2 => (1.0, 0.0),
        3 => (D, D),
        4 => (0.0, 1.0),
        5 => (-D, D),
        6 => (-1.0, 0.0),
        _ => (-D, -D),
    };
    (-from.0, -from.1)
}

/// Temps naturel d'un jour : un épisode de trois jours tiré selon la saison.
pub fn natural_day(seed: u32, day: i64) -> Day {
    let ep = day.div_euclid(EPISODE_DAYS);
    let s = season_of(ep * EPISODE_DAYS) as usize;
    let roll = (h01(seed, ep, 1) * 100.0) as u32;
    let mut acc = 0;
    let mut k = kind::CLEAR;
    for (i, odds) in ODDS[s].iter().enumerate() {
        acc += odds;
        if roll < acc {
            k = i as u8;
            break;
        }
    }
    let base = MONTH_TEMP[month_of(day)] + (h01(seed, day, 2) - 0.5) * 6.0;
    let h = h01(seed, day, 3);
    let (temp, rain, wind) = match k {
        kind::RAIN => (base - 2.0, 0.5 + 0.4 * h, 0.25 + 0.2 * h),
        kind::STORM => (base - 1.0, 1.2 + 0.3 * h, 0.75 + 0.25 * h),
        kind::SNOW => (-1.0 - 4.0 * h, 0.25, 0.2 + 0.2 * h),
        kind::HEAT => (base + 10.0 + 3.0 * h, 0.0, 0.1 * h),
        kind::CLOUDY => (base - 1.0, 0.0, 0.15 + 0.2 * h),
        _ => (base + 2.0, 0.0, 0.25 * h),
    };
    let pick = (h01(seed, ep, 4) * 8.0) as usize;
    let mut dir = WIND_DIRS[k as usize][pick.min(7)];
    // Le vent tourne un peu d'un jour à l'autre.
    let veer = h01(seed, day, 5);
    if veer < 0.2 {
        dir = (dir + 7) & 7;
    } else if veer > 0.8 {
        dir = (dir + 1) & 7;
    }
    Day {
        kind: k,
        temp: temp.round(),
        rain,
        wind,
        dir,
    }
}

/// Vent et pluie d'une semaine : ce qui pousse et lave la pollution de l'air.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WeekAir {
    /// Déplacement moyen de l'air (cases, vers où il va), de longueur 0 à 1.
    pub vx: f64,
    pub vy: f64,
    /// Force moyenne du vent (0 à 1), quelle que soit sa direction.
    pub speed: f64,
    /// Pluie moyenne (0 à 1,5).
    pub rain: f64,
}

/// Catastrophes déclenchées à la main (sauvegardées).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct WeatherSave {
    #[serde(default = "yes")]
    pub disasters: bool,
    /// Jour où une crue a été déclenchée.
    #[serde(rename = "floodDay", default, skip_serializing_if = "Option::is_none")]
    pub flood_day: Option<i64>,
    /// Jour où une tempête a été déclenchée.
    #[serde(rename = "stormDay", default, skip_serializing_if = "Option::is_none")]
    pub storm_day: Option<i64>,
}

fn yes() -> bool {
    true
}

/// Ce que l'affichage reçoit chaque jour.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct WeatherInfo {
    pub kind: u8,
    pub season: u8,
    pub temp: f64,
    pub rain: f64,
    pub wind: f64,
    /// D'où vient le vent (0 nord, 2 est, 4 sud, 6 ouest).
    #[serde(rename = "windDir")]
    pub wind_dir: u8,
    /// Production des éoliennes cette semaine (1 = normale).
    #[serde(rename = "windPower")]
    pub wind_power: f64,
    /// Couche de neige au sol (0 à 1).
    pub snow: f64,
    /// Hauteur de la crue en cours (0 = pas de crue).
    pub flood: u8,
    /// Cases sous l'eau.
    #[serde(rename = "floodTiles")]
    pub flood_tiles: f64,
    pub disasters: bool,
}

pub struct Weather {
    seed: u32,
    pub save: WeatherSave,
    pub today: Day,
    pub snow: f64,
    pub flood_level: u8,
    /// Profondeur de la crue par case (0 = au sec, 1 à FLOOD_MAX).
    pub flood: Vec<u8>,
    /// Production des éoliennes (1 = normale), fixée chaque semaine d'après le vent.
    pub wind_power: f64,
    pub version: u32,
    pub events: Vec<CityEvent>,
    n: usize,
}

impl Default for Weather {
    fn default() -> Self {
        Weather::new(0, 0.0)
    }
}

/// Humidité du sol : pluie des deux dernières semaines, la plus récente compte le plus.
pub fn wetness(seed: u32, day: i64) -> f64 {
    let mut w = 0.0;
    let mut f = 1.0;
    for k in 0..14 {
        let d = day - k;
        if d < 0 {
            break;
        }
        w += natural_day(seed, d).rain * f;
        f *= 0.82;
    }
    w
}

/// Neige au sol : elle tient les jours de neige et fond les autres (selon la température).
pub fn snow_cover(seed: u32, day: i64) -> f64 {
    let mut s: f64 = 0.0;
    for d in (day - 20).max(0)..=day {
        let w = natural_day(seed, d);
        if w.kind == kind::SNOW {
            s += 0.35;
        } else if w.temp > 3.0 {
            s -= 0.06 * (w.temp - 2.0);
        } else {
            s -= 0.04;
        }
        s = s.clamp(0.0, 1.0);
    }
    s
}

/// Hauteur de crue que donne l'humidité du jour.
fn raw_flood(seed: u32, day: i64) -> u8 {
    let w = wetness(seed, day);
    if w < FLOOD_START {
        return 0;
    }
    (1 + ((w - FLOOD_START) / FLOOD_STEP) as u8).min(FLOOD_MAX)
}

/// Hauteur de crue naturelle (sans barrage ni catastrophe forcée) : l'eau monte vite et
/// redescend d'une case tous les `RECEDE_DAYS` jours.
pub fn natural_flood(seed: u32, day: i64) -> u8 {
    let mut level = 0u8;
    for k in 0..=(FLOOD_MAX as i64 * RECEDE_DAYS) {
        if day - k < 0 {
            break;
        }
        let drop = (k / RECEDE_DAYS) as u8;
        level = level.max(raw_flood(seed, day - k).saturating_sub(drop));
    }
    level
}

impl Weather {
    pub fn new(size: usize, seed: f64) -> Self {
        let n = size * size;
        Weather {
            seed: (to_i32(seed) as u32) ^ 0x00c1_0d05,
            save: WeatherSave {
                disasters: true,
                ..Default::default()
            },
            today: Day::default(),
            snow: 0.0,
            flood_level: 0,
            flood: vec![0; n],
            wind_power: 1.0,
            version: 0,
            events: Vec::new(),
            n,
        }
    }

    pub fn load(&mut self, save: Option<&WeatherSave>) {
        if let Some(s) = save {
            self.save = s.clone();
        }
    }

    /// Temps du jour, avec les catastrophes forcées.
    pub fn day(&self, day: i64) -> Day {
        let mut w = natural_day(self.seed, day);
        if let Some(s) = self.save.storm_day {
            if day >= s && day < s + FORCED_STORM_DAYS {
                w.kind = kind::STORM;
                w.rain = w.rain.max(1.3);
                w.wind = w.wind.max(0.9);
                w.temp = w.temp.max(1.0);
            }
        }
        w
    }

    /// Vent et pluie des sept derniers jours (jour compris).
    pub fn week_air(&self, day: i64) -> WeekAir {
        let mut w = WeekAir::default();
        let mut n = 0.0;
        for d in (day - 6).max(0)..=day.max(0) {
            let t = self.day(d);
            let (x, y) = wind_vector(t.dir);
            w.vx += x * t.wind;
            w.vy += y * t.wind;
            w.speed += t.wind;
            w.rain += t.rain;
            n += 1.0;
        }
        w.vx /= n;
        w.vy /= n;
        w.speed /= n;
        w.rain /= n;
        w
    }

    /// Hauteur de crue du jour : naturelle (après la période de grâce), forcée, moins les barrages.
    fn flood_for(&self, day: i64, dams: usize) -> u8 {
        let mut level = 0u8;
        if self.save.disasters && day > GRACE_DAYS {
            level = natural_flood(self.seed, day);
        }
        if let Some(s) = self.save.flood_day {
            let t = day - s;
            if (0..FORCED_FLOOD_DAYS + 3).contains(&t) {
                let forced = if t < FORCED_FLOOD_DAYS {
                    3
                } else {
                    (FORCED_FLOOD_DAYS + 3 - t) as u8
                };
                level = level.max(forced);
            }
        }
        level.saturating_sub(dams.min(2) as u8)
    }

    /// Fiche envoyée à l'affichage.
    pub fn info(&self, day: i64) -> WeatherInfo {
        WeatherInfo {
            kind: self.today.kind,
            season: season_of(day),
            temp: self.today.temp,
            rain: self.today.rain,
            wind: self.today.wind,
            wind_dir: self.today.dir,
            wind_power: self.wind_power,
            snow: (self.snow * 100.0).round() / 100.0,
            flood: self.flood_level,
            flood_tiles: self.flood.iter().filter(|&&f| f > 0).count() as f64,
            disasters: self.save.disasters,
        }
    }

    /// Risque d'incendie multiplié par le temps (canicule).
    pub fn fire_factor(&self) -> f64 {
        if self.today.kind == kind::HEAT {
            HEAT_FIRE
        } else {
            1.0
        }
    }

    pub fn flooded(&self, i: usize) -> bool {
        self.flood.get(i).is_some_and(|&f| f > 0)
    }

    pub fn trigger_flood(&mut self, day: i64) {
        self.save.flood_day = Some(day + 1);
    }

    pub fn trigger_storm(&mut self, day: i64) {
        self.save.storm_day = Some(day + 1);
    }

    /// Recalcule le temps et la crue sans rien abîmer (après un chargement).
    pub fn compute_now(&mut self, sim: &Simulation, day: i64) {
        self.today = self.day(day);
        self.snow = snow_cover(self.seed, day);
        let level = self.flood_for(day, dams(sim));
        self.set_flood(sim, level);
    }

    /// Un jour passe. Renvoie les bâtiments perdus [index, 0…] et les ruines [index, jours…].
    pub fn step(&mut self, sim: &mut Simulation, day: i64) -> (Vec<i32>, Vec<i32>) {
        self.events.clear();
        let before = self.today;
        self.today = self.day(day);
        self.snow = snow_cover(self.seed, day);
        let mut lost = Vec::new();
        let mut ruins = Vec::new();

        let was = self.flood_level;
        let level = self.flood_for(day, dams(sim));
        if level != was {
            self.set_flood(sim, level);
            if was == 0 && level > 0 {
                let tile = self.flood.iter().position(|&f| f > 0).unwrap_or(0);
                self.events.push(CityEvent {
                    kind: "flood",
                    tile,
                    text: "Crue : la rivière sort de son lit".into(),
                });
            } else if level == 0 {
                self.events.push(CityEvent {
                    kind: "dry",
                    tile: 0,
                    text: "Décrue : les quartiers inondés sèchent".into(),
                });
            }
        }

        // Sous l'eau : pas de feu, et les bâtiments peuvent être perdus.
        if self.flood_level > 0 {
            for i in 0..self.n.min(sim.buildings.len()) {
                let depth = self.flood[i];
                if depth == 0 {
                    continue;
                }
                sim.life.fire[i] = 0;
                if sim.buildings[i] == 0 {
                    continue;
                }
                let r = h01(self.seed, day * 65_536 + i as i64, 7);
                if r < FLOOD_DAMAGE * depth as f64 {
                    sim.buildings[i] = 0;
                    sim.life.ruins[i] = RUIN_DAYS;
                    lost.extend([i as i32, 0]);
                    ruins.extend([i as i32, RUIN_DAYS as i32]);
                }
            }
            if !lost.is_empty() {
                self.events.push(CityEvent {
                    kind: "flooded",
                    tile: lost[0] as usize,
                    text: format!(
                        "La crue a détruit {} bâtiment{}",
                        lost.len() / 2,
                        if lost.len() > 2 { "s" } else { "" }
                    ),
                });
            }
        }

        // Orage : la foudre met le feu à des bâtiments.
        let storm = self.today.kind == kind::STORM;
        let forced_storm = self
            .save
            .storm_day
            .is_some_and(|s| day >= s && day < s + FORCED_STORM_DAYS);
        if storm && (forced_storm || (self.save.disasters && day > GRACE_DAYS)) {
            if before.kind != kind::STORM {
                self.events.push(CityEvent {
                    kind: "storm",
                    tile: 0,
                    text: if season_of(day) == season::SUMMER {
                        "Orage violent sur la ville".into()
                    } else {
                        "Tempête : vents violents et foudre".into()
                    },
                });
            }
            let strikes = (h01(self.seed, day, 11) * (STRIKES + 1) as f64) as u32;
            for k in 0..strikes {
                let i = (h01(self.seed, day, 20 + k) * self.n as f64) as usize;
                if i >= sim.buildings.len()
                    || sim.buildings[i] == 0
                    || sim.life.fire[i] != 0
                    || self.flooded(i)
                {
                    continue;
                }
                sim.life.fire[i] = 1;
                self.events.push(CityEvent {
                    kind: "lightning",
                    tile: i,
                    text: "La foudre a mis le feu à un bâtiment".into(),
                });
            }
        } else if self.today.kind == kind::HEAT && before.kind != kind::HEAT {
            self.events.push(CityEvent {
                kind: "heat",
                tile: 0,
                text: "Canicule : risque d’incendie accru".into(),
            });
        }

        // Les catastrophes forcées terminées sont oubliées.
        if self
            .save
            .flood_day
            .is_some_and(|s| day >= s + FORCED_FLOOD_DAYS + 3)
        {
            self.save.flood_day = None;
        }
        if self
            .save
            .storm_day
            .is_some_and(|s| day >= s + FORCED_STORM_DAYS)
        {
            self.save.storm_day = None;
        }
        (lost, ruins)
    }

    /// Met la crue à la hauteur donnée : cases à moins de `level` cases de l'eau, bord irrégulier.
    fn set_flood(&mut self, sim: &Simulation, level: u8) {
        self.flood_level = level;
        self.version += 1;
        self.flood.iter_mut().for_each(|f| *f = 0);
        if level == 0 || self.flood.len() != sim.terrain.len() {
            return;
        }
        let dist = water_distance(&sim.terrain, sim.size, level as usize + 1);
        for i in 0..self.n {
            let d = dist[i];
            if d == 0 || d == u8::MAX {
                continue;
            }
            // Bord de crue irrégulier : une case peut rester au sec un peu plus près de l'eau.
            let reach = level as f64 - h01(self.seed, i as i64, 5) * 0.9;
            let depth = reach - (d as f64 - 1.0);
            if depth > 0.0 {
                self.flood[i] = (depth.ceil() as u8).clamp(1, FLOOD_MAX);
            }
        }
    }
}

/// Barrages de la ville (chacun abaisse les crues d'une case, deux au plus).
fn dams(sim: &Simulation) -> usize {
    sim.structures
        .iter()
        .filter(|&&v| v != 0 && structure_type(v) == st::DAM && v & 15 == 0)
        .count()
}

/// Distance (en cases, 4 voisins) de chaque case de terre à l'eau, jusqu'à `max` ; 0 sur l'eau.
pub fn water_distance(terrain: &[u8], size: usize, max: usize) -> Vec<u8> {
    let n = size * size;
    let mut dist = vec![u8::MAX; n];
    let mut queue = std::collections::VecDeque::new();
    for i in 0..n {
        if terrain[i] == terrain::WATER {
            dist[i] = 0;
            queue.push_back(i);
        }
    }
    while let Some(i) = queue.pop_front() {
        let d = dist[i] as usize;
        if d >= max {
            continue;
        }
        let x = (i % size) as i64;
        let y = (i / size) as i64;
        for (nx, ny) in [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)] {
            if !in_bounds(nx, ny, size) {
                continue;
            }
            let j = ny as usize * size + nx as usize;
            if dist[j] == u8::MAX {
                dist[j] = (d + 1) as u8;
                queue.push_back(j);
            }
        }
    }
    dist
}
