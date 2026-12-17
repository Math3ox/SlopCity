//! Hôtel de ville améliorable : chaque agrandissement (acheté une fois un palier de population
//! atteint) débloque des outils de gestion.
//!
//! - Niveau 1 : l'hôtel de ville tel qu'il est construit.
//! - Niveau 2 : impôts par classe sociale (foyers modestes, moyens, aisés, selon la valeur du
//!   terrain du logement).
//! - Niveau 3 : ordonnances avancées des quartiers et budget poste par poste des services publics.
//! - Niveau 4 : emprunts et obligations municipales.
//! - Niveau 5 : impôts par quartier et taxe pollution sur l'industrie.
//!
//! Sans hôtel de ville sur la carte, rien n'est débloqué (le niveau acheté est gardé et revient
//! si on le reconstruit).

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::js::round;
use crate::sim::Simulation;

pub const MAX_HALL_LEVEL: u8 = 5;

/// Ce que coûte et demande chaque agrandissement.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct HallLevel {
    pub level: u8,
    pub name: &'static str,
    /// Habitants nécessaires pour pouvoir l'acheter.
    pub population: f64,
    pub cost: f64,
    /// Entretien mensuel en plus de celui de l'hôtel de ville.
    pub upkeep: f64,
    pub unlocks: &'static [&'static str],
}

pub const HALL_LEVELS: [HallLevel; 5] = [
    HallLevel {
        level: 1,
        name: "Hôtel de ville",
        population: 0.0,
        cost: 0.0,
        upkeep: 0.0,
        unlocks: &[],
    },
    HallLevel {
        level: 2,
        name: "Aile des finances",
        population: 1500.0,
        cost: 6000.0,
        upkeep: 40.0,
        unlocks: &["Impôts par classe sociale (modestes, moyens, aisés)"],
    },
    HallLevel {
        level: 3,
        name: "Coupole du conseil",
        population: 4000.0,
        cost: 15000.0,
        upkeep: 80.0,
        unlocks: &[
            "Ordonnances avancées des quartiers",
            "Budget poste par poste des services publics",
        ],
    },
    HallLevel {
        level: 4,
        name: "Pavillon du trésor",
        population: 7000.0,
        cost: 30000.0,
        upkeep: 130.0,
        unlocks: &["Emprunts et obligations municipales"],
    },
    HallLevel {
        level: 5,
        name: "Beffroi",
        population: 12000.0,
        cost: 60000.0,
        upkeep: 200.0,
        unlocks: &["Impôts par quartier", "Taxe pollution sur l’industrie"],
    },
];

pub fn hall_level(level: u8) -> Option<&'static HallLevel> {
    HALL_LEVELS.get(level.checked_sub(1)? as usize)
}

// ------------------------------------------------------------------ classes sociales

pub const CLASS_COUNT: usize = 3;
pub const CLASS_NAMES: [&str; CLASS_COUNT] = ["modestes", "moyens", "aisés"];
/// Valeur du terrain à partir de laquelle un logement est « moyen », puis « aisé ».
pub const CLASS_LAND_VALUE: [u8; 2] = [25, 45];

#[inline]
pub fn social_class(land_value: u8) -> usize {
    if land_value < CLASS_LAND_VALUE[0] {
        0
    } else if land_value < CLASS_LAND_VALUE[1] {
        1
    } else {
        2
    }
}

// ------------------------------------------------------------------ budget poste par poste

pub const MIN_FUNDING: f64 = 50.0;
pub const MAX_FUNDING: f64 = 150.0;

/// Effet du financement d'un service (en %) : force et rayon de couverture.
pub fn funding_effect(pct: f64) -> (f64, f64) {
    let f = pct / 100.0;
    (0.4 + 0.6 * f, 0.85 + 0.15 * f)
}

// ------------------------------------------------------------------ emprunts

#[derive(Clone, Copy, Debug, Serialize)]
pub struct LoanOffer {
    pub kind: u8,
    pub name: &'static str,
    pub amount: f64,
    /// Taux annuel en %.
    pub rate: f64,
    pub years: i64,
    /// Obligations : il faut une ville en bonne santé (bonheur et dernier bilan).
    pub needs_trust: bool,
}

