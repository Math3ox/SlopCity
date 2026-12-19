//! Constantes du jeu. Ce sont les mêmes que dans `src/shared/*.ts`, que l'affichage
//! continue de lire : un test (`src/sim/engine.test.ts`) vérifie qu'elles concordent.

// ------------------------------------------------------------------ carte

pub const MAP_SIZE: usize = 128;

pub mod terrain {
    pub const GRASS: u8 = 0;
    pub const WATER: u8 = 1;
    pub const SAND: u8 = 2;
}

#[inline]
pub fn in_bounds(x: i64, y: i64, size: usize) -> bool {
    x >= 0 && y >= 0 && (x as usize) < size && (y as usize) < size
}

// ------------------------------------------------------------------ zones

pub mod zone {
    pub const NONE: u8 = 0;
    pub const RESIDENTIAL: u8 = 1;
    pub const COMMERCIAL: u8 = 2;
    pub const INDUSTRIAL: u8 = 3;
}

/// Zones imposables, dans l'ordre R, C, I.
pub const TAXED_ZONES: [u8; 3] = [zone::RESIDENTIAL, zone::COMMERCIAL, zone::INDUSTRIAL];

pub fn zone_cost(z: u8) -> f64 {
    match z {
        zone::RESIDENTIAL => 5.0,
        zone::COMMERCIAL => 8.0,
        zone::INDUSTRIAL => 6.0,
        _ => 0.0,
    }
}

pub const DEZONE_COST: f64 = 1.0;

pub fn zone_name(z: u8) -> &'static str {
    match z {
        zone::RESIDENTIAL => "résidentielle",
        zone::COMMERCIAL => "commerciale",
        zone::INDUSTRIAL => "industrielle",
        _ => "aucune",
    }
}

// ------------------------------------------------------------------ voies

pub mod road {
    pub const NONE: u8 = 0;
    pub const STREET: u8 = 1;
    pub const AVENUE: u8 = 2;
    pub const HIGHWAY: u8 = 3;
    pub const RAMP: u8 = 4;
    /// Autoroute régionale 2 × 2 voies, pour le trafic entre les villes de la région.
    pub const REGIONAL: u8 = 5;
}

#[derive(Clone, Copy, Debug)]
pub struct RoadSpec {
    pub cost: f64,
    pub upkeep: f64,
    pub speed_kmh: f64,
    pub capacity: f64,
    pub junction_s: f64,
    pub serves_buildings: bool,
}

pub fn road_spec(t: u8) -> Option<RoadSpec> {
    let s = |cost, upkeep, speed_kmh, capacity, junction_s, serves_buildings| RoadSpec {
        cost,
        upkeep,
        speed_kmh,
        capacity,
        junction_s,
        serves_buildings,
    };
    match t {
        road::STREET => Some(s(10.0, 0.5, 40.0, 400.0, 4.0, true)),
        road::AVENUE => Some(s(25.0, 1.0, 60.0, 1200.0, 5.0, true)),
        road::HIGHWAY => Some(s(60.0, 2.0, 110.0, 3000.0, 1.0, false)),
        road::RAMP => Some(s(40.0, 1.0, 50.0, 900.0, 2.0, false)),
        road::REGIONAL => Some(s(120.0, 3.0, 130.0, 6000.0, 1.0, false)),
        _ => None,
    }
}

pub const BRIDGE_FACTOR: f64 = 5.0;

/// Surcoût de chaque style de pont (voir src/shared/bridges.ts, même ordre).
/// 0 = choisi d'office selon la longueur.
pub const BRIDGE_STYLE_FACTORS: [f64; 11] = [1.0, 1.0, 0.8, 1.2, 1.4, 2.0, 2.2, 3.0, 1.6, 1.8, 1.8];

pub fn bridge_style_factor(style: u8) -> f64 {
    BRIDGE_STYLE_FACTORS
        .get(style as usize)
        .copied()
        .unwrap_or(1.0)
}
pub const BULLDOZE_COST: f64 = 2.0;

#[inline]
pub fn serves_buildings(t: u8) -> bool {
    t == road::STREET || t == road::AVENUE
}

/// Autoroute ou autoroute régionale : voies rapides qu'on ne quitte que par une bretelle.
#[inline]
pub fn is_motorway(t: u8) -> bool {
    t == road::HIGHWAY || t == road::REGIONAL
}

