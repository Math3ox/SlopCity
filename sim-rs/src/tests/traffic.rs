use super::*;
use crate::traffic::{Commute, Traffic, TrafficWorld, ANY_JOB, SAMPLE_PATHS};

const SIZE: usize = 16;

fn idx(x: usize, y: usize) -> i64 {
    (y * SIZE + x) as i64
}

struct World {
    roads: Vec<u8>,
    zones: Vec<u8>,
    buildings: Vec<u8>,
    gates: Vec<u16>,
}

impl World {
    fn new() -> Self {
        let n = SIZE * SIZE;
        World {
            roads: vec![0; n],
            zones: vec![0; n],
            buildings: vec![0; n],
            gates: vec![0; n],
        }
    }
    fn road(&mut self, x0: usize, y0: usize, x1: usize, y1: usize) {
        for y in y0.min(y1)..=y0.max(y1) {
            for x in x0.min(x1)..=x0.max(x1) {
                self.roads[y * SIZE + x] = road::STREET;
            }
        }
    }
    fn w(&self) -> TrafficWorld<'_> {
        TrafficWorld {
            size: SIZE,
            roads: &self.roads,
            zones: &self.zones,
            buildings: &self.buildings,
            gates: &self.gates,
        }
    }
}

fn c(home: i64, work: i64, people: f64) -> Commute {
    Commute { home, work, people }
}

fn computed(w: &World, list: &[Commute]) -> Traffic {
    let mut t = Traffic::new(SIZE);
    t.compute_now(&w.w(), list);
    t
}

fn load(t: &Traffic, x: usize, y: usize) -> f64 {
    t.load[y * SIZE + x] as f64
}

#[test]
fn charge_chaque_case_du_chemin_le_plus_court() {
    let mut w = World::new();
    w.road(0, 5, 15, 5);
    let t = computed(&w, &[c(idx(1, 4), idx(10, 6), 30.0)]);
    for x in 1..=10 {
        assert_eq!(load(&t, x, 5), 30.0);
    }
    assert_eq!(load(&t, 0, 5), 0.0);
    assert_eq!(load(&t, 11, 5), 0.0);
    assert_eq!(t.stats.commuters, 30.0);
    assert_eq!(t.stats.stranded, 0.0);
    assert!(t.stats.average_minutes > 3.0);
}

#[test]
fn compte_comme_bloques_ceux_qui_n_ont_pas_de_route() {
    let mut w = World::new();
    w.road(0, 2, 5, 2);
    w.road(9, 12, 15, 12);
    let t = computed(&w, &[c(idx(1, 1), idx(12, 13), 7.0)]);
    assert_eq!(t.stats.stranded, 7.0);
    w.road(5, 2, 9, 2);
    w.road(9, 2, 9, 12);
    let t = computed(&w, &[c(idx(1, 1), idx(12, 13), 7.0)]);
    assert_eq!(t.stats.stranded, 0.0);
}

#[test]
fn envoie_les_actifs_vers_l_emploi_libre_le_plus_proche() {
    let mut w = World::new();
    w.road(0, 8, 15, 8);
    w.zones[idx(7, 7) as usize] = zone::RESIDENTIAL;
    w.buildings[idx(7, 7) as usize] = 1;
    w.zones[idx(4, 9) as usize] = zone::COMMERCIAL;
    w.buildings[idx(4, 9) as usize] = 1;
    w.zones[idx(15, 9) as usize] = zone::INDUSTRIAL;
    w.buildings[idx(15, 9) as usize] = 1;
    let t = computed(&w, &[c(idx(7, 7), ANY_JOB, 4.0)]);
    assert_eq!(t.stats.commuters, 4.0);
    assert_eq!(load(&t, 4, 8), 4.0);
    assert_eq!(load(&t, 12, 8), 0.0);
}

