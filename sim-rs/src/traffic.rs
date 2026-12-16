//! Circulation domicile-travail : chaque actif va de la route la plus proche de son
//! logement à celle de son travail par le chemin le plus rapide (Dijkstra), en tenant
//! compte des bouchons du calcul précédent. Le calcul est étalé sur plusieurs jours.

use std::collections::HashMap;

use crate::consts::*;
use crate::js::round;

/// Lieu de travail « n'importe quel emploi libre ».
pub const ANY_JOB: i64 = -1;
const TILE_M: f64 = 16.0;
const DOOR_S: f64 = 180.0;
const BPR_ALPHA: f64 = 0.15;
const MAX_RATIO: f64 = 3.0;
const SMOOTHING: f64 = 0.5;
pub const ORIGINS_PER_TICK: usize = 64;
pub const TICK_BUDGET_MS: f64 = 4.0;
pub const SAMPLE_PATHS: usize = 256;
pub const CYCLE_MIN_TICKS: u32 = 7;

/// Un trajet domicile-travail agrégé.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Commute {
    pub home: i64,
    pub work: i64,
    pub people: f64,
}

/// Ce que le trafic lit de la ville.
pub struct TrafficWorld<'a> {
    pub size: usize,
    pub roads: &'a [u8],
    pub zones: &'a [u8],
    pub buildings: &'a [u8],
    /// Cases-portes vers les villes voisines (non nulles).
    pub gates: &'a [u16],
}

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize)]
pub struct TrafficStats {
    #[serde(rename = "averageMinutes")]
    pub average_minutes: f64,
    pub commuters: f64,
    pub stranded: f64,
    pub jobless: f64,
    #[serde(rename = "jammedTiles")]
    pub jammed_tiles: f64,
}

#[derive(Clone, Debug, Default)]
pub struct CarPaths {
    pub tiles: Vec<i32>,
    pub people: Vec<f32>,
}

struct Sample {
    key: f64,
    path: Vec<i32>,
    people: f64,
}

struct Cycle {
    groups: HashMap<usize, HashMap<i64, f64>>,
    origins: Vec<usize>,
    next: usize,
    jobs_left: Vec<f32>,
    jobs_total: f64,
    load: Vec<f32>,
    seconds: f64,
    commuters: f64,
    stranded: f64,
    jobless: f64,
    samples: Vec<Sample>,
}

/// Décalages du carré de desserte, triés par distance de Manhattan croissante (tri stable).
fn reach_offsets() -> Vec<(i64, i64)> {
    let mut out = Vec::new();
    for dy in -ROAD_REACH..=ROAD_REACH {
        for dx in -ROAD_REACH..=ROAD_REACH {
            if dx != 0 || dy != 0 {
                out.push((dx, dy));
            }
        }
    }
    out.sort_by_key(|&(dx, dy)| dx.abs() + dy.abs());
    out
}

/// Case de route qui dessert la tuile, la plus proche, ou -1.
pub fn access_of(w: &TrafficWorld, offsets: &[(i64, i64)], tile: usize) -> i64 {
    let size = w.size;
    if tile < w.roads.len() && (serves_buildings(w.roads[tile]) || w.gates[tile] != 0) {
        return tile as i64;
    }
    let x = (tile % size) as i64;
    let y = (tile / size) as i64;
    // Route qui franchit la frontière (autoroute comprise) : départ des travailleurs voisins.
    if tile < w.roads.len()
        && w.roads[tile] != 0
        && (x == 0 || y == 0 || x == size as i64 - 1 || y == size as i64 - 1)
    {
        return tile as i64;
    }
    for &(dx, dy) in offsets {
        let nx = x + dx;
        let ny = y + dy;
        if nx < 0 || ny < 0 || nx >= size as i64 || ny >= size as i64 {
            continue;
        }
        let j = ny as usize * size + nx as usize;
        if serves_buildings(w.roads[j]) {
            return j as i64;
        }
    }
    -1
}

pub struct Traffic {
    pub load: Vec<f32>,
    pub levels: Vec<u8>,
    slowdown: Vec<f32>,
    cost: Vec<f32>,
    pub stats: TrafficStats,
    pub version: u32,
    pub car_paths: CarPaths,
    seed: u32,
    cycle: Option<Cycle>,
    ticks_since_start: u32,
    offsets: Vec<(i64, i64)>,
    // Tampons de Dijkstra, réutilisés d'un départ à l'autre.
    dist: Vec<f32>,
    parent: Vec<i32>,
    seen: Vec<u32>,
    done: Vec<u32>,
    gen: u32,
    heap_nodes: Vec<i32>,
    heap_keys: Vec<f32>,
    // Destinations du départ en cours (marquées par `dest_gen`) et celles déjà atteintes.
    dest_stamp: Vec<u32>,
    dest_people: Vec<f64>,
    reached: Vec<u32>,
    dest_gen: u32,
    /// Faux : pas de limite de temps par jour (tests, comparaison avec TypeScript).
    pub time_budget: bool,
}

