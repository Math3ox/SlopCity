//! Tourisme : visiteurs attirés par les monuments, les parcs et les grands projets, et office du
//! tourisme améliorable par niveaux (comme la mairie) qui débloque de quoi les faire venir et en
//! tirer de l'argent : taxe de séjour et hôtels, campagnes de publicité, festivals, circuits
//! régionaux.
//!
//! L'office est un monument (genre `OFFICE`, débloqué au palier Village) ; son niveau est gardé
//! dans la sauvegarde (`tourism`). Sans office, les monuments attirent déjà des visiteurs comme
//! avant (ligne « tourisme » du budget) ; l'office multiplie ces visiteurs et ajoute ses recettes.

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::js::round;
use crate::progress::{built_landmarks, landmark_origin, landmark_spec, reaches_road};
use crate::sim::Simulation;

/// Genre de monument de l'office du tourisme.
pub const OFFICE: u8 = 6;
/// Ce qu'un visiteur dépense dans la ville (§), sans les hôtels.
pub const SPEND: f64 = 0.5;
/// Dépense en plus d'un visiteur qui dort à l'hôtel (niveau 2).
pub const HOTEL_SPEND: f64 = 0.2;
/// Visiteurs perdus par § de taxe de séjour (part).
pub const TAX_LOSS: f64 = 0.8;
pub const TAX_STEPS: [f64; 6] = [0.0, 0.1, 0.2, 0.3, 0.4, 0.5];
pub const MAX_LEVEL: u8 = 5;

pub struct Level {
    pub name: &'static str,
    /// Prix de l'agrandissement (0 pour le niveau 1 : c'est la pose de l'office).
    pub cost: f64,
    pub population: f64,
    /// Entretien total de l'office à ce niveau (§ par mois).
    pub upkeep: f64,
    /// Ce que le niveau débloque, pour le panneau.
    pub features: &'static [&'static str],
}

pub const LEVELS: [Level; MAX_LEVEL as usize] = [
    Level {
        name: "Point information",
        cost: 0.0,
        population: 0.0,
        upkeep: 20.0,
        features: &[
            "Visiteurs +10 %",
            "Les parcs et jardins attirent aussi des promeneurs",
            "Suivi des visiteurs dans ce panneau",
        ],
    },
    Level {
        name: "Office de tourisme",
        cost: 5000.0,
        population: 1000.0,
        upkeep: 45.0,
        features: &[
            "Hôtels : les visiteurs dorment sur place et dépensent plus",
            "Les visiteurs font tourner les commerces (demande C)",
            "Taxe de séjour réglable",
        ],
    },
    Level {
        name: "Office classé",
        cost: 10000.0,
        population: 2500.0,
        upkeep: 80.0,
        features: &[
            "Visiteurs +10 % de plus",
            "Campagnes de publicité régionale ou nationale",
        ],
    },
    Level {
        name: "Maison du tourisme",
        cost: 18000.0,
        population: 5000.0,
        upkeep: 120.0,
        features: &[
            "Festivals : fête de quartier, festival d’été, marché de Noël",
            "Visiteurs +10 % de plus",
        ],
    },
    Level {
        name: "Agence d’attractivité",
        cost: 30000.0,
        population: 9000.0,
        upkeep: 180.0,
        features: &[
            "Circuits régionaux : excursionnistes des villes voisines",
            "Aéroport, port et université de la région amènent des visiteurs",
            "Visiteurs +15 % de plus",
        ],
    },
];

pub fn level_spec(level: u8) -> Option<&'static Level> {
    LEVELS.get((level as usize).checked_sub(1)?)
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Campaign {
    pub id: u8,
    pub name: &'static str,
    pub monthly: f64,
    pub boost: f64,
}

pub const CAMPAIGNS: [Campaign; 3] = [
    Campaign {
        id: 0,
        name: "Aucune",
        monthly: 0.0,
        boost: 0.0,
    },
    Campaign {
        id: 1,
        name: "Affiches dans la région",
        monthly: 250.0,
        boost: 0.2,
    },
    Campaign {
        id: 2,
        name: "Campagne nationale",
        monthly: 800.0,
        boost: 0.45,
    },
];

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Festival {
    pub kind: u8,
    pub name: &'static str,
    pub cost: f64,
    pub days: i64,
    pub boost: f64,
    /// Saison imposée (`weather::season`), ou aucune.
    #[serde(skip)]
    pub season: Option<u8>,
    pub when: &'static str,
}

