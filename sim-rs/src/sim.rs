//! Cœur de la simulation : la carte, les actions du joueur, l'avancée d'un jour.

use serde::{Deserialize, Serialize};

use crate::budget::Budget;
use crate::civic::{compute_coverage, compute_land_value};
use crate::consts::*;
use crate::districts::{DistrictRules, RawDistrict};
use crate::growth::{
    city_stats, compute_demand, growth_step, CityStats, Demand, GrowthInput, GrowthRules,
};
use crate::js::Rng;
use crate::life::{CityEvent, CityLife, LifeStats};
use crate::mapgen::{generate_region_terrain, generate_terrain, generate_trees};
use crate::population::Population;
use crate::region::{RegionContext, RegionLink};
use crate::traffic::Commute;
use crate::traffic::{Traffic, TrafficStats, TrafficWorld};
use crate::utilities::{can_lay_net, compute_services, footprint, placement_problem, NetworkStats};
use crate::weather::{Weather, WeatherInfo, WeatherSave};

pub const START_FUNDS: f64 = 20_000.0;
const HISTORY_LIMIT: usize = 50;
const BULLDOZE_NET_COST: f64 = 1.0;
pub const SAVE_VERSION: u32 = 2;

/// Production des éoliennes selon la force moyenne du vent (0 à 1) : de 40 % par temps
/// calme à 150 % par grand vent, arrondie au dixième.
pub fn wind_power_factor(speed: f64) -> f64 {
    ((0.4 + 2.6 * speed).clamp(0.4, 1.5) * 10.0).round() / 10.0
}

/// Calques modifiables par le joueur, dans l'ordre de `LAYERS` côté TypeScript.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layer {
    Roads = 0,
    Trees,
    Zones,
    Nets,
    Structures,
    Buildings,
    Modules,
    Districts,
    /// Ponts : style (bits 0-3, 0 = choisi d'office) et 128 = tablier au-dessus de la terre.
    Bridges,
}
const LAYER_COUNT: usize = 9;
const ALL_LAYERS: [Layer; LAYER_COUNT] = [
    Layer::Roads,
    Layer::Trees,
    Layer::Zones,
    Layer::Nets,
    Layer::Structures,
    Layer::Buildings,
    Layer::Modules,
    Layer::Districts,
    Layer::Bridges,
];

/// Grilles écrites dans les sauvegardes (avec les foyers et la vie de la ville).
pub const SAVED_LAYERS: [&str; 10] = [
    "terrain",
    "roads",
    "bridges",
    "trees",
    "zones",
    "nets",
    "structures",
    "buildings",
    "modules",
    "districts",
];

/// Modifications par calque, à plat : [index, valeur, index, valeur…].
type Changes = [Vec<i32>; LAYER_COUNT];

struct HistoryEntry {
    previous: Changes,
    cost: f64,
}

#[derive(Serialize)]
pub struct Snapshot {
    pub tick: i64,
    pub funds: f64,
    #[serde(rename = "lastMonthNet")]
    pub last_month_net: Option<f64>,
    pub power: NetworkStats,
    pub water: NetworkStats,
    pub population: f64,
    pub jobs: f64,
    pub demand: Demand,
    pub traffic: TrafficStats,
    pub happiness: Option<f64>,
    pub unemployed: f64,
    #[serde(rename = "buildingChanges")]
    pub building_changes: Vec<i32>,
    #[serde(rename = "treeChanges")]
    pub tree_changes: Vec<i32>,
    pub fires: Vec<usize>,
    #[serde(rename = "lifeStats")]
    pub life_stats: LifeStats,
    pub events: Vec<CityEvent>,
    #[serde(rename = "ruinChanges")]
    pub ruin_changes: Vec<i32>,
    pub weather: WeatherInfo,
    /// Actifs qui vont au travail en transports en commun.
    #[serde(rename = "transitRiders")]
    pub transit_riders: f64,
    /// Change quand les lignes ou leur fréquentation changent.
    #[serde(rename = "transitVersion")]
    pub transit_version: u32,
    /// Palier atteint (0 = hameau).
    pub tier: usize,
    /// Niveau acheté de l'hôtel de ville (1 à 5), pour son dessin.
    #[serde(rename = "hallLevel")]
    pub hall_level: u8,
    /// Articles du journal parus pendant ce jour.
    pub journal: Vec<crate::progress::JournalEntry>,
    /// Avis des conseillers, quand ils viennent de changer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub advice: Option<Vec<crate::progress::Advice>>,
    /// Niveau de l'office du tourisme (0 = pas d'office) et visiteurs du mois.
    #[serde(rename = "tourismLevel")]
    pub tourism_level: u8,
    /// Port fluvial et péniches.
    pub freight: crate::freight::Freight,
    /// Gare de fret.
    pub rail: crate::freight::Freight,
}

/// Ce qu'un jour a changé en plus de l'instantané (grilles à envoyer à l'affichage).
#[derive(Default, Clone, Copy)]
pub struct StepExtras {
    pub coverage: bool,
    pub life: bool,
    pub traffic: bool,
    pub flood: bool,
    /// L'électricité a changé (vent sur les éoliennes).
    pub services: bool,
}

#[derive(Serialize)]
pub struct ActionResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub cost: f64,
    pub funds: f64,
    #[serde(rename = "roadChanges")]
    pub road_changes: Vec<i32>,
    #[serde(rename = "treeChanges")]
    pub tree_changes: Vec<i32>,
    #[serde(rename = "zoneChanges")]
    pub zone_changes: Vec<i32>,
    #[serde(rename = "netChanges")]
    pub net_changes: Vec<i32>,
    #[serde(rename = "structureChanges")]
    pub structure_changes: Vec<i32>,
    #[serde(rename = "buildingChanges")]
    pub building_changes: Vec<i32>,
    #[serde(rename = "moduleChanges")]
    pub module_changes: Vec<i32>,
    #[serde(rename = "districtChanges")]
    pub district_changes: Vec<i32>,
    #[serde(rename = "bridgeChanges")]
    pub bridge_changes: Vec<i32>,
}

/// Métadonnées d'une sauvegarde (les grilles passent à part).
#[derive(Serialize, Deserialize)]
pub struct SaveMeta {
    pub version: u32,
    pub seed: f64,
    pub size: usize,
    pub day: i64,
    pub funds: f64,
    #[serde(rename = "taxRates", default)]
    pub tax_rates: crate::districts::ZoneRates,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub districts: Option<serde_json::Value>,
    #[serde(rename = "gameId")]
    pub game_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region: Option<serde_json::Value>,
    /// Contributions aux grands projets (absent si la ville n'en a jamais fait).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grand: Option<crate::grand::GrandSave>,
    /// Météo : catastrophes activées, catastrophes déclenchées à la main.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weather: Option<WeatherSave>,
    /// Lignes de transports en commun (absent si la ville n'en a jamais tracé).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transit: Option<crate::transit::TransitSave>,
    /// Paliers atteints et journal (absent avant le premier palier ou le premier article).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<crate::progress::ProgressSave>,
    /// Office du tourisme : niveau, taxe de séjour, campagne, dernier festival.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tourism: Option<crate::tourism::TourismSave>,
    /// Hôtel de ville agrandi, impôts par classe, budget des services, emprunts, taxe pollution.
    #[serde(rename = "cityHall", default, skip_serializing_if = "Option::is_none")]
    pub city_hall: Option<crate::cityhall::CityHallSave>,
}