pub const LOAN_OFFERS: [LoanOffer; 3] = [
    LoanOffer {
        kind: 0,
        name: "Petit emprunt",
        amount: 10000.0,
        rate: 4.0,
        years: 5,
        needs_trust: false,
    },
    LoanOffer {
        kind: 1,
        name: "Gros emprunt",
        amount: 30000.0,
        rate: 5.0,
        years: 10,
        needs_trust: false,
    },
    LoanOffer {
        kind: 2,
        name: "Obligations municipales",
        amount: 80000.0,
        rate: 3.5,
        years: 20,
        needs_trust: true,
    },
];
pub const MAX_LOANS: usize = 3;
/// Bonheur moyen demandé pour émettre des obligations.
pub const TRUST_HAPPINESS: f64 = 55.0;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Loan {
    pub kind: u8,
    pub amount: f64,
    pub rate: f64,
    /// Mensualité.
    pub payment: f64,
    #[serde(rename = "monthsLeft")]
    pub months_left: i64,
}

/// Mensualité constante d'un prêt (taux annuel en %).
pub fn monthly_payment(amount: f64, rate: f64, months: i64) -> f64 {
    let r = rate / 100.0 / 12.0;
    if r == 0.0 {
        return amount / months as f64;
    }
    amount * r / (1.0 - (1.0 + r).powf(-(months as f64)))
}

impl Loan {
    /// Capital restant dû (ce qu'il faut verser pour solder le prêt maintenant).
    pub fn remaining(&self) -> f64 {
        let r = self.rate / 100.0 / 12.0;
        if r == 0.0 {
            return self.payment * self.months_left as f64;
        }
        round(self.payment * (1.0 - (1.0 + r).powf(-(self.months_left as f64))) / r)
    }
}

// ------------------------------------------------------------------ taxe pollution

pub const POLLUTION_TAX_NAMES: [&str; 4] = ["Aucune", "Légère", "Moyenne", "Forte"];
/// Recette par emploi industriel et par mois, selon le niveau de la taxe.
pub const POLLUTION_TAX_PER_JOB: [f64; 4] = [0.0, 0.3, 0.6, 1.0];
/// Fumées des usines (les industriels s'équipent pour payer moins).
pub const POLLUTION_TAX_FACTOR: [f64; 4] = [1.0, 0.9, 0.8, 0.7];
/// Demande industrielle en moins.
pub const POLLUTION_TAX_DEMAND: [f64; 4] = [0.0, -0.05, -0.1, -0.16];

// ------------------------------------------------------------------ état

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct CityHallSave {
    pub level: u8,
    #[serde(rename = "classRates", default)]
    pub class_rates: [Option<f64>; CLASS_COUNT],
    #[serde(default)]
    pub funding: Vec<f64>,
    #[serde(default)]
    pub loans: Vec<Loan>,
    #[serde(rename = "pollutionTax", default)]
    pub pollution_tax: u8,
}

#[derive(Clone, Debug)]
pub struct CityHall {
    /// Niveau acheté (1 = de base).
    pub level: u8,
    /// Niveau en service : 0 sans hôtel de ville sur la carte. Recalculé quand la carte change.
    pub active: u8,
    /// Taux par classe ; `None` = taux résidentiel de la ville.
    pub class_rates: [Option<f64>; CLASS_COUNT],
    /// Financement de chaque service de `CIVIC_STRUCTURES`, en %.
    pub funding: [f64; CIVIC_STRUCTURES.len()],
    pub loans: Vec<Loan>,
    /// 0 à 3.
    pub pollution_tax: u8,
}

impl Default for CityHall {
    fn default() -> Self {
        CityHall {
            level: 1,
            active: 0,
            class_rates: [None; CLASS_COUNT],
            funding: [100.0; CIVIC_STRUCTURES.len()],
            loans: Vec::new(),
            pollution_tax: 0,
        }
    }
}

impl CityHall {
    pub fn load(save: Option<&CityHallSave>) -> Self {
        let mut h = CityHall::default();
        if let Some(s) = save {
            h.level = s.level.clamp(1, MAX_HALL_LEVEL);
            for (k, r) in s.class_rates.iter().enumerate() {
                h.class_rates[k] = r.map(clamp_rate);
            }
            for (k, f) in s.funding.iter().take(h.funding.len()).enumerate() {
                h.funding[k] = clamp_funding(*f);
            }
            h.loans = s.loans.clone();
            h.pollution_tax = s.pollution_tax.min(3);
        }
        h
    }

    pub fn save(&self) -> Option<CityHallSave> {
        let d = CityHall::default();
        if self.level == 1
            && self.class_rates == d.class_rates
            && self.funding == d.funding
            && self.loans.is_empty()
            && self.pollution_tax == 0
        {
            return None;
        }
        Some(CityHallSave {
            level: self.level,
            class_rates: self.class_rates,
            funding: self.funding.to_vec(),
            loans: self.loans.clone(),
            pollution_tax: self.pollution_tax,
        })
    }

