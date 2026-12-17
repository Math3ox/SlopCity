//! Quartiers : noms, impôts locaux et ordonnances municipales.

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::js::round;
use crate::sim::Simulation;

/// Effets cumulés des ordonnances d'un quartier.
#[derive(Clone, Copy, Debug)]
pub struct LocalRules {
    pub crime: f64,
    pub garbage: f64,
    pub fire: f64,
    pub pollution: f64,
    pub land_value: f64,
    /// R, C, I.
    pub demand: [f64; 3],
    pub tax: [f64; 3],
    pub max_level: u8,
    pub dense_value: f64,
}

pub const NEUTRAL_RULES: LocalRules = LocalRules {
    crime: 1.0,
    garbage: 1.0,
    fire: 1.0,
    pollution: 1.0,
    land_value: 0.0,
    demand: [0.0; 3],
    tax: [1.0; 3],
    max_level: MAX_LEVEL,
    dense_value: DENSE_LAND_VALUE,
};

pub const TAX_DEMAND_PER_POINT: f64 = 0.03;
pub const NEUTRAL_TAX_RATE: f64 = 9.0;

/// Taux d'impôt par type de zone ; `None` = suit la ville. Écrit comme `{ "1": 5 }` en JSON.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ZoneRates(pub [Option<f64>; 3]);

impl Serialize for ZoneRates {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut m = s.serialize_map(None)?;
        for (k, v) in self.0.iter().enumerate() {
            if let Some(v) = v {
                m.serialize_entry(&(k + 1).to_string(), v)?;
            }
        }
        m.end()
    }
}

impl<'de> Deserialize<'de> for ZoneRates {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let raw: std::collections::HashMap<String, serde_json::Value> =
            Deserialize::deserialize(d).unwrap_or_default();
        let mut out = [None; 3];
        for (k, v) in raw {
            if let (Ok(z), Some(r)) = (k.parse::<usize>(), v.as_f64()) {
                if (1..=3).contains(&z) {
                    out[z - 1] = Some(r);
                }
            }
        }
        Ok(ZoneRates(out))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct District {
    pub id: f64,
    pub name: String,
    pub color: f64,
    #[serde(rename = "taxRates")]
    pub tax_rates: ZoneRates,
    pub policies: Vec<String>,
}

/// Quartier tel qu'il peut être lu dans une sauvegarde abîmée.
#[derive(Deserialize)]
pub struct RawDistrict {
    pub id: Option<serde_json::Value>,
    pub name: Option<serde_json::Value>,
    pub color: Option<serde_json::Value>,
    #[serde(rename = "taxRates", default)]
    pub tax_rates: Option<ZoneRates>,
    #[serde(default)]
    pub policies: Option<Vec<serde_json::Value>>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DistrictStats {
    pub id: f64,
    pub tiles: f64,
    pub buildings: f64,
    #[serde(rename = "buildingsByZone")]
    pub buildings_by_zone: ByZone,
    pub residents: f64,
    pub jobs: f64,
    pub happiness: Option<f64>,
    #[serde(rename = "landValue")]
    pub land_value: f64,
    pub crime: f64,
    pub pollution: f64,
    pub taxes: f64,
    #[serde(rename = "policyCost")]
    pub policy_cost: f64,
}

/// `{ "1": r, "2": c, "3": i }`.
#[derive(Clone, Copy, Debug, Default)]
pub struct ByZone(pub [f64; 3]);

impl Serialize for ByZone {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeMap;
        let mut m = s.serialize_map(Some(3))?;
        for (k, v) in self.0.iter().enumerate() {
            m.serialize_entry(&(k + 1).to_string(), v)?;
        }
        m.end()
    }
}

#[derive(Serialize)]
pub struct DistrictInfo {
    pub districts: Vec<District>,
    pub stats: Vec<DistrictStats>,
    #[serde(rename = "cityRates")]
    pub city_rates: ByZone,
    /// Niveau de l'hôtel de ville en service (impôts par quartier au 5, ordonnances avancées au 3).
    #[serde(rename = "hallLevel")]
    pub hall_level: u8,
}

/// Nom nettoyé : espaces en trop retirés, longueur bornée, jamais vide.
pub fn clean_name(name: &str, fallback: &str) -> String {
    let mut collapsed = String::new();
    let mut space = false;
    for c in name.chars() {
        if c.is_whitespace() || c == '\u{feff}' {
            space = true;
        } else {
            if space && !collapsed.is_empty() {
                collapsed.push(' ');
            }
            space = false;
            collapsed.push(c);
        }
    }
    // Longueur comptée en unités UTF-16, comme `String.prototype.slice`.
    let mut out = String::new();
    let mut units = 0;
    for c in collapsed.chars() {
        let u = c.len_utf16();
        if units + u > DISTRICT_NAME_MAX {
            break;
        }
        units += u;
        out.push(c);
    }
    if out.is_empty() {
        fallback.to_string()
    } else {
        out
    }
}

pub struct DistrictRules {
    pub list: Vec<District>,
    rules: Vec<LocalRules>,
}

impl Default for DistrictRules {
    fn default() -> Self {
        let mut d = DistrictRules {
            list: Vec::new(),
            rules: Vec::new(),
        };
        d.rebuild();
        d
    }
}

impl DistrictRules {
    pub fn get(&self, id: f64) -> Option<&District> {
        self.list.iter().find(|d| d.id == id)
    }