pub struct Simulation {
    /// Temps passé par partie du jour (ms cumulées) : croissance, vie, population, stats, trafic.
    pub profile: [f64; 5],
    pub tick_count: i64,
    pub seed: f64,
    pub size: usize,
    pub terrain: Vec<u8>,
    pub roads: Vec<u8>,
    /// Ponts et viaducs (voir Layer::Bridges).
    pub bridges: Vec<u8>,
    pub trees: Vec<u8>,
    /// Ressources des filières industrielles (voir industry.rs), tirées de la graine et du terrain.
    pub resources: Vec<u8>,
    pub zones: Vec<u8>,
    pub nets: Vec<u8>,
    pub structures: Vec<u8>,
    pub services: Vec<u8>,
    pub buildings: Vec<u8>,
    pub modules: Vec<u8>,
    pub districts: Vec<u8>,
    pub district_rules: DistrictRules,
    pub coverage: Vec<u8>,
    pub land_value: Vec<u8>,
    pub stats: CityStats,
    pub demand: Demand,
    rng: Rng,
    pub power: NetworkStats,
    pub water: NetworkStats,
    pub funds: f64,
    pub game_id: String,
    pub budget: Budget,
    pub population: Population,
    history: Vec<HistoryEntry>,
    pub traffic: Traffic,
    sent_traffic_version: u32,
    pub life: CityLife,
    sent_life_version: u32,
    pub region: RegionLink,
    pub grand: crate::grand::GrandProjects,
    pub weather: Weather,
    sent_weather_version: u32,
    pub transit: crate::transit::Transit,
    pub progress: crate::progress::Progress,
    pub tourism: crate::tourism::Tourism,
    pub city_hall: crate::cityhall::CityHall,
}

/// Règles des quartiers et blocages lus pendant la croissance.
struct Rules<'a> {
    sim: &'a Simulation,
    /// Centre du port fluvial, s'il tourne : les usines proches poussent plus vite.
    port: Option<(f64, f64)>,
    /// Centre de la gare de fret desservie, idem.
    rail: Option<(f64, f64)>,
}

/// Conditions du high-tech sur la case `i` (pour les tests).
#[cfg(test)]
pub fn tech_ok_for_tests(sim: &Simulation, i: usize) -> bool {
    Rules {
        sim,
        port: None,
        rail: None,
    }
    .tech_ok(i)
}

impl GrowthRules for Rules<'_> {
    fn blocked(&self, i: usize) -> bool {
        self.sim.life.blocks(i) || self.sim.weather.flooded(i)
    }
    fn demand_bias(&self, i: usize, z: u8) -> f64 {
        let port = match self.port {
            Some(c) if z == zone::INDUSTRIAL && crate::freight::in_reach(c, self.sim.size, i) => {
                crate::freight::LOCAL_BIAS
            }
            _ => 0.0,
        };
        let rail = match self.rail {
            Some(c)
                if z == zone::INDUSTRIAL && crate::freight::in_rail_reach(c, self.sim.size, i) =>
            {
                crate::freight::RAIL_LOCAL_BIAS
            }
            _ => 0.0,
        };
        let resource = if z == zone::INDUSTRIAL
            && crate::industry::sector_at(&self.sim.resources, self.sim.size, i)
                != crate::industry::NONE
        {
            crate::industry::RESOURCE_BIAS
        } else {
            0.0
        };
        self.sim.district_rules.demand_bias(self.sim, i, z) + port + rail + resource
    }
    fn max_level(&self, i: usize) -> u8 {
        self.sim.district_rules.at(&self.sim.districts, i).max_level
    }
    fn tech_ok(&self, i: usize) -> bool {
        let sim = self.sim;
        let n = sim.size * sim.size;
        sim.stats.population >= crate::growth::TECH_POPULATION
            && sim
                .land_value
                .get(i)
                .is_some_and(|&v| v as f64 >= crate::growth::TECH_LAND_VALUE)
            && sim
                .coverage
                .get(civic::SCHOOL * n + i)
                .is_some_and(|&c| c as f64 >= crate::growth::TECH_SCHOOL)
    }
    fn dense_value(&self, i: usize) -> f64 {
        self.sim
            .district_rules
            .at(&self.sim.districts, i)
            .dense_value
    }
}

/// Autoroute régionale : deux cases de large, une chaussée par sens. Chaque case du tracé
/// reçoit sa jumelle à droite de l'axe suivi (y + 1 le long de x, x + 1 le long de y) ;
/// au coude d'un tracé en L, les deux. Même règle que widenPath (src/shared/roads.ts).
pub fn widen_path(path: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let mut out: Vec<(i64, i64)> = Vec::new();
    let mut add = |p: (i64, i64)| {
        if !out.contains(&p) {
            out.push(p);
        }
    };
    for (i, &t) in path.iter().enumerate() {
        add(t);
        let prev = if i > 0 { path.get(i - 1) } else { None };
        let next = path.get(i + 1);
        let along_x = |o: Option<&(i64, i64)>| o.is_some_and(|o| o.1 == t.1);
        let along_y = |o: Option<&(i64, i64)>| o.is_some_and(|o| o.0 == t.0);
        let lone = prev.is_none() && next.is_none();
        if lone || along_x(prev) || along_x(next) {
            add((t.0, t.1 + 1));
        }
        if along_y(prev) || along_y(next) {
            add((t.0 + 1, t.1));
        }
        if (along_x(prev) && along_y(next)) || (along_y(prev) && along_x(next)) {
            add((t.0 + 1, t.1 + 1));
        }
    }
    out
}

fn plan_line(a: (i64, i64), b: (i64, i64)) -> Vec<(i64, i64)> {
    let mut path = Vec::new();
    let dx = (b.0 - a.0).signum();
    let dy = (b.1 - a.1).signum();
    let x_first = (b.0 - a.0).abs() >= (b.1 - a.1).abs();
    let (mut x, mut y) = a;
    path.push((x, y));
    if x_first {
        while x != b.0 {
            x += dx;
            path.push((x, y));
        }
        while y != b.1 {
            y += dy;
            path.push((x, y));
        }
    } else {
        while y != b.1 {
            y += dy;
            path.push((x, y));
        }
        while x != b.0 {
            x += dx;
            path.push((x, y));
        }
    }
    path
}

fn plan_rect(a: (i64, i64), b: (i64, i64)) -> Vec<(i64, i64)> {
    let mut out = Vec::new();
    for y in a.1.min(b.1)..=a.1.max(b.1) {
        for x in a.0.min(b.0)..=a.0.max(b.0) {
            out.push((x, y));
        }
    }
    out
}

