use super::*;
use crate::weather::*;

#[test]
fn climate_is_reasonable() {
    // Sur un siècle : quelques crues par décennie, des orages, de la neige l'hiver, des canicules l'été.
    let seed = 42u32;
    let (mut floods, mut storms, mut snow, mut heat, mut summer_snow) = (0, 0, 0, 0, 0);
    let mut was = 0;
    for d in 0..100 * 365 {
        let l = natural_flood(seed, d);
        if l > 0 && was == 0 {
            floods += 1;
        }
        was = l;
        let w = natural_day(seed, d);
        match w.kind {
            kind::STORM => storms += 1,
            kind::SNOW => {
                snow += 1;
                if season_of(d) == season::SUMMER {
                    summer_snow += 1;
                }
            }
            kind::HEAT => heat += 1,
            _ => {}
        }
    }
    assert!((20..80).contains(&floods), "{floods} crues");
    assert!((800..2200).contains(&storms), "{storms} jours d'orage");
    assert!(snow > 1000 && heat > 400, "{snow} neige, {heat} canicule");
    assert_eq!(summer_snow, 0);
    // Le temps ne dépend que de la graine et du jour.
    assert_eq!(natural_day(seed, 1234), natural_day(seed, 1234));
}

/// Carte avec une rivière nord-sud en x = 10 et des maisons sur la berge est.
fn riverside() -> Simulation {
    let mut sim = flat_sim(32);
    for y in 0..32 {
        sim.terrain[at(10, y, 32)] = terrain::WATER;
    }
    sim.zone((11, 0), (20, 31), zone::RESIDENTIAL);
    for y in 0..32 {
        for x in 11..21 {
            sim.buildings[at(x, y, 32)] = 1;
        }
    }
    sim
}

#[test]
fn forced_flood_covers_the_banks_then_recedes() {
    let mut sim = riverside();
    sim.weather.save.disasters = false;
    sim.weather.trigger_flood(sim.tick_count);
    let mut lost = 0;
    let mut deepest = 0;
    let mut events = Vec::new();
    for _ in 0..12 {
        let (snap, _) = sim.step();
        deepest = deepest.max(snap.weather.flood);
        lost += snap
            .building_changes
            .chunks(2)
            .filter(|c| c[1] == 0)
            .count();
        events.extend(snap.events.iter().map(|e| e.kind));
        if snap.weather.flood > 0 {
            // La berge est sous l'eau, l'eau ne va pas au-delà de la hauteur de crue.
            assert!(sim.weather.flooded(at(11, 5, 32)) || sim.weather.flooded(at(11, 6, 32)));
            assert!(!sim.weather.flooded(at(16, 5, 32)));
            assert!(
                !sim.weather.flooded(at(10, 5, 32)),
                "la rivière elle-même n'est pas « inondée »"
            );
        }
    }
    assert_eq!(deepest, 3);
    assert!(lost > 0, "la crue doit détruire quelques bâtiments");
    assert!(events.contains(&"flood") && events.contains(&"dry"));
    for _ in 0..5 {
        sim.step();
    }
    assert_eq!(sim.weather.flood_level, 0);
    assert!(sim.weather.flood.iter().all(|&f| f == 0));
    assert!(sim.weather.save.flood_day.is_none());
}

#[test]
fn a_dam_lowers_floods() {
    let mut sim = riverside();
    sim.weather.save.disasters = false;
    sim.structures[0] = encode_structure(st::DAM, 0, 0);
    sim.weather.trigger_flood(sim.tick_count);
    sim.step();
    sim.step();
    assert_eq!(sim.weather.flood_level, 2);
}

#[test]
fn forced_storm_strikes_buildings() {
    let mut sim = riverside();
    sim.weather.save.disasters = false;
    // Toute la carte est bâtie : chaque coup de foudre tombe sur un bâtiment.
    sim.zone((0, 0), (9, 31), zone::RESIDENTIAL);
    sim.zone((21, 0), (31, 31), zone::RESIDENTIAL);
    for i in 0..32 * 32 {
        if sim.terrain[i] != terrain::WATER {
            sim.buildings[i] = 2;
        }
    }
    sim.weather.trigger_storm(sim.tick_count);
    let mut kinds = Vec::new();
    let mut fires = 0;
    for _ in 0..3 {
        let (snap, _) = sim.step();
        assert!(snap.weather.kind == kind::STORM || kinds.contains(&"storm"));
        kinds.extend(snap.events.iter().map(|e| e.kind));
        fires += snap.events.iter().filter(|e| e.kind == "lightning").count();
    }
    assert!(kinds.contains(&"storm"));
    assert!(
        fires > 0,
        "au moins un coup de foudre en deux jours de tempête"
    );
}

#[test]
fn no_natural_disaster_when_turned_off() {
    let mut sim = riverside();
    sim.weather.save.disasters = false;
    for _ in 0..800 {
        let (snap, _) = sim.step();
        assert_eq!(snap.weather.flood, 0);
        assert!(snap.events.iter().all(|e| e.kind != "lightning"));
    }
}

#[test]
fn weather_survives_a_reload() {
    let mut sim = riverside();
    sim.weather.save.disasters = false;
    sim.weather.trigger_flood(sim.tick_count);
    for _ in 0..3 {
        sim.step();
    }
    let back = reload(&sim);
    assert!(!back.weather.save.disasters);
    assert_eq!(back.weather.save.flood_day, sim.weather.save.flood_day);
    assert_eq!(back.weather.flood_level, sim.weather.flood_level);
    assert_eq!(back.weather.flood, sim.weather.flood);
    assert_eq!(back.weather.today, sim.weather.today);
    // Une ancienne sauvegarde (sans météo) garde les catastrophes activées.
    let meta: crate::sim::SaveMeta =
        serde_json::from_str(r#"{"version":2,"seed":1,"size":32,"day":0,"funds":0,"gameId":"x"}"#)
            .unwrap();
    let old = Simulation::from_save(&meta, &[]);
    assert!(old.weather.save.disasters);
}
