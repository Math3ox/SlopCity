use super::*;
use crate::freight::*;

const N: usize = 32;
const PORT_AT: (i64, i64) = (17, 4);

fn avec_riviere() -> Simulation {
    let mut sim = flat_sim(N);
    sim.funds = 1_000_000.0;
    for y in 0..N {
        for x in 20..=22 {
            sim.terrain[at(x, y, N)] = terrain::WATER;
        }
    }
    sim
}

fn poser_port(sim: &mut Simulation) {
    sim.progress.tier = 1;
    let r = sim.place_landmark(PORT, PORT_AT);
    assert!(r.ok, "{:?}", r.reason);
}

fn port_actif() -> Simulation {
    let mut sim = avec_riviere();
    poser_port(&mut sim);
    let r = sim.build_road((16, 2), (16, 10), road::STREET);
    assert!(r.ok, "{:?}", r.reason);
    sim
}

fn industrie(sim: &mut Simulation, x: usize, y: usize, level: u8) {
    let i = at(x, y, N);
    sim.zones[i] = zone::INDUSTRIAL;
    sim.buildings[i] = level;
}

#[test]
fn le_port_se_pose_des_le_hameau_au_bord_de_l_eau_navigable() {
    let mut sim = avec_riviere();
    sim.progress.tier = 0;
    let loin = sim.place_landmark(PORT, (4, 4));
    assert!(!loin.ok);
    assert!(loin.reason.unwrap().contains("eau"));

    let r = sim.place_landmark(PORT, PORT_AT);
    assert!(r.ok, "{:?}", r.reason);
    assert!(freight(&sim).built);
}

#[test]
fn un_lac_ferme_ne_mene_nulle_part() {
    let mut sim = flat_sim(N);
    sim.funds = 1_000_000.0;
    sim.progress.tier = 1;
    for y in 7..=9 {
        for x in 10..=12 {
            sim.terrain[at(x, y, N)] = terrain::WATER;
        }
    }
    let r = sim.place_landmark(PORT, (7, 7));
    assert!(!r.ok);
    assert!(r.reason.unwrap().contains("nulle part"));
}

#[test]
fn le_quai_est_du_cote_de_la_riviere() {
    let sim = avec_riviere();
    assert_eq!(quay_side(&sim.terrain, N, PORT_AT), Some(1));
}

#[test]
fn la_route_active_le_port_et_fait_venir_des_peniches() {
    let mut sim = avec_riviere();
    poser_port(&mut sim);
    let sans_route = freight(&sim);
    assert!(sans_route.built);
    assert!(!sans_route.active);
    assert_eq!(sans_route.income, 0.0);

    let r = sim.build_road((16, 2), (16, 10), road::STREET);
    assert!(r.ok, "{:?}", r.reason);
    let avec_route = freight(&sim);
    assert!(avec_route.active);
    assert!(avec_route.barges >= 1);
}

#[test]
fn les_emplois_desservis_respectent_le_rayon_et_le_plafond() {
    let mut sim = port_actif();
    industrie(&mut sim, 15, 4, 1);
    industrie(&mut sim, 15, 5, 2);
    // Cette usine est hors du rayon de 24 tuiles depuis le centre (18,5 ; 5,5).
    industrie(&mut sim, 0, 31, 3);
    // Un bâtiment proche n'apporte rien s'il n'est pas industriel.
    let commerce = at(15, 8, N);
    sim.zones[commerce] = zone::COMMERCIAL;
    sim.buildings[commerce] = 3;

    let depart = freight(&sim);
    let emplois_proches = capacity(zone::INDUSTRIAL, 1) + capacity(zone::INDUSTRIAL, 2);
    assert_eq!(depart.served_jobs, emplois_proches);
    assert_eq!(depart.income, crate::js::round(emplois_proches * FEE));
    assert_eq!(depart.barges, 1);

    for (x, y) in [(15, 6), (15, 7), (14, 4), (14, 5), (14, 6), (14, 7)] {
        industrie(&mut sim, x, y, 3);
    }
    let plus_de_fret = freight(&sim);
    let emplois_proches = emplois_proches + 6.0 * capacity(zone::INDUSTRIAL, 3);
    assert_eq!(plus_de_fret.served_jobs, emplois_proches);
    assert_eq!(plus_de_fret.income, crate::js::round(emplois_proches * FEE));
    assert!(plus_de_fret.barges > depart.barges);
    assert_eq!(plus_de_fret.barges, 2);

    for i in 0..N * N {
        if sim.terrain[i] != terrain::WATER && sim.roads[i] == 0 && sim.structures[i] == 0 {
            sim.zones[i] = zone::INDUSTRIAL;
            sim.buildings[i] = 3;
        }
    }
    let sature = freight(&sim);
    assert_eq!(sature.served_jobs, CAPACITY);
    assert_eq!(sature.income, crate::js::round(CAPACITY * FEE));
    assert!(sature.barges <= MAX_BARGES);
    assert_eq!(sature.barges, MAX_BARGES);
}

#[test]
fn le_port_actif_augmente_la_demande_industrielle() {
    let mut sim = avec_riviere();
    poser_port(&mut sim);
    for (x, y) in [(15, 4), (15, 5), (14, 4), (14, 5)] {
        industrie(&mut sim, x, y, 3);
    }

    sim.refresh_demand();
    let sans_route = sim.demand.i;
    assert!(sans_route < 0.0);

    let r = sim.build_road((16, 2), (16, 10), road::STREET);
    assert!(r.ok, "{:?}", r.reason);
    sim.refresh_demand();
    let avec_route = sim.demand.i;
    assert!(avec_route >= sans_route);
    assert!(avec_route < 1.0);
    assert!(avec_route > sans_route);
    assert!(freight(&sim).active);
    assert!(freight(&sim).demand_i > 0.0);
}

#[test]
fn le_budget_comptabilise_les_droits_et_l_entretien_du_port() {
    let mut sim = port_actif();
    industrie(&mut sim, 15, 4, 3);
    let etat = freight(&sim);
    assert!(etat.active);

    let report = sim.budget.report(&sim);
    let droits = report
        .income
        .iter()
        .find(|l| l.id == "droits-de-quai")
        .unwrap();
    assert_eq!(droits.amount, etat.income);
    let entretien = report
        .expenses
        .iter()
        .find(|l| l.id == "port-fluvial")
        .unwrap();
    assert_eq!(entretien.amount, etat.upkeep);
}

#[test]
fn raser_le_port_supprime_son_etat_de_fret() {
    let mut sim = port_actif();
    assert!(freight(&sim).built);
    let r = sim.bulldoze((18, 5), (18, 5));
    assert!(r.ok, "{:?}", r.reason);
    assert!(!freight(&sim).built);
}