/// Deux cases de route voisines sont-elles reliées ? Hiérarchie : la rue se branche sur
/// l'avenue, l'avenue (ou une bretelle) sur l'autoroute, régionale ou non.
#[inline]
pub fn roads_connect(a: u8, b: u8) -> bool {
    if a == 0 || b == 0 {
        return false;
    }
    let ha = is_motorway(a);
    let hb = is_motorway(b);
    if ha == hb {
        return true;
    }
    let other = if ha { b } else { a };
    other == road::RAMP || other == road::AVENUE
}

pub fn traffic_level(load: f64, capacity: f64) -> u8 {
    if load <= 0.0 {
        return 0;
    }
    crate::js::round((load / capacity) * 127.5).clamp(1.0, 255.0) as u8
}

// ------------------------------------------------------------------ réseaux et bâtiments

pub mod net {
    pub const POWER_LINE: u8 = 1;
    pub const WATER_PIPE: u8 = 2;
}

pub mod service {
    pub const POWER: u8 = 1;
    pub const WATER: u8 = 2;
}

pub mod st {
    pub const NONE: u8 = 0;
    pub const COAL_PLANT: u8 = 1;
    pub const WATER_PUMP: u8 = 2;
    pub const POLICE_STATION: u8 = 3;
    pub const FIRE_STATION: u8 = 4;
    pub const CLINIC: u8 = 5;
    pub const SCHOOL: u8 = 6;
    pub const LANDFILL: u8 = 7;
    pub const SQUARE: u8 = 8;
    pub const GARDEN: u8 = 9;
    pub const BOULES: u8 = 10;
    pub const NUCLEAR_PLANT: u8 = 11;
    pub const WIND_TURBINE: u8 = 12;
    /// Grand projet régional : les 4 bits bas donnent son genre (voir `grand`), pas sa position.
    pub const GRAND: u8 = 13;
    pub const DAM: u8 = 14;
    /// Monument débloqué par un palier : les 4 bits bas donnent son genre (voir `progress`).
    pub const LANDMARK: u8 = 15;
}

#[derive(Clone, Copy, Debug)]
pub struct StructureSpec {
    pub size: i64,
    pub cost: f64,
    pub upkeep: f64,
    pub service: u8,
    pub capacity: f64,
}

pub fn structure_spec(t: u8) -> Option<StructureSpec> {
    let s = |size, cost, upkeep, service, capacity| StructureSpec {
        size,
        cost,
        upkeep,
        service,
        capacity,
    };
    match t {
        st::COAL_PLANT => Some(s(3, 3000.0, 250.0, service::POWER, 800.0)),
        st::WATER_PUMP => Some(s(2, 1200.0, 100.0, service::WATER, 500.0)),
        st::POLICE_STATION => Some(s(2, 1500.0, 120.0, 0, 0.0)),
        st::FIRE_STATION => Some(s(2, 1400.0, 110.0, 0, 0.0)),
        st::CLINIC => Some(s(2, 2000.0, 150.0, 0, 0.0)),
        st::SCHOOL => Some(s(3, 2500.0, 160.0, 0, 0.0)),
        st::LANDFILL => Some(s(3, 2000.0, 100.0, 0, 0.0)),
        st::SQUARE => Some(s(1, 300.0, 10.0, 0, 0.0)),
        st::GARDEN => Some(s(2, 1200.0, 40.0, 0, 0.0)),
        st::BOULES => Some(s(1, 250.0, 8.0, 0, 0.0)),
        st::NUCLEAR_PLANT => Some(s(3, 15000.0, 700.0, service::POWER, 4000.0)),
        st::WIND_TURBINE => Some(s(1, 900.0, 15.0, service::POWER, 60.0)),
        // Barrage au fil de l'eau : en travers d'une rivière, propre, production moyenne.
        st::DAM => Some(s(4, 10000.0, 350.0, service::POWER, 2000.0)),
        _ => None,
    }
}

pub const POWER_LINE_COST: f64 = 5.0;
pub const WATER_PIPE_COST: f64 = 6.0;

/// Type sur les 4 bits hauts, position dans l'emprise (dx + 4 dy) sur les 4 bits bas.
#[inline]
pub fn encode_structure(t: u8, dx: i64, dy: i64) -> u8 {
    (t << 4) | ((dx + 4 * dy) as u8)
}

#[inline]
pub fn structure_type(v: u8) -> u8 {
    v >> 4
}

