use super::*;
use crate::cityhall::*;

const N: usize = 40;

fn city() -> Simulation {
    let mut sim = flat_sim(N);
    sim.funds = 1_000_000.0;
    sim
}

/// Quartier résidentiel habité, valeur du terrain forcée sur chaque moitié.
fn homes(sim: &mut Simulation) {
    sim.zone((0, 0), (9, 9), zone::RESIDENTIAL);
    for y in 0..10 {
        for x in 0..10 {
            let i = at(x, y, N);
            sim.buildings[i] = 2;
            sim.population.residents[i] = 20;
        }
    }
}

fn set_values(sim: &mut Simulation) {
    for y in 0..10 {
        for x in 0..10 {
            // Moitié haute modeste, moitié basse aisée.
            sim.land_value[at(x, y, N)] = if y < 5 { 20 } else { 80 };
        }
    }
}

#[test]
fn sans_hotel_de_ville_rien_ne_s_achete() {
    let mut sim = city();
    sim.stats.population = 50_000.0;
    assert!(upgrade(&mut sim).is_err());
    assert_eq!(sim.city_hall.active, 0);
    assert!(!set_class_rate(&mut sim, 0, Some(3.0)));
    assert!(borrow(&mut sim, 0).is_err());
}

#[test]
fn s_agrandit_avec_la_population_et_l_argent() {
    let mut sim = city();
    with_city_hall(&mut sim, 1, (20, 20));
    assert_eq!(sim.city_hall.active, 1);
    sim.stats.population = 1000.0;
    let e = upgrade(&mut sim).unwrap_err();
    assert!(e.contains("500 habitants"), "{e}");
    sim.stats.population = 1500.0;
    sim.funds = 100.0;
    assert!(upgrade(&mut sim).is_err());
    sim.funds = 10_000.0;
    assert_eq!(upgrade(&mut sim), Ok(2));
    assert_eq!(sim.funds, 4000.0);
    assert!(sim
        .progress
        .journal
        .iter()
        .any(|e| e.title.contains("Aile des finances")));
    // L'entretien des agrandissements passe au budget.
    let r = sim.budget.report(&sim);
    assert!(r
        .expenses
        .iter()
        .any(|l| l.id == "mairie" && l.amount == 40.0));
    // Rasé, l'hôtel de ville ne débloque plus rien ; reconstruit, il garde son niveau.
    sim.bulldoze((21, 21), (21, 21));
    assert_eq!(sim.city_hall.active, 0);
    sim.undo();
    assert_eq!(sim.city_hall.active, 2);
}

#[test]
fn impots_par_classe_sociale() {
    let mut sim = city();
    homes(&mut sim);
    with_city_hall(&mut sim, 1, (20, 20));
    set_values(&mut sim);
    let r = sim.budget.report(&sim);
    let ids: Vec<_> = r.income.iter().map(|l| l.id.clone()).collect();
    assert!(ids.contains(&"impots-1".to_string()), "{ids:?}");
    sim.city_hall.level = 2;
    refresh(&mut sim);
    set_values(&mut sim);
    assert!(set_class_rate(&mut sim, 0, Some(4.0)));
    assert!(set_class_rate(&mut sim, 2, Some(15.0)));
    let rules = &sim.district_rules;
    assert_eq!(rules.tax_rate(&sim, at(0, 0, N), zone::RESIDENTIAL), 4.0);
    assert_eq!(rules.tax_rate(&sim, at(0, 9, N), zone::RESIDENTIAL), 15.0);
    let c = class_stats(&sim);
    assert_eq!(c[0].residents, 1000.0);
    assert_eq!(c[2].residents, 1000.0);
    assert_eq!(c[0].taxes, 1000.0 * 10.0 * 0.04);
    assert_eq!(c[2].taxes, 1000.0 * 10.0 * 0.15);
    let r = sim.budget.report(&sim);
    let modest = r.income.iter().find(|l| l.id == "impots-1-0").unwrap();
    assert_eq!(modest.amount, 400.0);
    assert!(modest.label.contains("modestes"), "{}", modest.label);
    assert!(!r.income.iter().any(|l| l.id == "impots-1"));
    // Le taux de la classe se retrouve dans le bonheur (critère « impôts »).
    let copy = super::reload(&sim);
    assert_eq!(copy.city_hall.class_rates, [Some(4.0), None, Some(15.0)]);
}