    fn get_mut(&mut self, id: f64) -> Option<&mut District> {
        self.list.iter_mut().find(|d| d.id == id)
    }

    #[inline]
    pub fn at(&self, map: &[u8], i: usize) -> &LocalRules {
        self.rules.get(map[i] as usize).unwrap_or(&NEUTRAL_RULES)
    }

    pub fn create(&mut self, name: Option<&str>) -> Option<f64> {
        if self.list.len() >= MAX_DISTRICTS as usize {
            return None;
        }
        let mut id = 1.0;
        while self.get(id).is_some() {
            id += 1.0;
        }
        let suggestion = DISTRICT_NAMES
            .iter()
            .find(|n| !self.list.iter().any(|d| d.name == **n))
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("Quartier {id}"));
        let color = DISTRICT_COLORS
            .iter()
            .find(|c| !self.list.iter().any(|d| d.color == **c as f64))
            .copied()
            .unwrap_or(DISTRICT_COLORS[((id as usize) - 1) % DISTRICT_COLORS.len()]);
        self.list.push(District {
            id,
            name: clean_name(name.unwrap_or(""), &suggestion),
            color: color as f64,
            tax_rates: ZoneRates::default(),
            policies: Vec::new(),
        });
        self.list.sort_by(|a, b| a.id.total_cmp(&b.id));
        self.rebuild();
        Some(id)
    }

    pub fn remove(&mut self, id: f64) -> bool {
        let Some(k) = self.list.iter().position(|d| d.id == id) else {
            return false;
        };
        self.list.remove(k);
        self.rebuild();
        true
    }

    pub fn rename(&mut self, id: f64, name: &str) -> bool {
        let Some(d) = self.get_mut(id) else {
            return false;
        };
        d.name = clean_name(name, &d.name.clone());
        true
    }

    pub fn set_tax_rate(&mut self, id: f64, z: u8, rate: Option<f64>) -> bool {
        let Some(d) = self.get_mut(id) else {
            return false;
        };
        let mut rates = [None; 3];
        for (k, &zz) in TAXED_ZONES.iter().enumerate() {
            let own = if zz == z { rate } else { d.tax_rates.0[k] };
            if let Some(o) = own {
                rates[k] = Some(MAX_TAX_RATE.min(MIN_TAX_RATE.max(round(o))));
            }
        }
        d.tax_rates = ZoneRates(rates);
        true
    }

    pub fn set_policy(&mut self, id: f64, policy: &str, on: bool) -> bool {
        if policy_index(policy).is_none() {
            return false;
        }
        let Some(d) = self.get_mut(id) else {
            return false;
        };
        let has = d.policies.iter().any(|p| p == policy);
        if on && !has {
            d.policies.push(policy.to_string());
        }
        if !on && has {
            d.policies.retain(|p| p != policy);
        }
        d.policies
            .sort_by_key(|p| policy_index(p).map(|k| k as i64).unwrap_or(-1));
        self.rebuild();
        true
    }

    /// Taux d'impôt sur une tuile : celui du quartier, sinon celui de la ville.
    pub fn tax_rate(&self, sim: &Simulation, i: usize, z: u8) -> f64 {
        let id = sim.districts[i];
        let k = z as usize - 1;
        // Impôts par quartier : seulement avec l'hôtel de ville au niveau 5.
        let own = if id != 0 && sim.city_hall.has(5) {
            self.get(id as f64).and_then(|d| d.tax_rates.0[k])
        } else {
            None
        };
        let city = if z == zone::RESIDENTIAL {
            sim.city_hall.resident_rate(
                sim.budget.tax_rates[k],
                sim.land_value.get(i).copied().unwrap_or(0),
            )
        } else {
            sim.budget.tax_rates[k]
        };
        let rate = own.unwrap_or(city);
        rate * self.at(&sim.districts, i).tax[k]
    }

