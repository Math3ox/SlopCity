use super::*;
use crate::growth::CityStats;
use crate::sim::START_FUNDS;

fn expense(sim: &Simulation, id: &str) -> Option<f64> {
    sim.budget
        .report(sim)
        .expenses
        .iter()
        .find(|l| l.id == id)
        .map(|l| l.amount)
}

#[test]
fn ne_bouge_pas_la_caisse_avant_la_fin_du_mois() {
    let mut sim = flat_sim(16);
    sim.zone((0, 0), (9, 0), zone::RESIDENTIAL);
    let funds = sim.funds;
    for _ in 0..30 {
        sim.step();
    }
    assert_eq!(sim.funds, funds);
    assert_eq!(sim.snapshot().last_month_net, None);
}

#[test]
fn ne_taxe_pas_des_zones_vides() {
    let mut sim = flat_sim(16);
    sim.zone((0, 0), (9, 0), zone::RESIDENTIAL);
    assert_eq!(sim.budget.report(&sim).net, 0.0);
}

#[test]
fn taxe_selon_le_taux_de_chaque_zone() {
    let mut sim = flat_sim(16);
    sim.stats = CityStats {
        population: 1000.0,
        commercial_jobs: 100.0,
        industrial_jobs: 200.0,
    };
    sim.set_tax_rate(zone::INDUSTRIAL, 5.0);
    let income: Vec<f64> = sim
        .budget
        .report(&sim)
        .income
        .iter()
        .map(|l| l.amount)
        .collect();
    assert_eq!(
        income,
        vec![
            (1000.0 * tax_base_per_person(zone::RESIDENTIAL) * 9.0 / 100.0).round(),
            (100.0 * tax_base_per_person(zone::COMMERCIAL) * 9.0 / 100.0).round(),
            (200.0 * tax_base_per_person(zone::INDUSTRIAL) * 5.0 / 100.0).round(),
        ]
    );
}

#[test]
fn encaisse_les_impots_de_la_population_en_fin_de_mois() {
    let mut sim = flat_sim(16);
    sim.zone((0, 0), (3, 0), zone::RESIDENTIAL);
    for x in 0..4 {
        sim.buildings[at(x, 0, 16)] = 1;
        sim.population.add(at(x, 0, 16), 4, 0);
    }
    let funds = sim.funds;
    sim.step();
    assert!(sim.budget.report(&sim).net > 0.0);
    for _ in 1..31 {
        sim.step();
    }
    assert!(sim.snapshot().last_month_net.is_some());
    assert_ne!(sim.funds, funds);
}

#[test]
fn borne_le_taux_entre_0_et_20() {
    let mut sim = flat_sim(16);
    sim.set_tax_rate(zone::COMMERCIAL, 50.0);
    assert_eq!(sim.budget.tax_rates[1], MAX_TAX_RATE);
    sim.set_tax_rate(zone::COMMERCIAL, -3.0);
    assert_eq!(sim.budget.tax_rates[1], 0.0);
}

#[test]
fn paie_l_entretien_des_routes() {
    let mut sim = flat_sim(16);
    sim.build_road((0, 0), (9, 0), road::STREET);
    let funds = sim.funds;
    run_first_month(&mut sim);
    assert_eq!(sim.funds - funds, -(10.0 * ROAD_UPKEEP).round());
}

#[test]
fn avenues_et_autoroutes_coutent_plus_cher_a_entretenir() {
    let mut sim = flat_sim(16);
    sim.build_road((0, 0), (3, 0), road::AVENUE);
    sim.build_road((0, 2), (3, 2), road::HIGHWAY);
    let funds = sim.funds;
    run_first_month(&mut sim);
    let upkeep = 4.0 * road_spec(road::AVENUE).unwrap().upkeep
        + 4.0 * road_spec(road::HIGHWAY).unwrap().upkeep;
    assert_eq!(sim.funds - funds, -upkeep.round());
}

#[test]
fn paie_l_entretien_des_centrales_pompes_lignes_et_tuyaux() {
    let mut sim = flat_sim(16);
    sim.place_structure(st::COAL_PLANT, (0, 0));
    sim.terrain[at(0, 6, 16)] = terrain::WATER;
    assert!(sim.place_structure(st::WATER_PUMP, (1, 6)).ok);
    sim.lay_net(net::POWER_LINE, (4, 1), (8, 1));
    assert_eq!(
        expense(&sim, "centrales"),
        Some(structure_spec(st::COAL_PLANT).unwrap().upkeep)
    );
    assert_eq!(
        expense(&sim, "pompes"),
        Some(structure_spec(st::WATER_PUMP).unwrap().upkeep)
    );
    assert_eq!(
        expense(&sim, "entretien-reseaux"),
        Some((5.0 * NET_UPKEEP).round())
    );
}

#[test]
fn caisse_de_depart() {
    let sim = flat_sim(16);
    assert_eq!(sim.snapshot().funds, START_FUNDS);
}