impl Traffic {
    pub fn new(size: usize) -> Self {
        let n = size * size;
        Traffic {
            load: vec![0.0; n],
            levels: vec![0; n],
            slowdown: vec![1.0; n],
            cost: vec![0.0; n],
            stats: TrafficStats::default(),
            version: 0,
            car_paths: CarPaths::default(),
            seed: 12345,
            cycle: None,
            ticks_since_start: 0,
            offsets: reach_offsets(),
            dist: vec![0.0; n],
            parent: vec![0; n],
            seen: vec![0; n],
            done: vec![0; n],
            gen: 0,
            heap_nodes: vec![0; n * 4 + 16],
            heap_keys: vec![0.0; n * 4 + 16],
            dest_stamp: vec![0; n],
            dest_people: vec![0.0; n],
            reached: vec![0; n],
            dest_gen: 0,
            time_budget: true,
        }
    }

    pub fn access_of(&self, w: &TrafficWorld, tile: usize) -> i64 {
        access_of(w, &self.offsets, tile)
    }

    /// Avance le calcul d'un jour. Renvoie vrai quand un calcul complet vient de se terminer.
    pub fn tick(&mut self, w: &TrafficWorld, commutes: &dyn Fn() -> Vec<Commute>) -> bool {
        self.ticks_since_start += 1;
        if self.cycle.is_none() {
            if self.version > 0 && self.ticks_since_start < CYCLE_MIN_TICKS {
                return false;
            }
            self.start_cycle(w, &commutes());
        }
        self.advance(w, ORIGINS_PER_TICK, true)
    }

    /// Le prochain `tick` commencera-t-il un nouveau calcul (et lira-t-il les trajets) ?
    pub fn cycle_due(&self) -> bool {
        self.cycle.is_none() && !(self.version > 0 && self.ticks_since_start + 1 < CYCLE_MIN_TICKS)
    }

    /// Temps moyen pour traverser une case en voiture au dernier calcul (pondéré par le trafic).
    pub fn mean_tile_seconds(&self, roads: &[u8]) -> f64 {
        let mut sum = 0.0;
        let mut weight = 0.0;
        for (i, &r) in roads.iter().enumerate() {
            let Some(spec) = road_spec(r) else { continue };
            let load = self.load.get(i).copied().unwrap_or(0.0) as f64;
            if load <= 0.0 {
                continue;
            }
            let s = TILE_M / (spec.speed_kmh / 3.6) * self.slowdown[i] as f64;
            sum += s * load;
            weight += load;
        }
        if weight > 0.0 {
            sum / weight
        } else {
            TILE_M / (40.0 / 3.6)
        }
    }

    /// Calcule tout d'un coup (chargement d'une partie).
    pub fn compute_now(&mut self, w: &TrafficWorld, commutes: &[Commute]) {
        self.cycle = None;
        self.start_cycle(w, commutes);
        self.advance(w, usize::MAX, false);
    }

    /// À appeler quand le joueur modifie les routes (rien à faire : les composantes sont recalculées à la demande).
    pub fn roads_changed(&mut self) {}

