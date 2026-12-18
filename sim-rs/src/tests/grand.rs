use super::*;
use crate::grand::*;
use crate::region::RegionContext;

/// Contexte de région : la ville jouée est en case 5, les autres comptent `others` habitants.
fn ctx(others: f64, projects: serde_json::Value) -> RegionContext {
    serde_json::from_value(serde_json::json!({
        "regionId": "r",
        "regionSeed": 1,
        "slot": 5,
        "cityName": "Beaumont",
        "regionPopulation": others,
        "projects": projects,
    }))
    .unwrap()
}

fn region_sim(others: f64, projects: serde_json::Value) -> Simulation {
    let mut sim = flat_sim(32);
    sim.set_region(Some(ctx(others, projects)));
    sim.funds = 1_000_000.0;
    sim
}

#[test]
fn sans_projet_lance_tout_est_libre() {
    let sim = region_sim(100.0, serde_json::json!([]));
    let s = &statuses(&sim)[AIRPORT as usize];
    assert_eq!(s.state, "libre");
    assert!(s.note.contains("habitants"));
    assert_eq!(s.slot, None);
    assert_eq!(monthly_costs(&sim), [0.0; GRAND_COUNT]);
}

#[test]
fn un_projet_sur_une_case_de_la_region_se_finance_de_loin() {
    let sim = region_sim(
        50_000.0,
        serde_json::json!([{ "type": "aeroport", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 1000 }]),
    );
    let s = &statuses(&sim)[AIRPORT as usize];
    assert_eq!(s.state, "chantier");
    assert_eq!(s.slot, Some(6.0));
    assert_eq!(s.host_name, "Valcourt");
    assert_eq!(s.funded, 1000.0);
    // Voisine directe : la meilleure demande et des redevances, une fois terminé.
    assert_eq!(s.effect.c, 0.12);
    assert_eq!(s.effect.monthly, 750.0);
    // Rien avant la fin du chantier.
    assert_eq!(active_effects(&sim).c, 0.0);
}

#[test]
fn l_effet_baisse_avec_la_distance_et_seules_les_voisines_touchent_des_redevances() {
    assert_eq!(grand_effect(AIRPORT, 2.0).3, 0.0);
    assert!(grand_effect(AIRPORT, 2.0).1 < grand_effect(AIRPORT, 1.0).1);
    assert_eq!(grand_effect(PORT, 4.0), (0.0, 0.0, 0.0, 0.0));
    assert_eq!(grand_effect(UNIVERSITY, 0.0), (0.0, 0.0, 0.0, 0.0));
}

#[test]
fn les_contributions_financent_le_chantier_puis_les_effets_s_appliquent() {
    let mut sim = region_sim(
        50_000.0,
        serde_json::json!([{ "type": "universite", "slot": 6, "hostName": "Valcourt", "distance": 2, "fundedOthers": 49_000 }]),
    );
    let before = sim.demand.r;
    assert!(sim.set_grand_pledge(UNIVERSITY, 4000.0));
    let budget = sim.budget.report(&sim);
    let line = budget
        .expenses
        .iter()
        .find(|l| l.id == "grands-projets-contributions")
        .unwrap();
    // On ne verse que ce qui manque.
    assert_eq!(line.amount, 1000.0);
    run_first_month(&mut sim);
    assert_eq!(sim.grand.paid[UNIVERSITY as usize], 1000.0);
    let s = &statuses(&sim)[UNIVERSITY as usize];
    assert_eq!(s.state, "termine");
    assert!(sim.demand.r >= before.min(1.0 - 0.06));
    assert_eq!(active_effects(&sim).r, 0.06);
    // Plus rien à verser une fois terminé.
    assert_eq!(monthly_costs(&sim), [0.0; GRAND_COUNT]);
    // Les contributions survivent à la sauvegarde.
    let mut again = reload(&sim);
    again.set_region(Some(ctx(50_000.0, serde_json::json!([{ "type": "universite", "slot": 6, "hostName": "Valcourt", "distance": 2, "fundedOthers": 49_000 }]))));
    assert_eq!(again.grand.paid[UNIVERSITY as usize], 1000.0);
    assert_eq!(again.grand.pledge[UNIVERSITY as usize], 4000.0);
}

#[test]
fn une_ancienne_partie_perd_le_site_pose_dans_la_ville_mais_garde_ses_versements() {
    let mut sim = region_sim(50_000.0, serde_json::json!([]));
    for x in 3..8 {
        sim.structures[at(x, 4, 32)] = (st::GRAND << 4) | UNIVERSITY;
    }
    sim.grand.paid[UNIVERSITY as usize] = 2500.0;
    let again = reload(&sim);
    assert!(again.structures.iter().all(|&v| v >> 4 != st::GRAND));
    assert_eq!(again.grand.paid[UNIVERSITY as usize], 2500.0);
}

#[test]
fn le_rapport_de_region_donne_les_versements() {
    let mut sim = region_sim(
        50_000.0,
        serde_json::json!([{ "type": "aeroport", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 0 }]),
    );
    sim.set_grand_pledge(AIRPORT, 500.0);
    run_first_month(&mut sim);
    let r = sim.region.report(&sim, sim.tick_count);
    assert_eq!(r.projects.len(), 1);
    assert_eq!(r.projects[0].key, "aeroport");
    assert_eq!(r.projects[0].paid, 500.0);
}

