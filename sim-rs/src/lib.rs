//! Simulation de SlopCity. Compilée en WebAssembly, elle tourne dans le fil de
//! simulation du jeu (`src/sim/worker.ts`), qui garde la même interface pour l'affichage.
// Le code suit la version TypeScript ligne à ligne (mêmes résultats au bit près) : on garde
// ses boucles indexées, ses bornes min/max (qui ne se comportent pas comme clamp avec NaN)
// et ses constantes recopiées de fdlibm.
#![allow(
    clippy::needless_range_loop,
    clippy::manual_clamp,
    clippy::approx_constant,
    clippy::absurd_extreme_comparisons,
    clippy::if_same_then_else,
    clippy::should_implement_trait,
    clippy::manual_is_multiple_of,
    clippy::map_entry,
    clippy::unnecessary_sort_by
)]

pub mod budget;
pub mod cityhall;
pub mod civic;
pub mod consts;
pub mod districts;
pub mod freight;
pub mod grand;
pub mod growth;
pub mod industry;
pub mod js;
pub mod life;
pub mod mapgen;
pub mod population;
pub mod progress;
pub mod region;
pub mod sim;
#[cfg(test)]
mod tests;
pub mod tourism;
pub mod traffic;
pub mod transit;
pub mod utilities;
pub mod weather;

#[cfg(target_arch = "wasm32")]
mod wasm;

/// Horloge en millisecondes, pour borner le temps de calcul du trafic à chaque jour.
pub mod clock {
    #[cfg(target_arch = "wasm32")]
    pub fn now_ms() -> f64 {
        crate::wasm::performance_now()
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn now_ms() -> f64 {
        use std::sync::OnceLock;
        use std::time::Instant;
        static START: OnceLock<Instant> = OnceLock::new();
        START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
    }
}