    #[inline]
    pub fn has(&self, level: u8) -> bool {
        self.active >= level
    }

    /// Taux d'impôt résidentiel de la ville pour un logement (classes sociales au niveau 2).
    #[inline]
    pub fn resident_rate(&self, city: f64, land_value: u8) -> f64 {
        if !self.has(2) {
            return city;
        }
        self.class_rates[social_class(land_value)].unwrap_or(city)
    }

    /// Financement d'un service (en %), 100 tant que le budget poste par poste n'est pas débloqué.
    pub fn funding_of(&self, t: u8) -> f64 {
        if !self.has(3) {
            return 100.0;
        }
        CIVIC_STRUCTURES
            .iter()
            .position(|&c| c == t)
            .map(|k| self.funding[k])
            .unwrap_or(100.0)
    }

    pub fn pollution_tax_level(&self) -> usize {
        if self.has(5) {
            self.pollution_tax as usize
        } else {
            0
        }
    }

    /// Facteur sur les fumées des usines.
    pub fn industry_pollution(&self) -> f64 {
        POLLUTION_TAX_FACTOR[self.pollution_tax_level()]
    }

    pub fn industry_demand(&self) -> f64 {
        POLLUTION_TAX_DEMAND[self.pollution_tax_level()]
    }

    /// Entretien des agrandissements (s'ajoute à celui de l'hôtel de ville).
    pub fn upkeep(&self) -> f64 {
        if self.active == 0 {
            return 0.0;
        }
        HALL_LEVELS
            .iter()
            .filter(|l| l.level <= self.active)
            .map(|l| l.upkeep)
            .fold(0.0, |a, b| a + b)
    }

    pub fn loan_payments(&self) -> f64 {
        self.loans.iter().map(|l| l.payment).fold(0.0, |a, b| a + b)
    }

    pub fn debt(&self) -> f64 {
        self.loans
            .iter()
            .map(|l| l.remaining())
            .fold(0.0, |a, b| a + b)
    }
}

fn clamp_rate(r: f64) -> f64 {
    MAX_TAX_RATE.min(MIN_TAX_RATE.max(round(r)))
}

fn clamp_funding(f: f64) -> f64 {
    MAX_FUNDING.min(MIN_FUNDING.max((f / 10.0).round() * 10.0))
}

/// Niveau en service : celui acheté si l'hôtel de ville est sur la carte, 0 sinon.
pub fn refresh(sim: &mut Simulation) {
    let built = sim
        .structures
        .iter()
        .any(|&v| crate::progress::landmark_kind(v) == Some(crate::progress::TOWN_HALL));
    sim.city_hall.active = if built { sim.city_hall.level } else { 0 };
}

// ------------------------------------------------------------------ comptes

/// Habitants et impôts du mois par classe sociale.
#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq)]
pub struct ClassStats {
    pub residents: f64,
    pub taxes: f64,
    /// Taux moyen payé (quartiers compris), ou le taux de la classe sans habitants.
    pub rate: f64,
}

pub fn class_stats(sim: &Simulation) -> [ClassStats; CLASS_COUNT] {
    let mut out = [ClassStats::default(); CLASS_COUNT];
    let base = tax_base_per_person(zone::RESIDENTIAL);
    for i in 0..sim.zones.len() {
        if sim.zones[i] != zone::RESIDENTIAL {
            continue;
        }
        let people = sim.population.residents[i] as f64;
        if people == 0.0 {
            continue;
        }
        let c = social_class(sim.land_value[i]);
        let rate = sim.district_rules.tax_rate(sim, i, zone::RESIDENTIAL);
        out[c].residents += people;
        out[c].taxes += people * base * rate / 100.0;
    }
    let city = sim.budget.tax_rates[0];
    for (k, s) in out.iter_mut().enumerate() {
        s.rate = if s.residents > 0.0 {
            s.taxes * 100.0 / (s.residents * base)
        } else {
            sim.city_hall.resident_rate_for_class(k, city)
        };
    }
    out
}

impl CityHall {
    fn resident_rate_for_class(&self, k: usize, city: f64) -> f64 {
        if self.has(2) {
            self.class_rates[k].unwrap_or(city)
        } else {
            city
        }
    }
}

