//! Transports en commun : lignes de bus, de tram et de métro tracées par le joueur.
//!
//! Une ligne relie des arrêts posés sur des rues ou des avenues ; ses véhicules font
//! l'aller-retour d'un bout à l'autre. Le bus roule sur les routes (et subit les bouchons),
//! le tram a ses rails posés sur la chaussée, le métro file en tunnel droit d'une station à
//! l'autre. Au début de chaque calcul du trafic, chaque trajet domicile-travail compare la
//! voiture et le meilleur itinéraire en commun (marche, attente, trajet, correspondances) :
//! une part des actifs laisse la voiture, dans la limite de la capacité des lignes.

use std::collections::{HashMap, VecDeque};

use serde::{Deserialize, Serialize};

use crate::consts::*;
use crate::js::round;
use crate::traffic::Commute;

pub mod mode {
    pub const BUS: u8 = 0;
    pub const TRAM: u8 = 1;
    pub const METRO: u8 = 2;
}

/// Caractéristiques d'un mode de transport.
#[derive(Clone, Copy, Debug)]
pub struct ModeSpec {
    pub name: &'static str,
    /// Prix d'un nouvel arrêt (§).
    pub stop_cost: f64,
    /// Prix des rails ou du tunnel par case nouvelle (§).
    pub tile_cost: f64,
    /// Entretien mensuel : par ligne, par arrêt, par case de rails ou de tunnel.
    pub line_upkeep: f64,
    pub stop_upkeep: f64,
    pub tile_upkeep: f64,
    pub speed_kmh: f64,
    /// Temps entre deux passages (s) : on attend en moyenne la moitié.
    pub headway_s: f64,
    /// Arrêt à chaque station (s).
    pub dwell_s: f64,
    /// Distance à pied jusqu'à l'arrêt (cases, distance de Manhattan).
    pub walk_tiles: i64,
    /// Voyageurs par jour (aller simple) au plus sur une ligne.
    pub capacity: f64,
    /// Part au plus des actifs desservis qui laissent la voiture.
    pub max_share: f64,
}

pub const MODES: [ModeSpec; 3] = [
    ModeSpec {
        name: "Bus",
        stop_cost: 100.0,
        tile_cost: 0.0,
        line_upkeep: 120.0,
        stop_upkeep: 4.0,
        tile_upkeep: 0.0,
        speed_kmh: 30.0,
        headway_s: 300.0,
        dwell_s: 20.0,
        walk_tiles: 6,
        capacity: 1500.0,
        max_share: 0.45,
    },
    ModeSpec {
        name: "Tram",
        stop_cost: 400.0,
        tile_cost: 60.0,
        line_upkeep: 250.0,
        stop_upkeep: 8.0,
        tile_upkeep: 0.5,
        speed_kmh: 28.0,
        headway_s: 240.0,
        dwell_s: 20.0,
        walk_tiles: 7,
        capacity: 4000.0,
        max_share: 0.6,
    },
    ModeSpec {
        name: "Métro",
        stop_cost: 2500.0,
        tile_cost: 250.0,
        line_upkeep: 450.0,
        stop_upkeep: 30.0,
        tile_upkeep: 2.0,
        speed_kmh: 50.0,
        headway_s: 180.0,
        dwell_s: 25.0,
        walk_tiles: 9,
        capacity: 10000.0,
        max_share: 0.7,
    },
];

pub const MAX_LINES: usize = 48;
pub const MAX_STOPS: usize = 40;
/// Recette d'un voyageur quotidien sur un mois (§).
pub const FARE_PER_RIDER: f64 = 0.6;
/// Correspondance à pied entre deux arrêts (cases, distance de Manhattan).
const TRANSFER_TILES: i64 = 2;
const WALK_S_PER_TILE: f64 = 16.0 / 1.4;
/// Voiture : se garer, sortir du parking (comme le trafic).
const CAR_DOOR_S: f64 = 180.0;
/// Échelle du choix voiture / transports (s) : 5 min d'écart font pencher nettement.
const CHOICE_SCALE_S: f64 = 300.0;
/// Avance donnée aux transports (s) : pas de parking à chercher ni d'essence à payer.
const TRANSIT_BONUS_S: f64 = 240.0;
const TILE_M: f64 = 16.0;

