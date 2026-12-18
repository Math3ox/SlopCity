use super::*;
use crate::sim::START_FUNDS;

const ROAD_COST: f64 = 10.0;

#[test]
fn commence_au_jour_0_et_avance_d_un_jour_par_step() {
    let mut sim = Simulation::new(1.0, 128, None, "t".into());
    assert_eq!(sim.snapshot().tick, 0);
    assert_eq!(sim.snapshot().funds, START_FUNDS);
    sim.step();
    sim.step();
    assert_eq!(sim.step().0.tick, 3);
}

#[test]
fn construit_une_route_et_debite_le_cout() {
    let mut sim = flat_sim(16);
    let r = sim.build_road((0, 0), (4, 0), road::STREET);
    assert!(r.ok);
    assert_eq!(r.cost, 5.0 * ROAD_COST);
    assert_eq!(sim.funds, START_FUNDS - 5.0 * ROAD_COST);
    assert_eq!(sim.roads[at(4, 0, 16)], 1);
}

#[test]
fn ne_refait_pas_payer_une_route_deja_construite() {
    let mut sim = flat_sim(16);
    sim.build_road((0, 0), (4, 0), road::STREET);
    let r = sim.build_road((0, 0), (4, 0), road::STREET);
    assert_eq!(r.cost, 0.0);
    assert!(r.road_changes.is_empty());
}

#[test]
fn refuse_si_l_argent_manque() {
    let mut sim = flat_sim(16);
    sim.funds = 5.0;
    let r = sim.build_road((0, 0), (4, 0), road::STREET);
    assert!(!r.ok);
    assert_eq!(sim.roads[0], 0);
}

#[test]
fn demolit_puis_annule() {
    let mut sim = flat_sim(16);
    sim.build_road((0, 0), (4, 0), road::STREET);
    let after_build = sim.funds;
    sim.bulldoze((1, 0), (2, 0));
    assert_eq!(sim.roads[at(1, 0, 16)], 0);
    sim.undo();
    assert_eq!(sim.roads[at(1, 0, 16)], 1);
    assert_eq!(sim.funds, after_build);
    sim.undo();
    assert!(sim.roads.iter().all(|&v| v == 0));
    assert_eq!(sim.funds, START_FUNDS);
    assert!(!sim.undo().ok);
}

#[test]
fn abat_les_arbres_sous_la_route_et_les_replante_en_annulant() {
    let mut sim = flat_sim(16);
    sim.trees[at(2, 0, 16)] = 3;
    let r = sim.build_road((0, 0), (4, 0), road::STREET);
    assert_eq!(r.tree_changes, vec![at(2, 0, 16) as i32, 0]);
    assert_eq!(sim.trees[at(2, 0, 16)], 0);
    sim.undo();
    assert_eq!(sim.trees[at(2, 0, 16)], 3);
}

#[test]
fn ignore_les_cases_hors_de_la_carte() {
    let mut sim = flat_sim(16);
    assert_eq!(
        sim.build_road((14, 0), (20, 0), road::STREET).cost,
        2.0 * ROAD_COST
    );
}

#[test]
fn trace_une_zone_et_la_facture_par_case() {
    let mut sim = flat_sim(16);
    let r = sim.zone((0, 0), (2, 1), zone::RESIDENTIAL);
    assert!(r.ok);
    assert_eq!(r.cost, 6.0 * zone_cost(zone::RESIDENTIAL));
    assert_eq!(sim.zones[at(2, 1, 16)], zone::RESIDENTIAL);
    assert_eq!(r.zone_changes.len(), 12);
}

#[test]
fn ne_zone_ni_sur_l_eau_ni_sur_une_route() {
    let mut sim = flat_sim(16);
    sim.terrain[at(1, 0, 16)] = terrain::WATER;
    sim.build_road((0, 1), (3, 1), road::STREET);
    let r = sim.zone((0, 0), (3, 1), zone::COMMERCIAL);
    assert_eq!(r.cost, 3.0 * zone_cost(zone::COMMERCIAL));
    assert_eq!(sim.zones[at(1, 0, 16)], zone::NONE);
    assert_eq!(sim.zones[at(0, 1, 16)], zone::NONE);
}

#[test]
fn une_route_efface_la_zone_et_l_annulation_la_rend() {
    let mut sim = flat_sim(16);
    sim.zone((0, 0), (3, 3), zone::INDUSTRIAL);
    sim.build_road((0, 2), (3, 2), road::STREET);
    assert_eq!(sim.zones[at(1, 2, 16)], zone::NONE);
    sim.undo();
    assert_eq!(sim.zones[at(1, 2, 16)], zone::INDUSTRIAL);
    assert_eq!(sim.roads[at(1, 2, 16)], 0);
}

