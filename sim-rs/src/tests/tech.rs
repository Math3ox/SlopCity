use super::*;
use crate::growth::*;
use crate::js::Rng;

const N: usize = 16;

/// Règles d'essai : la case 0 remplit (ou non) les conditions du high-tech.
struct Fake {
    ok: bool,
}

impl GrowthRules for Fake {
    fn blocked(&self, _i: usize) -> bool {
        false
    }
    fn demand_bias(&self, _i: usize, _z: u8) -> f64 {
        0.0
    }
    fn max_level(&self, _i: usize) -> u8 {
        MAX_LEVEL
    }
    fn dense_value(&self, _i: usize) -> f64 {
        0.0
    }
    fn tech_ok(&self, _i: usize) -> bool {
        self.ok
    }
}

type Grilles = (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>);

/// Toute la carte en zone industrielle de niveau donné, alimentée, desservie et chère.
fn grille(level: u8) -> Grilles {
    let n = N * N;
    let zones = vec![zone::INDUSTRIAL; n];
    let mut roads = vec![0u8; n];
    for y in [2, 6, 10, 14] {
        for x in 0..N {
            roads[at(x, y, N)] = road::STREET;
        }
    }
    let services = vec![service::POWER | service::WATER; n];
    let land = vec![80u8; n];
    (zones, roads, services, land, vec![level; n])
}

fn pousse(level: u8, ok: bool, demand: f64, rounds: usize) -> Vec<u8> {
    let (zones, roads, services, land, mut buildings) = grille(level);
    let mut trees = vec![0u8; N * N];
    let input = GrowthInput {
        size: N,
        zones: &zones,
        roads: &roads,
        services: &services,
        land_value: &land,
    };
    let d = Demand {
        r: 0.0,
        c: 0.0,
        i: demand,
    };
    let mut rng = Rng::new(5.0);
    for _ in 0..rounds {
        growth_step(
            &input,
            &mut buildings,
            &mut trees,
            &Fake { ok },
            &d,
            &mut rng,
            N * N,
        );
    }
    buildings
}

#[test]
fn le_site_high_tech_a_moins_d_emplois_qu_une_grande_usine() {
    assert_eq!(capacity(zone::INDUSTRIAL, TECH_LEVEL), 70.0);
    assert!(capacity(zone::INDUSTRIAL, TECH_LEVEL) < capacity(zone::INDUSTRIAL, MAX_LEVEL));
    assert_eq!(capacity(zone::RESIDENTIAL, TECH_LEVEL), 0.0);
    assert_eq!(capacity(zone::COMMERCIAL, TECH_LEVEL), 0.0);
}

#[test]
fn une_grande_usine_bien_placee_passe_high_tech() {
    let b = pousse(MAX_LEVEL, true, 0.2, 40);
    let tech = b.iter().filter(|&&l| l == TECH_LEVEL).count();
    assert!(tech > N * N / 2, "{tech}");
    // Même avec une demande un peu négative, l'usine monte en gamme plutôt que de fermer.
    let b = pousse(MAX_LEVEL, true, -0.1, 40);
    assert!(b.contains(&TECH_LEVEL));
}

#[test]
fn sans_ecoles_ni_terrain_cher_rien_ne_passe_high_tech() {
    let b = pousse(MAX_LEVEL, false, 0.5, 40);
    assert!(b.iter().all(|&l| l <= MAX_LEVEL));
}

#[test]
fn un_site_qui_perd_ses_atouts_redevient_une_grande_usine() {
    let b = pousse(TECH_LEVEL, false, 0.2, 80);
    let left = b.iter().filter(|&&l| l == TECH_LEVEL).count();
    assert!(left < N * N / 10, "{left}");
    assert!(b.iter().all(|&l| l >= MAX_LEVEL - 1));
    // Avec ses atouts, il reste high-tech.
    let b = pousse(TECH_LEVEL, true, 0.2, 80);
    assert!(b.iter().all(|&l| l == TECH_LEVEL));
}

/// Ville réelle : écoles, valeur du terrain et population décident.
fn ville_tech(school: u8, value: u8, population: f64) -> bool {
    let mut sim = flat_sim(N);
    let i = at(4, 4, N);
    let n = N * N;
    sim.coverage[crate::consts::civic::SCHOOL * n + i] = school;
    sim.land_value[i] = value;
    sim.stats.population = population;
    crate::sim::tech_ok_for_tests(&sim, i)
}

#[test]
fn il_faut_des_ecoles_un_terrain_cher_et_assez_d_habitants() {
    assert!(ville_tech(60, 70, 5000.0));
    assert!(!ville_tech(10, 70, 5000.0));
    assert!(!ville_tech(60, 30, 5000.0));
    assert!(!ville_tech(60, 70, 500.0));
}

#[test]
fn le_high_tech_pollue_peu_et_paie_sa_valeur_ajoutee() {
    let mut sim = flat_sim(N);
    let i = at(8, 8, N);
    sim.zones[i] = zone::INDUSTRIAL;
    sim.buildings[i] = TECH_LEVEL;
    let report = sim.budget.report(&sim);
    let line = report.income.iter().find(|l| l.id == "high-tech").unwrap();
    let rate = sim.budget.tax_rates[zone::INDUSTRIAL as usize - 1];
    assert_eq!(
        line.amount,
        crate::js::round(70.0 * tax_base_per_person(zone::INDUSTRIAL) * rate / 100.0 * TECH_TAX)
    );
    // Pollution autour : bien moins qu'une grande usine.
    let mut life = std::mem::take(&mut sim.life);
    life.compute_now(&sim);
    let tech = life.pollution[i];
    sim.buildings[i] = MAX_LEVEL;
    life.compute_now(&sim);
    let usine = life.pollution[i];
    assert!(tech * 3 < usine, "{tech} / {usine}");
}