struct Edits {
    previous: Changes,
    changes: Changes,
}

impl Simulation {
    /// `terrain` : terrain imposé (ville de région), sinon tiré de la graine.
    pub fn new(seed: f64, size: usize, terrain_grid: Option<Vec<u8>>, game_id: String) -> Self {
        let n = size * size;
        let terrain_grid = terrain_grid.unwrap_or_else(|| generate_terrain(seed, size));
        let trees = generate_trees(seed, &terrain_grid, size);
        let resources = crate::industry::resource_map(seed, &terrain_grid, size);
        let mut sim = Simulation {
            profile: [0.0; 5],
            tick_count: 0,
            seed,
            size,
            terrain: terrain_grid,
            roads: vec![0; n],
            bridges: vec![0; n],
            trees,
            resources,
            zones: vec![0; n],
            nets: vec![0; n],
            structures: vec![0; n],
            services: vec![0; n],
            buildings: vec![0; n],
            modules: vec![0; n],
            districts: vec![0; n],
            district_rules: DistrictRules::default(),
            coverage: Vec::new(),
            land_value: Vec::new(),
            stats: CityStats::default(),
            demand: compute_demand(&CityStats::default(), &Default::default()),
            rng: Rng::new(seed * 7919.0 + 17.0),
            power: NetworkStats::default(),
            water: NetworkStats::default(),
            funds: START_FUNDS,
            game_id,
            budget: Budget::default(),
            population: Population::new(size, seed),
            history: Vec::new(),
            traffic: Traffic::new(size),
            sent_traffic_version: 0,
            life: CityLife::new(size, seed),
            sent_life_version: 0,
            region: RegionLink::new(size),
            grand: Default::default(),
            weather: Weather::new(size, seed),
            sent_weather_version: 0,
            transit: crate::transit::Transit::new(),
            progress: Default::default(),
            tourism: Default::default(),
            city_hall: Default::default(),
        };
        sim.coverage = compute_coverage(
            &sim.structures,
            &sim.modules,
            &sim.services,
            &sim.roads,
            size,
            None,
            &[100.0; CIVIC_STRUCTURES.len()],
        );
        sim.land_value = compute_land_value(&sim.coverage, size);
        let mut weather = std::mem::take(&mut sim.weather);
        weather.compute_now(&sim, 0);
        sim.weather = weather;
        sim.sent_weather_version = sim.weather.version;
        sim
    }

    /// Nouvelle ville dans une case de région : le terrain se raccorde à celui des voisines.
    pub fn for_region(ctx: RegionContext, seed: f64, size: usize, game_id: String) -> Self {
        let slot = ctx.slot as i64;
        let t = generate_region_terrain(ctx.region_seed, slot % 4, slot / 4, size);
        let mut sim = Simulation::new(seed, size, Some(t), game_id);
        sim.set_region(Some(ctx));
        sim
    }