    fn start_cycle(&mut self, w: &TrafficWorld, commutes: &[Commute]) {
        let n = w.size * w.size;
        self.ticks_since_start = 0;
        self.update_costs(w);
        let mut groups: HashMap<usize, HashMap<i64, f64>> = HashMap::new();
        let mut stranded = 0.0;
        let mut wants_any_job = false;
        for c in commutes {
            if c.people <= 0.0 {
                continue;
            }
            let from = self.access_of(w, c.home as usize);
            let to = if c.work == ANY_JOB {
                ANY_JOB
            } else {
                self.access_of(w, c.work as usize)
            };
            if from < 0 || (c.work != ANY_JOB && to < 0) {
                stranded += c.people;
                continue;
            }
            if to == ANY_JOB {
                wants_any_job = true;
            }
            *groups
                .entry(from as usize)
                .or_default()
                .entry(to)
                .or_insert(0.0) += c.people;
        }
        let mut jobs_left = vec![0f32; n];
        let mut jobs_total = 0.0;
        if wants_any_job {
            for i in 0..n {
                let z = w.zones[i];
                if z != zone::COMMERCIAL && z != zone::INDUSTRIAL {
                    continue;
                }
                let jobs = capacity(z, w.buildings[i]);
                if jobs == 0.0 {
                    continue;
                }
                let a = self.access_of(w, i);
                if a < 0 {
                    continue;
                }
                let a = a as usize;
                jobs_left[a] = (jobs_left[a] as f64 + jobs) as f32;
                jobs_total += jobs;
            }
        }
        let mut origins: Vec<usize> = groups.keys().copied().collect();
        origins.sort_unstable();
        self.cycle = Some(Cycle {
            groups,
            origins,
            next: 0,
            jobs_left,
            jobs_total,
            load: vec![0.0; n],
            seconds: 0.0,
            commuters: 0.0,
            stranded,
            jobless: 0.0,
            samples: Vec::new(),
        });
    }

    fn advance(&mut self, w: &TrafficWorld, budget: usize, timed: bool) -> bool {
        let Some(mut c) = self.cycle.take() else {
            return false;
        };
        let end = c.origins.len().min(c.next.saturating_add(budget));
        let deadline = if timed && self.time_budget {
            crate::clock::now_ms() + TICK_BUDGET_MS
        } else {
            f64::INFINITY
        };
        while c.next < end {
            let origin = c.origins[c.next];
            c.next += 1;
            let dests = c.groups.remove(&origin).unwrap_or_default();
            self.route_group(w, origin, &dests, &mut c);
            if deadline.is_finite() && crate::clock::now_ms() > deadline {
                break;
            }
        }
        if c.next < c.origins.len() {
            self.cycle = Some(c);
            return false;
        }
        self.finish(w, c);
        true
    }

    fn finish(&mut self, w: &TrafficWorld, mut c: Cycle) {
        let mut jammed = 0.0;
        let blend = if self.version > 0 { SMOOTHING } else { 1.0 };
        for i in 0..c.load.len() {
            let spec = road_spec(w.roads[i]);
            let load = match spec {
                Some(_) => self.load[i] as f64 * (1.0 - blend) + c.load[i] as f64 * blend,
                None => 0.0,
            };
            c.load[i] = load as f32;
            let Some(spec) = spec else {
                self.slowdown[i] = 1.0;
                self.levels[i] = 0;
                continue;
            };
            let ratio = MAX_RATIO.min(load / spec.capacity);
            self.slowdown[i] = (1.0 + BPR_ALPHA * ratio.powf(4.0)) as f32;
            self.levels[i] = traffic_level(load, spec.capacity);
            if load > spec.capacity {
                jammed += 1.0;
            }
        }
        self.load = c.load;
        self.car_paths = pack_paths(&c.samples);
        self.stats = TrafficStats {
            average_minutes: if c.commuters != 0.0 {
                c.seconds / c.commuters / 60.0
            } else {
                0.0
            },
            commuters: round(c.commuters),
            stranded: round(c.stranded),
            jobless: round(c.jobless),
            jammed_tiles: jammed,
        };
        self.version += 1;
    }

    fn update_costs(&mut self, w: &TrafficWorld) {
        for i in 0..self.cost.len() {
            self.cost[i] = self.tile_seconds(w, i) as f32;
        }
    }

    /// Temps pour entrer dans la case i (s), bouchons compris, ou +∞ hors des routes.
    fn tile_seconds(&self, w: &TrafficWorld, i: usize) -> f64 {
        let roads = w.roads;
        let size = w.size;
        let own = roads[i];
        let Some(spec) = road_spec(own) else {
            return f64::INFINITY;
        };
        let mut base = TILE_M / (spec.speed_kmh / 3.6);
        let x = i % size;
        let mut links = 0;
        if i >= size && roads_connect(own, roads[i - size]) {
            links += 1;
        }
        if i + size < roads.len() && roads_connect(own, roads[i + size]) {
            links += 1;
        }
        if x > 0 && roads_connect(own, roads[i - 1]) {
            links += 1;
        }
        if x < size - 1 && roads_connect(own, roads[i + 1]) {
            links += 1;
        }
        if links >= 3 {
            base += spec.junction_s;
        }
        base * self.slowdown[i] as f64
    }

