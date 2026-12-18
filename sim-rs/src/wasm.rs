//! Passerelle avec JavaScript. Les objets passent en JSON, les grilles en tableaux typés.

use wasm_bindgen::prelude::*;

use crate::consts::*;
use crate::region::{city_thumbnail, RegionContext};
use crate::sim::{SaveMeta, Simulation};

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = performance, js_name = now)]
    fn perf_now() -> f64;
}

pub fn performance_now() -> f64 {
    perf_now()
}

/// Comme JSON.stringify : -0 s'écrit 0.
fn positive_zeros(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Number(n) if n.as_f64() == Some(0.0) && n.is_f64() => {
            *v = serde_json::Value::from(0);
        }
        serde_json::Value::Array(a) => a.iter_mut().for_each(positive_zeros),
        serde_json::Value::Object(o) => o.values_mut().for_each(positive_zeros),
        _ => {}
    }
}

fn value<T: serde::Serialize>(v: &T) -> serde_json::Value {
    let mut v = serde_json::to_value(v).unwrap_or_default();
    positive_zeros(&mut v);
    v
}

fn json<T: serde::Serialize>(v: &T) -> String {
    value(v).to_string()
}

fn parse_ctx(text: &str) -> Result<Option<RegionContext>, JsError> {
    if text.is_empty() || text == "null" {
        return Ok(None);
    }
    serde_json::from_str(text)
        .map(Some)
        .map_err(|e| JsError::new(&format!("contexte de région illisible : {e}")))
}

/// La simulation d'une ville.
#[wasm_bindgen]
pub struct Engine {
    sim: Simulation,
}

#[wasm_bindgen]
impl Engine {
    /// Nouvelle partie isolée (carte de `size` cases, 128 par défaut).
    #[wasm_bindgen(constructor)]
    pub fn new(seed: f64, game_id: String, size: Option<usize>) -> Engine {
        Engine {
            sim: Simulation::new(seed, size.unwrap_or(MAP_SIZE), None, game_id),
        }
    }

    /// Nouvelle ville dans une case de région (contexte en JSON).
    #[wasm_bindgen(js_name = forRegion)]
    pub fn for_region(
        ctx: &str,
        seed: f64,
        game_id: String,
        size: Option<usize>,
    ) -> Result<Engine, JsError> {
        let ctx = parse_ctx(ctx)?.ok_or_else(|| JsError::new("contexte de région manquant"))?;
        Ok(Engine {
            sim: Simulation::for_region(ctx, seed, size.unwrap_or(MAP_SIZE), game_id),
        })
    }

    /// Recrée une partie depuis une sauvegarde : métadonnées en JSON, grilles mises bout à bout.
    #[wasm_bindgen(js_name = fromSave)]
    pub fn from_save(
        meta: &str,
        names: Vec<String>,
        data: &[u8],
        lengths: Vec<u32>,
    ) -> Result<Engine, JsError> {
        let meta: SaveMeta = serde_json::from_str(meta)
            .map_err(|e| JsError::new(&format!("sauvegarde illisible : {e}")))?;
        let mut layers = Vec::with_capacity(names.len());
        let mut at = 0usize;
        for (name, len) in names.into_iter().zip(lengths) {
            let end = (at + len as usize).min(data.len());
            layers.push((name, data[at..end].to_vec()));
            at = end;
        }
        Ok(Engine {
            sim: Simulation::from_save(&meta, &layers),
        })
    }

    #[wasm_bindgen(js_name = setRegion)]
    pub fn set_region(&mut self, ctx: &str) -> Result<(), JsError> {
        let ctx = parse_ctx(ctx)?;
        self.sim.set_region(ctx);
        Ok(())
    }

    #[wasm_bindgen(js_name = regionStatus)]
    pub fn region_status(&self) -> String {
        json(&self.sim.region.status(&self.sim))
    }

    #[wasm_bindgen(js_name = regionReport)]
    pub fn region_report(&self) -> String {
        json(&self.sim.region.report(&self.sim, self.sim.tick_count))
    }