/// Coin haut de l'emprise du bâtiment qui occupe la tuile (x, y).
#[inline]
pub fn structure_origin(v: u8, x: i64, y: i64) -> (i64, i64) {
    let pos = (v & 15) as i64;
    (x - pos % 4, y - pos / 4)
}

// ------------------------------------------------------------------ services publics

pub mod civic {
    pub const POLICE: usize = 0;
    pub const FIRE: usize = 1;
    pub const HEALTH: usize = 2;
    pub const SCHOOL: usize = 3;
    pub const GARBAGE: usize = 4;
}
pub const CIVIC_COUNT: usize = 5;

#[derive(Clone, Copy, Debug)]
pub struct ModuleSpec {
    pub cost: f64,
    pub upkeep: f64,
    pub radius: f64,
    pub strength: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct CivicSpec {
    pub service: usize,
    pub label: &'static str,
    pub radius: f64,
    pub strength: f64,
    pub modules: [ModuleSpec; 2],
}

const fn m(cost: f64, upkeep: f64, radius: f64, strength: f64) -> ModuleSpec {
    ModuleSpec {
        cost,
        upkeep,
        radius,
        strength,
    }
}

pub fn civic_spec(t: u8) -> Option<CivicSpec> {
    match t {
        st::POLICE_STATION => Some(CivicSpec {
            service: civic::POLICE,
            label: "Police",
            radius: 10.0,
            strength: 60.0,
            modules: [m(600.0, 40.0, 5.0, 0.0), m(800.0, 50.0, 0.0, 35.0)],
        }),
        st::FIRE_STATION => Some(CivicSpec {
            service: civic::FIRE,
            label: "Pompiers",
            radius: 9.0,
            strength: 60.0,
            modules: [m(700.0, 45.0, 5.0, 0.0), m(500.0, 30.0, 0.0, 35.0)],
        }),
        st::CLINIC => Some(CivicSpec {
            service: civic::HEALTH,
            label: "Santé",
            radius: 8.0,
            strength: 60.0,
            modules: [m(700.0, 50.0, 5.0, 0.0), m(1200.0, 80.0, 1.0, 35.0)],
        }),
        st::SCHOOL => Some(CivicSpec {
            service: civic::SCHOOL,
            label: "Éducation",
            radius: 9.0,
            strength: 60.0,
            modules: [m(600.0, 40.0, 5.0, 0.0), m(1000.0, 60.0, 0.0, 35.0)],
        }),
        st::LANDFILL => Some(CivicSpec {
            service: civic::GARBAGE,
            label: "Ordures",
            radius: 16.0,
            strength: 70.0,
            modules: [m(2500.0, 120.0, 0.0, 0.0), m(800.0, 50.0, 8.0, 20.0)],
        }),
        _ => None,
    }
}

/// Bâtiments de service, dans l'ordre de `CIVIC_STRUCTURES` côté TypeScript.
pub const CIVIC_STRUCTURES: [u8; 5] = [
    st::POLICE_STATION,
    st::FIRE_STATION,
    st::CLINIC,
    st::SCHOOL,
    st::LANDFILL,
];

#[inline]
pub fn is_civic(t: u8) -> bool {
    civic_spec(t).is_some()
}

/// Module de la décharge qui brûle les ordures (bit dans `modules`).
pub const INCINERATOR: u8 = 1;
/// Cases alimentées par l'électricité d'un incinérateur (une centrale au charbon : 800).
pub const INCINERATOR_POWER: f64 = 150.0;
pub const LANDFILL_FULL: u8 = 255;

/// Modules d'une pompe ou d'une centrale au charbon (bits dans `modules`, comme les services).
/// Pompe : usine de potabilisation (l'eau du robinet reste propre même puisée dans une rivière sale).
pub const DRINKING_PLANT: u8 = 1;
/// Pompe : station d'épuration (traite les eaux usées de la ville avant de les rendre à la rivière).
pub const SEWAGE_PLANT: u8 = 2;
/// Centrale au charbon : électrofiltres sur les cheminées.
pub const ELECTROSTATIC: u8 = 1;
/// Eaux usées traitées par une station d'épuration (somme des niveaux des bâtiments).
pub const SEWAGE_CAPACITY: f64 = 1500.0;

#[derive(Clone, Copy, Debug)]
pub struct UtilityModule {
    pub cost: f64,
    pub upkeep: f64,
}

/// Modules qu'on peut ajouter à une pompe ou à une centrale au charbon, dans l'ordre des bits.
pub fn utility_modules(t: u8) -> &'static [UtilityModule] {
    match t {
        st::WATER_PUMP => &[
            UtilityModule {
                cost: 2000.0,
                upkeep: 80.0,
            },
            UtilityModule {
                cost: 4000.0,
                upkeep: 150.0,
            },
        ],
        st::COAL_PLANT => &[UtilityModule {
            cost: 3500.0,
            upkeep: 120.0,
        }],
        _ => &[],
    }
}