    pub fn demand_bias(&self, sim: &Simulation, i: usize, z: u8) -> f64 {
        if z != zone::COMMERCIAL && z != zone::INDUSTRIAL {
            return if z == zone::RESIDENTIAL {
                self.at(&sim.districts, i).demand[0]
            } else {
                0.0
            };
        }
        let rules = self.at(&sim.districts, i);
        let rate = self.tax_rate(sim, i, z);
        rules.demand[z as usize - 1] + (NEUTRAL_TAX_RATE - rate) * TAX_DEMAND_PER_POINT
    }

    pub fn adjust_land_value(&self, map: &[u8], value: &mut [u8]) {
        if !self.rules.iter().any(|r| r.land_value != 0.0) {
            return;
        }
        for i in 0..value.len() {
            let add = self.at(map, i).land_value;
            if add != 0.0 {
                value[i] = (value[i] as f64 + add).clamp(0.0, 100.0) as u8;
            }
        }
    }

    /// Taux moyen d'un type de zone sur la ville, pondéré par l'assiette, ou `None`.
    pub fn average_rate(&self, sim: &Simulation, z: u8) -> Option<f64> {
        let k = z as usize - 1;
        let touches = self.list.iter().any(|d| {
            (d.tax_rates.0[k].is_some() && sim.city_hall.has(5))
                || self
                    .rules
                    .get(d.id as usize)
                    .map(|r| r.tax[k])
                    .unwrap_or(f64::NAN)
                    != 1.0
        });
        if !touches {
            return None;
        }
        let mut weight = 0.0;
        let mut sum = 0.0;
        for i in 0..sim.districts.len() {
            let w = self.tax_weight(sim, i, z);
            if w == 0.0 {
                continue;
            }
            weight += w;
            sum += w * self.tax_rate(sim, i, z);
        }
        Some(if weight > 0.0 {
            sum / weight
        } else {
            sim.budget.tax_rates[k]
        })
    }

    fn tax_weight(&self, sim: &Simulation, i: usize, z: u8) -> f64 {
        if sim.zones[i] != z {
            return 0.0;
        }
        if z == zone::RESIDENTIAL {
            return sim.population.residents[i] as f64;
        }
        capacity(z, sim.buildings[i])
    }

    pub fn policy_cost(&self, sim: &Simulation) -> f64 {
        if !self.list.iter().any(|d| !d.policies.is_empty()) {
            return 0.0;
        }
        self.compute_stats(sim)
            .iter()
            .map(|d| d.policy_cost)
            .fold(0.0, |a: f64, b: f64| a + b)
    }

    pub fn compute_stats(&self, sim: &Simulation) -> Vec<DistrictStats> {
        if self.list.is_empty() {
            return Vec::new();
        }
        struct Acc {
            s: DistrictStats,
            happy_sum: f64,
            happy_n: f64,
        }
        let mut by_id: Vec<Option<Acc>> = (0..=MAX_DISTRICTS as usize).map(|_| None).collect();
        for d in &self.list {
            by_id[d.id as usize] = Some(Acc {
                s: DistrictStats {
                    id: d.id,
                    tiles: 0.0,
                    buildings: 0.0,
                    buildings_by_zone: ByZone::default(),
                    residents: 0.0,
                    jobs: 0.0,
                    happiness: None,
                    land_value: 0.0,
                    crime: 0.0,
                    pollution: 0.0,
                    taxes: 0.0,
                    policy_cost: 0.0,
                },
                happy_sum: 0.0,
                happy_n: 0.0,
            });
        }
        for i in 0..sim.districts.len() {
            let Some(Some(a)) = by_id.get_mut(sim.districts[i] as usize) else {
                continue;
            };
            a.s.tiles += 1.0;
            let level = sim.buildings[i];
            let z = sim.zones[i];
            if level == 0 || z == zone::NONE {
                continue;
            }
            a.s.buildings += 1.0;
            a.s.buildings_by_zone.0[z as usize - 1] += 1.0;
            a.s.land_value += sim.land_value[i] as f64;
            a.s.crime += sim.life.crime[i] as f64;
            a.s.pollution += sim.life.pollution[i] as f64;
            let rate = self.tax_rate(sim, i, z) / 100.0;
            if z == zone::RESIDENTIAL {
                let people = sim.population.residents[i] as f64;
                a.s.residents += people;
                a.s.taxes += people * tax_base_per_person(z) * rate;
                let h = if people != 0.0 {
                    sim.population.happiness_at(i)
                } else {
                    None
                };
                if let Some(h) = h {
                    a.happy_sum += h * people;
                    a.happy_n += people;
                }
            } else {
                let jobs = capacity(z, level);
                a.s.jobs += jobs;
                a.s.taxes += jobs * tax_base_per_person(z) * rate;
            }
        }
        let specs = policies();
        let mut out = Vec::new();
        for d in &self.list {
            let Some(a) = by_id[d.id as usize].take() else {
                continue;
            };
            let n = a.s.buildings.max(1.0);
            let mut cost = 0.0;
            for p in &d.policies {
                let Some(k) = policy_index(p) else { continue };
                let spec = specs[k];
                let count = match spec.cost_zone {
                    Some(z) => a.s.buildings_by_zone.0[z as usize - 1],
                    None => a.s.buildings,
                };
                cost += spec.cost_per_building * count;
            }
            let mut s = a.s;
            s.happiness = if a.happy_n != 0.0 {
                Some(round(a.happy_sum / a.happy_n))
            } else {
                None
            };
            s.land_value = round(s.land_value / n);
            s.crime = round(s.crime / n);
            s.pollution = round(s.pollution / n);
            s.taxes = round(s.taxes);
            s.policy_cost = round(cost);
            out.push(s);
        }
        out
    }