    pub fn traffic_world(&self) -> TrafficWorld<'_> {
        TrafficWorld {
            size: self.size,
            roads: &self.roads,
            zones: &self.zones,
            buildings: &self.buildings,
            gates: &self.region.gate_jobs,
        }
    }

    pub fn set_region(&mut self, ctx: Option<RegionContext>) {
        self.region.ctx = ctx;
        self.update_services();
        self.population.mark_roads_dirty();
        self.update_stats();
    }

    /// Recalcule la demande après un réglage (tourisme…).
    pub fn refresh_demand(&mut self) {
        self.update_stats();
    }

    fn update_stats(&mut self) {
        let built = city_stats(&self.zones, &self.buildings);
        self.demand = compute_demand(
            &built,
            &self.region.regional_demand(&self.population.employees),
        );
        let fx = self.region.effect_demand();
        let gx = crate::grand::active_effects(self);
        let lx = crate::progress::landmark_effects(self);
        let tx = crate::tourism::visitors(self);
        let px = crate::freight::freight(self);
        let rx = crate::freight::rail(self);
        self.demand.r = (self.demand.r + fx.0 + gx.r + lx.r + tx.demand_r).clamp(-1.0, 1.0);
        self.demand.c = (self.demand.c + fx.1 + gx.c + lx.c + tx.demand_c).clamp(-1.0, 1.0);
        self.demand.i = (self.demand.i
            + fx.2
            + gx.i
            + self.city_hall.industry_demand()
            + px.demand_i
            + rx.demand_i)
            .clamp(-1.0, 1.0);
        if let Some(mood) = self.population.average_happiness {
            if self.demand.r > 0.0 {
                self.demand.r *= (mood / 60.0).max(0.2).min(1.0);
            }
        }
        self.stats = CityStats {
            population: self.population.people,
            ..built
        };
    }

    /// Recalcule l'électricité et l'eau de toute la carte.
    fn update_services(&mut self) {
        self.region.scan_borders(&self.roads, &self.nets);
        let grand_power = crate::grand::power_share(self);
        let extra = self
            .region
            .extra_supply(&self.roads, &self.nets, grand_power);
        let r = compute_services(
            &self.nets,
            &self.zones,
            &self.structures,
            &self.modules,
            self.size,
            &self.roads,
            extra.as_ref(),
            self.weather.wind_power,
        );
        self.services = r.service;
        self.power = r.power;
        crate::cityhall::refresh(self);
        self.water = r.water;
        let mut life = std::mem::take(&mut self.life);
        life.structures_changed(self);
        self.life = life;
        self.transit.roads_changed();
        self.refresh_transit();
        self.update_coverage();
        self.traffic.roads_changed();
    }

    /// Production des éoliennes d'après le vent de la semaine. Renvoie vrai si le courant
    /// a été recalculé.
    fn update_wind_power(&mut self, day: i64) -> bool {
        let air = self.weather.week_air(day);
        let f = wind_power_factor(air.speed);
        if f == self.weather.wind_power {
            return false;
        }
        self.weather.wind_power = f;
        let turbines = self
            .structures
            .iter()
            .any(|&v| structure_type(v) == st::WIND_TURBINE);
        if !turbines {
            return false;
        }
        self.refresh_power();
        true
    }

    /// Recalcule seulement l'électricité et l'eau (sans toucher au trafic ni aux lignes).
    fn refresh_power(&mut self) {
        let grand_power = crate::grand::power_share(self);
        let extra = self
            .region
            .extra_supply(&self.roads, &self.nets, grand_power);
        let r = compute_services(
            &self.nets,
            &self.zones,
            &self.structures,
            &self.modules,
            self.size,
            &self.roads,
            extra.as_ref(),
            self.weather.wind_power,
        );
        self.services = r.service;
        self.power = r.power;
        crate::cityhall::refresh(self);
        self.water = r.water;
        self.update_coverage();
    }

    /// Tracés et temps de parcours des lignes de transports en commun.
    pub fn refresh_transit(&mut self) {
        self.transit
            .refresh(&self.roads, &self.traffic.levels, self.size);
    }

    /// Trajets domicile-travail en voiture, une fois retirés ceux qui prennent les transports.
    fn car_commutes(&mut self) -> Vec<Commute> {
        let mut c = self.population.commutes();
        c.extend(self.region.incoming_commutes(self));
        self.refresh_transit();
        let per_tile = self.traffic.mean_tile_seconds(&self.roads);
        self.transit.assign(self.size, &mut c, per_tile);
        c
    }

    fn update_coverage(&mut self) {
        self.coverage = compute_coverage(
            &self.structures,
            &self.modules,
            &self.services,
            &self.roads,
            self.size,
            Some(&self.life.stock),
            &self.funding(),
        );
        self.update_land_value();
    }

    /// Financement de chaque service de `CIVIC_STRUCTURES` (en %).
    pub fn funding(&self) -> [f64; CIVIC_STRUCTURES.len()] {
        CIVIC_STRUCTURES.map(|t| self.city_hall.funding_of(t))
    }

    /// Après un agrandissement de l'hôtel de ville ou un changement de financement.
    pub fn update_after_hall_change(&mut self) {
        self.update_coverage();
        self.update_stats();
    }

    fn update_land_value(&mut self) {
        let mut v = compute_land_value(&self.coverage, self.size);
        self.life.adjust_land_value(&mut v);
        self.transit.adjust_land_value(self.size, &mut v);
        self.district_rules
            .adjust_land_value(&self.districts, &mut v);
        self.land_value = v;
    }

    /// Avance la simulation d'un jour.
    pub fn step(&mut self) -> (Snapshot, StepExtras) {
        let mut t = crate::clock::now_ms();
        let mut lap = |profile: &mut [f64; 5], k: usize| {
            let now = crate::clock::now_ms();
            profile[k] += now - t;
            t = now;
        };
        self.tick_count += 1;
        let samples = (self.size * self.size).div_ceil(16);
        let mut buildings = std::mem::take(&mut self.buildings);
        let mut trees = std::mem::take(&mut self.trees);
        let growth = {
            let input = GrowthInput {
                size: self.size,
                zones: &self.zones,
                roads: &self.roads,
                services: &self.services,
                land_value: &self.land_value,
            };
            let mut rng = std::mem::replace(&mut self.rng, Rng::from_u32(0));
            let rules = Rules {
                sim: self,
                port: crate::freight::active_center(self),
                rail: crate::freight::rail_center(self),
            };
            let demand = self.demand;
            let g = growth_step(
                &input,
                &mut buildings,
                &mut trees,
                &rules,
                &demand,
                &mut rng,
                samples,
            );
            self.rng = rng;
            g
        };
        self.buildings = buildings;
        self.trees = trees;
        lap(&mut self.profile, 0);

        let day = self.tick_count;
        let mut life = std::mem::take(&mut self.life);
        let life_out = life.step(self, day);
        self.life = life;
        if life_out.coverage_changed {
            self.update_coverage();
        } else if life_out.layers_changed {
            self.update_land_value();
        }
        let mut weather = std::mem::take(&mut self.weather);
        let (lost, ruined) = weather.step(self, day);
        self.weather = weather;
        let flood_damage = !lost.is_empty();
        let services_changed = day % 7 == 0 && self.update_wind_power(day);
        lap(&mut self.profile, 1);

        let mut pop = std::mem::take(&mut self.population);
        pop.step(self, day);
        self.population = pop;
        lap(&mut self.profile, 2);
        self.update_stats();
        lap(&mut self.profile, 3);

        let commutes = if self.traffic.cycle_due() {
            self.car_commutes()
        } else {
            Vec::new()
        };
        let mut traffic = std::mem::replace(&mut self.traffic, Traffic::new(0));
        {
            let w = self.traffic_world();
            traffic.tick(&w, &|| commutes.clone());
        }
        self.traffic = traffic;
        lap(&mut self.profile, 4);

        if is_month_start(self.tick_count) {
            self.close_month();
        }
        crate::progress::day(self);
        crate::tourism::day(self);
        let mut snap = self.snapshot();
        snap.journal = std::mem::take(&mut self.progress.fresh);
        if self.progress.advice_changed {
            snap.advice = Some(self.progress.advice.clone());
        }
        snap.building_changes = growth.building_changes;
        snap.building_changes.extend(life_out.building_changes);
        snap.building_changes.extend(lost);
        snap.tree_changes = growth.tree_changes;
        snap.events = self.life.events.clone();
        snap.events.extend(self.weather.events.iter().cloned());
        snap.ruin_changes = life_out.ruin_changes;
        snap.ruin_changes.extend(ruined);
        let mut extras = StepExtras {
            coverage: life_out.coverage_changed || life_out.layers_changed || services_changed,
            services: services_changed,
            ..Default::default()
        };
        if self.weather.version != self.sent_weather_version {
            self.sent_weather_version = self.weather.version;
            extras.flood = true;
        }
        if flood_damage {
            extras.life = true;
        }
        if self.life.version != self.sent_life_version {
            self.sent_life_version = self.life.version;
            extras.life = true;
        }
        if self.traffic.version != self.sent_traffic_version {
            self.sent_traffic_version = self.traffic.version;
            extras.traffic = true;
        }
        (snap, extras)
    }

    fn close_month(&mut self) {
        let report = self.budget.report(self);
        let pay = crate::grand::monthly_costs(self);
        let power_before = crate::grand::power_share(self);
        for (k, p) in pay.iter().enumerate() {
            self.grand.paid[k] += p;
        }
        // Une centrale régionale vient d'être terminée : son courant arrive.
        if crate::grand::power_share(self) != power_before {
            self.update_services();
        }
        self.funds += report.net;
        self.budget.last_report = Some(report);
        crate::cityhall::month(self);
        crate::progress::month(self);
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            tick: self.tick_count,
            funds: self.funds,
            last_month_net: self.budget.last_report.as_ref().map(|r| r.net),
            power: self.power,
            water: self.water,
            population: self.stats.population,
            jobs: self.stats.commercial_jobs + self.stats.industrial_jobs,
            demand: self.demand,
            traffic: self.traffic.stats,
            happiness: self.population.average_happiness,
            unemployed: self.population.unemployed,
            building_changes: Vec::new(),
            tree_changes: Vec::new(),
            fires: self.life.burning(),
            life_stats: self.life.stats,
            events: Vec::new(),
            ruin_changes: Vec::new(),
            weather: self.weather.info(self.tick_count),
            transit_riders: self.transit.riders,
            transit_version: self.transit.version,
            tier: self.progress.tier,
            hall_level: self.city_hall.level,
            journal: Vec::new(),
            advice: None,
            tourism_level: if crate::tourism::office_origin(self).is_some() {
                self.tourism.level.max(1)
            } else {
                0
            },
            freight: crate::freight::freight(self),
            rail: crate::freight::rail(self),
        }
    }

    pub fn inspect_tile(&mut self, x: i64, y: i64) -> Option<crate::population::TileReport> {
        let mut pop = std::mem::take(&mut self.population);
        let r = pop.inspect(self, x, y, self.tick_count);
        self.population = pop;
        r
    }

    // ---------------------------------------------------------------- sauvegarde

    pub fn layer(&self, name: &str) -> Option<&Vec<u8>> {
        Some(match name {
            "terrain" => &self.terrain,
            "roads" => &self.roads,
            "bridges" => &self.bridges,
            "trees" => &self.trees,
            "resources" => &self.resources,
            "zones" => &self.zones,
            "nets" => &self.nets,
            "structures" => &self.structures,
            "buildings" => &self.buildings,
            "modules" => &self.modules,
            "districts" => &self.districts,
            "fire" => &self.life.fire,
            "ruins" => &self.life.ruins,
            "garbage" => &self.life.garbage,
            "stock" => &self.life.stock,
            "flood" => &self.weather.flood,
            _ => return None,
        })
    }

    /// Remplace une grille de la carte (tests, débogage) puis recalcule ce qui en dépend.
    pub fn set_layer(&mut self, name: &str, data: &[u8]) -> bool {
        let ok = match self.layer_mut(name) {
            Some(g) if g.len() == data.len() => {
                g.copy_from_slice(data);
                true
            }
            _ => false,
        };
        if ok {
            if name == "terrain" {
                self.resources = crate::industry::resource_map(self.seed, &self.terrain, self.size);
            }
            self.update_services();
            self.population.mark_roads_dirty();
        }
        ok
    }

    fn layer_mut(&mut self, name: &str) -> Option<&mut Vec<u8>> {
        Some(match name {
            "terrain" => &mut self.terrain,
            "roads" => &mut self.roads,
            "bridges" => &mut self.bridges,
            "trees" => &mut self.trees,
            "zones" => &mut self.zones,
            "nets" => &mut self.nets,
            "structures" => &mut self.structures,
            "buildings" => &mut self.buildings,
            "modules" => &mut self.modules,
            "districts" => &mut self.districts,
            _ => return None,
        })
    }

    /// Métadonnées de la sauvegarde (sans les grilles ni la date d'enregistrement).
    pub fn save_meta(&self) -> SaveMeta {
        let rates = crate::districts::ZoneRates([
            Some(self.budget.tax_rates[0]),
            Some(self.budget.tax_rates[1]),
            Some(self.budget.tax_rates[2]),
        ]);
        SaveMeta {
            version: SAVE_VERSION,
            seed: self.seed,
            size: self.size,
            day: self.tick_count,
            funds: self.funds,
            tax_rates: rates,
            districts: Some(serde_json::to_value(&self.district_rules.list).unwrap_or_default()),
            game_id: self.game_id.clone(),
            summary: Some(serde_json::json!({ "population": self.stats.population })),
            region: self.region.ctx.as_ref().map(
                |c| serde_json::json!({ "id": c.region_id, "slot": c.slot, "name": c.city_name }),
            ),
            grand: self.grand.save(),
            weather: Some(self.weather.save.clone()),
            transit: self.transit.save(),
            progress: self.progress.save(),
            tourism: self.tourism.save(),
            city_hall: self.city_hall.save(),
        }
    }

    /// Recrée une partie depuis une sauvegarde. `layers` : grilles par nom.
    pub fn from_save(meta: &SaveMeta, layers: &[(String, Vec<u8>)]) -> Self {
        let mut sim = Simulation::new(meta.seed, meta.size, None, meta.game_id.clone());
        sim.tick_count = meta.day;
        sim.funds = meta.funds;
        sim.grand = crate::grand::GrandProjects::load(meta.grand.as_ref());
        sim.transit = crate::transit::Transit::load(meta.transit.as_ref());
        sim.progress = crate::progress::Progress::load(meta.progress.as_ref());
        sim.tourism = crate::tourism::Tourism::load(meta.tourism.as_ref());
        sim.city_hall = crate::cityhall::CityHall::load(meta.city_hall.as_ref());
        for (k, r) in meta.tax_rates.0.iter().enumerate() {
            if let Some(r) = r {
                sim.budget.set_tax_rate(k as u8 + 1, *r);
            }
        }
        for (name, grid) in layers {
            if !SAVED_LAYERS.contains(&name.as_str()) {
                continue;
            }
            if let Some(g) = sim.layer_mut(name) {
                if g.len() == grid.len() {
                    g.copy_from_slice(grid);
                }
            }
        }
        sim.resources = crate::industry::resource_map(sim.seed, &sim.terrain, sim.size);
        crate::grand::clear_legacy_sites(&mut sim.structures);
        for (name, grid) in layers {
            sim.life.load_layer(name, grid);
        }
        sim.life.rebuild_fill();
        let raw: Vec<RawDistrict> = meta
            .districts
            .as_ref()
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        sim.district_rules.load(&raw);
        sim.clean_district_map();
        sim.weather.load(meta.weather.as_ref());
        let week = sim.tick_count - sim.tick_count.rem_euclid(7);
        sim.weather.wind_power = wind_power_factor(sim.weather.week_air(week).speed);
        sim.update_services();
        if let Some((_, h)) = layers.iter().find(|(n, _)| n == "households") {
            sim.population.load_bytes(h);
        }
        sim.update_stats();
        let commutes = sim.car_commutes();
        let mut traffic = std::mem::replace(&mut sim.traffic, Traffic::new(0));
        traffic.compute_now(&sim.traffic_world(), &commutes);
        sim.traffic = traffic;
        let mut life = std::mem::take(&mut sim.life);
        life.compute_now(&sim);
        sim.life = life;
        sim.weather.load(meta.weather.as_ref());
        let mut weather = std::mem::take(&mut sim.weather);
        weather.compute_now(&sim, sim.tick_count);
        sim.weather = weather;
        sim.sent_weather_version = sim.weather.version;
        sim.update_land_value();
        sim
    }

    // ---------------------------------------------------------------- actions

    fn in_map(&self, t: &(i64, i64)) -> bool {
        in_bounds(t.0, t.1, self.size)
    }

    fn idx(&self, x: i64, y: i64) -> usize {
        y as usize * self.size + x as usize
    }

    pub fn build_road(&mut self, from: (i64, i64), to: (i64, i64), t: u8) -> ActionResult {
        let mut line = plan_line(from, to);
        if t == road::REGIONAL {
            line = widen_path(&line);
        }
        self.place_road(&line, t, 0, false)
    }

    /// Pose une voie le long d’un chemin de cases voisines.
    /// `style` : pont choisi pour les cases sur l'eau (0 = choisi d'office selon la longueur).
    /// `elevated` : outil pont / viaduc, tout le tracé hors des deux bouts est en l'air.
    pub fn build_road_path(
        &mut self,
        path: &[(i64, i64)],
        t: u8,
        style: u8,
        elevated: bool,
    ) -> ActionResult {
        if path
            .windows(2)
            .any(|w| (w[0].0 - w[1].0).abs() + (w[0].1 - w[1].1).abs() != 1)
        {
            return self.refuse("Tracé discontinu", 0.0);
        }
        self.place_road(path, t, style, elevated)
    }

    fn place_road(
        &mut self,
        path: &[(i64, i64)],
        t: u8,
        style: u8,
        elevated: bool,
    ) -> ActionResult {
        let path: Vec<_> = path.iter().copied().filter(|p| self.in_map(p)).collect();
        if path.is_empty() {
            return self.refuse("Hors de la carte", 0.0);
        }
        let style = style & 15;
        if elevated {
            let straight =
                path.iter().all(|p| p.0 == path[0].0) || path.iter().all(|p| p.1 == path[0].1);
            if !straight {
                return self.refuse("Un pont doit être droit", 0.0);
            }
            if path.len() < 3 {
                return self.refuse("Un pont fait au moins 3 cases", 0.0);
            }
            let ends = [path[0], path[path.len() - 1]];
            if ends
                .iter()
                .any(|&(x, y)| self.terrain[self.idx(x, y)] == terrain::WATER)
            {
                return self.refuse("Un pont s’appuie sur la terre ferme aux deux bouts", 0.0);
            }
        }
        if path
            .iter()
            .any(|&(x, y)| self.structures[self.idx(x, y)] != 0)
        {
            return self.refuse("Un bâtiment est sur le passage", 0.0);
        }
        let unit = road_spec(t).map(|s| s.cost).unwrap_or(0.0);
        let factor = BRIDGE_FACTOR * bridge_style_factor(style);
        // Valeur du calque des ponts pour chaque case (None : on n'y touche pas).
        let last = path.len() - 1;
        let marks: Vec<Option<u8>> = path
            .iter()
            .enumerate()
            .map(|(k, &(x, y))| {
                let wet = self.terrain[self.idx(x, y)] == terrain::WATER;
                if elevated {
                    Some(if k == 0 || k == last {
                        0
                    } else {
                        style | if wet { 0 } else { 128 }
                    })
                } else if wet {
                    Some(style)
                } else {
                    None
                }
            })
            .collect();
        let mut cost = 0.0;
        for (k, &(x, y)) in path.iter().enumerate() {
            let i = self.idx(x, y);
            let mark = marks[k];
            let bridge = mark.is_some_and(|m| m != 0 || self.terrain[i] == terrain::WATER);
            if self.roads[i] == t && mark.is_none_or(|m| m == self.bridges[i]) {
                continue;
            }
            cost += if bridge { unit * factor } else { unit };
        }
        if cost > self.funds {
            return self.refuse("Pas assez d’argent", cost);
        }
        let mut e = Self::edits();
        for (k, &(x, y)) in path.iter().enumerate() {
            let i = self.idx(x, y);
            self.set(&mut e, Layer::Roads, i, t);
            self.set(&mut e, Layer::Trees, i, 0);
            self.set(&mut e, Layer::Zones, i, 0);
            if let Some(m) = marks[k] {
                self.set(&mut e, Layer::Bridges, i, m);
            }
        }
        self.commit(e, cost, false)
    }

    pub fn bulldoze(&mut self, from: (i64, i64), to: (i64, i64)) -> ActionResult {
        let area: Vec<_> = plan_rect(from, to)
            .into_iter()
            .filter(|p| self.in_map(p))
            .collect();
        // Un bâtiment touché est démoli en entier (ordre de première rencontre, comme une Map).
        let mut buildings: Vec<(usize, Vec<(i64, i64)>)> = Vec::new();
        let mut grand_cost = 0.0;
        for &(x, y) in &area {
            let v = self.structures[self.idx(x, y)];
            let t = structure_type(v);
            if t == st::NONE {
                continue;
            }
            if t == st::LANDMARK {
                let kind = v & 15;
                let Some(o) = crate::progress::landmark_origin(&self.structures, self.size, kind)
                else {
                    continue;
                };
                let oi = self.idx(o.0, o.1);
                if buildings.iter().any(|b| b.0 == oi) {
                    continue;
                }
                grand_cost += crate::progress::landmark_spec(kind)
                    .map(|s| s.cost / 10.0)
                    .unwrap_or(0.0);
                buildings.push((oi, crate::progress::landmark_footprint(kind, o.0, o.1)));
                continue;
            }
            let o = structure_origin(v, x, y);
            let oi = self.idx(o.0, o.1);
            let fp = footprint(t, o.0, o.1);
            match buildings.iter_mut().find(|b| b.0 == oi) {
                Some(b) => b.1 = fp,
                None => buildings.push((oi, fp)),
            }
        }
        let net_tiles = area
            .iter()
            .filter(|&&(x, y)| self.nets[self.idx(x, y)] != 0)
            .count() as f64;
        let mut demolish = grand_cost;
        for (i, _) in &buildings {
            if let Some(spec) = structure_spec(structure_type(self.structures[*i])) {
                demolish += spec.cost / 10.0;
            }
        }
        let roads = area
            .iter()
            .filter(|&&(x, y)| self.roads[self.idx(x, y)] != 0)
            .count() as f64;
        let zones = area
            .iter()
            .filter(|&&(x, y)| self.zones[self.idx(x, y)] != 0)
            .count() as f64;
        let cost =
            roads * BULLDOZE_COST + zones * DEZONE_COST + net_tiles * BULLDOZE_NET_COST + demolish;
        if cost > self.funds {
            return self.refuse("Pas assez d’argent", cost);
        }
        let mut e = Self::edits();
        for &(x, y) in &area {
            let i = self.idx(x, y);
            self.set(&mut e, Layer::Roads, i, 0);
            self.set(&mut e, Layer::Bridges, i, 0);
            self.set(&mut e, Layer::Zones, i, 0);
            self.set(&mut e, Layer::Nets, i, 0);
        }
        for (origin, tiles) in &buildings {
            self.set(&mut e, Layer::Modules, *origin, 0);
            for &(x, y) in tiles {
                // Une emprise qui dépasse du bord tomberait hors du tableau, comme en TypeScript.
                let i = y * self.size as i64 + x;
                if i >= 0 && (i as usize) < self.structures.len() {
                    self.set(&mut e, Layer::Structures, i as usize, 0);
                }
            }
        }
        self.commit(e, cost, false)
    }

    pub fn zone(&mut self, from: (i64, i64), to: (i64, i64), z: u8) -> ActionResult {
        let area: Vec<_> = plan_rect(from, to)
            .into_iter()
            .filter(|p| {
                if !self.in_map(p) {
                    return false;
                }
                let i = self.idx(p.0, p.1);
                self.structures[i] == 0 && self.nets[i] & net::POWER_LINE == 0
            })
            .collect();
        let targets: Vec<_> = area
            .into_iter()
            .filter(|&(x, y)| {
                let i = self.idx(x, y);
                self.terrain[i] != terrain::WATER && self.roads[i] == 0 && self.zones[i] != z
            })
            .collect();
        let cost = targets.len() as f64 * zone_cost(z);
        if cost > self.funds {
            return self.refuse("Pas assez d’argent", cost);
        }
        let mut e = Self::edits();
        for &(x, y) in &targets {
            let i = self.idx(x, y);
            self.set(&mut e, Layer::Zones, i, z);
        }
        self.commit(e, cost, false)
    }

    pub fn lay_net(&mut self, bit: u8, from: (i64, i64), to: (i64, i64)) -> ActionResult {
        let path: Vec<_> = plan_line(from, to)
            .into_iter()
            .filter(|&(x, y)| can_lay_net(bit, x, y, &self.terrain, &self.structures, self.size))
            .collect();
        let unit = if bit == net::POWER_LINE {
            POWER_LINE_COST
        } else {
            WATER_PIPE_COST
        };
        let fresh = path
            .iter()
            .filter(|&&(x, y)| self.nets[self.idx(x, y)] & bit == 0)
            .count();
        let cost = fresh as f64 * unit;
        if cost > self.funds {
            return self.refuse("Pas assez d’argent", cost);
        }
        let mut e = Self::edits();
        for &(x, y) in &path {
            let i = self.idx(x, y);
            let v = self.nets[i] | bit;
            self.set(&mut e, Layer::Nets, i, v);
            if bit == net::POWER_LINE {
                self.set(&mut e, Layer::Zones, i, 0);
                self.set(&mut e, Layer::Trees, i, 0);
            }
        }
        self.commit(e, cost, false)
    }

    pub fn place_structure(&mut self, t: u8, at: (i64, i64)) -> ActionResult {
        let Some(spec) = structure_spec(t) else {
            return self.refuse("Bâtiment inconnu", 0.0);
        };
        if let Some(p) = placement_problem(
            t,
            at.0,
            at.1,
            &self.terrain,
            &self.roads,
            &self.structures,
            self.size,
        ) {
            return self.refuse(p, 0.0);
        }
        let cost = spec.cost;
        if cost > self.funds {
            return self.refuse("Pas assez d’argent", cost);
        }
        let mut e = Self::edits();
        let n = spec.size;
        for y in at.1 - 1..=at.1 + n {
            for x in at.0 - 1..=at.0 + n {
                if in_bounds(x, y, self.size) {
                    let i = self.idx(x, y);
                    self.set(&mut e, Layer::Trees, i, 0);
                }
            }
        }
        for (x, y) in footprint(t, at.0, at.1) {
            let i = self.idx(x, y);
            self.set(
                &mut e,
                Layer::Structures,
                i,
                encode_structure(t, x - at.0, y - at.1),
            );
            self.set(&mut e, Layer::Zones, i, 0);
            self.set(&mut e, Layer::Nets, i, 0);
            self.set(&mut e, Layer::Trees, i, 0);
        }
        self.commit(e, cost, false)
    }

    pub fn add_module(&mut self, at: (i64, i64), module: usize) -> ActionResult {
        if !self.in_map(&at) {
            return self.refuse("Hors de la carte", 0.0);
        }
        let v = self.structures[self.idx(at.0, at.1)];
        let t = structure_type(v);
        let cost = if let Some(spec) = civic_spec(t) {
            let Some(m) = spec.modules.get(module) else {
                return self.refuse("Module inconnu", 0.0);
            };
            m.cost
        } else if !utility_modules(t).is_empty() {
            let Some(m) = utility_modules(t).get(module) else {
                return self.refuse("Module inconnu", 0.0);
            };
            m.cost
        } else {
            return self.refuse("Pas de bâtiment à équiper ici", 0.0);
        };
        let o = structure_origin(v, at.0, at.1);
        let i = self.idx(o.0, o.1);
        let bits = self.modules[i];
        if bits & (1 << module) != 0 {
            return self.refuse("Module déjà installé", 0.0);
        }
        if cost > self.funds {
            return self.refuse("Pas assez d’argent", cost);
        }
        let mut e = Self::edits();
        self.set(&mut e, Layer::Modules, i, bits | (1 << module));
        let r = self.commit(e, cost, false);
        if r.ok && civic_spec(t).is_none() {
            // Filtres et stations : l'air et l'eau changent tout de suite.
            let mut life = std::mem::take(&mut self.life);
            life.compute_now(self);
            self.life = life;
            self.update_land_value();
        }
        r
    }

    /// Construit le monument de ce genre (débloqué par un palier), coin haut en `at`.
    pub fn place_landmark(&mut self, kind: u8, at: (i64, i64)) -> ActionResult {
        let Some(spec) = crate::progress::landmark_spec(kind) else {
            return self.refuse("Monument inconnu", 0.0);
        };
        if let Some(p) = crate::progress::placement_problem(self, kind, at.0, at.1) {
            return self.refuse(&p, 0.0);
        }
        if spec.cost > self.funds {
            return self.refuse("Pas assez d’argent", spec.cost);
        }
        let mut e = Self::edits();
        for y in at.1 - 1..=at.1 + spec.h {
            for x in at.0 - 1..=at.0 + spec.w {
                if in_bounds(x, y, self.size) {
                    let i = self.idx(x, y);
                    self.set(&mut e, Layer::Trees, i, 0);
                }
            }
        }
        let v = crate::progress::encode_landmark(kind);
        for (x, y) in crate::progress::landmark_footprint(kind, at.0, at.1) {
            let i = self.idx(x, y);
            self.set(&mut e, Layer::Structures, i, v);
            self.set(&mut e, Layer::Zones, i, 0);
            self.set(&mut e, Layer::Nets, i, 0);
        }
        let r = self.commit(e, spec.cost, false);
        if r.ok {
            let day = self.tick_count;
            self.progress.write(
                day,
                "monument",
                format!("{} : premières pierres", spec.name),
                format!(
                    "Les travaux ont coûté {} §. Les habitants du quartier saluent un bel ouvrage.",
                    spec.cost
                ),
            );
        }
        r
    }

    /// Contribution mensuelle de la ville à un grand projet (§ par mois).
    pub fn set_grand_pledge(&mut self, kind: u8, amount: f64) -> bool {
        self.grand.set_pledge(kind, amount)
    }

    // ---------------------------------------------------------------- transports en commun

    /// Prix et tracé d'une ligne avant de la créer.
    pub fn quote_line(&self, m: u8, stops: &[(i64, i64)]) -> crate::transit::LineQuote {
        self.transit.quote(&self.roads, self.size, m, stops)
    }

    /// Trace une ligne de bus, de tram ou de métro (arrêts sur des rues ou des avenues).
    pub fn create_line(&mut self, m: u8, stops: &[(i64, i64)], name: Option<&str>) -> ActionResult {
        let q = self.quote_line(m, stops);
        if !q.ok {
            return self.refuse(q.reason.as_deref().unwrap_or("Ligne impossible"), 0.0);
        }
        if q.cost > self.funds {
            return self.refuse("Pas assez d’argent", q.cost);
        }
        self.funds -= q.cost;
        self.transit.add_line(self.size, m, stops, name);
        self.refresh_transit();
        self.update_land_value();
        self.result(q.cost, Default::default())
    }

    /// Supprime une ligne (rien n'est remboursé).
    pub fn delete_line(&mut self, id: u32) -> bool {
        let ok = self.transit.delete_line(id);
        if ok {
            self.refresh_transit();
            self.update_land_value();
        }
        ok
    }

    // ---------------------------------------------------------------- quartiers

    pub fn paint_district(&mut self, from: (i64, i64), to: (i64, i64), id: u8) -> ActionResult {
        if id != 0 && self.district_rules.get(id as f64).is_none() {
            return self.refuse("Quartier inconnu", 0.0);
        }
        let mut e = Self::edits();
        for (x, y) in plan_rect(from, to) {
            if !in_bounds(x, y, self.size) {
                continue;
            }
            let i = self.idx(x, y);
            if id != 0 && self.terrain[i] == terrain::WATER {
                continue;
            }
            self.set(&mut e, Layer::Districts, i, id);
        }
        self.commit(e, 0.0, true)
    }

    pub fn create_district(&mut self, name: Option<&str>) -> Option<f64> {
        self.district_rules.create(name)
    }

    pub fn delete_district(&mut self, id: f64) -> Vec<i32> {
        if !self.district_rules.remove(id) {
            return Vec::new();
        }
        let mut changes = Vec::new();
        for i in 0..self.districts.len() {
            if self.districts[i] as f64 == id {
                self.districts[i] = 0;
                changes.extend([i as i32, 0]);
            }
        }
        self.update_land_value();
        changes
    }

    pub fn rename_district(&mut self, id: f64, name: &str) -> bool {
        self.district_rules.rename(id, name)
    }

    pub fn set_district_tax(&mut self, id: f64, z: u8, rate: Option<f64>) -> bool {
        // Impôts par quartier : niveau 5 de l'hôtel de ville (on peut toujours revenir au taux de la ville).
        if rate.is_some() && !self.city_hall.has(5) {
            return false;
        }
        self.district_rules.set_tax_rate(id, z, rate)
    }

    pub fn set_district_policy(&mut self, id: f64, policy: &str, on: bool) -> bool {
        let hall = policy_index(policy)
            .map(|k| policies()[k].hall)
            .unwrap_or(0);
        if on && !self.city_hall.has(hall) {
            return false;
        }
        let ok = self.district_rules.set_policy(id, policy, on);
        if ok {
            self.update_land_value();
        }
        ok
    }

    fn clean_district_map(&mut self) {
        for i in 0..self.districts.len() {
            let id = self.districts[i];
            if id != 0 && self.district_rules.get(id as f64).is_none() {
                self.districts[i] = 0;
            }
        }
    }

    pub fn set_tax_rate(&mut self, z: u8, rate: f64) {
        self.budget.set_tax_rate(z, rate);
    }

    // ---------------------------------------------------------------- annulation

    pub fn undo(&mut self) -> ActionResult {
        let Some(entry) = self.history.pop() else {
            return self.refuse("Rien à annuler", 0.0);
        };
        let mut changes: Changes = Default::default();
        for layer in ALL_LAYERS {
            let prev = &entry.previous[layer as usize];
            let mut k = prev.len() as i64 - 2;
            while k >= 0 {
                let i = prev[k as usize] as usize;
                let v = prev[k as usize + 1];
                self.grid_mut(layer)[i] = v as u8;
                changes[layer as usize].extend([i as i32, v]);
                k -= 2;
            }
        }
        self.funds += entry.cost;
        let d = Layer::Districts as usize;
        let mut k = 0;
        while k < changes[d].len() {
            let i = changes[d][k] as usize;
            if self.district_rules.get(self.districts[i] as f64).is_none() {
                self.districts[i] = 0;
                changes[d][k + 1] = 0;
            }
            k += 2;
        }
        self.update_services();
        self.population.mark_roads_dirty();
        self.result(-entry.cost, changes)
    }

    fn grid_mut(&mut self, layer: Layer) -> &mut Vec<u8> {
        match layer {
            Layer::Roads => &mut self.roads,
            Layer::Trees => &mut self.trees,
            Layer::Zones => &mut self.zones,
            Layer::Nets => &mut self.nets,
            Layer::Structures => &mut self.structures,
            Layer::Buildings => &mut self.buildings,
            Layer::Modules => &mut self.modules,
            Layer::Districts => &mut self.districts,
            Layer::Bridges => &mut self.bridges,
        }
    }

    fn edits() -> Edits {
        Edits {
            previous: Default::default(),
            changes: Default::default(),
        }
    }

    fn set(&mut self, e: &mut Edits, layer: Layer, i: usize, value: u8) {
        let old = self.grid_mut(layer)[i];
        if old == value {
            return;
        }
        e.previous[layer as usize].extend([i as i32, old as i32]);
        self.grid_mut(layer)[i] = value;
        e.changes[layer as usize].extend([i as i32, value as i32]);
        // Changer ou effacer la zone rase le bâtiment qui y avait poussé.
        if layer == Layer::Zones {
            let b = self.buildings[i];
            if b != 0 {
                e.previous[Layer::Buildings as usize].extend([i as i32, b as i32]);
                self.buildings[i] = 0;
                e.changes[Layer::Buildings as usize].extend([i as i32, 0]);
            }
        }
    }

    fn commit(&mut self, e: Edits, cost: f64, light: bool) -> ActionResult {
        let changed = e.changes.iter().any(|c| !c.is_empty());
        if !changed {
            return self.result(0.0, e.changes);
        }
        self.funds -= cost;
        self.history.push(HistoryEntry {
            previous: e.previous,
            cost,
        });
        if self.history.len() > HISTORY_LIMIT {
            self.history.remove(0);
        }
        if light {
            self.update_land_value();
            return self.result(cost, e.changes);
        }
        self.update_services();
        self.population.mark_roads_dirty();
        self.result(cost, e.changes)
    }

    fn result(&self, cost: f64, c: Changes) -> ActionResult {
        let [roads, trees, zones, nets, structures, buildings, modules, districts, bridges] = c;
        ActionResult {
            ok: true,
            reason: None,
            cost,
            funds: self.funds,
            road_changes: roads,
            tree_changes: trees,
            zone_changes: zones,
            net_changes: nets,
            structure_changes: structures,
            building_changes: buildings,
            module_changes: modules,
            district_changes: districts,
            bridge_changes: bridges,
        }
    }

    fn refuse(&self, reason: &str, cost: f64) -> ActionResult {
        ActionResult {
            ok: false,
            reason: Some(reason.to_string()),
            cost,
            funds: self.funds,
            road_changes: Vec::new(),
            tree_changes: Vec::new(),
            zone_changes: Vec::new(),
            net_changes: Vec::new(),
            structure_changes: Vec::new(),
            building_changes: Vec::new(),
            module_changes: Vec::new(),
            district_changes: Vec::new(),
            bridge_changes: Vec::new(),
        }
    }
}
