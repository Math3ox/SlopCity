//! Grands projets régionaux (grand aéroport, port de commerce, université) : une ville de la
//! région les accueille, toutes peuvent les financer chaque mois, et une fois terminés ils
//! relèvent la demande des villes proches et rapportent à la ville hôte.
//!
//! Sur la carte, un grand projet occupe un rectangle du calque `structures` dont toutes les
//! tuiles valent `encode_grand(genre)` ; son coin est la première de ces tuiles (une seule
//! construction de chaque genre par région).

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::js::round;
use crate::sim::Simulation;

pub const AIRPORT: u8 = 0;
pub const PORT: u8 = 1;
pub const UNIVERSITY: u8 = 2;
pub const GRAND_COUNT: usize = 3;
/// Clés des genres, comme dans `RegionData.projects[].type` côté TypeScript.
pub const KEYS: [&str; GRAND_COUNT] = ["aeroport", "port", "universite"];

#[derive(Clone, Copy, Debug)]
pub struct GrandSpec {
    pub name: &'static str,
    /// Emprise : `w` tuiles le long de x, `h` le long de y.
    pub w: i64,
    pub h: i64,
    /// Prix du terrain et des fondations, payé par la ville hôte à la pose.
    pub site_cost: f64,
    /// Coût du chantier, financé par les contributions des villes de la région.
    pub cost: f64,
    /// Entretien payé par la ville hôte une fois le projet terminé (§ par mois).
    pub upkeep: f64,
    /// Habitants qu'il faut dans toute la région pour lancer le projet.
    pub min_population: f64,
}

pub fn grand_spec(kind: u8) -> Option<GrandSpec> {
    let s = |name, w, h, site_cost, cost, upkeep, min_population| GrandSpec {
        name,
        w,
        h,
        site_cost,
        cost,
        upkeep,
        min_population,
    };
    match kind {
        AIRPORT => Some(s("Grand aéroport", 10, 5, 6000.0, 80_000.0, 600.0, 6000.0)),
        PORT => Some(s("Port de commerce", 6, 4, 4000.0, 60_000.0, 400.0, 4000.0)),
        UNIVERSITY => Some(s("Université", 5, 5, 4000.0, 50_000.0, 450.0, 3000.0)),
        _ => None,
    }
}

/// Ce qu'un projet terminé apporte à une ville située à `distance` villes de l'hôte (0 = l'hôte) :
/// demande (r, c, i) et recette mensuelle.
pub fn grand_effect(kind: u8, distance: f64) -> (f64, f64, f64, f64) {
    let d = distance as i64;
    match (kind, d) {
        (AIRPORT, 0) => (0.03, 0.12, 0.10, 1500.0),
        (AIRPORT, 1) => (0.0, 0.08, 0.06, 0.0),
        (AIRPORT, 2) => (0.0, 0.04, 0.03, 0.0),
        (AIRPORT, _) => (0.0, 0.02, 0.01, 0.0),
        (PORT, 0) => (0.0, 0.04, 0.16, 1100.0),
        (PORT, 1) => (0.0, 0.02, 0.09, 0.0),
        (PORT, 2) => (0.0, 0.0, 0.04, 0.0),
        (UNIVERSITY, 0) => (0.10, 0.05, 0.0, 700.0),
        (UNIVERSITY, 1) => (0.06, 0.02, 0.0, 0.0),
        (UNIVERSITY, 2) => (0.03, 0.0, 0.0, 0.0),
        _ => (0.0, 0.0, 0.0, 0.0),
    }
}

/// Montants proposés pour la contribution mensuelle d'une ville.
pub const PLEDGES: [f64; 6] = [0.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0];

#[inline]
pub fn encode_grand(kind: u8) -> u8 {
    (st::GRAND << 4) | kind
}

pub fn kind_of_key(key: &str) -> Option<u8> {
    KEYS.iter().position(|k| *k == key).map(|k| k as u8)
}

/// Grand projet connu de la région (lu dans le contexte de la ville jouée).
#[derive(Clone, Debug, Deserialize)]
pub struct RegionProject {
    #[serde(rename = "type")]
    pub key: String,
    pub slot: f64,
    #[serde(rename = "hostName", default)]
    pub host_name: String,
    #[serde(default)]
    pub distance: f64,
    /// Ce que les autres villes de la région ont déjà versé.
    #[serde(rename = "fundedOthers", default)]
    pub funded_others: f64,
}

/// Ce que la ville garde dans sa sauvegarde.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct GrandSave {
    /// Total versé par la ville à chaque genre de projet, depuis toujours.
    pub paid: [f64; GRAND_COUNT],
    /// Contribution mensuelle choisie.
    pub pledge: [f64; GRAND_COUNT],
}