    fn heap_push(&mut self, heap_size: &mut usize, node: i32, key: f64) {
        if *heap_size >= self.heap_nodes.len() {
            let len = self.heap_nodes.len() * 2;
            self.heap_nodes.resize(len, 0);
            self.heap_keys.resize(len, 0.0);
        }
        let mut k = *heap_size;
        *heap_size += 1;
        while k > 0 {
            let p = (k - 1) >> 1;
            if self.heap_keys[p] as f64 <= key {
                break;
            }
            self.heap_nodes[k] = self.heap_nodes[p];
            self.heap_keys[k] = self.heap_keys[p];
            k = p;
        }
        self.heap_nodes[k] = node;
        self.heap_keys[k] = key as f32;
    }

    fn heap_pop(&mut self, heap_size: &mut usize) -> i32 {
        let top = self.heap_nodes[0];
        *heap_size -= 1;
        let hs = *heap_size;
        let node = self.heap_nodes[hs];
        let key = self.heap_keys[hs];
        let mut k = 0;
        loop {
            let mut ch = 2 * k + 1;
            if ch >= hs {
                break;
            }
            if ch + 1 < hs && self.heap_keys[ch + 1] < self.heap_keys[ch] {
                ch += 1;
            }
            if self.heap_keys[ch] >= key {
                break;
            }
            self.heap_nodes[k] = self.heap_nodes[ch];
            self.heap_keys[k] = self.heap_keys[ch];
            k = ch;
        }
        self.heap_nodes[k] = node;
        self.heap_keys[k] = key;
        top
    }

    /// Dijkstra depuis `origin` ; `visit` est appelé à chaque case fixée et arrête la recherche en renvoyant faux.
    fn search(
        &mut self,
        w: &TrafficWorld,
        origin: usize,
        visit: &mut dyn FnMut(&mut Self, usize, f64) -> bool,
    ) {
        let size = w.size;
        let roads = w.roads;
        self.gen = self.gen.wrapping_add(1);
        let gen = self.gen;
        let mut heap_size = 0usize;
        self.dist[origin] = 0.0;
        self.parent[origin] = -1;
        self.seen[origin] = gen;
        self.heap_push(&mut heap_size, origin as i32, 0.0);
        let n = size * size;
        while heap_size > 0 {
            let u = self.heap_pop(&mut heap_size) as usize;
            if self.done[u] == gen {
                continue;
            }
            self.done[u] = gen;
            let du = self.dist[u] as f64;
            if !visit(self, u, du) {
                return;
            }
            let x = u % size;
            let ru = roads[u];
            let u_highway = ru == road::HIGHWAY;
            for k in 0..4 {
                let v = match k {
                    0 => u as i64 - size as i64,
                    1 => (u + size) as i64,
                    2 => u as i64 - 1,
                    _ => (u + 1) as i64,
                };
                if v < 0 || v as usize >= n {
                    continue;
                }
                if (k == 2 && x == 0) || (k == 3 && x == size - 1) {
                    continue;
                }
                let v = v as usize;
                if self.done[v] == gen {
                    continue;
                }
                let rv = roads[v];
                if rv == 0 {
                    continue;
                }
                if u_highway != (rv == road::HIGHWAY)
                    && (if u_highway { rv } else { ru }) != road::RAMP
                {
                    continue;
                }
                let mut cv = self.cost[v] as f64;
                if cv == f64::INFINITY {
                    let s = self.tile_seconds(w, v);
                    self.cost[v] = s as f32;
                    cv = self.cost[v] as f64;
                    // En TypeScript, `cv = cost[v] = x` garde la valeur non arrondie.
                    cv = if s.is_finite() { s } else { cv };
                }
                let nd = du + cv;
                if self.seen[v] != gen || nd < self.dist[v] as f64 {
                    self.seen[v] = gen;
                    self.dist[v] = nd as f32;
                    self.parent[v] = u as i32;
                    self.heap_push(&mut heap_size, v as i32, nd);
                }
            }
        }
    }

    fn add_path(&self, node: usize, people: f64, load: &mut [f32]) {
        let mut v = node as i32;
        while v >= 0 {
            let vi = v as usize;
            load[vi] = (load[vi] as f64 + people) as f32;
            v = self.parent[vi];
        }
    }