    #[wasm_bindgen(js_name = regionThumb)]
    pub fn region_thumb(&self) -> Vec<u8> {
        city_thumbnail(&self.sim)
    }

    /// Copie d'une grille par nom (calques de la carte, services, couverture, vie, foyers…).
    pub fn layer(&self, name: &str) -> Option<Vec<u8>> {
        let s = &self.sim;
        Some(match name {
            "services" => s.services.clone(),
            "coverage" => s.coverage.clone(),
            "landValue" => s.land_value.clone(),
            "trafficLevels" => s.traffic.levels.clone(),
            "crime" => s.life.crime.clone(),
            "pollution" => s.life.pollution.clone(),
            "waterPollution" => s.life.water.clone(),
            "parks" => s.life.parks.clone(),
            "households" => s.population.to_bytes(),
            _ => s.layer(name)?.clone(),
        })
    }

    /// Remplace une grille de la carte (tests, console de débogage) puis recalcule réseaux et couverture.
    #[wasm_bindgen(js_name = setLayer)]
    pub fn set_layer(&mut self, name: &str, data: &[u8]) -> bool {
        self.sim.set_layer(name, data)
    }

    #[wasm_bindgen(js_name = carPathTiles)]
    pub fn car_path_tiles(&self) -> Vec<i32> {
        self.sim.traffic.car_paths.tiles.clone()
    }

    #[wasm_bindgen(js_name = carPathPeople)]
    pub fn car_path_people(&self) -> Vec<f32> {
        self.sim.traffic.car_paths.people.clone()
    }

    pub fn snapshot(&self) -> String {
        json(&self.sim.snapshot())
    }

    /// Avance d'un jour. Renvoie l'instantané en JSON, avec `extras` : grilles à renvoyer.
    pub fn step(&mut self) -> String {
        let (snap, extras) = self.sim.step();
        let mut v = value(&snap);
        v["extras"] = serde_json::json!({
            "coverage": extras.coverage,
            "life": extras.life,
            "traffic": extras.traffic,
            "flood": extras.flood,
            "services": extras.services,
        });
        v.to_string()
    }

    /// Temps cumulé (ms) par partie du jour depuis le dernier appel : croissance, vie,
    /// population, stats, trafic.
    pub fn profile(&mut self) -> Vec<f64> {
        let p = self.sim.profile.to_vec();
        self.sim.profile = [0.0; 5];
        p
    }

    /// Change l'argent de la ville (console de débogage, tests).
    #[wasm_bindgen(js_name = setFunds)]
    pub fn set_funds(&mut self, funds: f64) {
        self.sim.funds = funds;
    }

    pub fn tick(&self) -> f64 {
        self.sim.tick_count as f64
    }

    pub fn population(&self) -> f64 {
        self.sim.population.people
    }

    pub fn households(&self) -> usize {
        self.sim.population.count()
    }

    pub fn ignite(&mut self, tile: usize) -> bool {
        if tile >= self.sim.buildings.len() || self.sim.buildings[tile] == 0 {
            return false;
        }
        self.sim.life.fire[tile] = 1;
        true
    }

    /// Active ou coupe les catastrophes naturelles (crues, foudre).
    #[wasm_bindgen(js_name = setDisasters)]
    pub fn set_disasters(&mut self, on: bool) {
        self.sim.weather.save.disasters = on;
    }

    /// Déclenche une catastrophe dès demain : "flood" (crue) ou "storm" (tempête).
    #[wasm_bindgen(js_name = triggerDisaster)]
    pub fn trigger_disaster(&mut self, kind: &str) -> bool {
        let day = self.sim.tick_count;
        match kind {
            "flood" => self.sim.weather.trigger_flood(day),
            "storm" => self.sim.weather.trigger_storm(day),
            _ => return false,
        }
        true
    }

    /// Météo du jour, en JSON.
    pub fn weather(&self) -> String {
        json(&self.sim.weather.info(self.sim.tick_count))
    }

