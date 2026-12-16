use super::*;
use crate::population::{household_name, TileReport, GRACE_DAYS};

const N: usize = 24;

/// Petite ville : centrale, eau, une route, des logements et (en option) des emplois.
fn town(jobs: bool) -> Simulation {
    let mut sim = Simulation::new(5.0, N, None, "t".into());
    sim.terrain.fill(terrain::GRASS);
    sim.trees.fill(0);
    sim.funds = 1_000_000.0;
    sim.place_structure(st::COAL_PLANT, (0, 0));
    sim.build_road((0, 4), (23, 4), road::STREET);
    sim.zone((3, 5), (10, 7), zone::RESIDENTIAL);
    if jobs {
        sim.zone((11, 5), (18, 7), zone::COMMERCIAL);
    }
    sim.lay_net(net::POWER_LINE, (3, 1), (3, 4));
    sim.terrain[at(23, 0, N)] = terrain::WATER;
    sim.place_structure(st::WATER_PUMP, (21, 0));
    sim.lay_net(net::WATER_PIPE, (20, 1), (10, 1));
    sim.lay_net(net::WATER_PIPE, (10, 1), (10, 5));
    sim
}

fn run(sim: &mut Simulation, days: i64) {
    for _ in 0..days {
        sim.step();
    }
}

fn first_home(sim: &Simulation) -> usize {
    sim.population
        .residents
        .iter()
        .position(|&r| r > 0)
        .unwrap()
}

#[test]
fn des_foyers_s_installent_sans_depasser_la_place() {
    let mut sim = town(true);
    run(&mut sim, 200);
    assert!(sim.population.count() > 5);
    assert_eq!(sim.stats.population, sim.population.people);
    for i in 0..N * N {
        assert!(
            sim.population.residents[i] as f64 <= crate::population::Population::housing(&sim, i)
        );
        assert!(sim.population.employees[i] as f64 <= crate::population::Population::jobs(&sim, i));
    }
}

#[test]
fn les_actifs_trouvent_un_emploi_et_les_trajets_sont_exposes() {
    let mut sim = town(true);
    run(&mut sim, 250);
    let commutes = sim.population.commutes();
    assert!(!commutes.is_empty());
    let employed: f64 = commutes.iter().map(|c| c.people).sum();
    let jobs: f64 = sim.population.employees.iter().map(|&v| v as f64).sum();
    assert_eq!(employed, jobs);
    for c in &commutes {
        assert_eq!(sim.zones[c.work as usize], zone::COMMERCIAL);
    }
}

#[test]
fn sans_emplois_les_gens_se_plaignent_puis_repartent() {
    let mut sim = town(false);
    run(&mut sim, 60);
    assert!(sim.population.people > 0.0);
    assert!(sim.population.unemployed > 0.0);
    let mut found = false;
    for i in 0..N * N {
        if sim.population.residents[i] == 0 {
            continue;
        }
        if let Some(TileReport::Home {
            households,
            grievances,
            ..
        }) = sim.inspect_tile((i % N) as i64, (i / N) as i64)
        {
            if households.iter().any(|h| h.workers > 0) {
                assert!(grievances.iter().any(|g| g.label == "Pas de travail"));
                found = true;
                break;
            }
        }
    }
    assert!(found);
    // Impôts au maximum : la ville devient repoussante, on regarde les départs.
    sim.set_tax_rate(zone::RESIDENTIAL, MAX_TAX_RATE);
    let mut left = 0.0;
    for _ in 0..GRACE_DAYS + 200 {
        sim.step();
        left = f64::max(left, sim.population.departures);
    }
    assert!(left > 0.0);
}

#[test]
fn raser_un_logement_met_ses_habitants_dehors() {
    let mut sim = town(true);
    run(&mut sim, 150);
    let home = first_home(&sim);
    let (x, y) = ((home % N) as i64, (home / N) as i64);
    sim.bulldoze((x, y), (x, y));
    sim.step();
    assert_eq!(sim.population.residents[home], 0);
}

#[test]
fn la_fiche_d_un_logement_liste_ses_foyers_et_leurs_avis() {
    let mut sim = town(true);
    run(&mut sim, 150);
    let home = first_home(&sim);
    match sim.inspect_tile((home % N) as i64, (home / N) as i64) {
        Some(TileReport::Home {
            households,
            total_households,
            residents,
            ..
        }) => {
            assert!(total_households as usize >= households.len());
            assert!(residents as i32 >= households.iter().map(|h| h.size).sum::<i32>());
            assert!(households[0].opinion.chars().count() > 5);
            let name = &households[0].name;
            assert!(
                ["M. ", "Mme ", "Couple ", "Famille "]
                    .iter()
                    .any(|p| name.starts_with(p)),
                "{name}"
            );
        }
        _ => panic!("logement attendu"),
    }
}

#[test]
fn nomme_les_foyers_selon_leur_taille() {
    let one = household_name(9, 1);
    assert!(one == "M. Moreau" || one == "Mme Moreau", "{one}");
    assert_eq!(household_name(9, 2), "Couple Moreau");
    assert_eq!(household_name(9, 4), "Famille Moreau");
}

#[test]
fn les_foyers_survivent_a_la_sauvegarde() {
    let mut sim = town(true);
    run(&mut sim, 150);
    let copy = super::reload(&sim);
    assert_eq!(copy.population.count(), sim.population.count());
    assert_eq!(copy.population.people, sim.population.people);
    assert_eq!(copy.population.commutes(), sim.population.commutes());
    assert_eq!(copy.snapshot().happiness, sim.snapshot().happiness);
}