    fn route_group(
        &mut self,
        w: &TrafficWorld,
        origin: usize,
        dests: &HashMap<i64, f64>,
        c: &mut Cycle,
    ) {
        let wanted = dests.get(&ANY_JOB).copied().unwrap_or(0.0);
        let hopeless = if c.jobs_total <= 0.0 { wanted } else { 0.0 };
        c.jobless += hopeless;
        let mut any_job = wanted - hopeless;
        let mut pending = dests.len() as i64 - if wanted > 0.0 { 1 } else { 0 };
        if pending <= 0 && any_job <= 0.0 {
            return;
        }
        // Destinations marquées dans des tableaux : bien plus rapide qu'une table de hachage
        // consultée à chaque case fixée par Dijkstra.
        self.dest_gen = self.dest_gen.wrapping_add(1);
        let g = self.dest_gen;
        let n = self.dest_stamp.len();
        for (&node, &people) in dests {
            if node != ANY_JOB && (node as usize) < n {
                self.dest_stamp[node as usize] = g;
                self.dest_people[node as usize] = people;
            }
        }
        let mut visit = |t: &mut Self, node: usize, seconds: f64| -> bool {
            let record = |t: &mut Self, c: &mut Cycle, people: f64| {
                t.add_path(node, people, &mut c.load);
                if node != origin {
                    t.sample(node, people, c);
                }
                c.seconds += (seconds + DOOR_S) * people;
                c.commuters += people;
                t.reached[node] = g;
            };
            if t.dest_stamp[node] == g {
                let people = t.dest_people[node];
                record(t, c, people);
                pending -= 1;
            }
            if any_job > 0.0 {
                let free = c.jobs_left[node] as f64;
                if free > 0.0 {
                    let take = free.min(any_job);
                    c.jobs_left[node] = (free - take) as f32;
                    c.jobs_total -= take;
                    any_job -= take;
                    record(t, c, take);
                }
            }
            pending > 0 || any_job > 0.0
        };
        self.search(w, origin, &mut visit);
        if c.jobs_total > 0.0 {
            c.stranded += any_job;
        } else {
            c.jobless += any_job;
        }
        if pending > 0 {
            for (&node, &people) in dests {
                if node != ANY_JOB && ((node as usize) >= n || self.reached[node as usize] != g) {
                    c.stranded += people;
                }
            }
        }
    }

    /// Tirage pondéré (A-Res) : garde SAMPLE_PATHS itinéraires, plus souvent les plus fréquentés.
    fn sample(&mut self, node: usize, people: f64, c: &mut Cycle) {
        self.seed = self.seed.wrapping_mul(1103515245).wrapping_add(12345);
        let key = ((self.seed >> 8) as f64 / 16777216.0 + 1e-9).powf(1.0 / people);
        let s = &mut c.samples;
        let mut min = 0;
        if s.len() >= SAMPLE_PATHS {
            for k in 1..s.len() {
                if s[k].key < s[min].key {
                    min = k;
                }
            }
            if key <= s[min].key {
                return;
            }
        }
        let mut tiles = Vec::new();
        let mut v = node as i32;
        while v >= 0 {
            tiles.push(v);
            v = self.parent[v as usize];
        }
        tiles.reverse();
        let entry = Sample {
            key,
            path: tiles,
            people,
        };
        if s.len() < SAMPLE_PATHS {
            s.push(entry);
        } else {
            s[min] = entry;
        }
    }
}

fn pack_paths(samples: &[Sample]) -> CarPaths {
    let len: usize = samples.iter().map(|s| s.path.len() + 1).sum();
    let mut tiles = Vec::with_capacity(len);
    let mut people = Vec::with_capacity(samples.len());
    for s in samples {
        tiles.extend_from_slice(&s.path);
        tiles.push(-1);
        people.push(s.people as f32);
    }
    CarPaths { tiles, people }
}

/// Numérote les morceaux de réseau routier (0 = pas de route).
pub fn label_components(roads: &[u8], size: usize) -> Vec<i32> {
    let mut label = vec![0i32; roads.len()];
    let mut stack: Vec<usize> = Vec::new();
    let mut next = 0;
    for s in 0..roads.len() {
        if roads[s] == 0 || label[s] != 0 {
            continue;
        }
        next += 1;
        label[s] = next;
        stack.push(s);
        while let Some(u) = stack.pop() {
            let x = u % size;
            let near = [
                u as i64 - size as i64,
                (u + size) as i64,
                if x > 0 { u as i64 - 1 } else { -1 },
                if x < size - 1 { (u + 1) as i64 } else { -1 },
            ];
            for v in near {
                if v >= 0 && (v as usize) < roads.len() {
                    let v = v as usize;
                    if label[v] == 0 && roads_connect(roads[u], roads[v]) {
                        label[v] = next;
                        stack.push(v);
                    }
                }
            }
        }
    }
    label
}