    pub fn inspect(&mut self, x: f64, y: f64) -> String {
        json(&self.sim.inspect_tile(x as i64, y as i64))
    }

    #[wasm_bindgen(js_name = buildRoad)]
    pub fn build_road(&mut self, fx: f64, fy: f64, tx: f64, ty: f64, t: u8) -> String {
        json(
            &self
                .sim
                .build_road((fx as i64, fy as i64), (tx as i64, ty as i64), t),
        )
    }

    /// Voie le long d'un chemin de cases : x0, y0, x1, y1…
    #[wasm_bindgen(js_name = buildRoadPath)]
    pub fn build_road_path(&mut self, xy: &[i32], t: u8, style: u8, elevated: bool) -> String {
        let path: Vec<(i64, i64)> = xy
            .chunks_exact(2)
            .map(|c| (c[0] as i64, c[1] as i64))
            .collect();
        json(&self.sim.build_road_path(&path, t, style, elevated))
    }

    pub fn bulldoze(&mut self, fx: f64, fy: f64, tx: f64, ty: f64) -> String {
        json(
            &self
                .sim
                .bulldoze((fx as i64, fy as i64), (tx as i64, ty as i64)),
        )
    }

    pub fn zone(&mut self, fx: f64, fy: f64, tx: f64, ty: f64, z: u8) -> String {
        json(
            &self
                .sim
                .zone((fx as i64, fy as i64), (tx as i64, ty as i64), z),
        )
    }

    #[wasm_bindgen(js_name = layNet)]
    pub fn lay_net(&mut self, bit: u8, fx: f64, fy: f64, tx: f64, ty: f64) -> String {
        json(
            &self
                .sim
                .lay_net(bit, (fx as i64, fy as i64), (tx as i64, ty as i64)),
        )
    }

    #[wasm_bindgen(js_name = placeStructure)]
    pub fn place_structure(&mut self, t: u8, x: f64, y: f64) -> String {
        json(&self.sim.place_structure(t, (x as i64, y as i64)))
    }

    #[wasm_bindgen(js_name = addModule)]
    pub fn add_module(&mut self, x: f64, y: f64, module: usize) -> String {
        json(&self.sim.add_module((x as i64, y as i64), module))
    }

    /// Prix et tracé d'une ligne de transports (mode 0 bus, 1 tram, 2 métro ; arrêts x, y à plat).
    #[wasm_bindgen(js_name = quoteLine)]
    pub fn quote_line(&self, mode: u8, stops: Vec<i32>) -> String {
        json(&self.sim.quote_line(mode, &pairs(&stops)))
    }

    /// Trace une ligne de transports en commun.
    #[wasm_bindgen(js_name = createLine)]
    pub fn create_line(&mut self, mode: u8, stops: Vec<i32>, name: Option<String>) -> String {
        json(&self.sim.create_line(mode, &pairs(&stops), name.as_deref()))
    }

    #[wasm_bindgen(js_name = deleteLine)]
    pub fn delete_line(&mut self, id: u32) -> bool {
        self.sim.delete_line(id)
    }

    #[wasm_bindgen(js_name = renameLine)]
    pub fn rename_line(&mut self, id: u32, name: &str) -> bool {
        self.sim.transit.rename_line(id, name)
    }

    /// Lignes, tracés et fréquentation, en JSON.
    #[wasm_bindgen(js_name = transitState)]
    pub fn transit_state(&self) -> String {
        json(&self.sim.transit.view())
    }

    /// Construit un monument débloqué par un palier (genre 0 hôtel de ville… 5 tour).
    #[wasm_bindgen(js_name = placeLandmark)]
    pub fn place_landmark(&mut self, kind: u8, x: f64, y: f64) -> String {
        json(&self.sim.place_landmark(kind, (x as i64, y as i64)))
    }

    /// Paliers, objectifs et monuments, en JSON.
    #[wasm_bindgen(js_name = progressStatus)]
    pub fn progress_status(&self) -> String {
        json(&crate::progress::Progress::status(&self.sim))
    }

