use super::*;
use crate::civic::{civic_stats, compute_land_value};
use crate::consts::civic as svc;
use crate::growth::{growth_step, Demand, GrowthInput, GrowthRules};
use crate::js::Rng;
use crate::population::Facts;

const N: usize = 40;

/// Carte plate avec une centrale reliée à une route par une ligne.
fn base() -> Simulation {
    let mut sim = Simulation::new(5.0, N, None, "t".into());
    sim.terrain.fill(terrain::GRASS);
    sim.trees.fill(0);
    sim.funds = 1_000_000.0;
    sim.place_structure(st::COAL_PLANT, (0, 0));
    sim.build_road((0, 10), (39, 10), road::STREET);
    sim.lay_net(net::POWER_LINE, (1, 3), (1, 9));
    sim
}

/// Ajoute un commissariat au bord de la route, alimenté par une ligne.
fn with_police(mut sim: Simulation) -> Simulation {
    sim.place_structure(st::POLICE_STATION, (20, 8));
    sim.lay_net(net::POWER_LINE, (2, 9), (19, 9));
    sim
}

fn cov(sim: &Simulation, service: usize, x: usize, y: usize) -> u8 {
    sim.coverage[service * N * N + at(x, y, N)]
}

#[test]
fn un_commissariat_couvre_un_disque_autour_de_lui() {
    let sim = with_police(base());
    assert_eq!(
        cov(&sim, svc::POLICE, 21, 9) as f64,
        civic_spec(st::POLICE_STATION).unwrap().strength
    );
    assert!(cov(&sim, svc::POLICE, 26, 9) > 0);
    assert_eq!(cov(&sim, svc::POLICE, 21, 30), 0);
    assert_eq!(cov(&sim, svc::FIRE, 21, 9), 0);
}

#[test]
fn sans_courant_ou_sans_route_le_batiment_ne_couvre_rien() {
    let mut sim = base();
    sim.bulldoze((1, 9), (1, 9));
    sim.place_structure(st::FIRE_STATION, (20, 8));
    assert_eq!(cov(&sim, svc::FIRE, 21, 9), 0);
    sim.lay_net(net::POWER_LINE, (1, 9), (1, 9));
    assert!(cov(&sim, svc::FIRE, 21, 9) > 0);
    sim.place_structure(st::CLINIC, (20, 20));
    sim.lay_net(net::POWER_LINE, (21, 11), (21, 19));
    assert_eq!(cov(&sim, svc::HEALTH, 21, 21), 0);
}

#[test]
fn un_module_augmente_le_rayon_coute_et_s_annule() {
    let mut sim = with_police(base());
    assert_eq!(cov(&sim, svc::POLICE, 21, 22), 0);
    let funds = sim.funds;
    assert!(sim.add_module((21, 9), 0).ok);
    assert_eq!(
        sim.funds,
        funds - civic_spec(st::POLICE_STATION).unwrap().modules[0].cost
    );
    assert_eq!(sim.modules[at(20, 8, N)], 1);
    assert!(cov(&sim, svc::POLICE, 21, 22) > 0);
    assert!(!sim.add_module((20, 8), 0).ok);
    sim.undo();
    assert_eq!(sim.modules[at(20, 8, N)], 0);
    assert_eq!(cov(&sim, svc::POLICE, 21, 22), 0);
    assert_eq!(sim.funds, funds);
}

#[test]
fn refuse_un_module_hors_d_un_batiment_de_service() {
    let mut sim = base();
    // La centrale au charbon n'a qu'un module (électrofiltres).
    assert!(!sim.add_module((0, 0), 1).ok);
    assert!(!sim.add_module((30, 30), 0).ok);
}

#[test]
fn additionne_rayon_force_et_entretien_des_modules() {
    let s = civic_stats(st::SCHOOL, 0b11);
    let spec = civic_spec(st::SCHOOL).unwrap();
    assert_eq!(s.radius, spec.radius + 5.0);
    assert_eq!(s.strength, (spec.strength + 35.0).min(100.0));
    assert_eq!(
        s.upkeep,
        structure_spec(st::SCHOOL).unwrap().upkeep + 40.0 + 60.0
    );
}