#[derive(Clone, Debug, Default)]
pub struct GrandProjects {
    pub paid: [f64; GRAND_COUNT],
    pub pledge: [f64; GRAND_COUNT],
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct GrandEffect {
    pub r: f64,
    pub c: f64,
    pub i: f64,
    pub monthly: f64,
}

/// Un grand projet vu de la ville jouée, pour le panneau et le budget.
#[derive(Serialize, Clone, Debug)]
pub struct GrandStatus {
    pub kind: u8,
    #[serde(rename = "type")]
    pub key: &'static str,
    pub name: &'static str,
    /// "libre" (personne ne l'a lancé), "chantier" ou "termine".
    pub state: &'static str,
    /// Vrai si la ville jouée l'accueille.
    pub here: bool,
    #[serde(rename = "hostName")]
    pub host_name: String,
    pub distance: f64,
    pub cost: f64,
    pub funded: f64,
    pub progress: f64,
    pub pledge: f64,
    pub paid: f64,
    /// Coin et taille de l'emprise, quand la ville l'accueille.
    pub at: Option<[i64; 4]>,
    /// Faux si la ville hôte n'a pas encore relié le projet à une route.
    pub operating: bool,
    pub note: String,
    /// Ce que le projet apporte (ou apportera) à la ville jouée.
    pub effect: GrandEffect,
    #[serde(rename = "minPopulation")]
    pub min_population: f64,
    #[serde(rename = "regionPopulation")]
    pub region_population: f64,
    #[serde(rename = "siteCost")]
    pub site_cost: f64,
    pub upkeep: f64,
    pub w: i64,
    pub h: i64,
}

/// Coin haut de l'emprise d'un grand projet de ce genre sur la carte, s'il y en a un.
pub fn grand_origin(structures: &[u8], size: usize, kind: u8) -> Option<(i64, i64)> {
    let v = encode_grand(kind);
    structures
        .iter()
        .position(|&s| s == v)
        .map(|i| ((i % size) as i64, (i / size) as i64))
}

/// Tuiles de l'emprise d'un grand projet posé avec son coin en (x, y).
pub fn grand_footprint(kind: u8, x: i64, y: i64) -> Vec<(i64, i64)> {
    let Some(s) = grand_spec(kind) else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity((s.w * s.h) as usize);
    for dy in 0..s.h {
        for dx in 0..s.w {
            out.push((x + dx, y + dy));
        }
    }
    out
}

/// Une route touche-t-elle le bord de l'emprise ?
fn reaches_road(sim: &Simulation, kind: u8, o: (i64, i64)) -> bool {
    let Some(s) = grand_spec(kind) else {
        return false;
    };
    let size = sim.size;
    let road_at =
        |x: i64, y: i64| in_bounds(x, y, size) && sim.roads[y as usize * size + x as usize] != 0;
    (o.0..o.0 + s.w).any(|x| road_at(x, o.1 - 1) || road_at(x, o.1 + s.h))
        || (o.1..o.1 + s.h).any(|y| road_at(o.0 - 1, y) || road_at(o.0 + s.w, y))
}

impl GrandProjects {
    pub fn load(save: Option<&GrandSave>) -> Self {
        match save {
            Some(s) => GrandProjects {
                paid: s.paid,
                pledge: s.pledge,
            },
            None => GrandProjects::default(),
        }
    }

    pub fn save(&self) -> Option<GrandSave> {
        if self.paid.iter().all(|&p| p == 0.0) && self.pledge.iter().all(|&p| p == 0.0) {
            return None;
        }
        Some(GrandSave {
            paid: self.paid,
            pledge: self.pledge,
        })
    }

