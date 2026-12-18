//! Progression de la ville : paliers à objectifs (village, bourg… métropole), monuments débloqués
//! à chaque palier, journal local (« La Gazette ») et conseillers qui signalent les problèmes.
//!
//! Sur la carte, un monument occupe un rectangle du calque `structures` dont toutes les tuiles
//! valent `encode_landmark(genre)` (type 15 sur les 4 bits hauts, genre sur les 4 bits bas) ; son
//! coin est la première de ces tuiles (un seul monument de chaque genre par ville).

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::js::round;
use crate::sim::Simulation;

// ------------------------------------------------------------------ monuments

pub const TOWN_HALL: u8 = 0;
pub const FOUNTAIN: u8 = 1;
pub const CATHEDRAL: u8 = 2;
pub const OPERA: u8 = 3;
pub const ARCH: u8 = 4;
pub const TOWER: u8 = 5;
/// Office du tourisme, améliorable par niveaux (voir tourism.rs).
pub const TOURISM_OFFICE: u8 = crate::tourism::OFFICE;
pub const LANDMARK_COUNT: usize = 7;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct LandmarkSpec {
    pub kind: u8,
    pub key: &'static str,
    pub name: &'static str,
    pub w: i64,
    pub h: i64,
    pub cost: f64,
    pub upkeep: f64,
    /// Palier qui le débloque (1 = village).
    pub tier: usize,
    /// Agrément autour du monument, comme un parc (rayon en tuiles, force sur 100).
    pub radius: f64,
    pub strength: f64,
    /// Attrait de la ville entière : demande résidentielle et commerciale.
    pub r: f64,
    pub c: f64,
    /// Visiteurs : recette mensuelle.
    pub tourism: f64,
}

pub fn landmark_spec(kind: u8) -> Option<LandmarkSpec> {
    #[allow(clippy::too_many_arguments)]
    let s = |key, name, w, h, cost, upkeep, tier, radius, strength, r, c, tourism| LandmarkSpec {
        kind,
        key,
        name,
        w,
        h,
        cost,
        upkeep,
        tier,
        radius,
        strength,
        r,
        c,
        tourism,
    };
    Some(match kind {
        TOWN_HALL => s(
            "mairie",
            "Hôtel de ville",
            3,
            3,
            2500.0,
            60.0,
            1,
            8.0,
            60.0,
            0.03,
            0.0,
            0.0,
        ),
        FOUNTAIN => s(
            "fontaine",
            "Fontaine monumentale",
            2,
            2,
            1500.0,
            25.0,
            2,
            6.0,
            85.0,
            0.02,
            0.01,
            0.0,
        ),
        CATHEDRAL => s(
            "cathedrale",
            "Cathédrale",
            4,
            4,
            8000.0,
            120.0,
            3,
            10.0,
            70.0,
            0.03,
            0.03,
            600.0,
        ),
        OPERA => s(
            "opera", "Opéra", 3, 3, 12000.0, 200.0, 4, 9.0, 75.0, 0.02, 0.06, 900.0,
        ),
        ARCH => s(
            "arche",
            "Arche monumentale",
            2,
            2,
            15000.0,
            80.0,
            5,
            7.0,
            70.0,
            0.03,
            0.03,
            1200.0,
        ),
        TOWER => s(
            "tour",
            "Tour panoramique",
            2,
            2,
            25000.0,
            150.0,
            6,
            8.0,
            60.0,
            0.02,
            0.05,
            2000.0,
        ),
        TOURISM_OFFICE => s(
            "tourisme",
            "Office du tourisme",
            2,
            2,
            2000.0,
            20.0,
            1,
            4.0,
            40.0,
            0.0,
            0.01,
            0.0,
        ),
        crate::freight::PORT => s(
            "port-fluvial",
            "Port fluvial",
            3,
            3,
            6000.0,
            120.0,
            0,
            0.0,
            0.0,
            0.0,
            0.0,
            0.0,
        ),
        crate::freight::RAIL => s(
            "gare-fret",
            "Gare de fret",
            4,
            3,
            8000.0,
            140.0,
            0,
            0.0,
            0.0,
            0.0,
            0.0,
            0.0,
        ),
        _ => return None,
    })
}

#[inline]
pub fn encode_landmark(kind: u8) -> u8 {
    (st::LANDMARK << 4) | kind
}

/// Genre du monument qui occupe la tuile (valeur du calque), ou `None`.
#[inline]
pub fn landmark_kind(v: u8) -> Option<u8> {
    (structure_type(v) == st::LANDMARK).then_some(v & 15)
}