#[test]
fn l_entretien_apparait_dans_le_budget() {
    let mut sim = with_police(base());
    sim.add_module((20, 8), 1);
    let id = format!("service-{}", st::POLICE_STATION);
    let r = sim.budget.report(&sim);
    let line = r.expenses.iter().find(|l| l.id == id).unwrap();
    assert_eq!(
        line.amount,
        structure_spec(st::POLICE_STATION).unwrap().upkeep + 50.0
    );
}

#[test]
fn demolir_le_batiment_retire_ses_modules() {
    let mut sim = with_police(base());
    sim.add_module((20, 8), 0);
    sim.bulldoze((21, 9), (21, 9));
    assert_eq!(sim.structures[at(20, 8, N)], 0);
    assert_eq!(sim.modules[at(20, 8, N)], 0);
    assert_eq!(cov(&sim, svc::POLICE, 21, 9), 0);
    sim.undo();
    assert_eq!(sim.modules[at(20, 8, N)], 1);
}

#[test]
fn la_valeur_du_terrain_monte_avec_les_services() {
    let n = 4;
    let mut coverage = vec![0u8; CIVIC_COUNT * n];
    coverage[svc::POLICE * n + 1] = 100;
    for s in 0..4 {
        coverage[s * n + 2] = 100;
    }
    let v = compute_land_value(&coverage, 2);
    assert_eq!(v[0] as f64, BASE_LAND_VALUE);
    assert_eq!(v[1] as f64, BASE_LAND_VALUE + 20.0);
    assert_eq!(v[2], 100);
}

#[test]
fn modules_et_couverture_survivent_a_la_sauvegarde() {
    let mut sim = with_police(base());
    sim.add_module((20, 8), 0);
    let back = super::reload(&sim);
    assert_eq!(back.modules[at(20, 8, N)], 1);
    assert_eq!(back.coverage, sim.coverage);
}

struct Open;
impl GrowthRules for Open {
    fn blocked(&self, _: usize) -> bool {
        false
    }
    fn demand_bias(&self, _: usize, _: u8) -> f64 {
        0.0
    }
    fn max_level(&self, _: usize) -> u8 {
        MAX_LEVEL
    }
    fn dense_value(&self, _: usize) -> f64 {
        DENSE_LAND_VALUE
    }
}

/// Une seule case résidentielle desservie, au niveau `level`, après `days` jours de forte demande.
fn grow(land_value: f64, level: u8, days: usize) -> u8 {
    let lv = [land_value as u8];
    let w = GrowthInput {
        size: 1,
        zones: &[zone::RESIDENTIAL],
        roads: &[1],
        services: &[3],
        land_value: &lv,
    };
    let mut buildings = [level];
    let mut trees = [0u8];
    let mut rng = Rng::new(1.0);
    let strong = Demand {
        r: 1.0,
        c: 1.0,
        i: 1.0,
    };
    for _ in 0..days {
        growth_step(&w, &mut buildings, &mut trees, &Open, &strong, &mut rng, 1);
        if buildings[0] != level {
            break;
        }
    }
    buildings[0]
}

#[test]
fn sans_assez_de_services_pas_de_niveau_3() {
    assert_eq!(grow(DENSE_LAND_VALUE - 1.0, 2, 200), 2);
}

#[test]
fn avec_des_services_le_niveau_3_pousse() {
    assert_eq!(grow(DENSE_LAND_VALUE, 2, 200), 3);
}

#[test]
fn un_grand_immeuble_sans_services_finit_par_decliner() {
    assert_eq!(grow(BASE_LAND_VALUE, 3, 200), 2);
}

#[test]
fn la_police_compte_dans_le_bonheur_par_la_delinquance() {
    let mut sim = with_police(base());
    let calm = at(21, 11, N);
    let rough = at(5, 35, N);
    sim.life.crime[rough] = 45;
    let facts = Facts {
        size: 2,
        workers: 1,
        job: -1,
        commute: -1.0,
    };
    let mut pop = std::mem::take(&mut sim.population);
    let near = pop.score(&sim, 7, calm, &facts).unwrap();
    let far = pop.score(&sim, 7, rough, &facts).unwrap();
    assert_eq!(near, 1.0);
    assert!(far < 0.5);
}