pub fn pollution_tax_income(sim: &Simulation) -> f64 {
    sim.stats.industrial_jobs * POLLUTION_TAX_PER_JOB[sim.city_hall.pollution_tax_level()]
}

/// Fin de mois : mensualités payées (comptées dans le budget), prêts finis retirés.
pub fn month(sim: &mut Simulation) {
    let day = sim.tick_count;
    let mut done = Vec::new();
    for l in &mut sim.city_hall.loans {
        l.months_left -= 1;
        if l.months_left <= 0 {
            done.push(l.kind);
        }
    }
    sim.city_hall.loans.retain(|l| l.months_left > 0);
    for k in done {
        let name = LOAN_OFFERS[k as usize % LOAN_OFFERS.len()].name;
        sim.progress.write(
            day,
            "edition",
            format!("{name} remboursé"),
            "La dernière échéance est payée : la ville a soldé sa dette.".into(),
        );
    }
}

// ------------------------------------------------------------------ actions

pub fn upgrade(sim: &mut Simulation) -> Result<u8, String> {
    if sim.city_hall.active == 0 {
        return Err("Construisez d’abord l’hôtel de ville".into());
    }
    let next = sim.city_hall.level + 1;
    let Some(spec) = hall_level(next) else {
        return Err("L’hôtel de ville est déjà au plus grand".into());
    };
    if sim.stats.population < spec.population {
        return Err(format!(
            "Il faut {} habitants",
            crate::progress::fr_int(spec.population)
        ));
    }
    if sim.funds < spec.cost {
        return Err("Pas assez d’argent".into());
    }
    sim.funds -= spec.cost;
    sim.city_hall.level = next;
    refresh(sim);
    let day = sim.tick_count;
    sim.progress.write(
        day,
        "monument",
        format!("L’hôtel de ville s’agrandit : {}", spec.name),
        format!(
            "Travaux de {} §. Le conseil municipal dispose désormais de : {}.",
            crate::progress::fr_int(spec.cost),
            spec.unlocks.join(", ").to_lowercase()
        ),
    );
    sim.update_after_hall_change();
    Ok(next)
}

pub fn set_class_rate(sim: &mut Simulation, class: usize, rate: Option<f64>) -> bool {
    if !sim.city_hall.has(2) || class >= CLASS_COUNT {
        return false;
    }
    sim.city_hall.class_rates[class] = rate.map(clamp_rate);
    true
}

pub fn set_funding(sim: &mut Simulation, t: u8, pct: f64) -> bool {
    if !sim.city_hall.has(3) {
        return false;
    }
    let Some(k) = CIVIC_STRUCTURES.iter().position(|&c| c == t) else {
        return false;
    };
    sim.city_hall.funding[k] = clamp_funding(pct);
    sim.update_after_hall_change();
    true
}

pub fn loan_problem(sim: &Simulation, kind: u8) -> Option<String> {
    if !sim.city_hall.has(4) {
        return Some("Débloqué au niveau 4 de l’hôtel de ville".into());
    }
    let offer = LOAN_OFFERS.get(kind as usize)?;
    if sim.city_hall.loans.len() >= MAX_LOANS {
        return Some(format!("Pas plus de {MAX_LOANS} prêts à la fois"));
    }
    if offer.needs_trust {
        if sim.city_hall.loans.iter().any(|l| l.kind == kind) {
            return Some("Une émission d’obligations est déjà en cours".into());
        }
        let mood = sim.population.average_happiness.unwrap_or(0.0);
        let net = sim
            .budget
            .last_report
            .as_ref()
            .map(|r| r.net)
            .unwrap_or(-1.0);
        if mood < TRUST_HAPPINESS || net < 0.0 {
            return Some(format!(
                "Les épargnants veulent une ville heureuse (bonheur {}) et un dernier bilan positif",
                TRUST_HAPPINESS
            ));
        }
    }
    None
}

pub fn borrow(sim: &mut Simulation, kind: u8) -> Result<f64, String> {
    let Some(offer) = LOAN_OFFERS.get(kind as usize).copied() else {
        return Err("Prêt inconnu".into());
    };
    if let Some(p) = loan_problem(sim, kind) {
        return Err(p);
    }
    let months = offer.years * 12;
    let payment = round(monthly_payment(offer.amount, offer.rate, months));
    sim.city_hall.loans.push(Loan {
        kind,
        amount: offer.amount,
        rate: offer.rate,
        payment,
        months_left: months,
    });
    sim.funds += offer.amount;
    Ok(offer.amount)
}