/// Coin haut de l'emprise du monument de ce genre, s'il est sur la carte.
pub fn landmark_origin(structures: &[u8], size: usize, kind: u8) -> Option<(i64, i64)> {
    let v = encode_landmark(kind);
    structures
        .iter()
        .position(|&s| s == v)
        .map(|i| ((i % size) as i64, (i / size) as i64))
}

pub fn landmark_footprint(kind: u8, x: i64, y: i64) -> Vec<(i64, i64)> {
    let Some(s) = landmark_spec(kind) else {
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

/// Monuments posés : (genre, coin), dans l'ordre des genres.
pub fn built_landmarks(sim: &Simulation) -> Vec<(u8, (i64, i64))> {
    let mut seen = [None; LANDMARK_COUNT];
    for (i, &v) in sim.structures.iter().enumerate() {
        if let Some(k) = landmark_kind(v) {
            let k = k as usize;
            if k < LANDMARK_COUNT && seen[k].is_none() {
                seen[k] = Some(((i % sim.size) as i64, (i / sim.size) as i64));
            }
        }
    }
    seen.iter()
        .enumerate()
        .filter_map(|(k, o)| o.map(|o| (k as u8, o)))
        .collect()
}

/// Une route touche-t-elle le bord de l'emprise ?
pub fn reaches_road(sim: &Simulation, kind: u8, o: (i64, i64)) -> bool {
    let Some(s) = landmark_spec(kind) else {
        return false;
    };
    let size = sim.size;
    let road_at =
        |x: i64, y: i64| in_bounds(x, y, size) && sim.roads[y as usize * size + x as usize] != 0;
    (o.0..o.0 + s.w).any(|x| road_at(x, o.1 - 1) || road_at(x, o.1 + s.h))
        || (o.1..o.1 + s.h).any(|y| road_at(o.0 - 1, y) || road_at(o.0 + s.w, y))
}

pub fn placement_problem(sim: &Simulation, kind: u8, x: i64, y: i64) -> Option<String> {
    let spec = landmark_spec(kind)?;
    if sim.progress.tier < spec.tier {
        return Some(format!(
            "{} : débloqué au palier « {} »",
            spec.name, TIERS[spec.tier].name
        ));
    }
    if landmark_origin(&sim.structures, sim.size, kind).is_some() {
        return Some(format!("{} : la ville en a déjà un", spec.name));
    }
    for (tx, ty) in landmark_footprint(kind, x, y) {
        if !in_bounds(tx, ty, sim.size) {
            return Some("Hors de la carte".into());
        }
        let i = ty as usize * sim.size + tx as usize;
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
    if kind == crate::freight::PORT {
        return crate::freight::placement_problem(&sim.terrain, sim.size, (x, y));
    }
    None
}

/// Effets des monuments desservis par une route : demande (r, c), entretien et visiteurs.
#[derive(Default, Clone, Copy, Debug)]
pub struct LandmarkEffects {
    pub r: f64,
    pub c: f64,
    pub upkeep: f64,
    pub tourism: f64,
}

pub fn landmark_effects(sim: &Simulation) -> LandmarkEffects {
    let mut e = LandmarkEffects::default();
    for (k, o) in built_landmarks(sim) {
        let Some(s) = landmark_spec(k) else { continue };
        e.upkeep += s.upkeep;
        if reaches_road(sim, k, o) {
            e.r += s.r;
            e.c += s.c;
            // Les visiteurs viennent pour une ville agréable.
            let mood = sim.population.average_happiness.unwrap_or(50.0);
            e.tourism += round(s.tourism * (mood / 70.0).clamp(0.5, 1.2));
        }
    }
    e
}

// ------------------------------------------------------------------ paliers et objectifs

#[derive(Clone, Copy, Debug)]
pub enum Goal {
    Population(f64),
    Happiness(f64),
    Landmark(u8),
    Structure(u8),
    /// Solde du dernier mois positif ou nul.
    Balance,
    /// Pollution moyenne des logements au plus égale.
    Pollution(f64),
    /// Part de chômeurs (en % des habitants) au plus égale.
    Unemployment(f64),
}

pub struct Tier {
    pub name: &'static str,
    pub reward: f64,
    pub goals: &'static [Goal],
}

/// Palier 0 : le hameau du début de partie.
pub const TIERS: [Tier; 7] = [
    Tier {
        name: "Hameau",
        reward: 0.0,
        goals: &[],
    },
    Tier {
        name: "Village",
        reward: 1000.0,
        goals: &[Goal::Population(200.0)],
    },
    Tier {
        name: "Bourg",
        reward: 2500.0,
        goals: &[Goal::Population(1000.0), Goal::Landmark(TOWN_HALL)],
    },
    Tier {
        name: "Petite ville",
        reward: 5000.0,
        goals: &[
            Goal::Population(2500.0),
            Goal::Happiness(55.0),
            Goal::Structure(st::SCHOOL),
        ],
    },
    Tier {
        name: "Ville",
        reward: 8000.0,
        goals: &[
            Goal::Population(5000.0),
            Goal::Happiness(60.0),
            Goal::Balance,
        ],
    },
    Tier {
        name: "Grande ville",
        reward: 12000.0,
        goals: &[
            Goal::Population(9000.0),
            Goal::Unemployment(8.0),
            Goal::Pollution(30.0),
        ],
    },
    Tier {
        name: "Métropole",
        reward: 20000.0,
        goals: &[
            Goal::Population(15000.0),
            Goal::Happiness(65.0),
            Goal::Landmark(CATHEDRAL),
        ],
    },
];

#[derive(Serialize, Clone, Debug)]
pub struct GoalStatus {
    pub label: String,
    /// Valeur actuelle, en texte (« 1 240 habitants »).
    pub value: String,
    pub done: bool,
    /// Avancement de 0 à 1.
    pub progress: f64,
}

#[derive(Serialize, Clone, Debug)]
pub struct TierStatus {
    pub index: usize,
    pub name: &'static str,
    pub reward: f64,
    pub reached: bool,
    pub goals: Vec<GoalStatus>,
    /// Monuments débloqués par ce palier.
    pub unlocks: Vec<&'static str>,
}

#[derive(Serialize, Clone, Debug)]
pub struct LandmarkStatus {
    #[serde(flatten)]
    pub spec: LandmarkSpec,
    pub unlocked: bool,
    pub built: bool,
    pub at: Option<[i64; 4]>,
    /// Faux si aucune route ne touche le monument.
    pub operating: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct ProgressStatus {
    pub tier: usize,
    pub tiers: Vec<TierStatus>,
    pub landmarks: Vec<LandmarkStatus>,
}

pub(crate) fn fr_int(n: f64) -> String {
    let s = format!("{}", round(n).abs() as i64);
    let mut out = String::new();
    for (k, ch) in s.chars().enumerate() {
        if k > 0 && (s.len() - k) % 3 == 0 {
            out.push('\u{202f}');
        }
        out.push(ch);
    }
    if n < -0.5 {
        format!("-{out}")
    } else {
        out
    }
}

fn has_structure(sim: &Simulation, t: u8) -> bool {
    sim.structures
        .iter()
        .any(|&v| v != 0 && structure_type(v) == t)
}

fn unemployment_pct(sim: &Simulation) -> f64 {
    if sim.stats.population <= 0.0 {
        return 0.0;
    }
    100.0 * sim.population.unemployed / sim.stats.population
}

fn goal_status(sim: &Simulation, g: Goal) -> GoalStatus {
    let pop = sim.stats.population;
    let mood = sim.population.average_happiness;
    let ratio = |v: f64, target: f64| (v / target).clamp(0.0, 1.0);
    match g {
        Goal::Population(n) => GoalStatus {
            label: format!("{} habitants", fr_int(n)),
            value: fr_int(pop),
            done: pop >= n,
            progress: ratio(pop, n),
        },
        Goal::Happiness(n) => {
            let v = mood.unwrap_or(0.0);
            GoalStatus {
                label: format!("Bonheur d’au moins {n} %"),
                value: mood.map(|m| format!("{m} %")).unwrap_or_else(|| "–".into()),
                done: mood.is_some_and(|m| m >= n),
                progress: ratio(v, n),
            }
        }
        Goal::Landmark(k) => {
            let built = landmark_origin(&sim.structures, sim.size, k).is_some();
            GoalStatus {
                label: format!(
                    "Construire : {}",
                    landmark_spec(k).map(|s| s.name).unwrap_or("?")
                ),
                value: if built { "fait" } else { "à faire" }.into(),
                done: built,
                progress: if built { 1.0 } else { 0.0 },
            }
        }
        Goal::Structure(t) => {
            let built = has_structure(sim, t);
            let name = match t {
                st::SCHOOL => "une école",
                st::CLINIC => "un centre de santé",
                st::POLICE_STATION => "un commissariat",
                st::FIRE_STATION => "une caserne de pompiers",
                _ => "un bâtiment",
            };
            GoalStatus {
                label: format!("Avoir {name}"),
                value: if built { "fait" } else { "à faire" }.into(),
                done: built,
                progress: if built { 1.0 } else { 0.0 },
            }
        }
        Goal::Balance => {
            let net = sim.budget.last_report.as_ref().map(|r| r.net);
            GoalStatus {
                label: "Budget du mois à l’équilibre".into(),
                value: net
                    .map(|n| format!("{}{} §", if n >= 0.0 { "+" } else { "" }, fr_int(n)))
                    .unwrap_or_else(|| "–".into()),
                done: net.is_some_and(|n| n >= 0.0),
                progress: if net.is_some_and(|n| n >= 0.0) {
                    1.0
                } else {
                    0.0
                },
            }
        }
        Goal::Pollution(n) => {
            let v = sim.life.stats.pollution;
            GoalStatus {
                label: format!("Pollution des logements sous {n}"),
                value: format!("{v}"),
                done: pop > 0.0 && v <= n,
                progress: if v <= n { 1.0 } else { (n / v).clamp(0.0, 1.0) },
            }
        }
        Goal::Unemployment(n) => {
            let v = unemployment_pct(sim);
            GoalStatus {
                label: format!("Chômage sous {n} %"),
                value: format!("{} %", round(v)),
                done: pop > 0.0 && v <= n,
                progress: if v <= n { 1.0 } else { (n / v).clamp(0.0, 1.0) },
            }
        }
    }
}

// ------------------------------------------------------------------ journal

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct JournalEntry {
    pub day: i64,
    /// "palier", "monument", "edition", "record", "incendie", "alerte".
    pub kind: String,
    pub title: String,
    pub text: String,
}

const JOURNAL_LIMIT: usize = 60;

// ------------------------------------------------------------------ conseillers

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Advice {
    /// "finances", "urbanisme", "energie", "securite", "sante", "environnement", "transports".
    pub id: &'static str,
    /// Nom du conseiller et son domaine.
    pub name: &'static str,
    pub role: &'static str,
    /// 0 tout va bien, 1 à surveiller, 2 urgent.
    pub level: u8,
    pub title: String,
    pub text: String,
}

const ADVISORS: [(&str, &str, &str); 7] = [
    ("finances", "Hélène Marchal", "Finances"),
    ("urbanisme", "Bertrand Roux", "Urbanisme"),
    ("energie", "Sylvie Caron", "Énergie et eau"),
    ("securite", "Capitaine Lefort", "Sécurité"),
    ("sante", "Dr Anne Morel", "Santé et éducation"),
    ("environnement", "Julien Garnier", "Environnement"),
    ("transports", "Karim Benali", "Transports"),
];

/// Part des logements (0 à 1) mal couverts par le service `s` (couverture < 30).
fn uncovered_homes(sim: &Simulation, s: usize) -> f64 {
    let n = sim.size * sim.size;
    if sim.coverage.len() < (s + 1) * n {
        return 0.0;
    }
    let mut homes = 0.0;
    let mut bad = 0.0;
    for i in 0..n {
        if sim.zones[i] == zone::RESIDENTIAL && sim.buildings[i] != 0 {
            homes += 1.0;
            if sim.coverage[s * n + i] < 30 {
                bad += 1.0;
            }
        }
    }
    if homes == 0.0 {
        0.0
    } else {
        bad / homes
    }
}

pub fn advice(sim: &Simulation) -> Vec<Advice> {
    let pop = sim.stats.population;
    let mut out = Vec::with_capacity(ADVISORS.len());
    let mut push = |k: usize, level: u8, title: String, text: String| {
        let (id, name, role) = ADVISORS[k];
        out.push(Advice {
            id,
            name,
            role,
            level,
            title,
            text,
        });
    };

    // Finances.
    let net = sim.budget.last_report.as_ref().map(|r| r.net);
    let forecast = sim.budget.report(sim).net;
    if sim.funds < 0.0 {
        push(0, 2, "Les caisses sont vides".into(), format!(
            "Nous sommes à découvert de {} §. Montez les impôts ou fermez des services coûteux, vite.",
            fr_int(-sim.funds)
        ));
    } else if forecast < 0.0 && sim.funds < -forecast * 6.0 {
        push(
            0,
            2,
            "La faillite approche".into(),
            format!(
                "Ce mois-ci nous perdrons {} §. À ce rythme la caisse sera vide dans {} mois.",
                fr_int(-forecast),
                (sim.funds / -forecast).floor().max(0.0)
            ),
        );
    } else if forecast < 0.0 {
        push(
            0,
            1,
            "Budget en déficit".into(),
            format!(
                "Prévision du mois : {} §. Nos réserves tiennent, mais il faudra rééquilibrer.",
                fr_int(forecast)
            ),
        );
    } else if sim.budget.tax_rates.iter().any(|&r| r >= 14.0) {
        push(
            0,
            1,
            "Impôts élevés".into(),
            "Un taux d’impôt de 14 % ou plus fait fuir habitants et entreprises.".into(),
        );
    } else {
        push(
            0,
            0,
            "Comptes sains".into(),
            match net {
                Some(n) => format!(
                    "Le mois dernier s’est soldé à {}{} §.",
                    if n >= 0.0 { "+" } else { "" },
                    fr_int(n)
                ),
                None => "Premier bilan à la fin du mois.".into(),
            },
        );
    }

    // Urbanisme.
    let d = sim.demand;
    if pop == 0.0 && !sim.zones.contains(&zone::RESIDENTIAL) {
        push(
            1,
            1,
            "Tout reste à bâtir".into(),
            "Tracez une route depuis le bord de la carte, puis des zones résidentielles le long."
                .into(),
        );
    } else if d.r > 0.5 {
        push(
            1,
            1,
            "On demande des logements".into(),
            "La demande résidentielle est forte : tracez de nouvelles zones R.".into(),
        );
    } else if d.c > 0.5 {
        push(
            1,
            1,
            "Les commerçants cherchent de la place".into(),
            "Ajoutez des zones commerciales près des habitations.".into(),
        );
    } else if d.i > 0.5 {
        push(
            1,
            1,
            "L’industrie veut s’installer".into(),
            "Ouvrez des zones industrielles, de préférence loin des logements.".into(),
        );
    } else if unemployment_pct(sim) > 12.0 {
        push(
            1,
            1,
            "Trop de chômeurs".into(),
            format!(
                "{} habitants cherchent un emploi : il manque des zones C ou I.",
                fr_int(sim.population.unemployed)
            ),
        );
    } else {
        push(
            1,
            0,
            "Croissance équilibrée".into(),
            "Les demandes en logements, commerces et industries sont raisonnables.".into(),
        );
    }

    // Énergie et eau.
    let short = |n: &crate::utilities::NetworkStats| n.demand > n.capacity;
    if pop > 0.0 && sim.power.capacity == 0.0 {
        push(
            2,
            2,
            "Pas de courant".into(),
            "Aucune centrale ne dessert la ville : rien ne poussera sans électricité.".into(),
        );
    } else if short(&sim.power) {
        push(
            2,
            2,
            "Coupures de courant".into(),
            format!(
                "Il faut {} cases d’électricité, nos centrales n’en fournissent que {}.",
                fr_int(sim.power.demand),
                fr_int(sim.power.capacity)
            ),
        );
    } else if pop > 0.0 && sim.water.capacity == 0.0 {
        push(
            2,
            1,
            "Pas d’eau courante".into(),
            "Une pompe au bord de l’eau ferait grandir les bâtiments.".into(),
        );
    } else if short(&sim.water) {
        push(
            2,
            2,
            "Pénurie d’eau".into(),
            format!(
                "Demande {} cases, capacité {}. Ajoutez une pompe.",
                fr_int(sim.water.demand),
                fr_int(sim.water.capacity)
            ),
        );
    } else if sim.power.capacity > 0.0 && sim.power.demand > sim.power.capacity * 0.85 {
        push(
            2,
            1,
            "Réseau électrique presque saturé".into(),
            "Prévoyez une nouvelle centrale avant la prochaine vague de construction.".into(),
        );
    } else {
        push(
            2,
            0,
            "Réseaux en ordre".into(),
            "Courant et eau suffisent pour tout le monde.".into(),
        );
    }

    // Sécurité.
    let l = sim.life.stats;
    let no_police = uncovered_homes(sim, civic::POLICE);
    let no_fire = uncovered_homes(sim, civic::FIRE);
    if l.fires > 0.0 {
        push(
            3,
            2,
            "Incendie en cours".into(),
            format!(
                "{} feu{} brûle{} en ville. Une caserne proche les éteint plus vite.",
                l.fires,
                if l.fires > 1.0 { "x" } else { "" },
                if l.fires > 1.0 { "nt" } else { "" }
            ),
        );
    } else if pop > 300.0 && no_fire > 0.5 {
        push(
            3,
            1,
            "Quartiers sans pompiers".into(),
            format!(
                "{} % des logements sont loin d’une caserne.",
                round(no_fire * 100.0)
            ),
        );
    } else if pop > 300.0 && no_police > 0.5 {
        push(
            3,
            1,
            "La délinquance progresse".into(),
            format!(
                "{} % des logements sont loin d’un commissariat ({} délits ce mois).",
                round(no_police * 100.0),
                l.crimes
            ),
        );
    } else {
        push(
            3,
            0,
            "Ville tranquille".into(),
            format!("{} délits ce mois, {} arrestations.", l.crimes, l.arrests),
        );
    }

    // Santé et éducation.
    let no_health = uncovered_homes(sim, civic::HEALTH);
    let no_school = uncovered_homes(sim, civic::SCHOOL);
    if pop > 500.0 && no_school > 0.6 {
        push(
            4,
            1,
            "Les enfants manquent d’écoles".into(),
            format!(
                "{} % des familles n’ont pas d’école à proximité.",
                round(no_school * 100.0)
            ),
        );
    } else if pop > 500.0 && no_health > 0.6 {
        push(
            4,
            1,
            "Déserts médicaux".into(),
            format!(
                "{} % des habitants vivent loin d’un centre de santé.",
                round(no_health * 100.0)
            ),
        );
    } else {
        push(
            4,
            0,
            "Habitants bien soignés".into(),
            "Écoles et centres de santé couvrent la ville.".into(),
        );
    }

    // Environnement.
    if l.garbage_tiles > 20.0 {
        push(
            5,
            2,
            "Les ordures s’entassent".into(),
            format!(
                "{} cases croulent sous les sacs : il faut une décharge ou un incinérateur.",
                l.garbage_tiles
            ),
        );
    } else if l.pollution > 35.0 {
        push(
            5,
            1,
            "Air pollué".into(),
            format!(
                "Pollution moyenne des logements : {}. Éloignez l’industrie, plantez des parcs.",
                l.pollution
            ),
        );
    } else if l.tap_water > 25.0 {
        push(
            5,
            2,
            "Eau du robinet polluée".into(),
            format!(
                "Les pompes puisent une eau sale ({} / 100). Équipez-les d’une usine de potabilisation, ou traitez les eaux usées avec une station d’épuration.",
                l.tap_water
            ),
        );
    } else if l.water_pollution > 30.0 {
        push(
            5,
            1,
            "Rivière polluée".into(),
            format!(
                "Pollution moyenne de l’eau : {} ; {} % des eaux usées sont traitées. Une station d’épuration sur une pompe assainit la rivière.",
                l.water_pollution, l.sewage_treated
            ),
        );
    } else if l.garbage_tiles > 0.0 {
        push(
            5,
            1,
            "Quelques sacs sur les trottoirs".into(),
            format!("{} cases ne sont pas ramassées.", l.garbage_tiles),
        );
    } else {
        push(
            5,
            0,
            "Ville propre".into(),
            format!("Pollution moyenne : {}.", l.pollution),
        );
    }

    // Transports.
    let t = sim.traffic.stats;
    if t.stranded > 0.0 && t.stranded >= t.commuters * 0.1 {
        push(
            6,
            2,
            "Des habitants ne peuvent pas aller travailler".into(),
            format!(
                "{} actifs ne trouvent aucun chemin vers un emploi.",
                fr_int(t.stranded)
            ),
        );
    } else if t.jammed_tiles > 10.0 {
        push(
            6,
            1,
            "Bouchons".into(),
            format!(
                "{} cases de route sont saturées. Avenues et autoroutes soulagent le trafic.",
                t.jammed_tiles
            ),
        );
    } else if t.average_minutes > 35.0 {
        push(
            6,
            1,
            "Trajets trop longs".into(),
            format!(
                "{} minutes en moyenne pour aller au travail.",
                round(t.average_minutes)
            ),
        );
    } else {
        push(
            6,
            0,
            "Circulation fluide".into(),
            if t.commuters > 0.0 {
                format!(
                    "{} minutes en moyenne pour aller au travail.",
                    round(t.average_minutes)
                )
            } else {
                "Personne ne prend encore la route.".into()
            },
        );
    }
    out
}

// ------------------------------------------------------------------ état sauvegardé

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ProgressSave {
    pub tier: usize,
    #[serde(default)]
    pub record: f64,
    #[serde(default)]
    pub journal: Vec<JournalEntry>,
}

#[derive(Clone, Debug, Default)]
pub struct Progress {
    /// Dernier palier atteint (0 = hameau).
    pub tier: usize,
    /// Plus forte population atteinte, en milliers annoncés.
    pub record: f64,
    pub journal: Vec<JournalEntry>,
    /// Entrées écrites pendant ce jour (envoyées avec l'instantané).
    pub fresh: Vec<JournalEntry>,
    /// Population au début du mois, pour l'édition mensuelle.
    month_start_pop: f64,
    /// Dernier état d'alerte des conseillers (pour ne signaler que les nouveautés).
    last_levels: [u8; ADVISORS.len()],
    pub advice: Vec<Advice>,
    /// Conseils recalculés pendant ce jour.
    pub advice_changed: bool,
}

impl Progress {
    pub fn load(save: Option<&ProgressSave>) -> Self {
        match save {
            Some(s) => Progress {
                tier: s.tier.min(TIERS.len() - 1),
                record: s.record,
                journal: s.journal.clone(),
                ..Default::default()
            },
            None => Progress::default(),
        }
    }

    pub fn save(&self) -> Option<ProgressSave> {
        if self.tier == 0 && self.journal.is_empty() {
            return None;
        }
        Some(ProgressSave {
            tier: self.tier,
            record: self.record,
            journal: self.journal.clone(),
        })
    }

    pub fn write(&mut self, day: i64, kind: &str, title: String, text: String) {
        let e = JournalEntry {
            day,
            kind: kind.into(),
            title,
            text,
        };
        self.fresh.push(e.clone());
        self.journal.push(e);
        if self.journal.len() > JOURNAL_LIMIT {
            let extra = self.journal.len() - JOURNAL_LIMIT;
            self.journal.drain(..extra);
        }
    }

    pub fn status(sim: &Simulation) -> ProgressStatus {
        let tier = sim.progress.tier;
        let tiers = TIERS
            .iter()
            .enumerate()
            .skip(1)
            .map(|(k, t)| TierStatus {
                index: k,
                name: t.name,
                reward: t.reward,
                reached: k <= tier,
                goals: t.goals.iter().map(|&g| goal_status(sim, g)).collect(),
                unlocks: (0..LANDMARK_COUNT as u8)
                    .filter_map(landmark_spec)
                    .filter(|s| s.tier == k)
                    .map(|s| s.name)
                    .collect(),
            })
            .collect();
        let landmarks = (0..LANDMARK_COUNT as u8)
            .filter_map(landmark_spec)
            .map(|spec| {
                let o = landmark_origin(&sim.structures, sim.size, spec.kind);
                LandmarkStatus {
                    spec,
                    unlocked: tier >= spec.tier,
                    built: o.is_some(),
                    at: o.map(|o| [o.0, o.1, spec.w, spec.h]),
                    operating: o.is_some_and(|o| reaches_road(sim, spec.kind, o)),
                }
            })
            .collect();
        ProgressStatus {
            tier,
            tiers,
            landmarks,
        }
    }
}

/// Un jour passe : records, conseillers chaque semaine.
pub fn day(sim: &mut Simulation) {
    sim.progress.advice_changed = false;
    let day = sim.tick_count;
    let pop = sim.stats.population;
    // Records : chaque millier (puis chaque 5 000 au-delà de 10 000) fait la une.
    let step = if pop >= 10_000.0 { 5000.0 } else { 1000.0 };
    let mark = (pop / step).floor() * step;
    if mark >= 1000.0 && mark > sim.progress.record {
        sim.progress.record = mark;
        sim.progress.write(
            day,
            "record",
            format!("{} habitants !", fr_int(mark)),
            "La ville franchit un nouveau cap. Le maire promet une fête sur la place.".into(),
        );
    }
    if day % 7 == 0 || sim.progress.advice.is_empty() {
        refresh_advice(sim);
    }
    for e in &sim.life.events {
        if e.kind == "burned" {
            let text = format!("{} Les habitants demandent plus de casernes.", e.text);
            sim.progress
                .write(day, "incendie", "Un immeuble part en fumée".into(), text);
            break;
        }
    }
}

fn refresh_advice(sim: &mut Simulation) {
    let list = advice(sim);
    let day = sim.tick_count;
    for (k, a) in list.iter().enumerate() {
        let before = sim.progress.last_levels[k];
        // Un problème urgent qui apparaît va aussi dans le journal.
        if a.level == 2 && before < 2 && day > 1 {
            sim.progress.write(
                day,
                "alerte",
                a.title.clone(),
                format!("{} ({}) : {}", a.name, a.role, a.text),
            );
        }
        sim.progress.last_levels[k] = a.level;
    }
    if list != sim.progress.advice {
        sim.progress.advice = list;
        sim.progress.advice_changed = true;
    }
}

/// Fin de mois : paliers, primes et édition mensuelle du journal.
pub fn month(sim: &mut Simulation) {
    let day = sim.tick_count;
    while sim.progress.tier + 1 < TIERS.len() {
        let next = sim.progress.tier + 1;
        let t = &TIERS[next];
        if !t.goals.iter().all(|&g| goal_status(sim, g).done) {
            break;
        }
        sim.progress.tier = next;
        sim.funds += t.reward;
        let unlocks: Vec<&str> = (0..LANDMARK_COUNT as u8)
            .filter_map(landmark_spec)
            .filter(|s| s.tier == next)
            .map(|s| s.name)
            .collect();
        let text = format!(
            "L’État verse une prime de {} §.{}",
            fr_int(t.reward),
            if unlocks.is_empty() {
                String::new()
            } else {
                format!(" Nouveau monument : {}.", unlocks.join(", "))
            }
        );
        sim.progress.write(
            day,
            "palier",
            format!("Nous voici {}", tier_title(next)),
            text,
        );
    }
    edition(sim);
    sim.progress.month_start_pop = sim.stats.population;
}

fn tier_title(k: usize) -> String {
    match k {
        1 => "un village".into(),
        2 => "un bourg".into(),
        3 => "une petite ville".into(),
        4 => "une vraie ville".into(),
        5 => "une grande ville".into(),
        6 => "une métropole".into(),
        _ => TIERS[k.min(TIERS.len() - 1)].name.to_lowercase(),
    }
}

/// L'édition du mois : un gros titre choisi selon l'état de la ville.
fn edition(sim: &mut Simulation) {
    let day = sim.tick_count;
    let pop = sim.stats.population;
    if pop <= 0.0 {
        return;
    }
    let before = sim.progress.month_start_pop;
    let gained = pop - before;
    let net = sim
        .budget
        .last_report
        .as_ref()
        .map(|r| r.net)
        .unwrap_or(0.0);
    let mood = sim.population.average_happiness.unwrap_or(50.0);
    let l = sim.life.stats;
    let pick = |opts: &[&str]| opts[(day as usize / 30) % opts.len()].to_string();
    let (title, lead) = if sim.funds < 0.0 {
        (
            pick(&[
                "La mairie dans le rouge",
                "Caisses vides à l’hôtel de ville",
            ]),
            format!("Le découvert atteint {} §.", fr_int(-sim.funds)),
        )
    } else if sim.power.demand > sim.power.capacity {
        (
            pick(&["Nouvelles coupures de courant", "La ville dans le noir"]),
            "Les habitants s’éclairent à la bougie en attendant une centrale.".into(),
        )
    } else if l.burned > 0.0 {
        (
            pick(&["Mois noir pour les pompiers", "Les flammes ont frappé"]),
            format!(
                "{} bâtiment{} détruit{} par le feu.",
                l.burned,
                if l.burned > 1.0 { "s" } else { "" },
                if l.burned > 1.0 { "s" } else { "" }
            ),
        )
    } else if sim.traffic.stats.jammed_tiles > 10.0 {
        (
            pick(&["Embouteillages monstres", "Pare-chocs contre pare-chocs"]),
            format!(
                "{} minutes en moyenne pour aller travailler.",
                round(sim.traffic.stats.average_minutes)
            ),
        )
    } else if gained > 0.0 && before > 0.0 && gained / before > 0.1 {
        (
            pick(&[
                "La ville en plein essor",
                "Les grues ne chôment pas",
                "Ruée sur les logements",
            ]),
            format!("{} nouveaux habitants ce mois-ci.", fr_int(gained)),
        )
    } else if mood >= 70.0 {
        (
            pick(&["Il fait bon vivre ici", "Des habitants comblés"]),
            format!("Le moral des habitants atteint {} %.", round(mood)),
        )
    } else if mood < 40.0 {
        (
            pick(&["La grogne monte", "Les habitants mécontents"]),
            format!("Le moral tombe à {} %.", round(mood)),
        )
    } else {
        (
            pick(&[
                "Un mois sans histoire",
                "La vie suit son cours",
                "Calme plat en ville",
            ]),
            format!("{} habitants, moral à {} %.", fr_int(pop), round(mood)),
        )
    };
    let money = if net >= 0.0 {
        format!("Les comptes affichent +{} §.", fr_int(net))
    } else {
        format!("Les comptes perdent {} §.", fr_int(-net))
    };
    let text = format!("{lead} {money}");
    sim.progress.write(day, "edition", title, text);
}