#[test]
fn contourne_un_troncon_embouteille() {
    let mut w = World::new();
    w.road(0, 0, 8, 0);
    w.road(0, 0, 0, 4);
    w.road(0, 4, 8, 4);
    w.road(8, 0, 8, 4);
    let big = road_spec(road::STREET).unwrap().capacity * 3.0;
    let list = [c(idx(1, 1), idx(7, 1), big)];
    let mut t = computed(&w, &list);
    assert_eq!(load(&t, 4, 0), big);
    assert_eq!(load(&t, 4, 4), 0.0);
    let free_flow = t.stats.average_minutes;
    for _ in 0..6 {
        t.compute_now(&w.w(), &list);
    }
    let direct = load(&t, 4, 0);
    let detour = load(&t, 4, 4);
    assert!((direct + detour - big).abs() < 0.01);
    assert!(detour > big * 0.2);
    assert!(direct > big * 0.2);
    assert!(t.stats.average_minutes > free_flow);
    assert!(t.stats.jammed_tiles > 0.0);
}

#[test]
fn etale_le_calcul_sur_plusieurs_jours() {
    let mut w = World::new();
    w.road(0, 0, 15, 0);
    let list: Vec<Commute> = (0..16).map(|x| c(idx(x, 1), idx(15 - x, 1), 1.0)).collect();
    let mut t = Traffic::new(SIZE);
    assert!(t.tick(&w.w(), &|| list.clone()));
    assert_eq!(t.version, 1);
    for _ in 0..5 {
        assert!(!t.tick(&w.w(), &|| list.clone()));
    }
}

#[test]
fn prend_l_autoroute_par_les_bretelles_quand_c_est_plus_rapide() {
    let mut w = World::new();
    w.road(0, 8, 15, 8);
    for x in (3..=12).step_by(2) {
        w.road(x, 9, x, 11);
    }
    for y in 3..=7 {
        w.roads[idx(1, y) as usize] = road::RAMP;
        w.roads[idx(14, y) as usize] = road::RAMP;
    }
    for x in 0..=15 {
        w.roads[idx(x, 2) as usize] = road::HIGHWAY;
    }
    let t = computed(&w, &[c(idx(0, 9), idx(15, 9), 10.0)]);
    assert_eq!(load(&t, 8, 2), 10.0);
    assert_eq!(load(&t, 8, 8), 0.0);
}

#[test]
fn ne_laisse_pas_entrer_sur_l_autoroute_sans_bretelle() {
    let mut w = World::new();
    w.road(0, 8, 15, 8);
    for x in 0..=15 {
        w.roads[idx(x, 7) as usize] = road::HIGHWAY;
    }
    let t = computed(&w, &[c(idx(0, 9), idx(15, 9), 10.0)]);
    assert_eq!(load(&t, 8, 7), 0.0);
    assert_eq!(load(&t, 8, 8), 10.0);
}

#[test]
fn ne_raccorde_pas_un_batiment_a_l_autoroute() {
    let mut w = World::new();
    for x in 0..=15 {
        w.roads[idx(x, 5) as usize] = road::HIGHWAY;
    }
    let t = Traffic::new(SIZE);
    assert_eq!(t.access_of(&w.w(), idx(4, 4) as usize), -1);
    w.roads[idx(4, 6) as usize] = road::AVENUE;
    assert_eq!(t.access_of(&w.w(), idx(4, 4) as usize), idx(4, 6));
}

#[test]
fn une_avenue_absorbe_trois_fois_plus_qu_une_rue() {
    assert_eq!(
        road_spec(road::AVENUE).unwrap().capacity,
        3.0 * road_spec(road::STREET).unwrap().capacity
    );
}

#[test]
fn garde_des_itineraires_complets_pour_les_voitures() {
    let mut w = World::new();
    w.road(0, 5, 15, 5);
    let t = computed(&w, &[c(idx(2, 4), idx(9, 6), 5.0)]);
    let mut want: Vec<i32> = (2..=9).map(|x| idx(x, 5) as i32).collect();
    want.push(-1);
    assert_eq!(t.car_paths.tiles, want);
    assert_eq!(t.car_paths.people, vec![5.0]);
}