    /// Tout le journal de la ville (articles du plus ancien au plus récent), en JSON.
    pub fn journal(&self) -> String {
        json(&self.sim.progress.journal)
    }

    /// Avis actuels des conseillers, en JSON.
    pub fn advice(&self) -> String {
        json(&crate::progress::advice(&self.sim))
    }

    /// Office du tourisme : niveaux, visiteurs, réglages, en JSON.
    #[wasm_bindgen(js_name = tourismStatus)]
    pub fn tourism_status(&self) -> String {
        json(&crate::tourism::status(&self.sim))
    }

    /// Agrandit l'office du tourisme d'un niveau.
    #[wasm_bindgen(js_name = upgradeTourism)]
    pub fn upgrade_tourism(&mut self) -> String {
        json(&crate::tourism::upgrade(&mut self.sim))
    }

    /// Taxe de séjour (§ par visiteur, de 0 à 0,5).
    #[wasm_bindgen(js_name = setTourismTax)]
    pub fn set_tourism_tax(&mut self, tax: f64) -> String {
        json(&crate::tourism::set_tax(&mut self.sim, tax))
    }

    /// Campagne de publicité (0 aucune, 1 régionale, 2 nationale).
    #[wasm_bindgen(js_name = setTourismCampaign)]
    pub fn set_tourism_campaign(&mut self, id: u8) -> String {
        json(&crate::tourism::set_campaign(&mut self.sim, id))
    }

    /// Lance un festival (0 fête de quartier, 1 festival d'été, 2 marché de Noël).
    #[wasm_bindgen(js_name = startFestival)]
    pub fn start_festival(&mut self, kind: u8) -> String {
        json(&crate::tourism::start_festival(&mut self.sim, kind))
    }

    /// Contribution mensuelle de la ville à un grand projet.
    #[wasm_bindgen(js_name = setGrandPledge)]
    pub fn set_grand_pledge(&mut self, kind: u8, amount: f64) -> bool {
        self.sim.set_grand_pledge(kind, amount)
    }

    /// État des grands projets vus de la ville, en JSON.
    #[wasm_bindgen(js_name = grandStatus)]
    pub fn grand_status(&self) -> String {
        json(&crate::grand::statuses(&self.sim))
    }

    /// Hôtel de ville : niveaux, impôts par classe, services, emprunts, taxe pollution (JSON).
    #[wasm_bindgen(js_name = cityHallStatus)]
    pub fn city_hall_status(&self) -> String {
        json(&crate::cityhall::status(&self.sim))
    }

    /// Action sur l'hôtel de ville. Renvoie `{ ok, reason?, status }` en JSON.
    #[wasm_bindgen(js_name = cityHallAction)]
    pub fn city_hall_action(&mut self, action: &str, a: f64, b: Option<f64>) -> String {
        use crate::cityhall as h;
        let sim = &mut self.sim;
        let r: Result<(), String> = match action {
            "upgrade" => h::upgrade(sim).map(|_| ()),
            "classRate" => h::set_class_rate(sim, a as usize, b)
                .then_some(())
                .ok_or_else(|| "Débloqué au niveau 2".into()),
            "funding" => h::set_funding(sim, a as u8, b.unwrap_or(100.0))
                .then_some(())
                .ok_or_else(|| "Débloqué au niveau 3".into()),
            "borrow" => h::borrow(sim, a as u8).map(|_| ()),
            "repay" => h::repay(sim, a as usize).map(|_| ()),
            "pollutionTax" => h::set_pollution_tax(sim, a as u8)
                .then_some(())
                .ok_or_else(|| "Débloqué au niveau 5".into()),
            _ => Err("Action inconnue".into()),
        };
        json(&serde_json::json!({
            "ok": r.is_ok(),
            "reason": r.err(),
            "funds": self.sim.funds,
            "status": crate::cityhall::status(&self.sim),
        }))
    }