pub fn mode_spec(m: u8) -> Option<&'static ModeSpec> {
    MODES.get(m as usize)
}

/// Une ligne telle qu'enregistrée.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct LineSave {
    pub id: u32,
    pub mode: u8,
    pub name: String,
    /// Cases des arrêts, dans l'ordre (index y × taille + x).
    pub stops: Vec<u32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct TransitSave {
    pub lines: Vec<LineSave>,
    #[serde(rename = "nextId")]
    pub next_id: u32,
}

/// Ce qu'une ligne a donné au dernier calcul.
#[derive(Clone, Copy, Debug, Default)]
struct LineStats {
    riders: f64,
    demand: f64,
}

#[derive(Default)]
pub struct Transit {
    pub lines: Vec<LineSave>,
    next_id: u32,
    /// Tracé de chaque ligne (cases, d'un terminus à l'autre), vide si interrompue.
    paths: Vec<Vec<i32>>,
    /// Position de chaque arrêt dans le tracé.
    stop_at: Vec<Vec<usize>>,
    /// Durée de chaque tronçon entre deux arrêts (s), pour chaque ligne.
    legs: Vec<Vec<f64>>,
    dirty: bool,
    stats: HashMap<u32, LineStats>,
    pub riders: f64,
    /// Arrêts desservis par case (bit par mode), pour le bonheur et la valeur du terrain.
    pub near_stop: Vec<u8>,
    pub version: u32,
}

/// Vue d'une ligne pour l'affichage.
#[derive(Serialize)]
pub struct LineView {
    pub id: u32,
    pub mode: u8,
    pub name: String,
    pub stops: Vec<u32>,
    pub path: Vec<i32>,
    pub broken: bool,
    pub riders: f64,
    pub demand: f64,
    pub capacity: f64,
    #[serde(rename = "monthlyCost")]
    pub monthly_cost: f64,
    #[serde(rename = "minutes")]
    pub minutes: f64,
}

#[derive(Serialize)]
pub struct TransitView {
    pub lines: Vec<LineView>,
    pub riders: f64,
    pub fares: f64,
    pub upkeep: f64,
    pub version: u32,
}

/// Prix d'une ligne avant sa création.
#[derive(Serialize, Default)]
pub struct LineQuote {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub cost: f64,
    pub path: Vec<i32>,
}

/// Chemin le plus court (en cases) sur les routes entre deux cases, ou None.
fn road_path(roads: &[u8], size: usize, from: usize, to: usize, tram: bool) -> Option<Vec<i32>> {
    if from == to {
        return Some(vec![from as i32]);
    }
    let ok = |t: u8| if tram { serves_buildings(t) } else { t != 0 };
    if !ok(roads[from]) || !ok(roads[to]) {
        return None;
    }
    let n = roads.len();
    let mut parent = vec![-2i32; n];
    parent[from] = -1;
    let mut queue = VecDeque::from([from]);
    while let Some(u) = queue.pop_front() {
        if u == to {
            break;
        }
        let x = u % size;
        let near = [
            u as i64 - size as i64,
            (u + size) as i64,
            if x > 0 { u as i64 - 1 } else { -1 },
            if x < size - 1 { (u + 1) as i64 } else { -1 },
        ];
        for v in near {
            if v < 0 || v as usize >= n {
                continue;
            }
            let v = v as usize;
            if parent[v] != -2 || !ok(roads[v]) || !roads_connect(roads[u], roads[v]) {
                continue;
            }
            parent[v] = u as i32;
            queue.push_back(v);
        }
    }
    if parent[to] == -2 {
        return None;
    }
    let mut out = Vec::new();
    let mut v = to as i32;
    while v >= 0 {
        out.push(v);
        v = parent[v as usize];
    }
    out.reverse();
    Some(out)
}

