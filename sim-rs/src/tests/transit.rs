use super::*;
use crate::traffic::Commute;
use crate::transit::{mode, Transit, MODES};

const SIZE: usize = 40;

/// Ville de test : une longue rue est-ouest en y = 5, et de l'argent.
fn street_sim() -> Simulation {
    let mut sim = flat_sim(SIZE);
    sim.funds = 1_000_000.0;
    assert!(sim.build_road((0, 5), (39, 5), road::STREET).ok);
    sim
}

fn c(home: usize, work: usize, people: f64) -> Commute {
    Commute {
        home: home as i64,
        work: work as i64,
        people,
    }
}

#[test]
fn refuse_un_arret_hors_de_la_rue() {
    let mut sim = street_sim();
    let r = sim.create_line(mode::BUS, &[(2, 5), (10, 7)], None);
    assert!(!r.ok);
    assert!(r.reason.unwrap().contains("rue"));
    assert!(!sim.create_line(mode::BUS, &[(2, 5)], None).ok);
}

#[test]
fn refuse_des_arrets_que_la_route_ne_relie_pas() {
    let mut sim = street_sim();
    assert!(sim.build_road((5, 20), (15, 20), road::STREET).ok);
    let r = sim.create_line(mode::BUS, &[(2, 5), (10, 20)], None);
    assert!(!r.ok, "pas de route entre les deux arrêts");
    // Le métro passe en tunnel : il n'a pas besoin de route entre ses stations.
    assert!(sim.create_line(mode::METRO, &[(2, 5), (10, 20)], None).ok);
}

#[test]
fn trace_une_ligne_de_bus_et_la_paie() {
    let mut sim = street_sim();
    let before = sim.funds;
    let r = sim.create_line(mode::BUS, &[(2, 5), (20, 5), (35, 5)], None);
    assert!(r.ok, "{:?}", r.reason);
    assert_eq!(r.cost, 3.0 * MODES[0].stop_cost);
    assert_eq!(sim.funds, before - r.cost);
    let v = sim.transit.view();
    assert_eq!(v.lines.len(), 1);
    assert_eq!(v.lines[0].name, "Bus 1");
    assert!(!v.lines[0].broken);
    assert_eq!(v.lines[0].path.len(), 34);
    // Une seconde ligne qui reprend les mêmes arrêts ne les repaie pas.
    let r = sim.create_line(mode::BUS, &[(20, 5), (35, 5)], Some("Navette"));
    assert_eq!(r.cost, 0.0);
    assert_eq!(sim.transit.view().lines[1].name, "Navette");
}

#[test]
fn le_tram_paie_ses_rails() {
    let mut sim = street_sim();
    let r = sim.create_line(mode::TRAM, &[(2, 5), (12, 5)], None);
    assert!(r.ok);
    assert_eq!(r.cost, 2.0 * MODES[1].stop_cost + 11.0 * MODES[1].tile_cost);
}

#[test]
fn une_route_coupee_interrompt_la_ligne() {
    let mut sim = street_sim();
    assert!(sim.create_line(mode::BUS, &[(2, 5), (20, 5)], None).ok);
    assert!(sim.bulldoze((10, 5), (10, 5)).ok);
    assert!(sim.transit.view().lines[0].broken);
    assert!(sim.build_road((10, 5), (10, 5), road::STREET).ok);
    assert!(!sim.transit.view().lines[0].broken);
}

#[test]
fn des_actifs_laissent_la_voiture_quand_la_ligne_les_sert() {
    let sim = street_sim();
    let mut t = Transit::new();
    t.add_line(SIZE, mode::METRO, &[(2, 5), (35, 5)], None);
    t.refresh(&sim.roads, &sim.traffic.levels, SIZE);
    let near = at(3, 7, SIZE);
    let far = at(3, 30, SIZE);
    let work = at(34, 6, SIZE);
    let mut list = vec![c(near, work, 100.0), c(far, work, 100.0)];
    // Voitures très lentes (gros bouchons) : le métro est bien plus rapide.
    t.assign(SIZE, &mut list, 30.0);
    assert!(list[0].people < 50.0, "{}", list[0].people);
    assert_eq!(list[1].people, 100.0, "trop loin de la station");
    assert!(t.riders > 50.0);
    let v = t.view();
    assert_eq!(v.lines[0].riders, t.riders);
    assert!(v.fares > 0.0);
}

