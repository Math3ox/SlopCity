use super::*;
use crate::utilities::compute_services;

const N: usize = 16;

fn powered(sim: &Simulation, x: usize, y: usize) -> bool {
    sim.services[at(x, y, N)] & service::POWER != 0
}

fn watered(sim: &Simulation, x: usize, y: usize) -> bool {
    sim.services[at(x, y, N)] & service::WATER != 0
}

fn cap(t: u8) -> f64 {
    structure_spec(t).unwrap().capacity
}

#[test]
fn retrouve_le_coin_d_un_batiment() {
    let v = encode_structure(st::COAL_PLANT, 2, 1);
    assert_eq!(structure_origin(v, 7, 4), (5, 3));
}

#[test]
fn la_centrale_alimente_les_zones_reliees_par_une_ligne() {
    let mut sim = flat_sim(N);
    assert!(sim.place_structure(st::COAL_PLANT, (0, 0)).ok);
    sim.zone((8, 0), (10, 2), zone::RESIDENTIAL);
    assert!(!powered(&sim, 9, 1));
    assert!(sim.lay_net(net::POWER_LINE, (3, 1), (7, 1)).ok);
    assert!(powered(&sim, 10, 2));
    assert_eq!(sim.power.demand, 9.0);
}

#[test]
fn nucleaire_et_eoliennes_produisent() {
    let mut sim = flat_sim(N);
    assert!(sim.place_structure(st::NUCLEAR_PLANT, (0, 0)).ok);
    assert!(sim.place_structure(st::WIND_TURBINE, (5, 5)).ok);
    assert_eq!(
        sim.power.capacity,
        cap(st::NUCLEAR_PLANT) + cap(st::WIND_TURBINE)
    );
    sim.zone((8, 0), (10, 2), zone::RESIDENTIAL);
    sim.lay_net(net::POWER_LINE, (3, 1), (7, 1));
    assert!(powered(&sim, 10, 2));
}

#[test]
fn la_ligne_efface_la_zone_et_abat_les_arbres() {
    let mut sim = flat_sim(N);
    sim.zone((0, 0), (3, 0), zone::COMMERCIAL);
    sim.trees[at(5, 0, N)] = 2;
    sim.lay_net(net::POWER_LINE, (0, 0), (5, 0));
    assert_eq!(sim.zones[at(1, 0, N)], zone::NONE);
    assert_eq!(sim.trees[at(5, 0, N)], 0);
}

#[test]
fn sans_assez_de_production_les_cases_eloignees_restent_dans_le_noir() {
    let big = 64;
    let mut z = vec![0u8; big * big];
    let mut s = vec![0u8; big * big];
    for dy in 0..3 {
        for dx in 0..3 {
            s[at(dx, dy, big)] = encode_structure(st::COAL_PLANT, dx as i64, dy as i64);
        }
    }
    for i in 0..big * big {
        if s[i] == 0 {
            z[i] = zone::RESIDENTIAL;
        }
    }
    let r = compute_services(
        &vec![0; big * big],
        &z,
        &s,
        &vec![0; big * big],
        big,
        &vec![0; big * big],
        None,
        1.0,
    );
    let lit = (0..big * big)
        .filter(|&i| z[i] != 0 && r.service[i] != 0)
        .count();
    assert_eq!(lit as f64, cap(st::COAL_PLANT));
    assert!(r.power.demand > cap(st::COAL_PLANT));
}

#[test]
fn le_bulldozer_demolit_tout_le_batiment_et_l_annulation_le_rend() {
    let mut sim = flat_sim(N);
    sim.place_structure(st::COAL_PLANT, (2, 2));
    sim.bulldoze((4, 4), (4, 4));
    assert!(sim.structures.iter().all(|&v| v == 0));
    sim.undo();
    assert_ne!(sim.structures[at(2, 2, N)], 0);
    assert_eq!(sim.power.capacity, cap(st::COAL_PLANT));
}

