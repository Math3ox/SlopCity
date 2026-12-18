//! Lien de la ville jouée avec sa région : frontières, accords d'échange, emplois chez
//! les voisins (« portes » sur les routes qui franchissent la frontière), commerce.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::civic::{civic_buildings, civic_problem};
use crate::consts::*;
use crate::growth::RegionalDemand;
use crate::js::round;
use crate::sim::Simulation;
use crate::traffic::label_components;
use crate::utilities::{ExtraSupply, NetworkStats};

pub const NEIGHBOR_JOB_SHARE: f64 = 0.6;
pub const NEIGHBOR_WORKER_SHARE: f64 = 0.5;
const TRADE_STREET: (f64, f64) = (10.0, 25.0);
const TRADE_HIGHWAY: (f64, f64) = (20.0, 50.0);
const TRADE_REGIONAL: (f64, f64) = (30.0, 80.0);
/// Écart toléré (en cases, le long de la frontière) entre deux autoroutes qui se raccordent.
pub const CROSSING_TOLERANCE: i64 = 3;
const TRADE_MAX: (f64, f64) = (40.0, 100.0);
const LANDFILL_SPARE: f64 = 300.0;
pub const GARBAGE_PER_TILE_DAY: f64 = 0.75;

/// Côtés dans l'ordre n, e, s, o.
pub const SIDES: [&str; 4] = ["n", "e", "s", "o"];

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct BorderLinks {
    pub road: u8,
    pub power: bool,
    pub water: bool,
}

/// Une valeur par côté, écrite `{ n, e, s, o }`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct BySide<T> {
    pub n: T,
    pub e: T,
    pub s: T,
    pub o: T,
}

