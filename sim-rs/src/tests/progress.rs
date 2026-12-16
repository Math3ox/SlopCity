use super::*;
use crate::progress::*;

fn rich(size: usize) -> Simulation {
    let mut sim = flat_sim(size);
    sim.funds = 1_000_000.0;
    sim
}

#[test]
fn un_monument_reste_verrouille_avant_son_palier() {
    let mut sim = rich(32);
    let r = sim.place_landmark(TOWN_HALL, (4, 4));
    assert!(!r.ok);
    assert!(r.reason.unwrap().contains("Village"));
}

#[test]
fn pose_demolit_et_annule_un_monument() {
    let mut sim = rich(32);
    sim.progress.tier = 1;
    let before = sim.land_value[at(8, 5, 32)];
    let r = sim.place_landmark(TOWN_HALL, (4, 4));
    assert!(r.ok, "{:?}", r.reason);
    assert_eq!(r.cost, 2500.0);
    assert_eq!(
        landmark_origin(&sim.structures, 32, TOWN_HALL),
        Some((4, 4))
    );
    assert_eq!(sim.structures[at(6, 6, 32)], encode_landmark(TOWN_HALL));
    // L'agrément relève la valeur du terrain autour.
    assert!(sim.land_value[at(8, 5, 32)] > before);
    // Un seul hôtel de ville par ville.
    assert!(!sim.place_landmark(TOWN_HALL, (20, 20)).ok);
    // Le palier suivant n'est pas encore atteint.
    assert!(!sim.place_landmark(FOUNTAIN, (20, 20)).ok);
    // Le bulldozer rase toute l'emprise, même en ne touchant qu'une case.
    let r = sim.bulldoze((6, 6), (6, 6));
    assert!(r.ok);
    assert_eq!(r.cost, 250.0);
    assert!(sim.structures.iter().all(|&v| v == 0));
    sim.undo();
    assert_eq!(
        landmark_origin(&sim.structures, 32, TOWN_HALL),
        Some((4, 4))
    );
    // L'article sur l'inauguration est paru.
    assert!(sim.progress.journal.iter().any(|e| e.kind == "monument"));
}

#[test]
fn un_monument_desservi_attire_habitants_et_visiteurs() {
    let mut sim = rich(32);
    sim.progress.tier = 6;
    assert!(sim.place_landmark(CATHEDRAL, (4, 4)).ok);
    let e = landmark_effects(&sim);
    assert_eq!(e.upkeep, 120.0);
    assert_eq!(e.tourism, 0.0, "sans route, pas de visiteurs");
    sim.build_road((3, 2), (3, 12), road::STREET);
    let e = landmark_effects(&sim);
    assert!(e.tourism > 0.0);
    assert!(e.r > 0.0 && e.c > 0.0);
    let report = sim.budget.report(&sim);
    assert!(report.income.iter().any(|l| l.id == "tourisme"));
    assert!(report
        .expenses
        .iter()
        .any(|l| l.id == "monuments" && l.amount == 120.0));
}

#[test]
fn les_paliers_se_franchissent_en_fin_de_mois_avec_une_prime() {
    let mut sim = rich(32);
    sim.stats.population = 250.0;
    let funds = sim.funds;
    month(&mut sim);
    assert_eq!(sim.progress.tier, 1);
    assert_eq!(sim.funds, funds + 1000.0);
    // Le bourg demande aussi l'hôtel de ville.
    sim.stats.population = 1200.0;
    month(&mut sim);
    assert_eq!(sim.progress.tier, 1);
    assert!(sim.place_landmark(TOWN_HALL, (4, 4)).ok);
    month(&mut sim);
    assert_eq!(sim.progress.tier, 2);
    let paliers: Vec<_> = sim
        .progress
        .journal
        .iter()
        .filter(|e| e.kind == "palier")
        .collect();
    assert_eq!(paliers.len(), 2);
    assert!(paliers[1].text.contains("Fontaine"));
    let st = Progress::status(&sim);
    assert_eq!(st.tier, 2);
    assert!(st.tiers[1].reached);
    assert!(!st.tiers[2].reached);
    assert!(st.landmarks[FOUNTAIN as usize].unlocked);
    assert!(!st.landmarks[CATHEDRAL as usize].unlocked);
}

#[test]
fn le_palier_et_le_journal_survivent_a_la_sauvegarde() {
    let mut sim = rich(32);
    sim.progress.tier = 3;
    sim.progress
        .write(12, "edition", "Titre".into(), "Texte".into());
    let back = reload(&sim);
    assert_eq!(back.progress.tier, 3);
    assert_eq!(back.progress.journal, sim.progress.journal);
    // Une ville neuve n'écrit rien dans sa sauvegarde.
    assert!(rich(32).save_meta().progress.is_none());
}

#[test]
fn les_conseillers_signalent_le_manque_de_courant() {
    let mut sim = rich(32);
    let a = advice(&sim);
    assert_eq!(a.len(), 7);
    assert!(a.iter().all(|x| x.level <= 1));
    sim.stats.population = 100.0;
    let a = advice(&sim);
    let energie = a.iter().find(|x| x.id == "energie").unwrap();
    assert_eq!(energie.level, 2);
    sim.funds = -10.0;
    let a = advice(&sim);
    assert_eq!(a.iter().find(|x| x.id == "finances").unwrap().level, 2);
}

#[test]
fn le_journal_parait_chaque_mois_et_reste_borne() {
    let mut sim = rich(32);
    for k in 0..100 {
        sim.tick_count = 30 * k;
        sim.stats.population = 500.0;
        month(&mut sim);
    }
    let editions = sim
        .progress
        .journal
        .iter()
        .filter(|e| e.kind == "edition")
        .count();
    assert!(editions >= 50, "{editions} éditions");
    assert!(sim.progress.journal.len() <= 60);
    // Une année de simulation ne plante pas et tient les conseillers à jour.
    let mut sim = rich(32);
    for _ in 0..400 {
        sim.step();
    }
    assert_eq!(sim.progress.advice.len(), 7);
}