#[test]
fn courant_et_eau_suivent_les_rues() {
    let mut sim = flat_sim(N);
    sim.terrain[at(0, 15, N)] = terrain::WATER;
    sim.place_structure(st::COAL_PLANT, (0, 0));
    sim.place_structure(st::WATER_PUMP, (1, 14));
    sim.build_road((3, 0), (3, 15), road::STREET);
    sim.build_road((3, 8), (15, 8), road::STREET);
    sim.zone((10, 6), (12, 7), zone::RESIDENTIAL);
    sim.zone((10, 9), (12, 10), zone::COMMERCIAL);
    for (x, y) in [(11, 6), (11, 10)] {
        assert!(powered(&sim, x, y));
        assert!(watered(&sim, x, y));
    }
}

#[test]
fn une_autoroute_ne_transporte_pas_le_courant() {
    let mut sim = flat_sim(N);
    sim.place_structure(st::COAL_PLANT, (0, 0));
    sim.build_road((3, 0), (3, 8), road::HIGHWAY);
    sim.zone((4, 7), (5, 8), zone::RESIDENTIAL);
    assert!(!powered(&sim, 4, 8));
}

#[test]
fn refuse_un_batiment_sur_une_route() {
    let mut sim = flat_sim(N);
    sim.build_road((0, 1), (5, 1), road::STREET);
    assert!(!sim.place_structure(st::COAL_PLANT, (0, 0)).ok);
}

#[test]
fn la_pompe_doit_toucher_l_eau() {
    let mut sim = flat_sim(N);
    assert!(!sim.place_structure(st::WATER_PUMP, (5, 5)).ok);
    sim.terrain[at(4, 5, N)] = terrain::WATER;
    assert!(sim.place_structure(st::WATER_PUMP, (5, 5)).ok);
}

#[test]
fn l_eau_passe_par_les_tuyaux_pas_par_les_lignes() {
    let mut sim = flat_sim(N);
    sim.terrain[at(0, 0, N)] = terrain::WATER;
    sim.place_structure(st::WATER_PUMP, (1, 0));
    sim.zone((10, 0), (11, 1), zone::INDUSTRIAL);
    sim.lay_net(net::POWER_LINE, (3, 0), (9, 0));
    assert!(!watered(&sim, 10, 0));
    sim.lay_net(net::WATER_PIPE, (3, 1), (9, 1));
    assert!(watered(&sim, 11, 1));
    assert!(!powered(&sim, 11, 1));
}

#[test]
fn les_tuyaux_passent_sous_l_eau_mais_pas_les_lignes() {
    let mut sim = flat_sim(N);
    sim.terrain[at(3, 3, N)] = terrain::WATER;
    assert_eq!(sim.lay_net(net::POWER_LINE, (3, 3), (3, 3)).cost, 0.0);
    assert!(sim.lay_net(net::WATER_PIPE, (3, 3), (3, 3)).cost > 0.0);
}

#[test]
fn le_barrage_se_pose_en_travers_de_la_riviere_et_produit_de_l_electricite() {
    let mut sim = flat_sim(16);
    sim.funds = 100_000.0;
    // Sur la terre ferme : refusé.
    assert!(!sim.place_structure(st::DAM, (2, 2)).ok);
    for y in 0..16 {
        for x in 6..9 {
            sim.terrain[at(x, y, 16)] = terrain::WATER;
        }
    }
    // Rivière de 3 cases : le barrage de 4 × 4 en couvre 12 et s'appuie sur une berge.
    let r = sim.place_structure(st::DAM, (5, 4));
    assert!(r.ok, "{:?}", r.reason);
    assert_eq!(sim.power.capacity, 2000.0);
    // Tout dans l'eau : refusé (pas de berge).
    let mut deep = flat_sim(16);
    deep.funds = 100_000.0;
    deep.terrain.fill(terrain::WATER);
    assert!(!deep.place_structure(st::DAM, (2, 2)).ok);
}

#[test]
fn l_incinerateur_produit_un_peu_d_electricite() {
    let mut sim = flat_sim(32);
    sim.funds = 100_000.0;
    assert!(sim.place_structure(st::LANDFILL, (4, 4)).ok);
    assert_eq!(sim.power.capacity, 0.0);
    assert!(sim.add_module((4, 4), 0).ok);
    assert_eq!(sim.power.capacity, INCINERATOR_POWER);
}