/// Tunnel du métro : en L, comme les routes tracées au clic.
fn tunnel_path(size: usize, from: usize, to: usize) -> Vec<i32> {
    let (ax, ay) = ((from % size) as i64, (from / size) as i64);
    let (bx, by) = ((to % size) as i64, (to / size) as i64);
    let dx = (bx - ax).signum();
    let dy = (by - ay).signum();
    let (mut x, mut y) = (ax, ay);
    let mut out = vec![(y * size as i64 + x) as i32];
    let x_first = (bx - ax).abs() >= (by - ay).abs();
    let mut step = |x: &mut i64, y: &mut i64, along_x: bool| {
        if along_x {
            *x += dx;
        } else {
            *y += dy;
        }
        out.push((*y * size as i64 + *x) as i32);
    };
    if x_first {
        while x != bx {
            step(&mut x, &mut y, true);
        }
        while y != by {
            step(&mut x, &mut y, false);
        }
    } else {
        while y != by {
            step(&mut x, &mut y, false);
        }
        while x != bx {
            step(&mut x, &mut y, true);
        }
    }
    out
}

/// Tracé complet d'une ligne et index, dans ce tracé, de chaque arrêt.
fn line_path(roads: &[u8], size: usize, m: u8, stops: &[u32]) -> Option<(Vec<i32>, Vec<usize>)> {
    let mut path: Vec<i32> = vec![*stops.first()? as i32];
    let mut at = vec![0usize];
    for w in stops.windows(2) {
        let (a, b) = (w[0] as usize, w[1] as usize);
        let leg = if m == mode::METRO {
            tunnel_path(size, a, b)
        } else {
            road_path(roads, size, a, b, m == mode::TRAM)?
        };
        path.extend_from_slice(&leg[1..]);
        at.push(path.len() - 1);
    }
    Some((path, at))
}

/// Ralentissement des bouchons d'après le niveau de trafic de la case (comme le trafic).
fn jam_factor(level: u8) -> f64 {
    let ratio = (level as f64 / 127.5).min(3.0);
    1.0 + 0.15 * ratio.powi(4)
}

fn manhattan(size: usize, a: usize, b: usize) -> i64 {
    let (ax, ay) = ((a % size) as i64, (a / size) as i64);
    let (bx, by) = ((b % size) as i64, (b / size) as i64);
    (ax - bx).abs() + (ay - by).abs()
}

/// Un arrêt d'une ligne dans le graphe des correspondances.
struct Node {
    line: usize,
    tile: usize,
    walk: i64,
}

impl Transit {
    pub fn new() -> Self {
        Transit {
            next_id: 1,
            dirty: true,
            ..Default::default()
        }
    }

    pub fn load(save: Option<&TransitSave>) -> Self {
        let mut t = Transit::new();
        if let Some(s) = save {
            t.lines = s.lines.clone();
            t.next_id = s.next_id.max(1);
        }
        t
    }

    pub fn save(&self) -> Option<TransitSave> {
        if self.lines.is_empty() && self.next_id <= 1 {
            return None;
        }
        Some(TransitSave {
            lines: self.lines.clone(),
            next_id: self.next_id,
        })
    }

    /// Les routes ont changé : tracés à refaire.
    pub fn roads_changed(&mut self) {
        self.dirty = true;
    }

