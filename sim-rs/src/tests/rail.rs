use super::*;
use crate::freight::*;

const N: usize = 40;
const GARE: (i64, i64) = (4, 4);

fn sim_gare() -> Simulation {
    let mut sim = flat_sim(N);
    sim.funds = 1_000_000.0;
    let r = sim.place_landmark(RAIL, GARE);
    assert!(r.ok, "{:?}", r.reason);
    sim
}

fn avec_route(sim: &mut Simulation) {
    let r = sim.build_road((2, 7), (14, 7), road::STREET);
    assert!(r.ok, "{:?}", r.reason);
}

fn industrie(sim: &mut Simulation, x: usize, y: usize, level: u8) {
    let i = at(x, y, N);
    sim.zones[i] = zone::INDUSTRIAL;
    sim.buildings[i] = level;
}

#[test]
fn la_gare_se_pose_des_le_hameau_et_s_active_avec_une_route() {
    let mut sim = sim_gare();
    let sans = rail(&sim);
    assert!(sans.built);
    assert!(!sans.active);
    assert_eq!(sans.income, 0.0);
    avec_route(&mut sim);
    let avec = rail(&sim);
    assert!(avec.active);
    assert!(avec.barges >= 1);
}

#[test]
fn une_seule_gare_par_ville() {
    let mut sim = sim_gare();
    let r = sim.place_landmark(RAIL, (20, 20));
    assert!(!r.ok);
}

#[test]
fn les_emplois_desservis_suivent_le_rayon_et_le_plafond() {
    let mut sim = sim_gare();
    avec_route(&mut sim);
    industrie(&mut sim, 5, 9, 2);
    industrie(&mut sim, 6, 9, 3);
    // Hors du rayon de 20 cases autour du centre (6 ; 5,5).
    industrie(&mut sim, 39, 39, 3);
    let f = rail(&sim);
    let proches = capacity(zone::INDUSTRIAL, 2) + capacity(zone::INDUSTRIAL, 3);
    assert_eq!(f.served_jobs, proches);
    assert_eq!(f.income, crate::js::round(proches * RAIL_FEE));

    for i in 0..N * N {
        if sim.roads[i] == 0 && sim.structures[i] == 0 {
            sim.zones[i] = zone::INDUSTRIAL;
            sim.buildings[i] = 3;
        }
    }
    let sature = rail(&sim);
    assert_eq!(sature.served_jobs, RAIL_CAPACITY);
    assert_eq!(
        sature.barges,
        (RAIL_CAPACITY / JOBS_PER_BARGE).ceil() as u32
    );
}

#[test]
fn la_gare_active_augmente_la_demande_industrielle() {
    let mut sim = sim_gare();
    for (x, y) in [(5, 9), (6, 9), (7, 9), (8, 9)] {
        industrie(&mut sim, x, y, 3);
    }
    sim.refresh_demand();
    let sans = sim.demand.i;
    avec_route(&mut sim);
    sim.refresh_demand();
    assert!(sim.demand.i > sans);
    assert!(rail(&sim).demand_i > 0.0);
}

#[test]
fn le_budget_compte_le_fret_et_l_entretien_de_la_gare() {
    let mut sim = sim_gare();
    avec_route(&mut sim);
    industrie(&mut sim, 6, 9, 3);
    let etat = rail(&sim);
    let report = sim.budget.report(&sim);
    let fret = report.income.iter().find(|l| l.id == "fret-rail").unwrap();
    assert_eq!(fret.amount, etat.income);
    let entretien = report
        .expenses
        .iter()
        .find(|l| l.id == "gare-fret")
        .unwrap();
    assert_eq!(entretien.amount, etat.upkeep);
}

#[test]
fn la_gare_compte_pour_les_exportations_des_filieres() {
    let centre = Some((6.0, 5.5));
    assert!(shipped(None, centre, N, at(6, 9, N)));
    assert!(!shipped(None, centre, N, at(39, 39, N)));
    assert!(!shipped(None, None, N, at(6, 9, N)));
}

#[test]
fn raser_la_gare_efface_son_etat() {
    let mut sim = sim_gare();
    avec_route(&mut sim);
    assert!(rail(&sim).built);
    let r = sim.bulldoze((5, 5), (5, 5));
    assert!(r.ok, "{:?}", r.reason);
    assert!(!rail(&sim).built);
}
