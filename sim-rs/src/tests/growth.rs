use super::*;
use crate::growth::{city_stats, compute_demand, has_road_access, CityStats, RegionalDemand};

const N: usize = 24;

/// Petite ville prête à pousser : centrale, route, zone R reliée. Eau en option.
fn town(water: bool) -> Simulation {
    let mut sim = Simulation::new(3.0, N, None, "t".into());
    sim.terrain.fill(terrain::GRASS);
    sim.trees.fill(0);
    sim.funds = 1_000_000.0;
    sim.place_structure(st::COAL_PLANT, (0, 0));
    sim.build_road((0, 4), (20, 4), road::STREET);
    sim.zone((3, 5), (12, 7), zone::RESIDENTIAL);
    sim.lay_net(net::POWER_LINE, (3, 1), (3, 3));
    sim.lay_net(net::POWER_LINE, (3, 4), (3, 4));
    if water {
        sim.terrain[at(23, 0, N)] = terrain::WATER;
        sim.place_structure(st::WATER_PUMP, (21, 0));
        sim.lay_net(net::WATER_PIPE, (20, 1), (12, 1));
        sim.lay_net(net::WATER_PIPE, (12, 1), (12, 5));
    }
    sim
}

fn max_level(sim: &Simulation) -> u8 {
    *sim.buildings.iter().max().unwrap()
}

fn days(sim: &mut Simulation, n: usize) {
    for _ in 0..n {
        sim.step();
    }
}

fn stats(population: f64, commercial_jobs: f64, industrial_jobs: f64) -> CityStats {
    CityStats {
        population,
        commercial_jobs,
        industrial_jobs,
    }
}

#[test]
fn une_ville_vide_demande_du_residentiel() {
    let d = compute_demand(&stats(0.0, 0.0, 0.0), &RegionalDemand::default());
    assert!(d.r > 0.4);
    assert!(d.i > 0.0);
}

#[test]
fn trop_d_habitants_sans_emplois_baisse_la_demande_r() {
    let d = compute_demand(&stats(2000.0, 0.0, 0.0), &RegionalDemand::default());
    assert!(d.r < -0.9);
    assert!(d.c > 0.9);
}

#[test]
fn une_grande_ville_equilibree_continue_de_croitre() {
    // Emplois C et I à leur cible : R, C et I doivent rester positives à
    // toute taille (avant, tout se figeait vers 5 000 à 7 000 habitants).
    for p in [2_000.0, 6_300.0, 20_000.0, 80_000.0] {
        let c = p * crate::growth::COMMERCIAL_PER_HAB;
        let i = p * crate::growth::INDUSTRIAL_PER_HAB;
        let d = compute_demand(&stats(p, c, i), &RegionalDemand::default());
        assert!(d.r > 0.0 && d.c > 0.0 && d.i > 0.0, "{p} hab : {d:?}");
    }
}

#[test]
fn compte_habitants_et_emplois_selon_le_niveau() {
    let s = city_stats(
        &[zone::RESIDENTIAL, zone::COMMERCIAL, zone::INDUSTRIAL],
        &[2, 1, 3],
    );
    assert_eq!(s.population, capacity(zone::RESIDENTIAL, 2));
    assert_eq!(s.commercial_jobs, capacity(zone::COMMERCIAL, 1));
    assert_eq!(s.industrial_jobs, capacity(zone::INDUSTRIAL, 3));
}

#[test]
fn detecte_une_route_a_portee() {
    let mut roads = vec![0u8; N * N];
    roads[at(5, 5, N)] = 1;
    assert!(has_road_access(&roads, 8, 8, N));
    assert!(!has_road_access(&roads, 9, 5, N));
}

#[test]
fn l_autoroute_et_les_bretelles_ne_desservent_pas() {
    let mut roads = vec![0u8; N * N];
    roads[at(5, 5, N)] = road::HIGHWAY;
    roads[at(6, 5, N)] = road::RAMP;
    assert!(!has_road_access(&roads, 6, 6, N));
    roads[at(7, 5, N)] = road::AVENUE;
    assert!(has_road_access(&roads, 6, 6, N));
}

#[test]
fn sans_eau_les_batiments_restent_petits() {
    let mut sim = town(false);
    days(&mut sim, 200);
    assert!(sim.stats.population > 0.0);
    assert_eq!(max_level(&sim), 1);
}

#[test]
fn avec_l_eau_les_batiments_grandissent() {
    let mut sim = town(true);
    days(&mut sim, 300);
    assert!(max_level(&sim) > 1);
}

#[test]
fn sans_courant_rien_ne_pousse() {
    let mut sim = Simulation::new(3.0, N, None, "t".into());
    sim.terrain.fill(terrain::GRASS);
    sim.build_road((0, 4), (20, 4), road::STREET);
    sim.zone((3, 5), (12, 7), zone::RESIDENTIAL);
    days(&mut sim, 200);
    assert_eq!(max_level(&sim), 0);
}

#[test]
fn effacer_la_zone_rase_le_batiment_et_l_annulation_le_rend() {
    let mut sim = town(false);
    days(&mut sim, 200);
    let i = sim.buildings.iter().position(|&b| b > 0).unwrap();
    let (x, y) = ((i % N) as i64, (i / N) as i64);
    sim.bulldoze((x, y), (x, y));
    assert_eq!(sim.buildings[i], 0);
    sim.undo();
    assert!(sim.buildings[i] > 0);
}