    /// Recalcule tracés, temps de parcours et cases desservies si besoin.
    pub fn refresh(&mut self, roads: &[u8], levels: &[u8], size: usize) {
        if !self.dirty && self.paths.len() == self.lines.len() {
            self.update_legs(roads, levels);
            return;
        }
        self.dirty = false;
        let old = std::mem::take(&mut self.paths);
        self.stop_at.clear();
        for l in &self.lines {
            let (p, at) = line_path(roads, size, l.mode, &l.stops).unwrap_or_default();
            self.paths.push(p);
            self.stop_at.push(at);
        }
        if old != self.paths {
            self.version += 1;
        }
        self.update_legs(roads, levels);
        self.near_stop = vec![0; size * size];
        for (k, l) in self.lines.iter().enumerate() {
            if self.paths[k].is_empty() {
                continue;
            }
            let r = MODES[l.mode as usize].walk_tiles;
            for &s in &l.stops {
                let (sx, sy) = ((s as usize % size) as i64, (s as usize / size) as i64);
                for dy in -r..=r {
                    for dx in -(r - dy.abs())..=(r - dy.abs()) {
                        let (x, y) = (sx + dx, sy + dy);
                        if in_bounds(x, y, size) {
                            self.near_stop[y as usize * size + x as usize] |= 1 << l.mode;
                        }
                    }
                }
            }
        }
    }

    fn update_legs(&mut self, roads: &[u8], levels: &[u8]) {
        self.legs.clear();
        for (k, l) in self.lines.iter().enumerate() {
            let spec = &MODES[l.mode as usize];
            let path = &self.paths[k];
            if path.is_empty() {
                self.legs.push(Vec::new());
                continue;
            }
            let tile_s = |t: usize| -> f64 {
                let mut kmh = spec.speed_kmh;
                let mut jam = 1.0;
                if l.mode == mode::BUS {
                    if let Some(r) = road_spec(roads[t]) {
                        kmh = kmh.min(r.speed_kmh);
                    }
                    jam = jam_factor(levels.get(t).copied().unwrap_or(0));
                }
                TILE_M / (kmh / 3.6) * jam
            };
            let at = &self.stop_at[k];
            let legs: Vec<f64> = at
                .windows(2)
                .map(|w| {
                    path[w[0] + 1..=w[1]]
                        .iter()
                        .fold(spec.dwell_s, |a, &t| a + tile_s(t as usize))
                })
                .collect();
            self.legs.push(legs);
        }
    }

    /// Problème qui empêche de tracer cette ligne, ou None.
    fn line_problem(
        &self,
        sim_roads: &[u8],
        size: usize,
        m: u8,
        stops: &[(i64, i64)],
    ) -> Option<String> {
        let spec = mode_spec(m)?;
        if stops.len() < 2 {
            return Some("Il faut au moins deux arrêts".into());
        }
        if stops.len() > MAX_STOPS {
            return Some(format!("{MAX_STOPS} arrêts au plus par ligne"));
        }
        if self.lines.len() >= MAX_LINES {
            return Some(format!("{MAX_LINES} lignes au plus dans la ville"));
        }
        for (k, &(x, y)) in stops.iter().enumerate() {
            if !in_bounds(x, y, size) {
                return Some("Arrêt hors de la carte".into());
            }
            let t = sim_roads[y as usize * size + x as usize];
            if !serves_buildings(t) {
                return Some(format!(
                    "{} : les arrêts se posent sur une rue ou une avenue",
                    spec.name
                ));
            }
            if k > 0 && stops[k - 1] == (x, y) {
                return Some("Deux arrêts de suite au même endroit".into());
            }
        }
        None
    }