    pub fn set_pledge(&mut self, kind: u8, amount: f64) -> bool {
        let k = kind as usize;
        if k >= GRAND_COUNT || !amount.is_finite() || amount < 0.0 {
            return false;
        }
        self.pledge[k] = round(amount);
        true
    }
}

/// Projet de ce genre ailleurs dans la région (pas dans la ville jouée).
fn elsewhere(sim: &Simulation, kind: u8) -> Option<&RegionProject> {
    let ctx = sim.region.ctx.as_ref()?;
    ctx.projects
        .iter()
        .find(|p| kind_of_key(&p.key) == Some(kind) && p.slot != ctx.slot)
}

/// Ce que les autres villes ont versé pour le projet de ce genre.
fn funded_by_others(sim: &Simulation, kind: u8) -> f64 {
    let Some(ctx) = sim.region.ctx.as_ref() else {
        return 0.0;
    };
    ctx.projects
        .iter()
        .find(|p| kind_of_key(&p.key) == Some(kind))
        .map(|p| p.funded_others)
        .unwrap_or(0.0)
}

pub fn region_population(sim: &Simulation) -> f64 {
    sim.stats.population
        + sim
            .region
            .ctx
            .as_ref()
            .map(|c| c.region_population)
            .unwrap_or(0.0)
}

/// État de chaque genre de grand projet vu de la ville jouée.
pub fn statuses(sim: &Simulation) -> Vec<GrandStatus> {
    let region_pop = region_population(sim);
    (0..GRAND_COUNT as u8)
        .map(|kind| {
            let spec = grand_spec(kind).unwrap();
            let k = kind as usize;
            let local = grand_origin(&sim.structures, sim.size, kind);
            let other = if local.is_some() {
                None
            } else {
                elsewhere(sim, kind)
            };
            let exists = local.is_some() || other.is_some();
            let funded = if exists {
                funded_by_others(sim, kind) + sim.grand.paid[k]
            } else {
                0.0
            };
            let complete = exists && funded >= spec.cost;
            let operating = match local {
                Some(o) => reaches_road(sim, kind, o),
                None => other.is_some(),
            };
            let distance = other.map(|p| p.distance).unwrap_or(0.0);
            let (r, c, i, monthly) = grand_effect(kind, distance);
            let note = if !exists {
                if region_pop < spec.min_population {
                    format!(
                        "Il faut {} habitants dans la région",
                        crate::js::fr_one_decimal(spec.min_population)
                    )
                } else {
                    String::new()
                }
            } else if local.is_some() && !operating {
                "Il faut une route qui touche le site".to_string()
            } else {
                String::new()
            };
            GrandStatus {
                kind,
                key: KEYS[k],
                name: spec.name,
                state: if !exists {
                    "libre"
                } else if complete {
                    "termine"
                } else {
                    "chantier"
                },
                here: local.is_some(),
                host_name: match (local, other) {
                    (Some(_), _) => sim
                        .region
                        .ctx
                        .as_ref()
                        .map(|c| c.city_name.clone())
                        .unwrap_or_default(),
                    (None, Some(p)) => p.host_name.clone(),
                    _ => String::new(),
                },
                distance,
                cost: spec.cost,
                funded: funded.min(spec.cost),
                progress: if exists {
                    (funded / spec.cost).min(1.0)
                } else {
                    0.0
                },
                pledge: sim.grand.pledge[k],
                paid: sim.grand.paid[k],
                at: local.map(|o| [o.0, o.1, spec.w, spec.h]),
                operating,
                note,
                effect: GrandEffect {
                    r,
                    c,
                    i,
                    monthly: if local.is_some() { monthly } else { 0.0 },
                },
                min_population: spec.min_population,
                region_population: region_pop,
                site_cost: spec.site_cost,
                upkeep: spec.upkeep,
                w: spec.w,
                h: spec.h,
            }
        })
        .collect()
}

/// Effets des projets terminés et en service sur la ville jouée : demande et recette mensuelle.
pub fn active_effects(sim: &Simulation) -> GrandEffect {
    let mut out = GrandEffect {
        r: 0.0,
        c: 0.0,
        i: 0.0,
        monthly: 0.0,
    };
    for s in statuses(sim) {
        if s.state != "termine" || !s.operating {
            continue;
        }
        out.r += s.effect.r;
        out.c += s.effect.c;
        out.i += s.effect.i;
        out.monthly += s.effect.monthly;
    }
    out
}

/// (contributions par genre, entretien des projets terminés accueillis) pour le mois.
pub fn monthly_costs(sim: &Simulation) -> ([f64; GRAND_COUNT], f64) {
    let mut pay = [0.0; GRAND_COUNT];
    let mut upkeep = 0.0;
    for s in statuses(sim) {
        let k = s.kind as usize;
        match s.state {
            "chantier" => pay[k] = s.pledge.min(s.cost - s.funded).max(0.0),
            "termine" if s.here => upkeep += s.upkeep,
            _ => {}
        }
    }
    (pay, upkeep)
}

/// Raison pour laquelle on ne peut pas lancer ce projet ici, ou `None`.
pub fn placement_problem(sim: &Simulation, kind: u8, x: i64, y: i64) -> Option<String> {
    let spec = grand_spec(kind)?;
    if grand_origin(&sim.structures, sim.size, kind).is_some() {
        return Some(format!("{} : déjà sur la carte", spec.name));
    }
    if let Some(p) = elsewhere(sim, kind) {
        return Some(format!("{} : déjà lancé à {}", spec.name, p.host_name));
    }
    let pop = region_population(sim);
    if pop < spec.min_population {
        return Some(format!(
            "Il faut {} habitants dans la région (aujourd’hui {})",
            crate::js::fr_one_decimal(spec.min_population),
            crate::js::fr_one_decimal(round(pop))
        ));
    }
    let size = sim.size;
    let tiles = grand_footprint(kind, x, y);
    for &(tx, ty) in &tiles {
        if !in_bounds(tx, ty, size) {
            return Some("Hors de la carte".into());
        }
        let i = ty as usize * size + tx as usize;
        if sim.terrain[i] == terrain::WATER {
            return Some("Impossible sur l’eau".into());
        }
        if sim.roads[i] != 0 {
            return Some("Une route est sur le passage".into());
        }
        if sim.structures[i] != 0 {
            return Some("Un bâtiment est déjà là".into());
        }
    }
    if kind == PORT {
        // Les quais (côté x + w ou y + h, vers l'avant) doivent border l'eau.
        let water = |tx: i64, ty: i64| {
            in_bounds(tx, ty, size)
                && sim.terrain[ty as usize * size + tx as usize] == terrain::WATER
        };
        let mut n = 0;
        for dx in 0..spec.w {
            n += water(x + dx, y - 1) as i32 + water(x + dx, y + spec.h) as i32;
        }
        for dy in 0..spec.h {
            n += water(x - 1, y + dy) as i32 + water(x + spec.w, y + dy) as i32;
        }
        if n < 3 {
            return Some("Le port doit border l’eau".into());
        }
    }
    None
}