#[test]
fn plafonne_le_nombre_d_itineraires_gardes() {
    let mut w = World::new();
    w.road(0, 0, 15, 15);
    let mut list = Vec::new();
    for a in 0..40 {
        list.push(c(a, 255 - a * 3, 1.0 + a as f64));
    }
    for a in 0..200 {
        list.push(c(64 + a, (a * 7) % 64, 1.0));
    }
    let t = computed(&w, &list);
    assert!(t.car_paths.people.len() <= SAMPLE_PATHS);
    assert!(t.car_paths.people.len() > 100);
}

#[test]
fn distingue_chomeurs_et_actifs_sans_route() {
    let mut w = World::new();
    w.road(0, 8, 6, 8);
    w.road(10, 8, 15, 8);
    w.zones[idx(1, 7) as usize] = zone::RESIDENTIAL;
    w.buildings[idx(1, 7) as usize] = 3;
    w.zones[idx(2, 9) as usize] = zone::COMMERCIAL;
    w.buildings[idx(2, 9) as usize] = 2;
    w.zones[idx(12, 9) as usize] = zone::INDUSTRIAL;
    w.buildings[idx(12, 9) as usize] = 1;
    let list = [c(idx(1, 7), ANY_JOB, 60.0)];
    let t = computed(&w, &list);
    assert_eq!(
        (t.stats.commuters, t.stats.stranded, t.stats.jobless),
        (20.0, 40.0, 0.0)
    );
    w.zones[idx(2, 9) as usize] = 0;
    w.zones[idx(12, 9) as usize] = 0;
    let t = computed(&w, &list);
    assert_eq!(
        (t.stats.commuters, t.stats.stranded, t.stats.jobless),
        (0.0, 0.0, 60.0)
    );
}

#[test]
fn niveau_de_trafic_0_a_vide_128_a_capacite_255_au_double() {
    assert_eq!(traffic_level(0.0, 400.0), 0);
    assert_eq!(traffic_level(1.0, 400.0), 1);
    assert_eq!(traffic_level(400.0, 400.0), 128);
    assert_eq!(traffic_level(2000.0, 400.0), 255);
}

#[test]
fn les_travailleurs_voisins_viennent_par_la_route_de_la_frontiere() {
    let mut sim = flat_sim(32);
    // Voisin au nord avec 400 chômeurs ; une rue descend de la frontière jusqu'à une zone d'industrie.
    sim.set_region(Some(
        serde_json::from_value(serde_json::json!({
            "regionId": "r", "regionSeed": 1, "slot": 5, "cityName": "Beaumont",
            "neighbors": { "n": { "slot": 1, "summary": { "unemployed": 400 }, "availableJobs": 0 } },
        }))
        .unwrap(),
    ));
    sim.funds = 1_000_000.0;
    sim.build_road((10, 0), (10, 20), road::STREET);
    sim.zone((11, 5), (13, 15), zone::INDUSTRIAL);
    for y in 5..=15 {
        for x in 11..=13 {
            sim.buildings[at(x, y, 32)] = 2;
        }
    }
    let c = sim.region.incoming_commutes(&sim);
    let people: f64 = c.iter().map(|c| c.people).sum();
    assert_eq!(people, 200.0);
    assert!(c.iter().all(|c| c.home == at(10, 0, 32) as i64));
    // Le trafic les compte et en fait des voitures.
    let mut traffic = std::mem::replace(&mut sim.traffic, crate::traffic::Traffic::new(0));
    traffic.compute_now(&sim.traffic_world(), &c);
    assert_eq!(traffic.stats.commuters, 200.0);
    assert!(!traffic.car_paths.tiles.is_empty());
    assert_eq!(sim.region.status(&sim).commuters_in, 200.0);
}