pub const VALUE_WEIGHTS: [f64; CIVIC_COUNT] = [0.2, 0.2, 0.2, 0.2, 0.0];
pub const BASE_LAND_VALUE: f64 = 20.0;
pub const DENSE_LAND_VALUE: f64 = 50.0;

// ------------------------------------------------------------------ parcs

#[derive(Clone, Copy, Debug)]
pub struct ParkSpec {
    pub radius: f64,
    pub strength: f64,
}

pub fn park_spec(t: u8) -> Option<ParkSpec> {
    match t {
        st::SQUARE => Some(ParkSpec {
            radius: 4.0,
            strength: 60.0,
        }),
        st::GARDEN => Some(ParkSpec {
            radius: 7.0,
            strength: 95.0,
        }),
        st::BOULES => Some(ParkSpec {
            radius: 4.0,
            strength: 50.0,
        }),
        _ => None,
    }
}

pub const GARBAGE_VISIBLE: u8 = 40;

// ------------------------------------------------------------------ croissance

pub const MAX_LEVEL: u8 = 3;
/// Usine high-tech : niveau au-dessus du 3, seulement en zone industrielle (voir growth.rs).
pub const TECH_LEVEL: u8 = 4;
pub const ROAD_REACH: i64 = 3;

/// Habitants (zone R) ou emplois (zones C et I) selon le niveau du bâtiment.
#[inline]
pub fn capacity(z: u8, level: u8) -> f64 {
    let l = level as usize;
    let table: [f64; 5] = match z {
        zone::RESIDENTIAL => [0.0, 8.0, 30.0, 120.0, 0.0],
        zone::COMMERCIAL => [0.0, 6.0, 20.0, 80.0, 0.0],
        // Niveau 4 : high-tech, moins d'emplois mais qualifiés (voir TECH_TAX dans growth.rs).
        zone::INDUSTRIAL => [0.0, 10.0, 30.0, 90.0, 70.0],
        _ => return 0.0,
    };
    if l < 5 {
        table[l]
    } else {
        0.0
    }
}

// ------------------------------------------------------------------ budget

pub const DEFAULT_TAX_RATE: f64 = 9.0;
pub const MIN_TAX_RATE: f64 = 0.0;
pub const MAX_TAX_RATE: f64 = 20.0;
pub const ROAD_UPKEEP: f64 = 0.5;
pub const NET_UPKEEP: f64 = 0.2;

pub fn tax_base_per_person(z: u8) -> f64 {
    if z == zone::RESIDENTIAL {
        10.0
    } else {
        12.0
    }
}

// ------------------------------------------------------------------ quartiers

pub const MAX_DISTRICTS: u8 = 15;
pub const DISTRICT_NAME_MAX: usize = 28;

pub const DISTRICT_COLORS: [u32; 15] = [
    0xe0503c, 0x3c78d8, 0xf0b428, 0x8c50c8, 0x28b4a0, 0xf07ab4, 0x9cc83c, 0xe08228, 0x5a5ae6,
    0xc83c78, 0x50c8f0, 0xb4783c, 0x3ca050, 0xdc3cdc, 0x787878,
];

pub const DISTRICT_NAMES: [&str; 15] = [
    "Centre-ville",
    "Le Faubourg",
    "Les Tilleuls",
    "La Gare",
    "Le Port",
    "Bellevue",
    "Les Halles",
    "Saint-Roch",
    "La Zone d’activités",
    "Le Vieux Bourg",
    "Les Acacias",
    "Beauséjour",
    "La Croix-Blanche",
    "Les Vignes",
    "Le Moulin",
];

#[derive(Clone, Copy, Debug, Default)]
pub struct PolicyEffects {
    pub crime: Option<f64>,
    pub garbage: Option<f64>,
    pub fire: Option<f64>,
    pub pollution: Option<f64>,
    pub land_value: Option<f64>,
    /// R, C, I.
    pub demand: [Option<f64>; 3],
    pub tax: [Option<f64>; 3],
    pub max_level: Option<u8>,
    pub dense_value: Option<f64>,
}