    pub fn undo(&mut self) -> String {
        json(&self.sim.undo())
    }

    #[wasm_bindgen(js_name = paintDistrict)]
    pub fn paint_district(&mut self, fx: f64, fy: f64, tx: f64, ty: f64, id: u8) -> String {
        json(
            &self
                .sim
                .paint_district((fx as i64, fy as i64), (tx as i64, ty as i64), id),
        )
    }

    #[wasm_bindgen(js_name = districtInfo)]
    pub fn district_info(&self) -> String {
        json(&self.sim.district_rules.info(&self.sim))
    }

    #[wasm_bindgen(js_name = createDistrict)]
    pub fn create_district(&mut self, name: Option<String>) -> Option<f64> {
        self.sim.create_district(name.as_deref())
    }

    #[wasm_bindgen(js_name = deleteDistrict)]
    pub fn delete_district(&mut self, id: f64) -> Vec<i32> {
        self.sim.delete_district(id)
    }

    #[wasm_bindgen(js_name = renameDistrict)]
    pub fn rename_district(&mut self, id: f64, name: &str) -> bool {
        self.sim.rename_district(id, name)
    }

    #[wasm_bindgen(js_name = setDistrictTax)]
    pub fn set_district_tax(&mut self, id: f64, z: u8, rate: Option<f64>) -> bool {
        self.sim.set_district_tax(id, z, rate)
    }

    #[wasm_bindgen(js_name = setDistrictPolicy)]
    pub fn set_district_policy(&mut self, id: f64, policy: &str, on: bool) -> bool {
        self.sim.set_district_policy(id, policy, on)
    }

    /// Prévision du mois, bilan du dernier mois et taux, en JSON.
    pub fn budget(&self) -> String {
        let s = &self.sim;
        json(&serde_json::json!({
            "forecast": s.budget.report(s),
            "last": s.budget.last_report,
            "taxRates": crate::districts::ByZone(s.budget.tax_rates),
        }))
    }

    #[wasm_bindgen(js_name = setTaxRate)]
    pub fn set_tax_rate(&mut self, z: u8, rate: f64) {
        self.sim.set_tax_rate(z, rate);
    }

    /// Métadonnées de la sauvegarde en JSON (les grilles se lisent avec `layer`).
    #[wasm_bindgen(js_name = saveMeta)]
    pub fn save_meta(&self) -> String {
        json(&self.sim.save_meta())
    }

    /// Sans limite de temps par jour pour le trafic (résultats reproductibles, pour les tests).
    #[wasm_bindgen(js_name = setTimeBudget)]
    pub fn set_time_budget(&mut self, on: bool) {
        self.sim.traffic.time_budget = on;
    }
}

/// Terrain et forêts d'une partie isolée, pour comparer avec `src/sim/mapgen.ts`.
#[wasm_bindgen(js_name = generateMap)]
pub fn generate_map(seed: f64, size: usize) -> Vec<u8> {
    let t = crate::mapgen::generate_terrain(seed, size);
    let trees = crate::mapgen::generate_trees(seed, &t, size);
    [t, trees].concat()
}

/// Terrain d'une ville de région, pour comparer avec `src/sim/mapgen.ts`.
#[wasm_bindgen(js_name = generateRegionMap)]
pub fn generate_region_map(seed: f64, cx: i32, cy: i32, size: usize) -> Vec<u8> {
    crate::mapgen::generate_region_terrain(seed, cx as i64, cy as i64, size)
}

/// `Math.tanh` du moteur, pour vérifier qu'il calcule comme JavaScript.
#[wasm_bindgen(js_name = engineTanh)]
pub fn engine_tanh(x: f64) -> f64 {
    crate::js::tanh(x)
}

/// [x0, y0, x1, y1…] → [(x0, y0), (x1, y1)…].
fn pairs(flat: &[i32]) -> Vec<(i64, i64)> {
    flat.chunks_exact(2)
        .map(|c| (c[0] as i64, c[1] as i64))
        .collect()
}