pub const FESTIVALS: [Festival; 3] = [
    Festival {
        kind: 0,
        name: "Fête de quartier",
        cost: 1500.0,
        days: 15,
        boost: 0.3,
        season: None,
        when: "toute l’année",
    },
    Festival {
        kind: 1,
        name: "Festival d’été",
        cost: 4000.0,
        days: 30,
        boost: 0.7,
        season: Some(crate::weather::season::SUMMER),
        when: "en été",
    },
    Festival {
        kind: 2,
        name: "Marché de Noël",
        cost: 3000.0,
        days: 30,
        boost: 0.6,
        season: Some(crate::weather::season::WINTER),
        when: "en hiver",
    },
];

/// Délai entre deux débuts de festival (jours).
pub const FESTIVAL_COOLDOWN: i64 = 90;

// ------------------------------------------------------------------ état sauvegardé

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct TourismSave {
    pub level: u8,
    #[serde(default)]
    pub tax: f64,
    #[serde(default)]
    pub campaign: u8,
    #[serde(
        default,
        rename = "festivalKind",
        skip_serializing_if = "Option::is_none"
    )]
    pub festival_kind: Option<u8>,
    #[serde(default, rename = "festivalStart")]
    pub festival_start: i64,
}

#[derive(Clone, Debug, Default)]
pub struct Tourism {
    /// Niveau de l'office (0 = pas d'office).
    pub level: u8,
    /// Taxe de séjour, § par visiteur.
    pub tax: f64,
    pub campaign: u8,
    /// Dernier festival lancé et son premier jour.
    pub festival_kind: Option<u8>,
    pub festival_start: i64,
}

impl Tourism {
    pub fn load(save: Option<&TourismSave>) -> Self {
        match save {
            Some(s) => Tourism {
                level: s.level.min(MAX_LEVEL),
                tax: s.tax.clamp(0.0, 0.5),
                campaign: s.campaign.min(CAMPAIGNS.len() as u8 - 1),
                festival_kind: s.festival_kind.filter(|&k| (k as usize) < FESTIVALS.len()),
                festival_start: s.festival_start,
            },
            None => Tourism::default(),
        }
    }

    pub fn save(&self) -> Option<TourismSave> {
        if self.level == 0 && self.festival_kind.is_none() {
            return None;
        }
        Some(TourismSave {
            level: self.level,
            tax: self.tax,
            campaign: self.campaign,
            festival_kind: self.festival_kind,
            festival_start: self.festival_start,
        })
    }
}

// ------------------------------------------------------------------ visiteurs

/// Un poste du calcul des visiteurs, pour le panneau.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Line {
    pub label: String,
    pub value: f64,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Visitors {
    /// Visiteurs par mois.
    pub total: f64,
    /// D'où ils viennent (visiteurs avant les multiplicateurs).
    pub sources: Vec<Line>,
    /// Ce qui les multiplie (en part : 0,2 = +20 %).
    pub factors: Vec<Line>,
    /// Dépenses dans la ville (§ par mois).
    pub spending: f64,
    /// Taxe de séjour (§ par mois).
    #[serde(rename = "taxIncome")]
    pub tax_income: f64,
    /// Coût mensuel de l'office : entretien du niveau et campagne.
    pub upkeep: f64,
    /// Demande commerciale apportée par les visiteurs (hôtels, niveau 2).
    #[serde(rename = "demandC")]
    pub demand_c: f64,
    /// Ambiance d'un festival en cours : demande résidentielle.
    #[serde(rename = "demandR")]
    pub demand_r: f64,
}

/// Coin de l'office s'il est sur la carte.
pub fn office_origin(sim: &Simulation) -> Option<(i64, i64)> {
    landmark_origin(&sim.structures, sim.size, OFFICE)
}