#[test]
fn le_bulldozer_efface_les_zones_et_l_annulation_rembourse() {
    let mut sim = flat_sim(16);
    sim.zone((0, 0), (1, 1), zone::RESIDENTIAL);
    let before = sim.funds;
    let r = sim.bulldoze((0, 0), (1, 1));
    assert_eq!(r.cost, 4.0 * DEZONE_COST);
    assert!(sim.zones.iter().all(|&z| z == zone::NONE));
    sim.undo();
    assert_eq!(sim.funds, before);
    assert_eq!(sim.zones[at(1, 1, 16)], zone::RESIDENTIAL);
}

#[test]
fn retracer_la_meme_zone_ne_coute_rien() {
    let mut sim = flat_sim(16);
    sim.zone((0, 0), (1, 1), zone::RESIDENTIAL);
    assert_eq!(sim.zone((0, 0), (1, 1), zone::RESIDENTIAL).cost, 0.0);
}

#[test]
fn transforme_une_rue_en_avenue() {
    let mut sim = flat_sim(16);
    sim.build_road((0, 0), (4, 0), road::STREET);
    let funds = sim.funds;
    let r = sim.build_road((0, 0), (4, 0), road::AVENUE);
    assert!(r.ok);
    assert_eq!(r.cost, 5.0 * road_spec(road::AVENUE).unwrap().cost);
    assert_eq!(sim.funds, funds - r.cost);
    assert_eq!(sim.roads[at(2, 0, 16)], road::AVENUE);
    assert!(sim.undo().road_changes.contains(&(road::STREET as i32)));
}

#[test]
fn envoie_les_niveaux_de_trafic_quand_un_calcul_se_termine() {
    let mut sim = flat_sim(16);
    sim.build_road((0, 5), (15, 5), road::STREET);
    sim.zones[at(1, 4, 16)] = zone::RESIDENTIAL;
    sim.buildings[at(1, 4, 16)] = 2;
    sim.zones[at(14, 6, 16)] = zone::INDUSTRIAL;
    sim.buildings[at(14, 6, 16)] = 2;
    sim.population.add(at(1, 4, 16), 4, 0);
    let mut sent = false;
    for _ in 0..40 {
        let (snap, extras) = sim.step();
        if extras.traffic && snap.traffic.commuters > 0.0 {
            sent = true;
            assert!(sim.traffic.levels[at(8, 5, 16)] > 0);
            // Le jour suivant n'a rien de neuf à envoyer.
            assert!(!sim.step().1.traffic);
            break;
        }
    }
    assert!(sent);
}

#[test]
fn pose_une_route_le_long_d_un_chemin_de_cases() {
    let mut sim = flat_sim(16);
    let path: [(i64, i64); 5] = [(0, 0), (1, 0), (1, 1), (2, 1), (2, 2)];
    let r = sim.build_road_path(&path, road::STREET, 0, false);
    assert!(r.ok);
    assert_eq!(r.cost, 5.0 * ROAD_COST);
    for (x, y) in path {
        assert_eq!(sim.roads[at(x as usize, y as usize, 16)], 1);
    }
}

#[test]
fn refuse_un_trace_discontinu() {
    let mut sim = flat_sim(16);
    let r = sim.build_road_path(&[(0, 0), (1, 1)], road::STREET, 0, false);
    assert!(!r.ok);
    assert_eq!(sim.roads[at(0, 0, 16)], 0);
}

#[test]
fn le_viaduc_passe_au_dessus_de_la_terre_et_s_appuie_aux_bouts() {
    let mut sim = flat_sim(16);
    let path: Vec<(i64, i64)> = (2..=8).map(|x| (x, 3)).collect();
    let r = sim.build_road_path(&path, road::STREET, 7, true);
    assert!(r.ok);
    assert_eq!(sim.bridges[at(2, 3, 16)], 0);
    assert_eq!(sim.bridges[at(5, 3, 16)], 7 | 128);
    assert_eq!(sim.bridges[at(8, 3, 16)], 0);
    // 2 culées au prix d'une rue, 5 cases de pont.
    assert_eq!(r.cost, 2.0 * ROAD_COST + 5.0 * ROAD_COST * 5.0 * 3.0);
    let r = sim.bulldoze((5, 3), (5, 3));
    assert!(r.ok);
    assert_eq!(sim.bridges[at(5, 3, 16)], 0);
}

#[test]
fn refuse_un_pont_tordu() {
    let mut sim = flat_sim(16);
    let path: [(i64, i64); 4] = [(2, 3), (3, 3), (3, 4), (4, 4)];
    assert!(!sim.build_road_path(&path, road::STREET, 0, true).ok);
}
