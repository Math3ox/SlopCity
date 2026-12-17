use super::*;
use crate::progress::*;
use crate::tourism::*;

fn rich(size: usize) -> Simulation {
    let mut sim = flat_sim(size);
    sim.funds = 1_000_000.0;
    sim
}

/// Ville au palier voulu, avec une cathédrale desservie par une rue (x = 3).
fn with_cathedral(tier: usize) -> Simulation {
    let mut sim = rich(32);
    sim.progress.tier = tier;
    assert!(sim.place_landmark(CATHEDRAL, (4, 4)).ok);
    sim.build_road((3, 2), (3, 30), road::STREET);
    sim
}

fn place_office(sim: &mut Simulation) {
    let r = sim.place_landmark(OFFICE, (4, 10));
    assert!(r.ok, "{:?}", r.reason);
    crate::tourism::day(sim);
}

#[test]
fn l_office_se_debloque_au_village_et_commence_au_niveau_1() {
    let mut sim = rich(32);
    assert!(!sim.place_landmark(OFFICE, (4, 10)).ok);
    sim.progress.tier = 1;
    place_office(&mut sim);
    assert_eq!(sim.tourism.level, 1);
    assert_eq!(sim.snapshot().tourism_level, 1);
    // Pas de route : l'office n'est pas en service.
    assert_eq!(active_level(&sim), 0);
    sim.build_road((3, 2), (3, 30), road::STREET);
    assert_eq!(active_level(&sim), 1);
}

#[test]
fn sans_office_les_visiteurs_rapportent_comme_avant() {
    let sim = with_cathedral(6);
    let v = visitors(&sim);
    assert_eq!(v.spending, landmark_effects(&sim).tourism);
    assert!(v.total > 0.0);
    assert_eq!(v.tax_income, 0.0);
    assert_eq!(v.upkeep, 0.0);
}

#[test]
fn chaque_niveau_coute_demande_des_habitants_et_debloque_ses_fonctions() {
    let mut sim = with_cathedral(6);
    let before = visitors(&sim).total;
    place_office(&mut sim);
    let after = visitors(&sim).total;
    assert!(after > before * 1.09, "{before} → {after}");

    // Niveau 2 : il faut 1 000 habitants.
    assert!(upgrade_problem(&sim).unwrap().contains("habitants"));
    assert!(!set_tax(&mut sim, 0.3).ok);
    sim.stats.population = 1000.0;
    let funds = sim.funds;
    let r = upgrade(&mut sim);
    assert!(r.ok, "{:?}", r.reason);
    assert_eq!(sim.tourism.level, 2);
    assert_eq!(sim.funds, funds - 5000.0);
    assert!(sim.progress.journal.iter().any(|e| e.kind == "tourisme"));
    // Hôtels : les visiteurs dépensent plus et font venir des commerces.
    let v = visitors(&sim);
    assert_eq!(v.spending, round_(v.total * (SPEND + HOTEL_SPEND)));
    assert!(v.demand_c > 0.0);

    // Taxe de séjour : moins de visiteurs mais une recette.
    assert!(set_tax(&mut sim, 0.3).ok);
    let taxed = visitors(&sim);
    assert!(taxed.total < v.total);
    assert!(taxed.tax_income > 0.0);
    let report = sim.budget.report(&sim);
    assert!(report.income.iter().any(|l| l.id == "taxe-sejour"));
    assert!(report.expenses.iter().any(|l| l.id == "office-tourisme"));

    // Campagnes au niveau 3 seulement.
    assert!(!set_campaign(&mut sim, 2).ok);
    sim.stats.population = 2500.0;
    assert!(upgrade(&mut sim).ok);
    let v3 = visitors(&sim);
    assert!(set_campaign(&mut sim, 2).ok);
    let v = visitors(&sim);
    assert!(v.total > v3.total);
    assert_eq!(v.upkeep, LEVELS[2].upkeep - 20.0 + 800.0);
}

fn round_(x: f64) -> f64 {
    crate::js::round(x)
}

#[test]
fn les_festivals_suivent_les_saisons_et_ne_reviennent_pas_tout_de_suite() {
    let mut sim = with_cathedral(6);
    place_office(&mut sim);
    sim.tourism.level = 4;
    // Le 1er janvier : hiver.
    assert!(festival_problem(&sim, 1).unwrap().contains("été"));
    let quiet = visitors(&sim).total;
    let r = start_festival(&mut sim, 2);
    assert!(r.ok, "{:?}", r.reason);
    assert!(visitors(&sim).total > quiet);
    assert!(visitors(&sim).demand_r > 0.0);
    assert!(festival_problem(&sim, 0).unwrap().contains("en cours"));
    sim.tick_count += 40;
    assert!(running_festival(&sim).is_none());
    assert!(festival_problem(&sim, 0).unwrap().contains("jours"));
    sim.tick_count += 60;
    assert!(festival_problem(&sim, 0).is_none());
}

#[test]
fn le_niveau_est_sauvegarde_et_perdu_si_on_rase_l_office() {
    let mut sim = with_cathedral(6);
    place_office(&mut sim);
    sim.tourism.level = 3;
    sim.tourism.campaign = 1;
    let back = reload(&sim);
    assert_eq!(back.tourism.level, 3);
    assert_eq!(back.tourism.campaign, 1);
    assert!(sim.bulldoze((5, 11), (5, 11)).ok);
    crate::tourism::day(&mut sim);
    assert_eq!(sim.tourism.level, 0);
    assert_eq!(sim.tourism.campaign, 0);
    assert!(rich(32).save_meta().tourism.is_none());
}

#[test]
fn au_niveau_5_la_region_envoie_des_excursionnistes() {
    let mut sim = with_cathedral(6);
    place_office(&mut sim);
    sim.tourism.level = 5;
    let alone = visitors(&sim).total;
    sim.region.ctx = Some(serde_json::from_value(serde_json::json!({
        "regionId": "r", "regionSeed": 1, "slot": 5, "cityName": "Ici", "regionPopulation": 50000.0
    })).unwrap_or_else(|e| panic!("{e}")));
    let v = visitors(&sim);
    assert!(v.total > alone, "{alone} → {}", v.total);
    assert!(v.sources.iter().any(|s| s.label.contains("région")));
}