/// Niveau de l'office en service (posé et desservi par une route), 0 sinon.
pub fn active_level(sim: &Simulation) -> u8 {
    match office_origin(sim) {
        Some(o) if reaches_road(sim, OFFICE, o) => sim.tourism.level.max(1),
        _ => 0,
    }
}

/// Festival en cours : (fête, jours restants).
pub fn running_festival(sim: &Simulation) -> Option<(&'static Festival, i64)> {
    let f = FESTIVALS.get(sim.tourism.festival_kind? as usize)?;
    let left = sim.tourism.festival_start + f.days - sim.tick_count;
    (left > 0).then_some((f, left))
}

fn parks(sim: &Simulation) -> f64 {
    let mut tiles = [0.0f64; 3];
    for &v in &sim.structures {
        if v == 0 {
            continue;
        }
        match structure_type(v) {
            st::SQUARE => tiles[0] += 1.0,
            st::GARDEN => tiles[1] += 1.0,
            st::BOULES => tiles[2] += 1.0,
            _ => {}
        }
    }
    // Promeneurs par parc : square 15, jardin à la française 60, boulodrome 10.
    tiles[0] * 15.0 + tiles[1] / 4.0 * 60.0 + tiles[2] * 10.0
}

pub fn visitors(sim: &Simulation) -> Visitors {
    let level = active_level(sim);
    let mood = sim.population.average_happiness.unwrap_or(50.0);
    let mood_factor = (mood / 70.0).clamp(0.5, 1.2);
    let mut v = Visitors::default();
    let mut base = 0.0;
    // Monuments desservis (comme avant l'office : recette = visiteurs × dépense).
    for (k, o) in built_landmarks(sim) {
        let Some(s) = landmark_spec(k) else { continue };
        if s.tourism <= 0.0 || !reaches_road(sim, k, o) {
            continue;
        }
        let n = round(s.tourism * mood_factor) / SPEND;
        base += n;
        v.sources.push(Line {
            label: s.name.into(),
            value: n,
        });
    }
    if level >= 1 {
        let n = round(parks(sim) * mood_factor);
        if n > 0.0 {
            base += n;
            v.sources.push(Line {
                label: "Parcs et jardins".into(),
                value: n,
            });
        }
    }
    if level >= 5 {
        // Excursionnistes des villes voisines et passagers des grands projets proches.
        let others = sim
            .region
            .ctx
            .as_ref()
            .map(|c| c.region_population)
            .unwrap_or(0.0);
        let n = round(others * 0.02);
        if n > 0.0 {
            base += n;
            v.sources.push(Line {
                label: "Excursions depuis la région".into(),
                value: n,
            });
        }
        for s in crate::grand::statuses(sim) {
            if s.state != "termine" || !(s.here && s.operating || !s.here && s.distance <= 2.0) {
                continue;
            }
            let n = match s.kind {
                crate::grand::AIRPORT => 1500.0,
                crate::grand::PORT => 600.0,
                _ => 400.0,
            };
            base += n;
            v.sources.push(Line {
                label: s.name.into(),
                value: n,
            });
        }
    }
    let mut factor = 1.0;
    let mut push = |v: &mut Visitors, label: &str, f: f64| {
        if f != 0.0 {
            factor += f;
            v.factors.push(Line {
                label: label.into(),
                value: f,
            });
        }
    };
    if level >= 1 {
        let office = [0.1, 0.1, 0.2, 0.3, 0.45][level as usize - 1];
        push(&mut v, LEVELS[level as usize - 1].name, office);
    }
    if level >= 3 {
        let c = CAMPAIGNS[sim.tourism.campaign as usize];
        push(&mut v, c.name, c.boost);
    }
    let festival = running_festival(sim);
    if level >= 4 {
        if let Some((f, _)) = festival {
            push(&mut v, f.name, f.boost);
        }
    }
    let tax = if level >= 2 { sim.tourism.tax } else { 0.0 };
    push(&mut v, "Taxe de séjour", -tax * TAX_LOSS);
    v.total = round(base * factor.max(0.0));
    let spend = if level >= 2 {
        SPEND + HOTEL_SPEND
    } else {
        SPEND
    };
    v.spending = round(v.total * spend);
    v.tax_income = round(v.total * tax);
    if level >= 1 {
        v.upkeep = LEVELS[level as usize - 1].upkeep - landmark_spec(OFFICE).unwrap().upkeep;
        if level >= 3 {
            v.upkeep += CAMPAIGNS[sim.tourism.campaign as usize].monthly;
        }
    }
    if level >= 2 {
        v.demand_c = (v.total / 50_000.0).min(0.08);
    }
    if level >= 4 && festival.is_some() {
        v.demand_r = 0.02;
    }
    v
}

