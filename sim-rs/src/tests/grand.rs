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
fn refuse_un_projet_sans_assez_d_habitants_dans_la_region() {
    let mut sim = region_sim(100.0, serde_json::json!([]));
    let r = sim.place_grand(AIRPORT, (2, 2));
    assert!(!r.ok);
    assert!(r.reason.unwrap().contains("habitants"));
}

#[test]
fn pose_le_site_et_le_retrouve_sur_la_carte() {
    let mut sim = region_sim(50_000.0, serde_json::json!([]));
    let r = sim.place_grand(AIRPORT, (3, 4));
    assert!(r.ok, "{:?}", r.reason);
    assert_eq!(r.cost, 6000.0);
    assert_eq!(grand_origin(&sim.structures, 32, AIRPORT), Some((3, 4)));
    let s = &statuses(&sim)[AIRPORT as usize];
    assert_eq!(s.state, "chantier");
    assert!(s.here);
    assert_eq!(s.at, Some([3, 4, 10, 5]));
    // Un second aéroport est refusé.
    assert!(!sim.place_grand(AIRPORT, (3, 20)).ok);
    // Annuler retire le site.
    sim.undo();
    assert_eq!(grand_origin(&sim.structures, 32, AIRPORT), None);
}

#[test]
fn refuse_un_projet_deja_lance_ailleurs() {
    let mut sim = region_sim(
        50_000.0,
        serde_json::json!([{ "type": "aeroport", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 1000 }]),
    );
    let r = sim.place_grand(AIRPORT, (3, 4));
    assert!(r.reason.unwrap().contains("Valcourt"));
    let s = &statuses(&sim)[AIRPORT as usize];
    assert_eq!(s.state, "chantier");
    assert!(!s.here);
    assert_eq!(s.funded, 1000.0);
}

#[test]
fn le_port_doit_border_l_eau() {
    let mut sim = region_sim(50_000.0, serde_json::json!([]));
    assert!(!sim.place_grand(PORT, (2, 2)).ok);
    for y in 0..32 {
        sim.terrain[at(10, y, 32)] = terrain::WATER;
    }
    let r = sim.place_grand(PORT, (4, 2));
    assert!(r.ok, "{:?}", r.reason);
}

#[test]
fn les_contributions_financent_le_chantier_puis_les_effets_s_appliquent() {
    let mut sim = region_sim(
        50_000.0,
        serde_json::json!([{ "type": "universite", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 49_000 }]),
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
    assert_eq!(monthly_costs(&sim).0, [0.0; GRAND_COUNT]);
    // Les contributions survivent à la sauvegarde.
    let mut again = reload(&sim);
    again.set_region(Some(ctx(50_000.0, serde_json::json!([{ "type": "universite", "slot": 6, "hostName": "Valcourt", "distance": 1, "fundedOthers": 49_000 }]))));
    assert_eq!(again.grand.paid[UNIVERSITY as usize], 1000.0);
    assert_eq!(again.grand.pledge[UNIVERSITY as usize], 4000.0);
}

#[test]
fn l_hote_paie_l_entretien_et_touche_les_recettes_si_une_route_dessert_le_site() {
    let mut sim = region_sim(
        50_000.0,
        serde_json::json!([{ "type": "aeroport", "slot": 5, "hostName": "Beaumont", "distance": 0, "fundedOthers": 80_000 }]),
    );
    assert!(sim.place_grand(AIRPORT, (3, 4)).ok);
    let s = &statuses(&sim)[AIRPORT as usize];
    assert_eq!(s.state, "termine");
    assert!(!s.operating);
    assert_eq!(active_effects(&sim).monthly, 0.0);
    sim.build_road((2, 4), (2, 12), road::STREET);
    assert!(statuses(&sim)[AIRPORT as usize].operating);
    assert!(active_effects(&sim).monthly > 0.0);
    assert_eq!(monthly_costs(&sim).1, 600.0);
    // Déjà financé : il ne se démolit plus.
    assert!(!sim.bulldoze((5, 5), (5, 5)).ok);
}

#[test]
fn un_site_non_finance_se_demolit_en_entier() {
    let mut sim = region_sim(50_000.0, serde_json::json!([]));
    assert!(sim.place_grand(UNIVERSITY, (3, 4)).ok);
    let r = sim.bulldoze((5, 5), (5, 5));
    assert!(r.ok);
    assert_eq!(r.cost, 400.0);
    assert!(sim.structures.iter().all(|&v| v == 0));
}

#[test]
fn le_rapport_de_region_donne_les_projets_accueillis_et_finances() {
    let mut sim = region_sim(50_000.0, serde_json::json!([]));
    assert!(sim.place_grand(AIRPORT, (3, 4)).ok);
    sim.set_grand_pledge(AIRPORT, 500.0);
    run_first_month(&mut sim);
    let r = sim.region.report(&sim, sim.tick_count);
    assert_eq!(r.projects.len(), 1);
    assert_eq!(r.projects[0].key, "aeroport");
    assert!(r.projects[0].here);
    assert_eq!(r.projects[0].paid, 500.0);
}