#[test]
fn budget_poste_par_poste_change_couverture_et_entretien() {
    let mut sim = city();
    with_city_hall(&mut sim, 3, (30, 30));
    sim.build_road((2, 1), (2, 30), road::STREET);
    sim.lay_net(net::POWER_LINE, (3, 2), (3, 2));
    sim.place_structure(st::POLICE_STATION, (3, 4));
    let full = sim.budget.report(&sim);
    let line = |r: &crate::budget::BudgetReport| {
        r.expenses
            .iter()
            .find(|l| l.id == format!("service-{}", st::POLICE_STATION))
            .map(|l| l.amount)
            .unwrap_or(0.0)
    };
    let cover = |sim: &Simulation| sim.coverage.iter().map(|&v| v as u32).sum::<u32>();
    let before = cover(&sim);
    assert!(set_funding(&mut sim, st::POLICE_STATION, 50.0));
    assert_eq!(line(&sim.budget.report(&sim)), (line(&full) * 0.5).round());
    if before > 0 {
        assert!(cover(&sim) < before);
    }
    assert!(set_funding(&mut sim, st::POLICE_STATION, 500.0));
    assert_eq!(sim.city_hall.funding[0], MAX_FUNDING);
}

#[test]
fn emprunts_et_obligations() {
    let mut sim = city();
    with_city_hall(&mut sim, 3, (30, 30));
    assert!(borrow(&mut sim, 0).is_err());
    sim.city_hall.level = 4;
    refresh(&mut sim);
    let funds = sim.funds;
    assert_eq!(borrow(&mut sim, 0), Ok(10_000.0));
    assert_eq!(sim.funds, funds + 10_000.0);
    let pay = sim.city_hall.loans[0].payment;
    // 10 000 § sur 5 ans à 4 % : environ 184 § par mois.
    assert_eq!(pay, 184.0);
    let r = sim.budget.report(&sim);
    assert!(r
        .expenses
        .iter()
        .any(|l| l.id == "emprunts" && l.amount == pay));
    // Obligations : il faut une ville heureuse avec un bilan positif.
    sim.population.average_happiness = Some(40.0);
    assert!(borrow(&mut sim, 2).is_err());
    sim.population.average_happiness = Some(70.0);
    sim.budget.last_report = Some(crate::budget::BudgetReport {
        income: vec![],
        expenses: vec![],
        net: 100.0,
    });
    assert!(borrow(&mut sim, 2).is_ok());
    assert!(borrow(&mut sim, 1).is_ok());
    assert!(borrow(&mut sim, 0).is_err(), "trois prêts au plus");
    // Une mensualité passe à chaque fin de mois ; le prêt se solde par anticipation.
    month(&mut sim);
    assert_eq!(sim.city_hall.loans[0].months_left, 59);
    let due = sim.city_hall.loans[0].remaining();
    assert!(due < 10_000.0 && due > 9_000.0, "{due}");
    let funds = sim.funds;
    assert_eq!(repay(&mut sim, 0), Ok(due));
    assert_eq!(sim.funds, funds - due);
    assert_eq!(sim.city_hall.loans.len(), 2);
    let copy = super::reload(&sim);
    assert_eq!(copy.city_hall.loans, sim.city_hall.loans);
    // Le dernier mois retire le prêt.
    sim.city_hall.loans[0].months_left = 1;
    month(&mut sim);
    assert_eq!(sim.city_hall.loans.len(), 1);
}

#[test]
fn taxe_pollution_et_ordonnances_avancees() {
    let mut sim = city();
    with_city_hall(&mut sim, 2, (30, 30));
    let id = sim.create_district(None).unwrap();
    assert!(!sim.set_district_policy(id, "videoprotection", true));
    assert!(!set_pollution_tax(&mut sim, 2));
    sim.city_hall.level = 5;
    refresh(&mut sim);
    assert!(sim.set_district_policy(id, "videoprotection", true));
    assert!(set_pollution_tax(&mut sim, 2));
    sim.stats.industrial_jobs = 1000.0;
    assert_eq!(pollution_tax_income(&sim), 600.0);
    assert!(sim.city_hall.industry_demand() < 0.0);
    assert!(sim.city_hall.industry_pollution() < 1.0);
    let r = sim.budget.report(&sim);
    assert!(r
        .income
        .iter()
        .any(|l| l.id == "taxe-pollution" && l.amount == 600.0));
}