#[test]
fn la_voiture_rapide_garde_ses_conducteurs() {
    let sim = street_sim();
    let mut t = Transit::new();
    t.add_line(SIZE, mode::BUS, &[(2, 5), (35, 5)], None);
    t.refresh(&sim.roads, &sim.traffic.levels, SIZE);
    let mut slow = vec![c(at(3, 6, SIZE), at(34, 6, SIZE), 100.0)];
    t.assign(SIZE, &mut slow, 30.0);
    let mut fast = vec![c(at(3, 6, SIZE), at(34, 6, SIZE), 100.0)];
    t.assign(SIZE, &mut fast, 1.0);
    assert!(fast[0].people > slow[0].people);
}

#[test]
fn la_capacite_plafonne_les_voyageurs() {
    let sim = street_sim();
    let mut t = Transit::new();
    t.add_line(SIZE, mode::BUS, &[(2, 5), (35, 5)], None);
    t.refresh(&sim.roads, &sim.traffic.levels, SIZE);
    let mut list = vec![c(at(3, 6, SIZE), at(34, 6, SIZE), 100_000.0)];
    t.assign(SIZE, &mut list, 30.0);
    assert!((t.riders - MODES[0].capacity).abs() < 1.0, "{}", t.riders);
}

#[test]
fn correspondance_entre_deux_lignes() {
    let mut sim = street_sim();
    assert!(sim.build_road((20, 5), (20, 30), road::STREET).ok);
    let mut t = Transit::new();
    t.add_line(SIZE, mode::TRAM, &[(2, 5), (20, 5)], None);
    t.add_line(SIZE, mode::TRAM, &[(20, 6), (20, 30)], None);
    t.refresh(&sim.roads, &sim.traffic.levels, SIZE);
    let mut list = vec![c(at(2, 4, SIZE), at(21, 30, SIZE), 100.0)];
    t.assign(SIZE, &mut list, 30.0);
    let v = t.view();
    assert!(v.lines[0].riders > 0.0 && v.lines[1].riders > 0.0);
    assert_eq!(v.lines[0].riders, v.lines[1].riders);
}

#[test]
fn les_lignes_survivent_a_la_sauvegarde() {
    let mut sim = street_sim();
    assert!(
        sim.create_line(mode::TRAM, &[(2, 5), (20, 5)], Some("T1"))
            .ok
    );
    let meta = sim.save_meta();
    let json = serde_json::to_string(&meta).unwrap();
    let meta: crate::sim::SaveMeta = serde_json::from_str(&json).unwrap();
    let layers: Vec<(String, Vec<u8>)> = ["terrain", "roads"]
        .iter()
        .map(|n| (n.to_string(), sim.layer(n).unwrap().clone()))
        .collect();
    let back = Simulation::from_save(&meta, &layers);
    let v = back.transit.view();
    assert_eq!(v.lines.len(), 1);
    assert_eq!(v.lines[0].name, "T1");
    assert!(!v.lines[0].broken);
    // Une ville sans ligne n'écrit rien de plus dans sa sauvegarde.
    assert!(street_sim().save_meta().transit.is_none());
}

#[test]
fn les_stations_font_monter_la_valeur_du_terrain() {
    let mut sim = street_sim();
    let i = at(10, 6, SIZE);
    let before = sim.land_value[i];
    assert!(sim.create_line(mode::METRO, &[(10, 5), (30, 5)], None).ok);
    assert!(sim.land_value[i] > before);
    assert!(sim
        .budget
        .report(&sim)
        .expenses
        .iter()
        .any(|l| l.id == "transports"));
}
