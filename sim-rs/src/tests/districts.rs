use super::*;
use crate::growth::{city_stats, growth_step, Demand, GrowthInput, GrowthRules};
use crate::js::Rng;

const N: usize = 40;

fn city() -> Simulation {
    let mut sim = Simulation::new(3.0, N, None, "t".into());
    sim.terrain.fill(terrain::GRASS);
    sim.trees.fill(0);
    sim.funds = 1_000_000.0;
    sim
}

/// Zone déjà bâtie au niveau donné, sans attendre la croissance.
fn built(sim: &mut Simulation, x0: usize, y0: usize, x1: usize, y1: usize, z: u8, level: u8) {
    sim.zone((x0 as i64, y0 as i64), (x1 as i64, y1 as i64), z);
    for y in y0..=y1 {
        for x in x0..=x1 {
            sim.buildings[at(x, y, N)] = level;
        }
    }
}

fn income(sim: &Simulation, id: &str) -> (f64, String) {
    let r = sim.budget.report(sim);
    let l = r.income.iter().find(|l| l.id == id).unwrap();
    (l.amount, l.label.clone())
}

#[test]
fn cree_des_quartiers_avec_nom_couleur_et_numero_libre() {
    let mut sim = city();
    assert_eq!(sim.create_district(None), Some(1.0));
    assert_eq!(sim.create_district(Some("  Les   Minimes  ")), Some(2.0));
    let info = sim.district_rules.info(&sim);
    assert_eq!(info.districts[0].name, "Centre-ville");
    assert_eq!(info.districts[1].name, "Les Minimes");
    assert_ne!(info.districts[0].color, info.districts[1].color);
    sim.delete_district(1.0);
    assert_eq!(sim.create_district(None), Some(1.0));
    for _ in 0..MAX_DISTRICTS {
        sim.create_district(None);
    }
    assert_eq!(sim.district_rules.list.len(), MAX_DISTRICTS as usize);
    assert_eq!(sim.create_district(None), None);
}

#[test]
fn se_peint_gratuitement_s_annule_et_s_efface() {
    let mut sim = city();
    sim.terrain[at(5, 5, N)] = terrain::WATER;
    let id = sim.create_district(None).unwrap();
    let funds = sim.funds;
    let r = sim.paint_district((2, 2), (6, 6), id as u8);
    assert!(r.ok);
    assert_eq!(sim.funds, funds);
    assert_eq!(sim.districts[at(2, 2, N)], id as u8);
    assert_eq!(sim.districts[at(5, 5, N)], 0);
    assert_eq!(r.district_changes.len(), 2 * 24);
    assert_eq!(sim.district_rules.info(&sim).stats[0].tiles, 24.0);
    sim.undo();
    assert_eq!(sim.districts[at(2, 2, N)], 0);
    sim.paint_district((2, 2), (3, 3), id as u8);
    assert_eq!(sim.delete_district(id).len(), 8);
    assert!(sim.districts.iter().all(|&v| v == 0));
    // Annuler la peinture d'un quartier supprimé ne le ressuscite pas.
    sim.undo();
    assert!(sim.districts.iter().all(|&v| v == 0));
    assert!(!sim.paint_district((0, 0), (1, 1), 9).ok);
}

#[test]
fn applique_le_taux_du_quartier_aux_impots_et_a_la_demande() {
    let mut sim = city();
    built(&mut sim, 0, 0, 9, 9, zone::COMMERCIAL, 2);
    sim.stats = city_stats(&sim.zones, &sim.buildings);
    sim.set_tax_rate(zone::COMMERCIAL, 10.0);
    let id_line = format!("impots-{}", zone::COMMERCIAL);
    let before = income(&sim, &id_line).0;
    let id = sim.create_district(None).unwrap();
    sim.paint_district((0, 0), (9, 4), id as u8);
    // Sans hôtel de ville au niveau 5, pas d'impôts par quartier.
    assert!(!sim.set_district_tax(id, zone::COMMERCIAL, Some(20.0)));
    with_city_hall(&mut sim, 5, (30, 30));
    assert!(sim.set_district_tax(id, zone::COMMERCIAL, Some(20.0)));
    let (after, label) = income(&sim, &id_line);
    assert_eq!(after, (before * 1.5).round());
    assert!(label.contains("15 %"), "{label}");
    let rules = &sim.district_rules;
    assert_eq!(rules.tax_rate(&sim, at(0, 0, N), zone::COMMERCIAL), 20.0);
    assert_eq!(rules.tax_rate(&sim, at(0, 9, N), zone::COMMERCIAL), 10.0);
    assert!(rules.demand_bias(&sim, at(0, 0, N), zone::COMMERCIAL) < 0.0);
    sim.set_district_tax(id, zone::COMMERCIAL, Some(3.0));
    assert!(
        sim.district_rules
            .demand_bias(&sim, at(0, 0, N), zone::COMMERCIAL)
            > 0.0
    );
    sim.set_district_tax(id, zone::COMMERCIAL, None);
    assert_eq!(
        sim.district_rules.average_rate(&sim, zone::COMMERCIAL),
        None
    );
}

