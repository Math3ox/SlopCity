//! Budget mensuel : impôts, entretien, achats et ventes aux voisins.

use serde::Serialize;

use crate::civic::{civic_buildings, civic_stats};
use crate::consts::*;
use crate::js::{fr_one_decimal, round};
use crate::sim::Simulation;

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct BudgetLine {
    pub id: String,
    pub label: String,
    pub amount: f64,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct BudgetReport {
    pub income: Vec<BudgetLine>,
    pub expenses: Vec<BudgetLine>,
    pub net: f64,
}

pub struct Budget {
    /// Taux en %, dans l'ordre R, C, I.
    pub tax_rates: [f64; 3],
    pub last_report: Option<BudgetReport>,
}

impl Default for Budget {
    fn default() -> Self {
        Budget {
            tax_rates: [DEFAULT_TAX_RATE; 3],
            last_report: None,
        }
    }
}

fn structure_upkeep(sim: &Simulation, t: u8) -> f64 {
    let n = sim
        .structures
        .iter()
        .filter(|&&v| structure_type(v) == t && (v & 15) == 0)
        .count();
    n as f64 * structure_spec(t).map(|s| s.upkeep).unwrap_or(0.0)
}

impl Budget {
    pub fn set_tax_rate(&mut self, z: u8, rate: f64) {
        let r = round(rate);
        self.tax_rates[z as usize - 1] = MAX_TAX_RATE.min(MIN_TAX_RATE.max(r));
    }

    /// Assiette fiscale : habitants pour le résidentiel, emplois pour le commerce et l'industrie.
    fn tax_base(sim: &Simulation, z: u8) -> f64 {
        let s = &sim.stats;
        let people = match z {
            zone::RESIDENTIAL => s.population,
            zone::COMMERCIAL => s.commercial_jobs,
            _ => s.industrial_jobs,
        };
        people * tax_base_per_person(z)
    }

    /// Budget prévu pour un mois avec l'état actuel de la ville.
    pub fn report(&self, sim: &Simulation) -> BudgetReport {
        let by_class = sim.city_hall.has(2);
        let mut income: Vec<BudgetLine> = TAXED_ZONES
            .iter()
            .filter(|&&z| !(by_class && z == zone::RESIDENTIAL))
            .map(|&z| {
                let k = z as usize - 1;
                let avg = sim.district_rules.average_rate(sim, z);
                let city = self.tax_rates[k];
                let rate = avg.unwrap_or(city);
                let shown = match avg {
                    Some(a) if (a - city).abs() >= 0.05 => {
                        format!("{city} %, quartiers compris {} %", fr_one_decimal(a))
                    }
                    _ => format!("{city} %"),
                };
                BudgetLine {
                    id: format!("impots-{z}"),
                    label: format!("Impôts zone {} ({shown})", zone_name(z)),
                    amount: round((Self::tax_base(sim, z) * rate) / 100.0),
                }
            })
            .collect();
        if by_class {
            // Impôts par classe sociale (hôtel de ville niveau 2), une ligne par classe.
            let classes = crate::cityhall::class_stats(sim);
            for (k, c) in classes.iter().enumerate().rev() {
                income.insert(
                    0,
                    BudgetLine {
                        id: format!("impots-1-{k}"),
                        label: format!(
                            "Impôts foyers {} ({} %)",
                            crate::cityhall::CLASS_NAMES[k],
                            fr_one_decimal(c.rate)
                        ),
                        amount: round(c.taxes),
                    },
                );
            }
        }
        let stock = &sim.life.stock;
        let tourism = crate::tourism::visitors(sim);
        let tech_jobs = sim
            .zones
            .iter()
            .zip(&sim.buildings)
            .filter(|&(&z, &l)| z == zone::INDUSTRIAL && l == TECH_LEVEL)
            .count() as f64
            * capacity(zone::INDUSTRIAL, TECH_LEVEL);
        let tech_tax = tech_jobs
            * tax_base_per_person(zone::INDUSTRIAL)
            * self.tax_rates[zone::INDUSTRIAL as usize - 1]
            / 100.0
            * crate::growth::TECH_TAX;
        let freight = crate::freight::freight(sim);
        let rail = crate::freight::rail(sim);
        let (sales, purchases) = sim.region.monthly(sim, stock);
        let line = |id: &str, label: &str, monthly: f64| BudgetLine {
            id: id.to_string(),
            label: label.to_string(),
            amount: round(monthly),
        };
        let keep = |l: &BudgetLine| l.amount != 0.0;
        income.extend(
            crate::industry::sectors(sim)
                .into_iter()
                .map(|s| {
                    line(
                        &format!("export-{}", s.kind),
                        &format!("Exportations : {}", s.name.to_lowercase()),
                        s.exports,
                    )
                })
                .filter(keep),
        );
        income.extend(
            [
                line("ventes-region", "Ventes aux villes voisines", sales),
                line(
                    "tickets-transports",
                    "Tickets de bus, tram et métro",
                    sim.transit.monthly_fares(),
                ),
                line("tourisme", "Dépenses des visiteurs", tourism.spending),
                line("taxe-sejour", "Taxe de séjour", tourism.tax_income),
                line(
                    "droits-de-quai",
                    "Droits de quai du port fluvial",
                    freight.income,
                ),
                line("fret-rail", "Fret de la gare de marchandises", rail.income),
                line(
                    "high-tech",
                    "Valeur ajoutée de l’industrie high-tech",
                    tech_tax,
                ),
                line(
                    "taxe-pollution",
                    "Taxe pollution des usines",
                    crate::cityhall::pollution_tax_income(sim),
                ),
                line(
                    "grands-projets",
                    "Grands projets de la région",
                    sim.region.effect_monthly() + crate::grand::active_effects(sim).monthly,
                ),
            ]
            .into_iter()
            .filter(keep),
        );
        let roads: f64 = sim
            .roads
            .iter()
            .filter(|&&t| t != 0)
            .map(|&t| road_spec(t).map(|s| s.upkeep).unwrap_or(ROAD_UPKEEP))
            .fold(0.0, |a: f64, b: f64| a + b);
        let count = |bit: u8| sim.nets.iter().filter(|&&v| v & bit != 0).count() as f64;
        let nets = (count(net::POWER_LINE) + count(net::WATER_PIPE)) * NET_UPKEEP;
        let plants = structure_upkeep(sim, st::COAL_PLANT)
            + structure_upkeep(sim, st::NUCLEAR_PLANT)
            + structure_upkeep(sim, st::WIND_TURBINE)
            + structure_upkeep(sim, st::DAM);
        let parks = structure_upkeep(sim, st::SQUARE)
            + structure_upkeep(sim, st::GARDEN)
            + structure_upkeep(sim, st::BOULES);
        let mut expenses = vec![
            line("entretien-routes", "Entretien des routes", roads),
            line("entretien-reseaux", "Lignes et tuyaux", nets),
            line("centrales", "Centrales électriques", plants),
            line(
                "pompes",
                "Pompes à eau",
                structure_upkeep(sim, st::WATER_PUMP),
            ),
            line("parcs", "Parcs et jardins", parks),
            line(
                "monuments",
                "Monuments",
                crate::progress::landmark_effects(sim).upkeep,
            ),
            line("port-fluvial", "Port fluvial", freight.upkeep),
            line("gare-fret", "Gare de fret", rail.upkeep),
            line(
                "office-tourisme",
                "Office du tourisme et publicité",
                tourism.upkeep,
            ),
            line(
                "mairie",
                "Agrandissements de l’hôtel de ville",
                sim.city_hall.upkeep(),
            ),
            line(
                "emprunts",
                "Remboursement des emprunts",
                sim.city_hall.loan_payments(),
            ),
            line("achats-region", "Achats aux villes voisines", purchases),
            line(
                "ordonnances",
                "Ordonnances des quartiers",
                sim.district_rules.policy_cost(sim),
            ),
        ];
        expenses.push(line(
            "transports",
            "Transports en commun",
            sim.transit.monthly_upkeep(),
        ));
        let pay = crate::grand::monthly_costs(sim);
        expenses.push(line(
            "grands-projets-contributions",
            "Contributions aux grands projets",
            pay.iter().fold(0.0, |a, b| a + b),
        ));
        let mut plants = 0.0;
        for (i, &v) in sim.structures.iter().enumerate() {
            if v == 0 || v & 15 != 0 {
                continue;
            }
            for (k, m) in utility_modules(structure_type(v)).iter().enumerate() {
                if sim.modules[i] & (1 << k) != 0 {
                    plants += m.upkeep;
                }
            }
        }
        expenses.push(line(
            "eau-air",
            "Épuration, potabilisation et filtres",
            plants,
        ));
        let civic = civic_buildings(&sim.structures, &sim.modules, sim.size);
        for t in CIVIC_STRUCTURES {
            let total: f64 = civic
                .iter()
                .filter(|b| b.t == t)
                .map(|b| civic_stats(b.t, b.modules).upkeep)
                .fold(0.0, |a: f64, b: f64| a + b);
            let pct = sim.city_hall.funding_of(t);
            let total = if pct == 100.0 {
                total
            } else {
                total * pct / 100.0
            };
            expenses.push(line(
                &format!("service-{t}"),
                civic_spec(t).unwrap().label,
                total,
            ));
        }
        let expenses: Vec<BudgetLine> = expenses.into_iter().filter(keep).collect();
        let sum = |l: &[BudgetLine]| l.iter().fold(0.0, |s, x| s + x.amount);
        let net = sum(&income) - sum(&expenses);
        BudgetReport {
            income,
            expenses,
            net,
        }
    }
}