#[test]
fn une_centrale_regionale_terminee_alimente_les_villes_au_prorata_de_leurs_versements() {
    // Les autres villes ont versé 90 000 § sur 120 000 : la ville jouée finit le chantier.
    let projects = serde_json::json!([{ "type": "nucleaire", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 90_000 }]);
    let mut sim = region_sim(50_000.0, projects);
    assert!(sim.set_grand_pledge(NUCLEAR, 40_000.0));
    // Une rue jusqu'au bord de la carte amène le courant.
    sim.build_road((0, 10), (12, 10), road::STREET);
    sim.zone((1, 11), (8, 12), zone::RESIDENTIAL);
    assert_eq!(sim.power.capacity, 0.0);
    run_first_month(&mut sim);
    let s = &statuses(&sim)[NUCLEAR as usize];
    assert_eq!(s.state, "termine");
    // 30 000 sur 120 000 : un quart de la production.
    assert_eq!(s.power, plant_power(NUCLEAR) / 4.0);
    assert_eq!(sim.power.capacity, plant_power(NUCLEAR) / 4.0);
    assert!(sim.services[at(2, 11, 32)] & service::POWER != 0);
}

#[test]
fn sans_liaison_au_bord_le_courant_regional_n_arrive_pas() {
    let projects = serde_json::json!([{ "type": "solaire", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 60_000 }]);
    let mut sim = region_sim(50_000.0, projects);
    sim.set_grand_pledge(SOLAR, 10_000.0);
    run_first_month(&mut sim);
    let s = &statuses(&sim)[SOLAR as usize];
    assert_eq!(s.state, "termine");
    assert!(s.note.contains("bord"));
    assert_eq!(sim.power.capacity, 0.0);
}

#[test]
fn une_ancienne_sauvegarde_a_trois_projets_se_relit() {
    let old: GrandSave = serde_json::from_value(
        serde_json::json!({ "paid": [1.0, 2.0, 3.0], "pledge": [0, 0, 500] }),
    )
    .unwrap();
    let g = GrandProjects::load(Some(&old));
    assert_eq!(g.paid, [1.0, 2.0, 3.0, 0.0, 0.0]);
    assert_eq!(g.pledge[2], 500.0);
}

#[test]
fn une_autoroute_regionale_a_l_acces_du_site_renforce_les_effets() {
    // Le grand aéroport occupe la case à l'est ; son accès est au milieu de la frontière.
    let ctx: RegionContext = serde_json::from_value(serde_json::json!({
        "regionId": "r",
        "regionSeed": 1,
        "slot": 5,
        "cityName": "Beaumont",
        "regionPopulation": 50_000,
        "neighbors": { "e": { "slot": 6, "summary": null, "availableJobs": 0, "project": "aeroport", "crossings": [16] } },
        "projects": [{ "type": "aeroport", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 80_000 }],
    }))
    .unwrap();
    let mut sim = flat_sim(32);
    sim.funds = 1_000_000.0;
    sim.set_region(Some(ctx));
    let before = statuses(&sim)[AIRPORT as usize].clone();
    assert!(!before.linked);
    assert!(before.note.contains("est"));
    // Une autoroute ordinaire ne suffit pas ; l'autoroute régionale, au bon endroit, oui.
    sim.build_road((20, 16), (31, 16), road::HIGHWAY);
    assert!(!statuses(&sim)[AIRPORT as usize].linked);
    sim.build_road((20, 15), (31, 15), road::REGIONAL);
    let after = &statuses(&sim)[AIRPORT as usize];
    assert!(after.linked);
    assert!((after.effect.c - before.effect.c * LINK_BOOST).abs() < 1e-9);
    assert_eq!(after.effect.monthly, 1125.0);
}

#[test]
fn les_points_de_passage_des_autoroutes_sont_releves_sur_chaque_frontiere() {
    let mut sim = region_sim(0.0, serde_json::json!([]));
    sim.build_road((10, 0), (10, 8), road::REGIONAL);
    sim.build_road((0, 20), (8, 20), road::HIGHWAY);
    sim.build_road((20, 0), (20, 8), road::STREET);
    assert_eq!(sim.region.crossings.n, vec![10]);
    assert_eq!(sim.region.crossings.o, vec![20]);
    assert_eq!(sim.region.links.n.road, 3);
    // L'autoroute régionale se branche sur l'autoroute, pas sur la rue.
    assert!(roads_connect(road::REGIONAL, road::HIGHWAY));
    assert!(roads_connect(road::REGIONAL, road::RAMP));
    assert!(!roads_connect(road::REGIONAL, road::STREET));
    // Hiérarchie : l'avenue se branche directement sur l'autoroute, la rue non.
    assert!(roads_connect(road::AVENUE, road::HIGHWAY));
    assert!(roads_connect(road::REGIONAL, road::AVENUE));
    assert!(!roads_connect(road::STREET, road::HIGHWAY));
}
