//! Mesure en natif (cargo test --release bench -- --ignored --nocapture).
use super::*;
use crate::clock::now_ms;
use crate::traffic::Traffic;

pub fn big_city() -> Simulation {
    let size = 128;
    let mut sim = flat_sim(size);
    for y in 0..size {
        sim.terrain[at(0, y, size)] = terrain::WATER;
    }
    sim.funds = 1e9;
    for k in 0..33 {
        sim.place_structure(st::WATER_PUMP, (1, 2 + k * 3));
    }
    for k in 0..6 {
        sim.place_structure(st::NUCLEAR_PLANT, (1, 101 + k * 4));
    }
    for y in 1..size as i64 {
        sim.lay_net(net::POWER_LINE, (4, y), (4, y));
        sim.lay_net(net::WATER_PIPE, (3, y), (4, y));
        sim.lay_net(net::WATER_PIPE, (4, y), (4, y));
        sim.lay_net(net::POWER_LINE | net::WATER_PIPE, (4, y), (5, y));
    }
    let s = size as i64;
    for v in (5..s).step_by(5) {
        sim.build_road((v, 1), (v, s - 1), road::STREET);
        sim.build_road((5, v), (s - 1, v), road::STREET);
    }
    for by in (5..s - 5).step_by(5) {
        for bx in (5..s - 5).step_by(5) {
            let z = if bx < 64 {
                zone::RESIDENTIAL
            } else if by < 64 {
                zone::COMMERCIAL
            } else {
                zone::INDUSTRIAL
            };
            sim.zone((bx + 1, by + 1), (bx + 4, by + 4), z);
        }
    }
    sim
}

#[test]
#[ignore]
fn bench_grande_ville() {
    let mut sim = big_city();
    for _ in 0..600 {
        sim.step();
    }
    sim.profile = [0.0; 5];
    let t = now_ms();
    for _ in 0..360 {
        sim.step();
    }
    println!(
        "pop {} : {:.2} ms/jour {:?}",
        sim.population.people,
        (now_ms() - t) / 360.0,
        sim.profile.map(|p| (p / 360.0 * 100.0).round() / 100.0)
    );
    let commutes = sim.population.commutes();
    let mut tr = Traffic::new(128);
    let t = now_ms();
    tr.compute_now(&sim.traffic_world(), &commutes);
    println!(
        "calcul complet du trafic : {:.1} ms ({} trajets)",
        now_ms() - t,
        commutes.len()
    );
}