    pub fn info(&self, sim: &Simulation) -> DistrictInfo {
        DistrictInfo {
            districts: self.list.clone(),
            stats: self.compute_stats(sim),
            city_rates: ByZone(sim.budget.tax_rates),
            hall_level: sim.city_hall.active,
        }
    }

    /// Relit les quartiers d'une sauvegarde, en ignorant ce qui est abîmé.
    pub fn load(&mut self, list: &[RawDistrict]) {
        self.list.clear();
        for raw in list {
            let Some(id) = raw.id.as_ref().and_then(|v| v.as_f64()) else {
                continue;
            };
            if id.fract() != 0.0 || id < 1.0 || id > MAX_DISTRICTS as f64 {
                continue;
            }
            if self.get(id).is_some() {
                continue;
            }
            let mut rates = [None; 3];
            if let Some(r) = &raw.tax_rates {
                for k in 0..3 {
                    if let Some(v) = r.0[k] {
                        rates[k] = Some(MAX_TAX_RATE.min(MIN_TAX_RATE.max(v)));
                    }
                }
            }
            let name = match &raw.name {
                Some(serde_json::Value::String(s)) => s.clone(),
                Some(serde_json::Value::Null) | None => String::new(),
                Some(v) => v.to_string(),
            };
            let color = raw.color.as_ref().and_then(|c| c.as_f64()).unwrap_or(
                DISTRICT_COLORS
                    .get(id as usize - 1)
                    .copied()
                    .unwrap_or(0xffffff) as f64,
            );
            let policies = raw
                .policies
                .as_ref()
                .map(|ps| {
                    ps.iter()
                        .filter_map(|p| p.as_str())
                        .filter(|p| policy_index(p).is_some())
                        .map(|p| p.to_string())
                        .collect()
                })
                .unwrap_or_default();
            self.list.push(District {
                id,
                name: clean_name(&name, &format!("Quartier {id}")),
                color,
                tax_rates: ZoneRates(rates),
                policies,
            });
        }
        self.list.sort_by(|a, b| a.id.total_cmp(&b.id));
        self.rebuild();
    }

    fn rebuild(&mut self) {
        self.rules = vec![NEUTRAL_RULES; MAX_DISTRICTS as usize + 1];
        let specs = policies();
        for d in &self.list {
            if d.policies.is_empty() {
                continue;
            }
            let mut r = NEUTRAL_RULES;
            for p in &d.policies {
                let Some(k) = policy_index(p) else { continue };
                let e = specs[k].effects;
                r.crime *= e.crime.unwrap_or(1.0);
                r.garbage *= e.garbage.unwrap_or(1.0);
                r.fire *= e.fire.unwrap_or(1.0);
                r.pollution *= e.pollution.unwrap_or(1.0);
                r.land_value += e.land_value.unwrap_or(0.0);
                for z in 0..3 {
                    r.demand[z] += e.demand[z].unwrap_or(0.0);
                    r.tax[z] *= e.tax[z].unwrap_or(1.0);
                }
                if let Some(m) = e.max_level {
                    r.max_level = r.max_level.min(m);
                }
                if let Some(v) = e.dense_value {
                    r.dense_value = r.dense_value.min(v);
                }
            }
            self.rules[d.id as usize] = r;
        }
    }
}