#[test]
fn les_ordonnances_changent_valeur_delinquance_et_coutent() {
    let mut sim = city();
    built(&mut sim, 0, 0, 9, 9, zone::RESIDENTIAL, 2);
    let id = sim.create_district(None).unwrap();
    sim.paint_district((0, 0), (4, 9), id as u8);
    let inside = at(1, 1, N);
    let outside = at(8, 1, N);
    let v0 = sim.land_value[inside];
    sim.set_district_policy(id, "ville-fleurie", true);
    assert_eq!(sim.land_value[inside], v0 + 8);
    assert_eq!(sim.land_value[outside], v0);
    let r = sim.budget.report(&sim);
    assert_eq!(
        r.expenses
            .iter()
            .find(|l| l.id == "ordonnances")
            .map(|l| l.amount),
        Some(50.0)
    );

    let crime_before = recompute_crime(&mut sim, inside);
    sim.set_district_policy(id, "police-municipale", true);
    let crime_after = recompute_crime(&mut sim, inside);
    assert!(crime_before > 0);
    assert!(crime_after < crime_before);
    assert_eq!(
        sim.district_rules.list[0].policies,
        vec!["police-municipale", "ville-fleurie"]
    );

    sim.set_district_policy(id, "ville-fleurie", false);
    let v1 = sim.land_value[inside];
    sim.set_district_policy(id, "ville-fleurie", true);
    assert_eq!(sim.land_value[inside], v1 + 8);
}

fn recompute_crime(sim: &mut Simulation, i: usize) -> u8 {
    let mut life = std::mem::take(&mut sim.life);
    life.compute_now(sim);
    sim.life = life;
    sim.life.crime[i]
}

struct Capped;
impl GrowthRules for Capped {
    fn blocked(&self, _: usize) -> bool {
        false
    }
    fn demand_bias(&self, _: usize, _: u8) -> f64 {
        0.0
    }
    fn max_level(&self, _: usize) -> u8 {
        2
    }
    fn dense_value(&self, _: usize) -> f64 {
        DENSE_LAND_VALUE
    }
}

#[test]
fn un_secteur_sauvegarde_n_accepte_pas_de_tours() {
    let mut sim = city();
    let id = sim.create_district(None).unwrap();
    sim.set_district_policy(id, "secteur-sauvegarde", true);
    sim.paint_district((0, 0), (N as i64 - 1, N as i64 - 1), id as u8);
    assert_eq!(sim.district_rules.at(&sim.districts, 0).max_level, 2);
    let w = GrowthInput {
        size: 2,
        zones: &[zone::RESIDENTIAL; 4],
        roads: &[1; 4],
        services: &[3; 4],
        land_value: &[90; 4],
    };
    let mut buildings = [3u8, 2, 2, 2];
    let mut trees = [0u8; 4];
    let mut rng = Rng::new(7.0);
    for _ in 0..400 {
        growth_step(
            &w,
            &mut buildings,
            &mut trees,
            &Capped,
            &Demand {
                r: 1.0,
                c: 0.0,
                i: 0.0,
            },
            &mut rng,
            4,
        );
    }
    assert_eq!(*buildings.iter().max().unwrap(), 2);
}

#[test]
fn se_retrouvent_apres_enregistrement_et_chargement() {
    let mut sim = city();
    let id = sim.create_district(Some("La Butte")).unwrap();
    sim.paint_district((3, 3), (8, 5), id as u8);
    with_city_hall(&mut sim, 5, (30, 30));
    assert!(sim.set_district_tax(id, zone::RESIDENTIAL, Some(4.0)));
    sim.set_district_policy(id, "tri-selectif", true);
    let copy = super::reload(&sim);
    assert_eq!(copy.districts, sim.districts);
    assert_eq!(copy.city_hall.active, 5);
    assert_eq!(
        serde_json::to_value(&copy.district_rules.list).unwrap(),
        serde_json::to_value(&sim.district_rules.list).unwrap()
    );
    // Une sauvegarde d'avant les quartiers se charge sans quartier.
    let mut meta = sim.save_meta();
    meta.districts = None;
    let layers: Vec<(String, Vec<u8>)> = crate::sim::SAVED_LAYERS
        .iter()
        .map(|&n| (n.to_string(), sim.layer(n).unwrap().clone()))
        .collect();
    let legacy = Simulation::from_save(&meta, &layers);
    assert!(legacy.district_rules.list.is_empty());
    assert!(legacy.districts.iter().all(|&v| v == 0));
}