// ------------------------------------------------------------------ actions

#[derive(Serialize)]
pub struct TourismResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub funds: f64,
}

fn answer(sim: &Simulation, reason: Option<String>) -> TourismResult {
    TourismResult {
        ok: reason.is_none(),
        reason,
        funds: sim.funds,
    }
}

/// Pourquoi on ne peut pas passer au niveau suivant, ou `None`.
pub fn upgrade_problem(sim: &Simulation) -> Option<String> {
    let Some(o) = office_origin(sim) else {
        return Some("Construisez d’abord l’office du tourisme".into());
    };
    let level = sim.tourism.level.max(1);
    let Some(next) = level_spec(level + 1) else {
        return Some("L’office est déjà au plus haut niveau".into());
    };
    if !reaches_road(sim, OFFICE, o) {
        return Some("Reliez l’office à une route".into());
    }
    if sim.stats.population < next.population {
        return Some(format!(
            "Il faut {} habitants",
            crate::js::fr_one_decimal(next.population)
        ));
    }
    if sim.funds < next.cost {
        return Some("Pas assez d’argent".into());
    }
    None
}

pub fn upgrade(sim: &mut Simulation) -> TourismResult {
    if let Some(p) = upgrade_problem(sim) {
        return answer(sim, Some(p));
    }
    let level = sim.tourism.level.max(1) + 1;
    let spec = level_spec(level).unwrap();
    sim.funds -= spec.cost;
    sim.tourism.level = level;
    let day = sim.tick_count;
    sim.progress.write(
        day,
        "tourisme",
        format!("L’office du tourisme devient « {} »", spec.name),
        format!(
            "Agrandissement de {} §. Au programme : {}.",
            crate::js::fr_one_decimal(spec.cost),
            spec.features.join(", ").to_lowercase()
        ),
    );
    sim.refresh_demand();
    answer(sim, None)
}

pub fn set_tax(sim: &mut Simulation, tax: f64) -> TourismResult {
    if active_level(sim) < 2 {
        return answer(sim, Some("Taxe de séjour : office de niveau 2".into()));
    }
    sim.tourism.tax = (tax.clamp(0.0, 0.5) * 10.0).round() / 10.0;
    sim.refresh_demand();
    answer(sim, None)
}

pub fn set_campaign(sim: &mut Simulation, id: u8) -> TourismResult {
    if id != 0 && active_level(sim) < 3 {
        return answer(sim, Some("Campagnes : office de niveau 3".into()));
    }
    if (id as usize) >= CAMPAIGNS.len() {
        return answer(sim, Some("Campagne inconnue".into()));
    }
    sim.tourism.campaign = id;
    sim.refresh_demand();
    answer(sim, None)
}

/// Pourquoi ce festival ne peut pas commencer aujourd'hui, ou `None`.
pub fn festival_problem(sim: &Simulation, kind: u8) -> Option<String> {
    let Some(f) = FESTIVALS.get(kind as usize) else {
        return Some("Festival inconnu".into());
    };
    if active_level(sim) < 4 {
        return Some("Festivals : office de niveau 4".into());
    }
    if running_festival(sim).is_some() {
        return Some("Un festival est déjà en cours".into());
    }
    if sim.tourism.festival_kind.is_some() {
        let wait = sim.tourism.festival_start + FESTIVAL_COOLDOWN - sim.tick_count;
        if wait > 0 {
            return Some(format!("Prochain festival possible dans {wait} jours"));
        }
    }
    if let Some(s) = f.season {
        if crate::weather::season_of(sim.tick_count) != s {
            return Some(format!("Seulement {}", f.when));
        }
    }
    if sim.funds < f.cost {
        return Some("Pas assez d’argent".into());
    }
    None
}

