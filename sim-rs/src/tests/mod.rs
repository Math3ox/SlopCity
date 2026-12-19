//! Tests du moteur (repris des anciens tests TypeScript de la simulation).

use crate::consts::*;
use crate::sim::Simulation;

mod bench;
mod budget;
mod cityhall;
mod civic;
mod districts;
mod freight;
mod grand;
mod growth;
mod industry;
mod life;
mod pollution;
mod population;
mod progress;
mod rail;
mod simulation;
mod tech;
mod tourism;
mod traffic;
mod transit;
mod utilities;
mod weather;

/// Index d'une case.
pub fn at(x: usize, y: usize, size: usize) -> usize {
    y * size + x
}

/// Petite carte toute en herbe, sans arbres, pour des tests prévisibles.
pub fn flat_sim(size: usize) -> Simulation {
    let mut sim = Simulation::new(1.0, size, None, "test".into());
    sim.terrain.fill(terrain::GRASS);
    sim.trees.fill(0);
    sim
}

/// Avance jusqu'au premier jour du mois suivant (janvier → février).
pub fn run_first_month(sim: &mut Simulation) {
    for _ in 0..31 {
        sim.step();
    }
}

/// Sauvegarde puis recharge la partie (comme l'export du jeu, sans le texte compressé).
pub fn reload(sim: &Simulation) -> Simulation {
    let meta: crate::sim::SaveMeta =
        serde_json::from_value(serde_json::to_value(sim.save_meta()).unwrap()).unwrap();
    let mut layers: Vec<(String, Vec<u8>)> = crate::sim::SAVED_LAYERS
        .iter()
        .map(|&n| (n.to_string(), sim.layer(n).unwrap().clone()))
        .collect();
    layers.push(("households".into(), sim.population.to_bytes()));
    for n in ["fire", "ruins", "garbage", "stock"] {
        layers.push((n.into(), sim.layer(n).unwrap().clone()));
    }
    Simulation::from_save(&meta, &layers)
}

/// Pose l'hôtel de ville (coin en `at`) et l'agrandit directement jusqu'au niveau donné.
pub fn with_city_hall(sim: &mut Simulation, level: u8, at: (i64, i64)) {
    sim.progress.tier = sim.progress.tier.max(1);
    let funds = sim.funds;
    sim.funds = 1e9;
    let r = sim.place_landmark(crate::progress::TOWN_HALL, at);
    assert!(r.ok, "{:?}", r.reason);
    sim.funds = funds;
    sim.city_hall.level = level;
    crate::cityhall::refresh(sim);
    sim.update_after_hall_change();
}
