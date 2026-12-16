use super::*;
use crate::consts::civic as svc;
use crate::life::{LifeStepResult, BURN_DAYS, RUIN_DAYS};
use crate::population::Facts;

const N: usize = 48;

/// Carte plate, centrale, rue est-ouest en y = 10 qui transporte le courant.
fn city() -> Simulation {
    let mut sim = Simulation::new(7.0, N, None, "t".into());
    sim.terrain.fill(terrain::GRASS);
    sim.trees.fill(0);
    sim.funds = 10_000_000.0;
    sim.place_structure(st::COAL_PLANT, (0, 0));
    sim.build_road((0, 10), (N as i64 - 1, 10), road::STREET);
    sim.lay_net(net::POWER_LINE, (1, 3), (1, 9));
    sim
}

/// Pose une zone bâtie (niveau donné) sur un rectangle, sans attendre la croissance.
fn built(sim: &mut Simulation, x0: usize, y0: usize, x1: usize, y1: usize, z: u8, level: u8) {
    sim.zone((x0 as i64, y0 as i64), (x1 as i64, y1 as i64), z);
    for y in y0..=y1 {
        for x in x0..=x1 {
            sim.buildings[at(x, y, N)] = level;
        }
    }
}

/// Un jour pour la vie de la ville seulement (sans croissance ni habitants).
fn life_step(sim: &mut Simulation, day: i64) -> LifeStepResult {
    let mut life = std::mem::take(&mut sim.life);
    let r = life.step(sim, day);
    sim.life = life;
    r
}

fn days(sim: &mut Simulation, from: i64, count: i64) {
    for d in from..from + count {
        life_step(sim, d);
    }
}

fn contains(changes: &[i32], i: usize) -> bool {
    changes.chunks(2).any(|c| c[0] == i as i32)
}

#[test]
fn sans_pompiers_un_feu_detruit_le_batiment_et_laisse_des_ruines() {
    let mut sim = city();
    built(&mut sim, 20, 11, 20, 11, zone::RESIDENTIAL, 2);
    let i = at(20, 11, N);
    sim.life.fire[i] = 1;
    let mut burned = false;
    let mut d = 1;
    while d <= BURN_DAYS as i64 + 2 && sim.life.fire[i] != 0 {
        if contains(&life_step(&mut sim, d).building_changes, i) {
            burned = true;
        }
        d += 1;
    }
    assert_eq!(sim.life.fire[i], 0);
    if burned {
        assert_eq!(sim.buildings[i], 0);
        assert_eq!(sim.life.ruins[i], RUIN_DAYS);
        assert!(sim.life.blocks(i));
    }
}

#[test]
fn les_pompiers_sauvent_la_plupart_des_batiments() {
    let lost = |with_station: bool| {
        let mut sim = city();
        built(&mut sim, 10, 11, 40, 13, zone::RESIDENTIAL, 1);
        if with_station {
            sim.place_structure(st::FIRE_STATION, (24, 8));
        }
        let mut n = 0;
        for k in 0..60 {
            let i = at(19 + (k % 12), 12, N);
            if sim.buildings[i] == 0 {
                sim.buildings[i] = 1;
            }
            sim.life.ruins[i] = 0;
            sim.life.fire[i] = 1;
            for d in 0..BURN_DAYS as i64 + 10 {
                let r = life_step(&mut sim, 1000 + k as i64 * 40 + d);
                n += r.building_changes.len() / 2;
                for (j, f) in sim.life.fire.iter_mut().enumerate() {
                    if j != i {
                        *f = 0;
                    }
                }
                if sim.life.fire[i] == 0 {
                    break;
                }
            }
        }
        n
    };
    let without = lost(false);
    let with_fire = lost(true);
    assert!(without > 40, "{without}");
    assert!(with_fire * 3 < without, "{with_fire} / {without}");
}

#[test]
fn les_ruines_empechent_de_reconstruire_puis_disparaissent() {
    let mut sim = city();
    built(&mut sim, 20, 11, 20, 11, zone::RESIDENTIAL, 0);
    let i = at(20, 11, N);
    sim.life.ruins[i] = 3;
    days(&mut sim, 1, 2);
    assert!(sim.life.blocks(i));
    let r = life_step(&mut sim, 3);
    assert_eq!(sim.life.ruins[i], 0);
    assert_eq!(r.ruin_changes, vec![i as i32, 0]);
}

#[test]
fn raser_la_zone_deblaie_les_ruines() {
    let mut sim = city();
    built(&mut sim, 20, 11, 20, 11, zone::RESIDENTIAL, 0);
    let i = at(20, 11, N);
    sim.life.ruins[i] = 50;
    sim.bulldoze((20, 11), (20, 11));
    life_step(&mut sim, 1);
    assert_eq!(sim.life.ruins[i], 0);
}

#[test]
fn sans_decharge_les_sacs_s_entassent() {
    let mut sim = city();
    built(&mut sim, 20, 11, 22, 13, zone::RESIDENTIAL, 2);
    days(&mut sim, 1, 60);
    assert!(sim.life.garbage[at(21, 12, N)] >= GARBAGE_VISIBLE);
}

fn load_stock(sim: &mut Simulation, origin: usize, v: u8) {
    let mut stock = vec![0u8; N * N];
    stock[origin] = v;
    sim.life.load_layer("stock", &stock);
    sim.life.rebuild_fill();
}