pub fn repay(sim: &mut Simulation, index: usize) -> Result<f64, String> {
    let Some(l) = sim.city_hall.loans.get(index) else {
        return Err("Prêt inconnu".into());
    };
    let due = l.remaining();
    if sim.funds < due {
        return Err("Pas assez d’argent pour solder ce prêt".into());
    }
    sim.funds -= due;
    sim.city_hall.loans.remove(index);
    Ok(due)
}

pub fn set_pollution_tax(sim: &mut Simulation, level: u8) -> bool {
    if !sim.city_hall.has(5) || level > 3 {
        return false;
    }
    sim.city_hall.pollution_tax = level;
    true
}

// ------------------------------------------------------------------ état pour l'interface

#[derive(Clone, Debug, Serialize)]
pub struct ServiceFunding {
    pub structure: u8,
    pub label: &'static str,
    pub funding: f64,
    /// Entretien du mois au financement choisi.
    pub upkeep: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct LoanView {
    #[serde(flatten)]
    pub loan: Loan,
    pub name: &'static str,
    pub remaining: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct OfferView {
    #[serde(flatten)]
    pub offer: LoanOffer,
    pub payment: f64,
    pub problem: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct CityHallStatus {
    pub built: bool,
    pub level: u8,
    pub active: u8,
    pub levels: Vec<HallLevel>,
    /// Raison pour laquelle on ne peut pas encore agrandir (None = possible, ou niveau max).
    #[serde(rename = "upgradeProblem")]
    pub upgrade_problem: Option<String>,
    pub population: f64,
    #[serde(rename = "cityRate")]
    pub city_rate: f64,
    #[serde(rename = "classRates")]
    pub class_rates: [Option<f64>; CLASS_COUNT],
    pub classes: [ClassStats; CLASS_COUNT],
    pub services: Vec<ServiceFunding>,
    pub loans: Vec<LoanView>,
    pub offers: Vec<OfferView>,
    pub debt: f64,
    #[serde(rename = "pollutionTax")]
    pub pollution_tax: u8,
    #[serde(rename = "pollutionIncome")]
    pub pollution_income: f64,
    #[serde(rename = "industrialJobs")]
    pub industrial_jobs: f64,
}

pub fn status(sim: &Simulation) -> CityHallStatus {
    let h = &sim.city_hall;
    let upgrade_problem = match hall_level(h.level + 1) {
        None => None,
        Some(next) => {
            if h.active == 0 {
                Some("Construisez d’abord l’hôtel de ville".into())
            } else if sim.stats.population < next.population {
                Some(format!(
                    "Il faut {} habitants",
                    crate::progress::fr_int(next.population)
                ))
            } else if sim.funds < next.cost {
                Some("Pas assez d’argent".into())
            } else {
                None
            }
        }
    };
    let civic = crate::civic::civic_buildings(&sim.structures, &sim.modules, sim.size);
    let services = CIVIC_STRUCTURES
        .iter()
        .enumerate()
        .map(|(k, &t)| {
            let base: f64 = civic
                .iter()
                .filter(|b| b.t == t)
                .map(|b| crate::civic::civic_stats(b.t, b.modules).upkeep)
                .fold(0.0, |a, b| a + b);
            ServiceFunding {
                structure: t,
                label: civic_spec(t).map(|s| s.label).unwrap_or(""),
                funding: h.funding[k],
                upkeep: round(base * h.funding_of(t) / 100.0),
            }
        })
        .collect();
    CityHallStatus {
        built: h.active > 0,
        level: h.level,
        active: h.active,
        levels: HALL_LEVELS.to_vec(),
        upgrade_problem,
        population: sim.stats.population,
        city_rate: sim.budget.tax_rates[0],
        class_rates: h.class_rates,
        classes: class_stats(sim),
        services,
        loans: h
            .loans
            .iter()
            .map(|l| LoanView {
                loan: l.clone(),
                name: LOAN_OFFERS[l.kind as usize % LOAN_OFFERS.len()].name,
                remaining: l.remaining(),
            })
            .collect(),
        offers: LOAN_OFFERS
            .iter()
            .map(|o| OfferView {
                offer: *o,
                payment: round(monthly_payment(o.amount, o.rate, o.years * 12)),
                problem: loan_problem(sim, o.kind),
            })
            .collect(),
        debt: h.debt(),
        pollution_tax: h.pollution_tax,
        pollution_income: round(pollution_tax_income(sim)),
        industrial_jobs: sim.stats.industrial_jobs,
    }
}
