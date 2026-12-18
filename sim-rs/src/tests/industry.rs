use super::*;
use crate::industry::*;

const N: usize = 32;

fn ville() -> Simulation {
    let mut sim = flat_sim(N);
    sim.funds = 1_000_000.0;
    sim.resources = vec![NONE; N * N];
    sim
}

fn usine(sim: &mut Simulation, x: usize, y: usize, level: u8) {
    let i = at(x, y, N);
    sim.zones[i] = zone::INDUSTRIAL;
    sim.buildings[i] = level;
}

#[test]
fn les_ressources_sont_tirees_de_la_graine_et_evitent_l_eau() {
    for seed in [1.0, 3.0, 7.0] {
        let t = crate::mapgen::generate_terrain(seed, 128);
        let a = resource_map(seed, &t, 128);
        assert_eq!(a, resource_map(seed, &t, 128));
        let mut count = [0usize; 4];
        for (i, &r) in a.iter().enumerate() {
            if t[i] == terrain::WATER {
                assert_eq!(r, NONE);
            }
            count[r as usize] += 1;
        }
        for k in KINDS {
            let share = count[k as usize] as f64 / a.len() as f64;
            assert!(
                (0.02..0.25).contains(&share),
                "graine {seed}, {k} : {share}"
            );
        }
    }
}

#[test]
fn la_filiere_vient_de_la_case_sinon_des_voisines() {
    let mut r = vec![NONE; N * N];
    r[at(10, 10, N)] = STONE;
    r[at(11, 10, N)] = WOOD;
    r[at(11, 11, N)] = WOOD;
    assert_eq!(sector_at(&r, N, at(10, 10, N)), STONE);
    // Case vide à côté : la ressource la plus fréquente à portée.
    assert_eq!(sector_at(&r, N, at(10, 11, N)), WOOD);
    // Hors de portée : rien.
    let loin = 11 + REACH as usize + 1;
    assert_eq!(sector_at(&r, N, at(loin, 11, N)), NONE);
}

#[test]
fn chaque_filiere_compte_ses_emplois_et_exporte() {
    let mut sim = ville();
    sim.resources[at(5, 5, N)] = WOOD;
    sim.resources[at(20, 20, N)] = FARM;
    usine(&mut sim, 5, 5, 3);
    usine(&mut sim, 20, 20, 1);
    // Une usine sans ressource et un commerce sur une ressource ne comptent pas.
    usine(&mut sim, 12, 28, 2);
    sim.resources[at(28, 5, N)] = STONE;
    sim.zones[at(28, 5, N)] = zone::COMMERCIAL;
    sim.buildings[at(28, 5, N)] = 3;

    let s = sectors(&sim);
    let wood = &s[WOOD as usize - 1];
    let farm = &s[FARM as usize - 1];
    let stone = &s[STONE as usize - 1];
    assert_eq!(wood.jobs, capacity(zone::INDUSTRIAL, 3));
    assert_eq!(farm.jobs, capacity(zone::INDUSTRIAL, 1));
    assert_eq!(stone.jobs, 0.0);
    assert_eq!(wood.exports, crate::js::round(wood.jobs * EXPORT));
    assert_eq!(wood.port_jobs, 0.0);

    let report = sim.budget.report(&sim);
    let line = report.income.iter().find(|l| l.id == "export-1").unwrap();
    assert_eq!(line.amount, wood.exports);
    assert!(!report.income.iter().any(|l| l.id == "export-3"));
}

#[test]
fn sans_industrie_pas_d_exportations() {
    let sim = ville();
    let report = sim.budget.report(&sim);
    assert!(!report.income.iter().any(|l| l.id.starts_with("export-")));
}

#[test]
fn le_port_fluvial_expedie_la_production_avec_un_bonus() {
    let mut sim = ville();
    for y in 0..N {
        for x in 20..=22 {
            sim.terrain[at(x, y, N)] = terrain::WATER;
        }
    }
    assert!(sim.place_landmark(crate::freight::PORT, (17, 4)).ok);
    assert!(sim.build_road((16, 2), (16, 10), road::STREET).ok);
    sim.resources[at(14, 4, N)] = WOOD;
    usine(&mut sim, 14, 4, 3);
    let wood = &sectors(&sim)[WOOD as usize - 1];
    assert_eq!(wood.port_jobs, wood.jobs);
    assert_eq!(
        wood.exports,
        crate::js::round(wood.jobs * EXPORT * PORT_BONUS)
    );
}

#[test]
fn la_fiche_d_une_usine_donne_sa_filiere() {
    let mut sim = ville();
    sim.resources[at(5, 5, N)] = WOOD;
    usine(&mut sim, 5, 5, 2);
    let i = at(6, 5, N);
    sim.zones[i] = zone::COMMERCIAL;
    sim.buildings[i] = 2;
    let usine_json = serde_json::to_value(sim.inspect_tile(5, 5).unwrap()).unwrap();
    assert_eq!(usine_json["sector"], name(WOOD));
    let commerce = serde_json::to_value(sim.inspect_tile(6, 5).unwrap()).unwrap();
    assert!(commerce.get("sector").is_none());
}

#[test]
fn les_ressources_reviennent_au_chargement() {
    let mut sim = flat_sim(N);
    sim.terrain[at(3, 3, N)] = terrain::WATER;
    sim.resources = resource_map(sim.seed, &sim.terrain, N);
    let back = reload(&sim);
    assert_eq!(back.resources, sim.resources);
}