#[test]
fn la_decharge_ramasse_se_remplit_puis_s_arrete() {
    let mut sim = city();
    built(&mut sim, 20, 11, 22, 13, zone::RESIDENTIAL, 2);
    sim.place_structure(st::LANDFILL, (30, 7));
    let origin = at(30, 7, N);
    assert!(sim.coverage[svc::GARBAGE * N * N + at(21, 12, N)] > 0);
    days(&mut sim, 1, 30);
    assert!(sim.life.garbage[at(21, 12, N)] < GARBAGE_VISIBLE);
    load_stock(&mut sim, origin, LANDFILL_FULL - 1);
    let mut full = false;
    let mut d = 31;
    while d < 400 && !full {
        for x in 20..23 {
            sim.life.garbage[at(x, 11, N)] = 200;
        }
        full = life_step(&mut sim, d).coverage_changed;
        d += 1;
    }
    assert!(full);
    assert!(sim.life.events.iter().any(|e| e.kind == "full"));
    assert_eq!(sim.life.stock[origin], LANDFILL_FULL);
}

#[test]
fn l_incinerateur_evite_que_la_decharge_se_remplisse() {
    let mut sim = city();
    built(&mut sim, 20, 11, 22, 13, zone::RESIDENTIAL, 3);
    sim.place_structure(st::LANDFILL, (30, 7));
    let origin = at(30, 7, N);
    sim.add_module((30, 7), 0);
    load_stock(&mut sim, origin, LANDFILL_FULL);
    sim.bulldoze((0, 47), (0, 47));
    assert!(sim.coverage[svc::GARBAGE * N * N + at(21, 12, N)] > 0);
}

#[test]
fn la_police_fait_baisser_la_delinquance() {
    let measure = |police: bool| {
        let mut sim = city();
        built(&mut sim, 18, 11, 26, 14, zone::RESIDENTIAL, 3);
        if police {
            sim.place_structure(st::POLICE_STATION, (22, 8));
        }
        days(&mut sim, 1, 7);
        sim.life.crime[at(22, 12, N)]
    };
    let without = measure(false);
    assert!(without > 15);
    assert!((measure(true) as f64) < without as f64 / 3.0);
}

#[test]
fn les_delits_sont_signales_et_comptes() {
    let mut sim = city();
    built(&mut sim, 10, 11, 40, 20, zone::COMMERCIAL, 3);
    days(&mut sim, 1, 120);
    assert!(sim.life.stats.crimes > 0.0);
}

#[test]
fn l_industrie_pollue_autour_d_elle() {
    let mut sim = city();
    built(&mut sim, 30, 20, 34, 24, zone::INDUSTRIAL, 3);
    days(&mut sim, 1, 7);
    let p = |x, y| sim.life.pollution[at(x, y, N)];
    assert!(p(32, 22) > 50);
    assert!(p(38, 22) < p(32, 22));
    assert_eq!(p(10, 40), 0);
}

#[test]
fn les_arbres_absorbent_une_partie_de_la_pollution() {
    let mut sim = city();
    built(&mut sim, 30, 20, 34, 24, zone::INDUSTRIAL, 3);
    days(&mut sim, 1, 7);
    let before = sim.life.pollution[at(37, 22, N)];
    sim.trees[at(37, 22, N)] = 3;
    days(&mut sim, 8, 7);
    assert!(sim.life.pollution[at(37, 22, N)] < before);
}

#[test]
fn un_jardin_fait_monter_la_valeur_du_terrain_et_le_bonheur() {
    let mut sim = city();
    built(&mut sim, 20, 11, 24, 13, zone::RESIDENTIAL, 1);
    let home = at(22, 13, N);
    let value = sim.land_value[home];
    let facts = Facts {
        size: 2,
        workers: 1,
        job: -1,
        commute: -1.0,
    };
    let parks = 12;
    let mut pop = std::mem::take(&mut sim.population);
    let before = pop.score(&sim, parks, home, &facts).unwrap_or(0.0);
    sim.place_structure(st::GARDEN, (21, 15));
    assert!(sim.life.parks[home] > 50);
    assert!(sim.land_value[home] > value);
    assert!(pop.score(&sim, parks, home, &facts).unwrap_or(0.0) > before);
}

#[test]
fn la_sauvegarde_garde_feux_ruines_ordures_et_remplissage() {
    let mut sim = city();
    built(&mut sim, 20, 11, 22, 13, zone::RESIDENTIAL, 2);
    sim.place_structure(st::LANDFILL, (30, 7));
    sim.life.fire[at(20, 11, N)] = 3;
    sim.life.ruins[at(21, 11, N)] = 40;
    sim.life.garbage[at(22, 11, N)] = 99;
    sim.life.stock[at(30, 7, N)] = 120;
    let back = super::reload(&sim);
    assert_eq!(back.life.fire[at(20, 11, N)], 3);
    assert_eq!(back.life.ruins[at(21, 11, N)], 40);
    assert_eq!(back.life.garbage[at(22, 11, N)], 99);
    assert_eq!(back.life.stock[at(30, 7, N)], 120);
}

#[test]
fn la_simulation_tourne_un_an_avec_la_vie_de_la_ville() {
    let mut sim = city();
    built(&mut sim, 5, 11, 40, 20, zone::RESIDENTIAL, 2);
    built(&mut sim, 5, 22, 40, 26, zone::INDUSTRIAL, 2);
    for _ in 0..365 {
        sim.step();
    }
    assert!(sim.snapshot().life_stats.pollution > 0.0);
}