pub fn start_festival(sim: &mut Simulation, kind: u8) -> TourismResult {
    if let Some(p) = festival_problem(sim, kind) {
        return answer(sim, Some(p));
    }
    let f = FESTIVALS[kind as usize];
    sim.funds -= f.cost;
    sim.tourism.festival_kind = Some(kind);
    sim.tourism.festival_start = sim.tick_count;
    let day = sim.tick_count;
    sim.progress.write(
        day,
        "tourisme",
        format!("{} : la ville est en fête", f.name),
        format!(
            "Pendant {} jours, les visiteurs affluent. Les commerçants se frottent les mains.",
            f.days
        ),
    );
    sim.refresh_demand();
    answer(sim, None)
}

/// Un jour passe : l'office rasé perd ses niveaux ; une nouvelle pose repart au niveau 1.
pub fn day(sim: &mut Simulation) {
    let built = office_origin(sim).is_some();
    if !built && sim.tourism.level != 0 {
        sim.tourism.level = 0;
        sim.tourism.campaign = 0;
        sim.tourism.tax = 0.0;
    } else if built && sim.tourism.level == 0 {
        sim.tourism.level = 1;
    }
}

// ------------------------------------------------------------------ panneau

#[derive(Serialize)]
pub struct LevelStatus {
    pub level: u8,
    pub name: &'static str,
    pub cost: f64,
    pub population: f64,
    pub features: &'static [&'static str],
    pub reached: bool,
}

#[derive(Serialize)]
pub struct FestivalStatus {
    #[serde(flatten)]
    pub festival: Festival,
    /// Raison pour laquelle on ne peut pas le lancer maintenant.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

#[derive(Serialize)]
pub struct TourismStatus {
    pub built: bool,
    pub operating: bool,
    /// Emprise de l'office [x, y, w, h].
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<[i64; 4]>,
    /// Palier de la ville qui débloque l'office, et s'il est atteint.
    pub unlocked: bool,
    pub level: u8,
    pub levels: Vec<LevelStatus>,
    /// Raison pour laquelle l'agrandissement est impossible.
    #[serde(rename = "upgradeProblem", skip_serializing_if = "Option::is_none")]
    pub upgrade_problem: Option<String>,
    pub visitors: Visitors,
    pub tax: f64,
    #[serde(rename = "taxSteps")]
    pub tax_steps: &'static [f64],
    pub campaign: u8,
    pub campaigns: &'static [Campaign],
    pub festivals: Vec<FestivalStatus>,
    /// Festival en cours : genre et jours restants.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub festival: Option<[i64; 2]>,
}

pub fn status(sim: &Simulation) -> TourismStatus {
    let o = office_origin(sim);
    let spec = landmark_spec(OFFICE).unwrap();
    let level = if o.is_some() {
        sim.tourism.level.max(1)
    } else {
        0
    };
    TourismStatus {
        built: o.is_some(),
        operating: o.is_some_and(|o| reaches_road(sim, OFFICE, o)),
        at: o.map(|o| [o.0, o.1, spec.w, spec.h]),
        unlocked: sim.progress.tier >= spec.tier,
        level,
        levels: LEVELS
            .iter()
            .enumerate()
            .map(|(k, l)| LevelStatus {
                level: k as u8 + 1,
                name: l.name,
                cost: l.cost,
                population: l.population,
                features: l.features,
                reached: (k as u8) < level,
            })
            .collect(),
        upgrade_problem: if o.is_some() {
            upgrade_problem(sim)
        } else {
            None
        },
        visitors: visitors(sim),
        tax: sim.tourism.tax,
        tax_steps: &TAX_STEPS,
        campaign: sim.tourism.campaign,
        campaigns: &CAMPAIGNS,
        festivals: FESTIVALS
            .iter()
            .map(|f| FestivalStatus {
                festival: *f,
                problem: festival_problem(sim, f.kind),
            })
            .collect(),
        festival: running_festival(sim).map(|(f, left)| [f.kind as i64, left]),
    }
}
