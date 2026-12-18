//! Vent orienté, panaches de fumée, pollution de l'eau et modules des pompes et centrales.

use super::*;
use crate::sim::wind_power_factor;
use crate::weather::{natural_day, wind_vector};

const N: usize = 64;

fn city() -> Simulation {
    let mut sim = flat_sim(N);
    sim.funds = 10_000_000.0;
    sim
}

fn built(sim: &mut Simulation, x0: usize, y0: usize, x1: usize, y1: usize, z: u8, level: u8) {
    sim.zone((x0 as i64, y0 as i64), (x1 as i64, y1 as i64), z);
    for y in y0..=y1 {
        for x in x0..=x1 {
            sim.buildings[at(x, y, N)] = level;
        }
    }
}

/// Rivière nord-sud sur x = 40 à 42.
fn river(sim: &mut Simulation) {
    for y in 0..N {
        for x in 40..43 {
            sim.terrain[at(x, y, N)] = terrain::WATER;
        }
    }
}

/// Recalcule l'air et l'eau (comme chaque semaine).
fn week(sim: &mut Simulation) {
    let mut life = std::mem::take(&mut sim.life);
    life.compute_now(sim);
    sim.life = life;
}

/// Usines au bord de la rivière, en amont.
fn factories_by_the_river() -> Simulation {
    let mut sim = city();
    river(&mut sim);
    built(&mut sim, 30, 10, 37, 16, zone::INDUSTRIAL, 3);
    week(&mut sim);
    sim
}

#[test]
fn le_vent_vient_surtout_de_l_ouest() {
    let mut count = [0; 8];
    for d in 0..3650 {
        let dir = natural_day(1234, d).dir;
        assert!(dir < 8);
        count[dir as usize] += 1;
    }
    assert!(count[5] + count[6] + count[7] > count[1] + count[2] + count[3]);
}

#[test]
fn le_vent_pousse_l_air_a_l_oppose_d_ou_il_vient() {
    assert!(wind_vector(6).0 > 0.9); // vent d'ouest : vers l'est
    assert!(wind_vector(0).1 > 0.9); // vent du nord : vers le sud (+y)
}

#[test]
fn les_eoliennes_suivent_le_vent() {
    assert_eq!(wind_power_factor(0.0), 0.4);
    assert_eq!(wind_power_factor(1.0), 1.5);
    let usual = wind_power_factor(0.22);
    assert!((0.9..=1.1).contains(&usual));
}

#[test]
fn la_fumee_part_sous_le_vent() {
    let mut sim = city();
    built(&mut sim, 30, 30, 33, 33, zone::INDUSTRIAL, 3);
    // Cherche une semaine venteuse.
    let mut day = 7;
    loop {
        sim.tick_count = day;
        week(&mut sim);
        if sim.life.stats.wind_force >= 2.0 {
            break;
        }
        day += 7;
        assert!(day < 3650, "pas de semaine venteuse");
    }
    let to = sim.life.stats.wind_to as u8;
    let (vx, vy) = wind_vector((to + 4) & 7);
    let p = |k: f64| {
        let x = (31.5 + vx * k).round() as usize;
        let y = (31.5 + vy * k).round() as usize;
        sim.life.pollution[at(x, y, N)]
    };
    assert!(
        p(6.0) > p(-6.0),
        "sous le vent {} au vent {}",
        p(6.0),
        p(-6.0)
    );
}

#[test]
fn l_eau_polluee_descend_la_riviere() {
    let sim = factories_by_the_river();
    let w = |y| sim.life.water[at(41, y, N)];
    assert_eq!(w(2), 0);
    assert!(w(20) > 0);
    assert!(w(60) < w(20));
    assert!(sim.life.stats.water_pollution > 0.0);
}

#[test]
fn les_berges_sentent_l_eau_sale() {
    let sim = factories_by_the_river();
    assert!(sim.life.shore[at(38, 20, N)] > 0);
    assert_eq!(sim.life.shore[at(20, 20, N)], 0);
}

#[test]
fn l_usine_de_potabilisation_nettoie_l_eau_du_robinet() {
    let mut sim = factories_by_the_river();
    assert!(sim.place_structure(st::WATER_PUMP, (38, 30)).ok);
    week(&mut sim);
    let before = sim.life.stats.tap_water;
    assert!(before > 0.0);
    assert!(sim.add_module((38, 30), 0).ok);
    week(&mut sim);
    assert!(sim.life.stats.tap_water < before);
}

#[test]
fn la_station_d_epuration_traite_les_eaux_usees() {
    let mut sim = city();
    river(&mut sim);
    built(&mut sim, 30, 10, 37, 40, zone::RESIDENTIAL, 2);
    assert!(sim.place_structure(st::WATER_PUMP, (38, 45)).ok);
    week(&mut sim);
    let before = sim.life.stats.water_pollution;
    assert!(sim.life.stats.sewage_treated < 100.0);
    assert!(sim.add_module((38, 45), 1).ok);
    week(&mut sim);
    assert_eq!(sim.life.stats.sewage_treated, 100.0);
    assert!(sim.life.stats.water_pollution < before);
}

#[test]
fn les_electrofiltres_reduisent_la_fumee() {
    let mut sim = city();
    assert!(sim.place_structure(st::COAL_PLANT, (30, 30)).ok);
    week(&mut sim);
    let before = sim.life.pollution[at(31, 31, N)];
    assert!(before > 0);
    assert!(sim.add_module((30, 30), 0).ok);
    week(&mut sim);
    assert!(sim.life.pollution[at(31, 31, N)] < before);
    // Un seul module sur la centrale.
    assert!(!sim.add_module((30, 30), 1).ok);
}
