//! Grands projets régionaux (grand aéroport, port de commerce, université) : chacun occupe
//! une case entière de la région, choisie sur l'écran de la région (src/ui/RegionScreen.ts),
//! à la place d'une ville. Toutes les villes peuvent les financer chaque mois ; une fois
//! terminés, ils relèvent la demande des villes proches, et les voisines directes du site
//! touchent des redevances. Un seul projet de chaque genre par région.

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
    /// Coût du chantier, financé par les contributions des villes de la région.
    pub cost: f64,
    /// Habitants qu'il faut dans toute la région pour lancer le projet.
    pub min_population: f64,
}

pub fn grand_spec(kind: u8) -> Option<GrandSpec> {
    let s = |name, cost, min_population| GrandSpec {
        name,
        cost,
        min_population,
    };
    match kind {
        AIRPORT => Some(s("Grand aéroport", 80_000.0, 6000.0)),
        PORT => Some(s("Port de commerce", 60_000.0, 4000.0)),
        UNIVERSITY => Some(s("Université", 50_000.0, 3000.0)),
        _ => None,
    }
}

/// Ce qu'un projet terminé apporte à une ville située à `distance` cases de région du site
/// (1 = voisine, diagonale comprise) : demande (r, c, i) et recette mensuelle. Seules les
/// voisines directes touchent des redevances.
pub fn grand_effect(kind: u8, distance: f64) -> (f64, f64, f64, f64) {
    let d = distance as i64;
    match (kind, d) {
        (_, d) if d < 1 => (0.0, 0.0, 0.0, 0.0),
        (AIRPORT, 1) => (0.03, 0.12, 0.10, 750.0),
        (AIRPORT, 2) => (0.0, 0.08, 0.06, 0.0),
        (AIRPORT, 3) => (0.0, 0.04, 0.03, 0.0),
        (AIRPORT, _) => (0.0, 0.02, 0.01, 0.0),
        (PORT, 1) => (0.0, 0.04, 0.16, 550.0),
        (PORT, 2) => (0.0, 0.02, 0.09, 0.0),
        (PORT, 3) => (0.0, 0.0, 0.04, 0.0),
        (UNIVERSITY, 1) => (0.10, 0.05, 0.0, 350.0),
        (UNIVERSITY, 2) => (0.06, 0.02, 0.0, 0.0),
        (UNIVERSITY, 3) => (0.03, 0.0, 0.0, 0.0),
        _ => (0.0, 0.0, 0.0, 0.0),
    }
}

/// Montants proposés pour la contribution mensuelle d'une ville.
pub const PLEDGES: [f64; 6] = [0.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0];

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
    /// Case de la région qu'il occupe, une fois lancé.
    pub slot: Option<f64>,
    /// Nom de la case qui l'accueille.
    #[serde(rename = "hostName")]
    pub host_name: String,
    /// Distance en cases de région entre la ville jouée et le site.
    pub distance: f64,
    pub cost: f64,
    pub funded: f64,
    pub progress: f64,
    pub pledge: f64,
    pub paid: f64,
    pub note: String,
    /// Ce que le projet apporte (ou apportera) à la ville jouée.
    pub effect: GrandEffect,
    #[serde(rename = "minPopulation")]
    pub min_population: f64,
    #[serde(rename = "regionPopulation")]
    pub region_population: f64,
}

/// Anciennes parties : les grands projets étaient posés dans une ville. Ils occupent
/// désormais une case de la région ; on libère leurs tuiles (les sommes versées restent).
pub fn clear_legacy_sites(structures: &mut [u8]) -> bool {
    let mut any = false;
    for v in structures.iter_mut() {
        if *v >> 4 == st::GRAND {
            *v = 0;
            any = true;
        }
    }
    any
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

/// Projet de ce genre lancé dans la région.
fn launched(sim: &Simulation, kind: u8) -> Option<&RegionProject> {
    let ctx = sim.region.ctx.as_ref()?;
    ctx.projects
        .iter()
        .find(|p| kind_of_key(&p.key) == Some(kind))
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
            let project = launched(sim, kind);
            let funded = match project {
                Some(p) => p.funded_others + sim.grand.paid[k],
                None => 0.0,
            };
            let complete = project.is_some() && funded >= spec.cost;
            let distance = project.map(|p| p.distance).unwrap_or(0.0);
            let (r, c, i, monthly) = match project {
                Some(_) => grand_effect(kind, distance),
                // Pas encore lancé : ce qu'en tirerait une voisine du site.
                None => grand_effect(kind, 1.0),
            };
            let note = if project.is_none() && region_pop < spec.min_population {
                format!(
                    "Il faut {} habitants dans la région",
                    crate::js::fr_one_decimal(spec.min_population)
                )
            } else {
                String::new()
            };
            GrandStatus {
                kind,
                key: KEYS[k],
                name: spec.name,
                state: match project {
                    None => "libre",
                    Some(_) if complete => "termine",
                    Some(_) => "chantier",
                },
                slot: project.map(|p| p.slot),
                host_name: project.map(|p| p.host_name.clone()).unwrap_or_default(),
                distance,
                cost: spec.cost,
                funded: funded.min(spec.cost),
                progress: (funded / spec.cost).min(1.0),
                pledge: sim.grand.pledge[k],
                paid: sim.grand.paid[k],
                note,
                effect: GrandEffect { r, c, i, monthly },
                min_population: spec.min_population,
                region_population: region_pop,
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
        if s.state != "termine" {
            continue;
        }
        out.r += s.effect.r;
        out.c += s.effect.c;
        out.i += s.effect.i;
        out.monthly += s.effect.monthly;
    }
    out
}

/// Contributions de la ville à chaque genre de projet pour le mois.
pub fn monthly_costs(sim: &Simulation) -> [f64; GRAND_COUNT] {
    let mut pay = [0.0; GRAND_COUNT];
    for s in statuses(sim) {
        if s.state == "chantier" {
            pay[s.kind as usize] = s.pledge.min(s.cost - s.funded).max(0.0);
        }
    }
    pay
}