#[derive(Clone, Copy, Debug)]
pub struct PolicySpec {
    pub id: &'static str,
    pub cost_per_building: f64,
    pub cost_zone: Option<u8>,
    pub effects: PolicyEffects,
    /// Niveau de l'hôtel de ville qui la débloque (0 = toujours).
    pub hall: u8,
}

pub fn policies() -> [PolicySpec; 13] {
    let none = PolicyEffects::default();
    [
        PolicySpec {
            id: "police-municipale",
            cost_per_building: 1.0,
            cost_zone: None,
            effects: PolicyEffects {
                crime: Some(0.7),
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "tri-selectif",
            cost_per_building: 0.5,
            cost_zone: None,
            effects: PolicyEffects {
                garbage: Some(0.6),
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "detecteurs",
            cost_per_building: 0.3,
            cost_zone: None,
            effects: PolicyEffects {
                fire: Some(0.5),
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "zone-30",
            cost_per_building: 0.4,
            cost_zone: None,
            effects: PolicyEffects {
                pollution: Some(0.8),
                land_value: Some(5.0),
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "ville-fleurie",
            cost_per_building: 1.0,
            cost_zone: None,
            effects: PolicyEffects {
                land_value: Some(8.0),
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "normes-industrie",
            cost_per_building: 1.5,
            cost_zone: Some(zone::INDUSTRIAL),
            effects: PolicyEffects {
                pollution: Some(0.6),
                demand: [None, None, Some(-0.15)],
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "logement-social",
            cost_per_building: 1.2,
            cost_zone: Some(zone::RESIDENTIAL),
            effects: PolicyEffects {
                dense_value: Some(20.0),
                land_value: Some(-4.0),
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "zone-franche",
            cost_per_building: 0.0,
            cost_zone: None,
            effects: PolicyEffects {
                tax: [None, Some(0.5), Some(0.5)],
                demand: [None, Some(0.2), Some(0.2)],
                ..none
            },
            hall: 0,
        },
        PolicySpec {
            id: "secteur-sauvegarde",
            cost_per_building: 0.5,
            cost_zone: None,
            effects: PolicyEffects {
                max_level: Some(2),
                land_value: Some(12.0),
                ..none
            },
            hall: 0,
        },
        // Ordonnances avancées : hôtel de ville niveau 3.
        PolicySpec {
            id: "videoprotection",
            cost_per_building: 2.5,
            cost_zone: None,
            effects: PolicyEffects {
                crime: Some(0.55),
                land_value: Some(-2.0),
                ..none
            },
            hall: 3,
        },
        PolicySpec {
            id: "quartier-affaires",
            cost_per_building: 2.0,
            cost_zone: Some(zone::COMMERCIAL),
            effects: PolicyEffects {
                demand: [Some(-0.05), Some(0.25), None],
                land_value: Some(6.0),
                dense_value: Some(35.0),
                ..none
            },
            hall: 3,
        },
        PolicySpec {
            id: "ecoquartier",
            cost_per_building: 2.0,
            cost_zone: None,
            effects: PolicyEffects {
                pollution: Some(0.6),
                garbage: Some(0.7),
                land_value: Some(6.0),
                demand: [Some(0.08), None, Some(-0.2)],
                ..none
            },
            hall: 3,
        },
        PolicySpec {
            id: "plan-incendie",
            cost_per_building: 1.5,
            cost_zone: None,
            effects: PolicyEffects {
                fire: Some(0.25),
                ..none
            },
            hall: 3,
        },
    ]
}

pub fn policy_index(id: &str) -> Option<usize> {
    policies().iter().position(|p| p.id == id)
}

// ------------------------------------------------------------------ calendrier

pub const MONTH_DAYS: [i64; 12] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
pub const DAYS_PER_YEAR: i64 = 365;

/// Le jour donné est-il le premier d'un mois ?
pub fn is_month_start(days: i64) -> bool {
    let mut rest = days.max(0) % DAYS_PER_YEAR;
    let mut month = 0usize;
    while rest >= MONTH_DAYS[month.min(11)] {
        rest -= MONTH_DAYS[month.min(11)];
        month += 1;
    }
    rest == 0
}