impl<T> BySide<T> {
    pub fn get(&self, k: usize) -> &T {
        match k {
            0 => &self.n,
            1 => &self.e,
            2 => &self.s,
            _ => &self.o,
        }
    }
    pub fn get_mut(&mut self, k: usize) -> &mut T {
        match k {
            0 => &mut self.n,
            1 => &mut self.e,
            2 => &mut self.s,
            _ => &mut self.o,
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct NeighborSummary {
    pub unemployed: f64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct NeighborInfo {
    pub slot: f64,
    pub summary: Option<NeighborSummary>,
    #[serde(rename = "availableJobs")]
    pub available_jobs: f64,
    /// Points de passage des autoroutes de la voisine sur la frontière commune (position le
    /// long de la frontière, même repère des deux côtés), ou accès d'un grand projet.
    #[serde(default)]
    pub crossings: Vec<f64>,
    /// Grand projet qui occupe la case voisine, s'il y en a un.
    #[serde(default)]
    pub project: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Deal {
    pub id: String,
    pub resource: String,
    pub seller: f64,
    pub buyer: f64,
    pub amount: f64,
    pub price: f64,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct EffectDemand {
    pub r: Option<f64>,
    pub c: Option<f64>,
    pub i: Option<f64>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RegionEffect {
    pub demand: Option<EffectDemand>,
    pub monthly: Option<f64>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct Neighbors {
    pub n: Option<NeighborInfo>,
    pub e: Option<NeighborInfo>,
    pub s: Option<NeighborInfo>,
    pub o: Option<NeighborInfo>,
}

impl Neighbors {
    fn get(&self, k: usize) -> Option<&NeighborInfo> {
        match k {
            0 => self.n.as_ref(),
            1 => self.e.as_ref(),
            2 => self.s.as_ref(),
            _ => self.o.as_ref(),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
pub struct RegionContext {
    #[serde(rename = "regionId")]
    pub region_id: String,
    #[serde(rename = "regionSeed")]
    pub region_seed: f64,
    pub slot: f64,
    #[serde(rename = "cityName")]
    pub city_name: String,
    #[serde(default)]
    pub neighbors: Neighbors,
    #[serde(default)]
    pub deals: Vec<Deal>,
    #[serde(default)]
    pub effects: Vec<RegionEffect>,
    /// Grands projets de la région (voir `grand`).
    #[serde(default)]
    pub projects: Vec<crate::grand::RegionProject>,
    /// Habitants des autres villes de la région.
    #[serde(rename = "regionPopulation", default)]
    pub region_population: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct DealStatus {
    pub deal: Deal,
    pub selling: bool,
    pub active: bool,
    pub note: String,
    pub monthly: f64,
}

#[derive(Serialize)]
pub struct Trade {
    pub c: f64,
    pub i: f64,
}

#[derive(Serialize)]
pub struct Regional {
    pub jobs: f64,
    pub workers: f64,
}

#[derive(Serialize)]
pub struct Spare {
    pub power: f64,
    pub water: f64,
    pub garbage: f64,
}

#[derive(Serialize)]
pub struct RegionStatus {
    pub links: BySide<BorderLinks>,
    pub trade: Trade,
    pub regional: Regional,
    #[serde(rename = "commutersOut")]
    pub commuters_out: BySide<f64>,
    /// Travailleurs des villes voisines qui viennent travailler ici.
    #[serde(rename = "commutersIn")]
    pub commuters_in: f64,
    pub deals: Vec<DealStatus>,
    pub spare: Spare,
}

#[derive(Serialize)]
pub struct CitySummary {
    pub day: f64,
    pub population: f64,
    pub jobs: f64,
    pub funds: f64,
    pub unemployed: f64,
    #[serde(rename = "openJobs")]
    pub open_jobs: f64,
    #[serde(rename = "commutersOut")]
    pub commuters_out: BySide<f64>,
    pub power: NetworkStats,
    pub water: NetworkStats,
    #[serde(rename = "garbageCapacity")]
    pub garbage_capacity: f64,
}

/// Grand projet financé par la ville, pour le fichier de région.
#[derive(Serialize)]
pub struct ProjectReport {
    #[serde(rename = "type")]
    pub key: &'static str,
    /// Total versé par la ville.
    pub paid: f64,
}

#[derive(Serialize)]
pub struct RegionReportMeta {
    pub summary: CitySummary,
    pub links: BySide<BorderLinks>,
    /// Points de passage des autoroutes sur chaque frontière (voir `RegionLink::crossings`).
    pub crossings: BySide<Vec<u32>>,
    pub projects: Vec<ProjectReport>,
}

/// Cases du bord d'un côté de la carte.
pub fn border_tiles(side: usize, size: usize) -> Vec<usize> {
    (0..size)
        .map(|k| match side {
            0 => k,
            2 => (size - 1) * size + k,
            3 => k * size,
            _ => k * size + size - 1,
        })
        .collect()
}

/// Dit, case par case, si un voisin peut encore ramasser les ordures ce jour-là.
pub struct GarbageExporter {
    reach: HashSet<i32>,
    comps: Vec<i32>,
    quota: f64,
    used: f64,
}

impl GarbageExporter {
    pub fn take(&mut self, sim: &Simulation, tile: usize) -> bool {
        if self.used >= self.quota {
            return false;
        }
        let a = sim.traffic.access_of(&sim.traffic_world(), tile);
        if a < 0 || !self.reach.contains(&self.comps[a as usize]) {
            return false;
        }
        self.used += 1.0;
        true
    }
}

pub struct RegionLink {
    pub ctx: Option<RegionContext>,
    pub links: BySide<BorderLinks>,
    /// Positions le long de chaque frontière où passe une autoroute (régionale ou non).
    pub crossings: BySide<Vec<u32>>,
    gates: BySide<Vec<usize>>,
    pub gate_jobs: Vec<u16>,
    size: usize,
}

impl Default for RegionLink {
    fn default() -> Self {
        RegionLink::new(0)
    }
}

impl RegionLink {
    /// Côté de la ville jouée qui touche le grand projet de cette clé, s'il est voisin direct.
    pub fn project_side(&self, key: &str) -> Option<usize> {
        let ctx = self.ctx.as_ref()?;
        (0..4).find(|&s| {
            ctx.neighbors
                .get(s)
                .is_some_and(|n| n.project.as_deref() == Some(key))
        })
    }

    /// Une autoroute régionale de la ville rejoint-elle l'accès du grand projet voisin
    /// (milieu de la frontière commune) ?
    pub fn reaches_project(&self, key: &str) -> bool {
        let Some(side) = self.project_side(key) else {
            return false;
        };
        let access = (self.size / 2) as i64;
        self.links.get(side).road == 3
            && self
                .crossings
                .get(side)
                .iter()
                .any(|&c| (c as i64 - access).abs() <= CROSSING_TOLERANCE)
    }

    pub fn new(size: usize) -> Self {
        RegionLink {
            ctx: None,
            links: BySide::default(),
            crossings: BySide::default(),
            gates: BySide::default(),
            gate_jobs: vec![0; size * size],
            size,
        }
    }

    fn deals(&self, resource: &str, selling: bool) -> Vec<&Deal> {
        let Some(ctx) = &self.ctx else {
            return Vec::new();
        };
        ctx.deals
            .iter()
            .filter(|d| {
                d.resource == resource && (if selling { d.seller } else { d.buyer }) == ctx.slot
            })
            .collect()
    }

    fn side_of(&self, deal: &Deal) -> Option<usize> {
        let ctx = self.ctx.as_ref()?;
        let other = if deal.seller == ctx.slot {
            deal.buyer
        } else {
            deal.seller
        };
        (0..4).find(|&s| ctx.neighbors.get(s).is_some_and(|n| n.slot == other))
    }

    fn connected(&self, resource: &str, side: usize) -> bool {
        let l = self.links.get(side);
        match resource {
            "power" => l.power,
            "water" => l.water,
            _ => l.road > 0,
        }
    }

    /// Relit les bords de la carte. À appeler après chaque action du joueur.
    pub fn scan_borders(&mut self, roads: &[u8], nets: &[u8]) {
        let size = self.size;
        for side in 0..4 {
            let mut link = BorderLinks::default();
            let mut gates = Vec::new();
            let mut crossings = Vec::new();
            let mut prev_motorway = false;
            for (along, i) in border_tiles(side, size).into_iter().enumerate() {
                let r = roads[i];
                if r != 0 {
                    gates.push(i);
                    let kind = if r == road::REGIONAL {
                        3
                    } else if r == road::HIGHWAY || r == road::RAMP {
                        2
                    } else {
                        1
                    };
                    link.road = link.road.max(kind);
                }
                // Un point de passage par tronçon d'autoroute qui touche la frontière.
                if is_motorway(r) && !prev_motorway {
                    crossings.push(along as u32);
                }
                prev_motorway = is_motorway(r);
                let net_bits = nets[i]
                    | if serves_buildings(r) {
                        net::POWER_LINE | net::WATER_PIPE
                    } else {
                        0
                    };
                if net_bits & net::POWER_LINE != 0 {
                    link.power = true;
                }
                if net_bits & net::WATER_PIPE != 0 {
                    link.water = true;
                }
            }
            *self.links.get_mut(side) = link;
            *self.gates.get_mut(side) = gates;
            *self.crossings.get_mut(side) = crossings;
        }
        self.update_gate_jobs();
    }

    fn update_gate_jobs(&mut self) {
        self.gate_jobs.fill(0);
        let Some(ctx) = &self.ctx else { return };
        for side in 0..4 {
            let gates = self.gates.get(side);
            let Some(n) = ctx.neighbors.get(side) else {
                continue;
            };
            if n.summary.is_none() || gates.is_empty() {
                continue;
            }
            let total = (n.available_jobs * NEIGHBOR_JOB_SHARE).floor();
            let each = (total / gates.len() as f64).floor().min(65535.0);
            for &g in gates {
                self.gate_jobs[g] = crate::js::to_u16(each);
            }
        }
    }

    /// Électricité et eau achetées ou vendues, pour `compute_services`.
    /// `grand_power` : courant des centrales régionales, reçu par toute ligne (ou rue) qui
    /// touche un bord de la carte.
    pub fn extra_supply(
        &self,
        roads: &[u8],
        nets: &[u8],
        grand_power: f64,
    ) -> Option<(ExtraSupply, ExtraSupply)> {
        self.ctx.as_ref()?;
        let net_at = |i: usize| {
            nets[i]
                | if serves_buildings(roads[i]) {
                    net::POWER_LINE | net::WATER_PIPE
                } else {
                    0
                }
        };
        let one = |resource: &str| {
            let bit = if resource == "power" {
                net::POWER_LINE
            } else {
                net::WATER_PIPE
            };
            let mut sources = Vec::new();
            let mut imported = 0.0;
            for d in self.deals(resource, false) {
                let Some(side) = self.side_of(d) else {
                    continue;
                };
                if !self.connected(resource, side) {
                    continue;
                }
                imported += d.amount;
                for i in border_tiles(side, self.size) {
                    if net_at(i) & bit != 0 {
                        sources.push(i);
                    }
                }
            }
            if resource == "power" && grand_power > 0.0 {
                for side in 0..4 {
                    for i in border_tiles(side, self.size) {
                        if net_at(i) & bit != 0 && !sources.contains(&i) {
                            sources.push(i);
                        }
                    }
                }
                if !sources.is_empty() {
                    imported += grand_power;
                }
            }
            let mut exported = 0.0;
            for d in self.deals(resource, true) {
                if let Some(side) = self.side_of(d) {
                    if self.connected(resource, side) {
                        exported += d.amount;
                    }
                }
            }
            ExtraSupply {
                sources,
                imported,
                exported,
            }
        };
        Some((one("power"), one("water")))
    }

    /// Demande apportée par la région et par les routes vers l'extérieur.
    pub fn regional_demand(&self, employees: &[u16]) -> RegionalDemand {
        let mut trade = (0.0, 0.0);
        for side in 0..4 {
            let r = self.links.get(side).road;
            if r == 0 {
                continue;
            }
            let t = match r {
                3 => TRADE_REGIONAL,
                2 => TRADE_HIGHWAY,
                _ => TRADE_STREET,
            };
            trade.0 += t.0;
            trade.1 += t.1;
        }
        let mut out = RegionalDemand {
            jobs: 0.0,
            workers: 0.0,
            trade_c: TRADE_MAX.0.min(trade.0),
            trade_i: TRADE_MAX.1.min(trade.1),
        };
        let Some(ctx) = &self.ctx else { return out };
        for side in 0..4 {
            let Some(n) = ctx.neighbors.get(side) else {
                continue;
            };
            let Some(summary) = &n.summary else { continue };
            if self.links.get(side).road == 0 {
                continue;
            }
            out.workers += summary.unemployed * NEIGHBOR_WORKER_SHARE;
        }
        for (i, &g) in self.gate_jobs.iter().enumerate() {
            if g != 0 {
                out.jobs += (g as f64 - employees[i] as f64).max(0.0);
            }
        }
        out
    }

    pub fn effect_demand(&self) -> (f64, f64, f64) {
        let mut d = (0.0, 0.0, 0.0);
        if let Some(ctx) = &self.ctx {
            for e in &ctx.effects {
                if let Some(dm) = &e.demand {
                    d.0 += dm.r.unwrap_or(0.0);
                    d.1 += dm.c.unwrap_or(0.0);
                    d.2 += dm.i.unwrap_or(0.0);
                }
            }
        }
        d
    }

    pub fn effect_monthly(&self) -> f64 {
        self.ctx
            .as_ref()
            .map(|c| {
                c.effects
                    .iter()
                    .map(|e| e.monthly.unwrap_or(0.0))
                    .fold(0.0, |a: f64, b: f64| a + b)
            })
            .unwrap_or(0.0)
    }

    // ------------------------------------------------------------------ ordures

    fn working_landfills(&self, sim: &Simulation, stock: &[u8]) -> Vec<(usize, bool)> {
        civic_buildings(&sim.structures, &sim.modules, self.size)
            .into_iter()
            .filter(|b| {
                b.t == st::LANDFILL
                    && civic_problem(
                        b,
                        &sim.services,
                        &sim.roads,
                        self.size,
                        Some(stock),
                        &sim.modules,
                    )
                    .is_none()
            })
            .map(|b| {
                (
                    b.y as usize * self.size + b.x as usize,
                    b.modules & INCINERATOR != 0,
                )
            })
            .collect()
    }

    pub fn garbage_capacity(&self, sim: &Simulation, stock: &[u8]) -> f64 {
        self.working_landfills(sim, stock)
            .iter()
            .map(|&(_, burns)| {
                if burns {
                    LANDFILL_SPARE * 2.0
                } else {
                    LANDFILL_SPARE
                }
            })
            .fold(0.0, |a: f64, b: f64| a + b)
    }

    fn garbage_sold(&self, sim: &Simulation, stock: &[u8]) -> f64 {
        self.deal_statuses(sim, stock)
            .iter()
            .filter(|s| s.selling && s.active && s.deal.resource == "garbage")
            .map(|s| s.deal.amount)
            .fold(0.0, |a: f64, b: f64| a + b)
    }

    /// Ordures reçues des voisins chaque jour : (décharge où les vider, unités).
    pub fn garbage_imports(&self, sim: &Simulation, stock: &[u8]) -> Option<(usize, f64)> {
        let sold = self.garbage_sold(sim, stock);
        if sold == 0.0 {
            return None;
        }
        let dump = self.working_landfills(sim, stock).first().copied()?;
        Some((dump.0, sold * GARBAGE_PER_TILE_DAY))
    }

    pub fn garbage_exporter(&self, sim: &Simulation, stock: &[u8]) -> Option<GarbageExporter> {
        let statuses: Vec<DealStatus> = self
            .deal_statuses(sim, stock)
            .into_iter()
            .filter(|s| !s.selling && s.active && s.deal.resource == "garbage")
            .collect();
        if statuses.is_empty() {
            return None;
        }
        let comps = label_components(&sim.roads, self.size);
        let mut reach = HashSet::new();
        let mut quota = 0.0;
        for s in &statuses {
            let Some(side) = self.side_of(&s.deal) else {
                continue;
            };
            for &g in self.gates.get(side) {
                reach.insert(comps[g]);
            }
            quota += s.deal.amount;
        }
        Some(GarbageExporter {
            reach,
            comps,
            quota,
            used: 0.0,
        })
    }

    // ------------------------------------------------------------------ accords et budget

    pub fn deal_statuses(&self, sim: &Simulation, stock: &[u8]) -> Vec<DealStatus> {
        let Some(ctx) = &self.ctx else {
            return Vec::new();
        };
        ctx.deals
            .iter()
            .map(|deal| {
                let selling = deal.seller == ctx.slot;
                let base = |active: bool, note: &str, monthly: f64| DealStatus {
                    deal: deal.clone(),
                    selling,
                    active,
                    note: note.to_string(),
                    monthly,
                };
                let Some(side) = self.side_of(deal) else {
                    return base(false, "Ville voisine introuvable", 0.0);
                };
                if !self.connected(&deal.resource, side) {
                    let link = match deal.resource.as_str() {
                        "power" => "une ligne électrique ou une rue",
                        "water" => "un tuyau ou une rue",
                        _ => "une route",
                    };
                    return base(false, &format!("Il faut {link} jusqu’à la frontière"), 0.0);
                }
                let mut amount = deal.amount;
                let mut note = "";
                if selling && deal.resource != "garbage" {
                    let stats = if deal.resource == "power" {
                        &sim.power
                    } else {
                        &sim.water
                    };
                    let exported = stats.exported.unwrap_or(0.0);
                    let asked: f64 = self
                        .deals(&deal.resource, true)
                        .iter()
                        .map(|d| d.amount)
                        .fold(0.0, |a: f64, b: f64| a + b);
                    if asked > 0.0 && exported < asked {
                        amount = ((deal.amount * exported) / asked).floor();
                        note = if amount != 0.0 {
                            "Production insuffisante : livraison partielle"
                        } else {
                            "Aucune production"
                        };
                    }
                }
                if selling
                    && deal.resource == "garbage"
                    && self.working_landfills(sim, stock).is_empty()
                {
                    return base(false, "Aucune décharge en service", 0.0);
                }
                let value = round(amount * deal.price);
                base(amount > 0.0, note, if selling { value } else { -value })
            })
            .collect()
    }

    /// (ventes, achats) du mois aux voisins.
    pub fn monthly(&self, sim: &Simulation, stock: &[u8]) -> (f64, f64) {
        let mut sales = 0.0;
        let mut purchases = 0.0;
        for s in self.deal_statuses(sim, stock) {
            if s.monthly > 0.0 {
                sales += s.monthly;
            } else {
                purchases -= s.monthly;
            }
        }
        (sales, purchases)
    }

    /// Travailleurs des villes voisines qui viennent occuper les emplois restés libres :
    /// trajets depuis les routes de la frontière (pour le trafic et les voitures affichées).
    /// Ils n'entrent pas dans les foyers : seuls les emplois que les habitants laissent libres
    /// leur reviennent, au plus près de leur point d'entrée.
    pub fn incoming_commutes(&self, sim: &Simulation) -> Vec<crate::traffic::Commute> {
        let mut out = Vec::new();
        let Some(ctx) = &self.ctx else { return out };
        let size = self.size;
        let employees = &sim.population.employees;
        let mut free: Vec<(usize, f64)> = Vec::new();
        for i in 0..size * size {
            if self.gate_jobs[i] != 0 {
                continue;
            }
            let jobs = crate::population::Population::jobs(sim, i);
            let left = jobs - employees[i] as f64;
            if left >= 1.0 {
                free.push((i, left));
            }
        }
        if free.is_empty() {
            return out;
        }
        for side in 0..4 {
            let Some(n) = ctx.neighbors.get(side) else {
                continue;
            };
            let Some(summary) = &n.summary else { continue };
            let gates = self.gates.get(side);
            if gates.is_empty() {
                continue;
            }
            let mut want = (summary.unemployed * NEIGHBOR_WORKER_SHARE).floor();
            if want < 1.0 {
                continue;
            }
            // Emplois libres du plus proche au plus loin de la frontière.
            let dist = |i: usize| -> i64 {
                let x = (i % size) as i64;
                let y = (i / size) as i64;
                let s = size as i64 - 1;
                match side {
                    0 => y,
                    1 => s - x,
                    2 => s - y,
                    _ => x,
                }
            };
            let mut order: Vec<usize> = (0..free.len()).collect();
            order.sort_by_key(|&k| (dist(free[k].0), free[k].0));
            for k in order {
                if want < 1.0 {
                    break;
                }
                let (job, left) = free[k];
                let take = left.min(want).floor();
                if take < 1.0 {
                    continue;
                }
                let jx = (job % size) as i64;
                let jy = (job / size) as i64;
                let gate = *gates
                    .iter()
                    .min_by_key(|&&g| {
                        ((g % size) as i64 - jx).abs() + ((g / size) as i64 - jy).abs()
                    })
                    .unwrap();
                out.push(crate::traffic::Commute {
                    home: gate as i64,
                    work: job as i64,
                    people: take,
                });
                free[k].1 -= take;
                want -= take;
            }
        }
        out
    }

    pub fn commuters_out(&self, employees: &[u16]) -> BySide<f64> {
        let mut out = BySide::default();
        for side in 0..4 {
            for &g in self.gates.get(side) {
                *out.get_mut(side) += employees[g] as f64;
            }
        }
        out
    }

    pub fn status(&self, sim: &Simulation) -> RegionStatus {
        let d = self.regional_demand(&sim.population.employees);
        let stock = &sim.life.stock;
        let spare_net =
            |n: &NetworkStats| (n.capacity - n.imported.unwrap_or(0.0) - n.demand).max(0.0);
        let garbage_spare =
            (self.garbage_capacity(sim, stock) - self.garbage_sold(sim, stock)).max(0.0);
        RegionStatus {
            links: self.links,
            trade: Trade {
                c: d.trade_c,
                i: d.trade_i,
            },
            regional: Regional {
                jobs: round(d.jobs),
                workers: round(d.workers),
            },
            commuters_out: self.commuters_out(&sim.population.employees),
            commuters_in: self
                .incoming_commutes(sim)
                .iter()
                .fold(0.0, |a, c| a + c.people),
            deals: self.deal_statuses(sim, stock),
            spare: Spare {
                power: spare_net(&sim.power),
                water: spare_net(&sim.water),
                garbage: garbage_spare,
            },
        }
    }

    pub fn report(&self, sim: &Simulation, day: i64) -> RegionReportMeta {
        let jobs = sim.stats.commercial_jobs + sim.stats.industrial_jobs;
        let employees = &sim.population.employees;
        let mut local = 0.0;
        for (i, &e) in employees.iter().enumerate() {
            if self.gate_jobs[i] == 0 {
                local += e as f64;
            }
        }
        RegionReportMeta {
            summary: CitySummary {
                day: day as f64,
                population: sim.stats.population,
                jobs,
                funds: sim.funds,
                unemployed: sim.population.unemployed,
                open_jobs: (jobs - local).max(0.0),
                commuters_out: self.commuters_out(employees),
                power: sim.power,
                water: sim.water,
                garbage_capacity: self.garbage_capacity(sim, &sim.life.stock),
            },
            links: self.links,
            crossings: self.crossings.clone(),
            projects: crate::grand::statuses(sim)
                .into_iter()
                .filter(|s| s.paid > 0.0)
                .map(|s| ProjectReport {
                    key: s.key,
                    paid: s.paid,
                })
                .collect(),
        }
    }
}

/// Vignette de la ville : une valeur par case (genre de case + niveau du bâtiment).
pub fn city_thumbnail(sim: &Simulation) -> Vec<u8> {
    const GRASS: u8 = 0;
    const WATER: u8 = 1;
    const SAND: u8 = 2;
    const FOREST: u8 = 3;
    const ROAD: u8 = 4;
    const HIGHWAY: u8 = 5;
    const RES: u8 = 6;
    const COM: u8 = 7;
    const IND: u8 = 8;
    const CIVIC: u8 = 9;
    const PLANT: u8 = 10;
    const PARK: u8 = 11;
    const GRAND: u8 = 12;
    let n = sim.size * sim.size;
    let mut out = vec![0u8; n];
    for (i, o) in out.iter_mut().enumerate() {
        let k: u8;
        let mut level: u8 = 0;
        let t = structure_type(sim.structures[i]);
        let r = sim.roads[i];
        let z = sim.zones[i];
        if t != st::NONE {
            let spec = structure_spec(t);
            if t == st::GRAND {
                k = GRAND;
                level = sim.structures[i] & 3;
            } else if t == st::SQUARE || t == st::GARDEN || t == st::BOULES {
                k = PARK;
            } else if spec.is_some_and(|s| s.capacity > 0.0) {
                k = PLANT;
                level = 2;
            } else {
                k = CIVIC;
                level = 1;
            }
        } else if r != 0 {
            k = if is_motorway(r) || r == road::RAMP {
                HIGHWAY
            } else {
                ROAD
            };
        } else if z != 0 {
            k = match z {
                zone::RESIDENTIAL => RES,
                zone::COMMERCIAL => COM,
                _ => IND,
            };
            level = sim.buildings[i];
        } else {
            let tt = sim.terrain[i];
            k = if tt == terrain::WATER {
                WATER
            } else if tt == terrain::SAND {
                SAND
            } else if sim.trees[i] >= 2 {
                FOREST
            } else {
                GRASS
            };
        }
        *o = k | (level.min(3) << 4);
    }
    out
}