    /// Prix d'une ligne et son tracé, ou la raison du refus.
    pub fn quote(&self, roads: &[u8], size: usize, m: u8, stops: &[(i64, i64)]) -> LineQuote {
        let refuse = |r: String| LineQuote {
            ok: false,
            reason: Some(r),
            ..Default::default()
        };
        if let Some(p) = self.line_problem(roads, size, m, stops) {
            return refuse(p);
        }
        let spec = &MODES[m as usize];
        let tiles: Vec<u32> = stops
            .iter()
            .map(|&(x, y)| (y as usize * size + x as usize) as u32)
            .collect();
        let Some((path, _)) = line_path(roads, size, m, &tiles) else {
            return refuse(if m == mode::TRAM {
                "Tram : les arrêts doivent être reliés par des rues ou des avenues".into()
            } else {
                "Bus : les arrêts ne sont pas reliés par la route".into()
            });
        };
        // Arrêts et rails déjà posés par une autre ligne du même mode : gratuits.
        let mut stops_have = std::collections::HashSet::new();
        let mut tiles_have = std::collections::HashSet::new();
        for (k, l) in self.lines.iter().enumerate() {
            if l.mode != m {
                continue;
            }
            stops_have.extend(l.stops.iter().copied());
            if let Some(p) = self.paths.get(k) {
                tiles_have.extend(p.iter().copied());
            }
        }
        let mut new_stops: Vec<u32> = tiles
            .iter()
            .copied()
            .filter(|s| !stops_have.contains(s))
            .collect();
        new_stops.sort_unstable();
        new_stops.dedup();
        let mut new_tiles: Vec<i32> = path
            .iter()
            .copied()
            .filter(|t| !tiles_have.contains(t))
            .collect();
        new_tiles.sort_unstable();
        new_tiles.dedup();
        LineQuote {
            ok: true,
            reason: None,
            cost: new_stops.len() as f64 * spec.stop_cost + new_tiles.len() as f64 * spec.tile_cost,
            path,
        }
    }

    /// Ajoute une ligne (le prix est vérifié et payé par l'appelant). Renvoie son numéro.
    pub fn add_line(
        &mut self,
        size: usize,
        m: u8,
        stops: &[(i64, i64)],
        name: Option<&str>,
    ) -> u32 {
        let id = self.next_id;
        self.next_id += 1;
        let count = self.lines.iter().filter(|l| l.mode == m).count() + 1;
        let name = name
            .map(|s| s.trim().chars().take(32).collect::<String>())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("{} {count}", MODES[m as usize].name));
        self.lines.push(LineSave {
            id,
            mode: m,
            name,
            stops: stops
                .iter()
                .map(|&(x, y)| (y as usize * size + x as usize) as u32)
                .collect(),
        });
        self.dirty = true;
        id
    }

    pub fn delete_line(&mut self, id: u32) -> bool {
        let before = self.lines.len();
        self.lines.retain(|l| l.id != id);
        self.stats.remove(&id);
        self.dirty = true;
        self.version += 1;
        self.lines.len() != before
    }

    pub fn rename_line(&mut self, id: u32, name: &str) -> bool {
        let name: String = name.trim().chars().take(32).collect();
        if name.is_empty() {
            return false;
        }
        match self.lines.iter_mut().find(|l| l.id == id) {
            Some(l) => {
                l.name = name;
                self.version += 1;
                true
            }
            None => false,
        }
    }

    /// Entretien mensuel de chaque ligne (§).
    fn line_upkeep(&self) -> Vec<f64> {
        let mut seen_stops = std::collections::HashSet::new();
        let mut seen_tiles = std::collections::HashSet::new();
        self.lines
            .iter()
            .enumerate()
            .map(|(k, l)| {
                let spec = &MODES[l.mode as usize];
                let stops = l
                    .stops
                    .iter()
                    .filter(|&&s| seen_stops.insert((l.mode, s)))
                    .count() as f64;
                let tiles = self
                    .paths
                    .get(k)
                    .map(|p| {
                        p.iter()
                            .filter(|&&t| seen_tiles.insert((l.mode, t)))
                            .count()
                    })
                    .unwrap_or(0) as f64;
                spec.line_upkeep + stops * spec.stop_upkeep + tiles * spec.tile_upkeep
            })
            .collect()
    }

    pub fn monthly_upkeep(&self) -> f64 {
        self.line_upkeep().iter().fold(0.0, |a, b| a + b)
    }

    pub fn monthly_fares(&self) -> f64 {
        self.riders * FARE_PER_RIDER
    }

    /// Les actifs qui prennent les transports en commun quittent la liste des trajets en voiture.
    /// `car_s_per_tile` : temps moyen d'une case en voiture au dernier calcul.
    pub fn assign(&mut self, size: usize, commutes: &mut [Commute], car_s_per_tile: f64) {
        self.riders = 0.0;
        for s in self.stats.values_mut() {
            *s = LineStats::default();
        }
        let lines_ok: Vec<usize> = (0..self.lines.len())
            .filter(|&k| !self.paths.get(k).is_none_or(|p| p.is_empty()))
            .collect();
        if lines_ok.is_empty() {
            return;
        }
        // Graphe : un nœud par arrêt de ligne ; trajets le long des lignes, correspondances à pied.
        let mut nodes: Vec<Node> = Vec::new();
        let mut first_node = vec![0usize; self.lines.len()];
        for &k in &lines_ok {
            first_node[k] = nodes.len();
            let l = &self.lines[k];
            for &s in &l.stops {
                nodes.push(Node {
                    line: k,
                    tile: s as usize,
                    walk: MODES[l.mode as usize].walk_tiles,
                });
            }
        }
        let n = nodes.len();
        let mut edges: Vec<Vec<(usize, f64)>> = vec![Vec::new(); n];
        for &k in &lines_ok {
            let base = first_node[k];
            for (j, &leg) in self.legs[k].iter().enumerate() {
                edges[base + j].push((base + j + 1, leg));
                edges[base + j + 1].push((base + j, leg));
            }
        }
        for a in 0..n {
            for b in 0..n {
                if nodes[a].line == nodes[b].line {
                    continue;
                }
                let d = manhattan(size, nodes[a].tile, nodes[b].tile);
                if d <= TRANSFER_TILES {
                    let wait = MODES[self.lines[nodes[b].line].mode as usize].headway_s / 2.0;
                    edges[a].push((b, d as f64 * WALK_S_PER_TILE + wait));
                }
            }
        }
        // Plus courts chemins de chaque arrêt vers tous les autres (graphe petit) + lignes empruntées.
        let mut time = vec![f64::INFINITY; n * n];
        let mut used = vec![0u64; n * n];
        for s in 0..n {
            let wait = MODES[self.lines[nodes[s].line].mode as usize].headway_s / 2.0;
            let row = s * n;
            time[row + s] = wait;
            used[row + s] = 1u64 << nodes[s].line;
            let mut done = vec![false; n];
            loop {
                let mut u = usize::MAX;
                let mut best = f64::INFINITY;
                for v in 0..n {
                    if !done[v] && time[row + v] < best {
                        best = time[row + v];
                        u = v;
                    }
                }
                if u == usize::MAX {
                    break;
                }
                done[u] = true;
                for &(v, c) in &edges[u] {
                    let t = best + c;
                    if t < time[row + v] {
                        time[row + v] = t;
                        used[row + v] = used[row + u] | (1u64 << nodes[v].line);
                    }
                }
            }
        }
        // Arrêts à portée de chaque case (mis en cache : beaucoup de trajets partagent une case).
        let mut reach: HashMap<usize, Vec<(usize, f64)>> = HashMap::new();
        let mut near = |tile: usize| -> Vec<(usize, f64)> {
            reach
                .entry(tile)
                .or_insert_with(|| {
                    (0..n)
                        .filter_map(|k| {
                            let d = manhattan(size, tile, nodes[k].tile);
                            (d <= nodes[k].walk).then_some((k, d as f64 * WALK_S_PER_TILE))
                        })
                        .collect()
                })
                .clone()
        };
        // Premier passage : ce que chacun voudrait faire ; second : capacité des lignes.
        let mut wish: Vec<(usize, f64, u64)> = Vec::new();
        let mut demand = vec![0.0f64; self.lines.len()];
        for (ci, c) in commutes.iter().enumerate() {
            if c.people <= 0.0 || c.home < 0 || c.work < 0 {
                continue;
            }
            let (home, work) = (c.home as usize, c.work as usize);
            if home >= size * size || work >= size * size {
                continue;
            }
            let from = near(home);
            if from.is_empty() {
                continue;
            }
            let to = near(work);
            if to.is_empty() {
                continue;
            }
            let mut best = f64::INFINITY;
            let mut mask = 0u64;
            for &(o, wo) in &from {
                for &(d, wd) in &to {
                    let t = wo + time[o * n + d] + wd;
                    if t < best {
                        best = t;
                        mask = used[o * n + d];
                    }
                }
            }
            if !best.is_finite() {
                continue;
            }
            let car = manhattan(size, home, work) as f64 * car_s_per_tile + CAR_DOOR_S;
            let mut share: f64 = 0.0;
            for k in 0..self.lines.len() {
                if mask & (1u64 << k) != 0 {
                    share = share.max(MODES[self.lines[k].mode as usize].max_share);
                }
            }
            share /= 1.0 + ((best - car - TRANSIT_BONUS_S) / CHOICE_SCALE_S).exp();
            let riders = c.people * share;
            if riders <= 0.0 {
                continue;
            }
            for (k, d) in demand.iter_mut().enumerate() {
                if mask & (1u64 << k) != 0 {
                    *d += riders;
                }
            }
            wish.push((ci, riders, mask));
        }
        let factor: Vec<f64> = demand
            .iter()
            .enumerate()
            .map(|(k, &d)| {
                let cap = MODES[self.lines[k].mode as usize].capacity;
                if d > cap {
                    cap / d
                } else {
                    1.0
                }
            })
            .collect();
        let mut carried = vec![0.0f64; self.lines.len()];
        for (ci, riders, mask) in wish {
            let mut f: f64 = 1.0;
            for (k, &fk) in factor.iter().enumerate() {
                if mask & (1u64 << k) != 0 {
                    f = f.min(fk);
                }
            }
            let r = riders * f;
            commutes[ci].people -= r;
            self.riders += r;
            for (k, c) in carried.iter_mut().enumerate() {
                if mask & (1u64 << k) != 0 {
                    *c += r;
                }
            }
        }
        for (k, l) in self.lines.iter().enumerate() {
            self.stats.insert(
                l.id,
                LineStats {
                    riders: carried[k],
                    demand: demand[k],
                },
            );
        }
        self.riders = round(self.riders);
        self.version += 1;
    }

    pub fn view(&self) -> TransitView {
        let upkeep = self.line_upkeep();
        let lines = self
            .lines
            .iter()
            .enumerate()
            .map(|(k, l)| {
                let spec = &MODES[l.mode as usize];
                let st = self.stats.get(&l.id).copied().unwrap_or_default();
                let path = self.paths.get(k).cloned().unwrap_or_default();
                let minutes = self
                    .legs
                    .get(k)
                    .map(|v| v.iter().fold(0.0, |a, b| a + b))
                    .unwrap_or(0.0)
                    / 60.0;
                LineView {
                    id: l.id,
                    mode: l.mode,
                    name: l.name.clone(),
                    stops: l.stops.clone(),
                    broken: path.is_empty(),
                    path,
                    riders: round(st.riders),
                    demand: round(st.demand),
                    capacity: spec.capacity,
                    monthly_cost: round(upkeep[k]),
                    minutes: round(minutes * 10.0) / 10.0,
                }
            })
            .collect();
        TransitView {
            lines,
            riders: self.riders,
            fares: round(self.monthly_fares()),
            upkeep: round(self.monthly_upkeep()),
            version: self.version,
        }
    }

    /// Bonus de valeur du terrain autour des stations de tram et de métro.
    pub fn adjust_land_value(&self, size: usize, v: &mut [u8]) {
        if self.near_stop.len() != size * size {
            return;
        }
        for (i, val) in v.iter_mut().enumerate() {
            let m = self.near_stop[i];
            let bonus = if m & (1 << mode::METRO) != 0 {
                12
            } else if m & (1 << mode::TRAM) != 0 {
                8
            } else if m & (1 << mode::BUS) != 0 {
                3
            } else {
                0
            };
            *val = (*val as u32 + bonus).min(100) as u8;
        }
    }

    /// Le foyer de cette case a-t-il un arrêt à portée de marche ?
    pub fn serves(&self, tile: usize) -> bool {
        self.near_stop.get(tile).is_some_and(|&m| m != 0)
    }
}
