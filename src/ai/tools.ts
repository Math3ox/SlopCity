import type { Remote } from 'comlink';
import type { ActionResult, SimApi, SimSnapshot } from '../shared/api';
import { type Speed, formatDate } from '../shared/calendar';
import { GRAND_STRUCTURE, grandKindOf } from '../shared/grand';
import { LANDMARKS, LANDMARK_STRUCTURE, TIER_NAMES, landmarkKindOf } from '../shared/progress';
import { GRAND_KEYS, GRAND_PROJECTS } from '../shared/region';
import { type Tile, planLine } from '../shared/roads';
import { BRIDGE_SPECS, BRIDGE_STYLES, type BridgeStyle } from '../shared/bridges';
import type { TileReport } from '../shared/population';
import { ROAD_SPECS, RoadType } from '../shared/traffic';
import { TRANSIT_MODES, type TransitMode } from '../shared/transit';
import { Net, STRUCTURES, Structure, structureType } from '../shared/utilities';
import { MAP_SIZE, tileIndex } from '../shared/world';
import { ZONE_COST, ZONE_NAMES, Zone } from '../shared/zones';
import { MAP_LEGEND, MAP_VIEWS, MAX_MAP_SIDE, renderMap } from './map';
import { type McpTool, ToolError, choiceArg, intArg } from './mcp';
import { ZOOM_LEVELS } from '../render/lod';

/** Zooms de l'outil de capture (0 à 3), gardés stables : 0,25, 0,5, 1 et 2. */
const AI_LEVELS = [0.25, 0.5, 1, 2] as const;
const aiZoom = (z: number): number =>
  Math.max(0, (ZOOM_LEVELS as readonly number[]).indexOf(AI_LEVELS[z] ?? 1));

/** Ce que les outils de l'IA ont le droit de toucher dans la partie ouverte. */
export interface GameHost {
  sim: Remote<SimApi>;
  /** Reporte une action réussie à l'affichage (routes, zones, bâtiments, argent…). */
  applied(result: ActionResult, what: string, at: Tile): void;
  /** Après une création ou suppression de ligne : panneau et tracés à jour. */
  transitChanged(result?: ActionResult): Promise<void>;
  speed(): Speed;
  setSpeed(speed: Speed): void;
  save(slot: 'manuelle' | 'emplacement-1' | 'emplacement-2' | 'emplacement-3'): Promise<boolean>;
  /** Centre la caméra sur une case, au palier de zoom donné (indice dans ZOOM_LEVELS) s’il l’est. */
  lookAt(x: number, y: number, zoomIndex?: number): void;
  /** Image de la vue (PNG base64), réduite à `maxWidth` pixels de large au plus. */
  screenshot(maxWidth: number): Promise<string>;
}

const COORD = { type: 'integer', minimum: 0, maximum: MAP_SIZE - 1 };
const RECT = {
  x1: { ...COORD, description: 'Colonne de départ' },
  y1: { ...COORD, description: 'Rangée de départ' },
  x2: { ...COORD, description: 'Colonne d’arrivée' },
  y2: { ...COORD, description: 'Rangée d’arrivée' },
};
const RECT_KEYS = ['x1', 'y1', 'x2', 'y2'];

function tileArg(args: Record<string, unknown>, kx: string, ky: string): Tile {
  return { x: intArg(args, kx, 0, MAP_SIZE - 1), y: intArg(args, ky, 0, MAP_SIZE - 1) };
}

/** Nom du bâtiment de service, grand projet ou monument qui occupe une case. */
function structureName(value: number): string {
  const type: number = structureType(value);
  if (type === GRAND_STRUCTURE) {
    const key = GRAND_KEYS[grandKindOf(value)];
    return key ? GRAND_PROJECTS[key].name : 'grand projet';
  }
  if (type === LANDMARK_STRUCTURE) return LANDMARKS[landmarkKindOf(value)]?.name ?? 'monument';
  return STRUCTURES[type as Exclude<Structure, 0>]?.name ?? 'bâtiment';
}

const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} §`;

/** Bâtiments qu'on peut poser, par nom simple. */
type Building =
  { kind: 'structure'; type: Exclude<Structure, 0> } | { kind: 'landmark'; index: number };

const STRUCTURE_KEYS: Record<string, Exclude<Structure, 0>> = {
  centrale_charbon: Structure.CoalPlant,
  eolienne: Structure.WindTurbine,
  barrage: Structure.Dam,
  pompe_eau: Structure.WaterPump,
  commissariat: Structure.PoliceStation,
  caserne_pompiers: Structure.FireStation,
  centre_sante: Structure.Clinic,
  ecole: Structure.School,
  decharge: Structure.Landfill,
  square: Structure.Square,
  jardin: Structure.Garden,
  petanque: Structure.Boules,
};

const BUILDINGS: Record<string, Building> = {
  ...Object.fromEntries(
    Object.entries(STRUCTURE_KEYS).map(([k, type]) => [k, { kind: 'structure', type } as const]),
  ),
  ...Object.fromEntries(LANDMARKS.map((l, index) => [l.key, { kind: 'landmark', index } as const])),
};
const BUILDING_KEYS = Object.keys(BUILDINGS);

function buildingCatalog(): string {
  const lines = Object.entries(STRUCTURE_KEYS).map(([k, t]) => {
    const s = STRUCTURES[t];
    return `${k} : ${s.name}, ${s.size}×${s.size}, ${money(s.cost)}, entretien ${money(s.upkeep)}/mois`;
  });
  for (const l of LANDMARKS) {
    lines.push(
      `${l.key} : ${l.name} (monument, débloqué par palier), ${l.w}×${l.h}, ${money(l.cost)}`,
    );
  }
  return lines.join('\n');
}

const ROAD_KEYS = {
  rue: RoadType.Street,
  avenue: RoadType.Avenue,
  autoroute: RoadType.Highway,
  bretelle: RoadType.Ramp,
  autoroute_regionale: RoadType.Regional,
} as const;
const ZONE_KEYS = {
  residentiel: Zone.Residential,
  commercial: Zone.Commercial,
  industriel: Zone.Industrial,
  aucune: Zone.None,
} as const;
const TAX_KEYS = {
  residentiel: Zone.Residential,
  commercial: Zone.Commercial,
  industriel: Zone.Industrial,
} as const;
const TRANSIT_KEYS = { bus: 0, tram: 1, metro: 2 } as const;

/** Résumé de la ville en quelques lignes, lisible par une IA. */
export function describeSnapshot(s: SimSnapshot): string {
  const net = (n: { capacity: number; demand: number }) =>
    n.capacity === 0 && n.demand === 0
      ? 'aucun besoin'
      : `${n.demand} cases demandées / ${n.capacity} fournies${n.demand > n.capacity ? ' (PÉNURIE)' : ''}`;
  const pct = (v: number) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}`;
  const l = s.lifeStats;
  const t = s.traffic;
  return [
    `Date : ${formatDate(s.tick)} (jour ${s.tick})`,
    `Argent : ${money(s.funds)}${s.lastMonthNet !== null ? `, solde du dernier mois ${money(s.lastMonthNet)}` : ''}`,
    `Palier : ${TIER_NAMES[s.tier] ?? s.tier}`,
    `Habitants : ${s.population}, emplois : ${s.jobs}, sans emploi : ${s.unemployed}, bonheur : ${s.happiness ?? '–'} / 100`,
    `Demande (−100 à +100) : résidentiel ${pct(s.demand.r)}, commercial ${pct(s.demand.c)}, industriel ${pct(s.demand.i)}`,
    `Électricité : ${net(s.power)}`,
    `Eau : ${net(s.water)}`,
    `Trajets : ${t.commuters} actifs, ${Math.round(t.averageMinutes)} min en moyenne, ${t.stranded} sans trajet possible, ${t.jammedTiles} cases bouchées ; ${s.transitRiders} en transports en commun`,
    `Vie de la ville : ${l.fires} feux, ${l.burned} bâtiments brûlés ce mois, ${l.crimes} délits (${l.arrests} arrêtés), ${l.garbageTiles} cases d’ordures, pollution ${l.pollution}/100`,
  ].join('\n');
}

function describeReport(r: TileReport): string[] {
  if (r.kind === 'work') {
    return [`Lieu de travail niveau ${r.level} : ${r.employees} employés / ${r.capacity} postes`];
  }
  return [
    `Logement niveau ${r.level} : ${r.residents} habitants / ${r.capacity} places, ${r.totalHouseholds} foyers, bonheur ${r.happiness ?? '–'} / 100`,
    r.grievances.length
      ? `Plaintes : ${r.grievances.map((g) => `${g.label} (${g.households} foyers)`).join(', ')}`
      : 'Pas de plainte.',
    ...r.households.slice(0, 3).map((h) => `« ${h.opinion} » (${h.name}, bonheur ${h.happiness})`),
  ];
}

function actionText(r: ActionResult, what: string): string {
  if (!r.ok) throw new ToolError(`Refusé : ${r.reason ?? 'action impossible'}`);
  return `${what} : fait pour ${money(r.cost)}. Reste ${money(r.funds)}.`;
}

/** Les outils proposés à l'IA. */
export function gameTools(host: GameHost): McpTool[] {
  const { sim } = host;
  const act = async (r: Promise<ActionResult>, what: string, at: Tile) => {
    const result = await r;
    const text = actionText(result, what);
    host.applied(result, what, at);
    return text;
  };

  return [
    {
      name: 'etat_ville',
      title: 'État de la ville',
      readOnly: true,
      description:
        'Résumé de la partie : date, argent, habitants, emplois, demande résidentielle/commerciale/industrielle, électricité, eau, trajets, incendies, délinquance, pollution. À appeler en premier, puis après chaque série d’actions.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => describeSnapshot(await sim.getSnapshot()),
    },
    {
      name: 'voir_carte',
      title: 'Voir la carte',
      readOnly: true,
      description: `Carte de la ville en texte, une lettre par case (x = colonne, y = rangée, de 0 à ${MAP_SIZE - 1}). Fenêtre de ${MAX_MAP_SIDE}×${MAX_MAP_SIDE} cases au plus. Vues : carte (légende renvoyée avec), ou un chiffre 0-9 par case pour valeur (du terrain), pollution, delinquance, trafic (sur les voies) ; electricite et eau montrent + (desservi) ou - (privé) sur les zones et bâtiments.`,
      inputSchema: {
        type: 'object',
        properties: {
          x: { ...COORD, description: 'Colonne du coin haut-gauche (défaut 32)' },
          y: { ...COORD, description: 'Rangée du coin haut-gauche (défaut 32)' },
          largeur: { type: 'integer', minimum: 1, maximum: MAX_MAP_SIDE, description: 'défaut 64' },
          hauteur: { type: 'integer', minimum: 1, maximum: MAX_MAP_SIDE, description: 'défaut 64' },
          vue: { type: 'string', enum: [...MAP_VIEWS], description: 'défaut carte' },
        },
      },
      run: async (args) => {
        const view = choiceArg(args, 'vue', MAP_VIEWS, 'carte');
        const win = {
          x: intArg(args, 'x', 0, MAP_SIZE - 1, 32),
          y: intArg(args, 'y', 0, MAP_SIZE - 1, 32),
          w: intArg(args, 'largeur', 1, MAX_MAP_SIDE, MAX_MAP_SIDE),
          h: intArg(args, 'hauteur', 1, MAX_MAP_SIDE, MAX_MAP_SIDE),
        };
        const [
          terrain,
          roads,
          trees,
          zones,
          nets,
          structures,
          buildings,
          services,
          landValue,
          life,
          traffic,
          snap,
        ] = await Promise.all([
          sim.getTerrain(),
          sim.getRoads(),
          sim.getTrees(),
          sim.getZones(),
          sim.getNets(),
          sim.getStructures(),
          sim.getBuildings(),
          sim.getServices(),
          sim.getLandValue(),
          sim.getLife(),
          sim.getTrafficLevels(),
          sim.getSnapshot(),
        ]);
        const map = renderMap(
          {
            terrain,
            roads,
            trees,
            zones,
            nets,
            structures,
            buildings,
            services,
            landValue,
            crime: life.crime,
            pollution: life.pollution,
            ruins: life.ruins,
            traffic,
            fires: snap.fires,
          },
          win,
          view,
        );
        const legend =
          view === 'carte'
            ? `Légende :\n${MAP_LEGEND}`
            : view === 'electricite' || view === 'eau'
              ? `Vue ${view} : + desservi, - privé (zones et bâtiments seulement).`
              : `Vue ${view} : . = 0, 1 à 9 = de faible à maximum.`;
        return `${map}\n\n${legend}`;
      },
    },
    {
      name: 'inspecter_case',
      title: 'Inspecter une case',
      readOnly: true,
      description:
        'Détails d’une case : terrain, voie, zone, bâtiment, services reçus, valeur, pollution, délinquance, et pour un logement ou un lieu de travail ses habitants, leur bonheur et leurs plaintes.',
      inputSchema: { type: 'object', properties: { x: COORD, y: COORD }, required: ['x', 'y'] },
      run: async (args) => {
        const t = tileArg(args, 'x', 'y');
        const i = tileIndex(t.x, t.y);
        const [terrain, roads, zones, structures, buildings, services, landValue, life, report] =
          await Promise.all([
            sim.getTerrain(),
            sim.getRoads(),
            sim.getZones(),
            sim.getStructures(),
            sim.getBuildings(),
            sim.getServices(),
            sim.getLandValue(),
            sim.getLife(),
            sim.inspectTile(t),
          ]);
        const terrainName = ['herbe', 'eau', 'sable'][terrain[i] ?? 0] ?? '?';
        const road = roads[i] ? ROAD_SPECS[roads[i] as Exclude<RoadType, 0>]?.name : null;
        const zone = (zones[i] ?? 0) as Zone;
        const s = structures[i] ?? 0;
        const sv = services[i] ?? 0;
        const lines = [
          `Case ${t.x}, ${t.y} : ${terrainName}`,
          road ? `Voie : ${road}` : '',
          zone ? `Zone ${ZONE_NAMES[zone]}, bâtiment niveau ${buildings[i] ?? 0}` : '',
          s ? `Bâtiment : ${structureName(s)}` : '',
          `Électricité : ${sv & 1 ? 'oui' : 'non'}, eau : ${sv & 2 ? 'oui' : 'non'}`,
          `Valeur du terrain ${landValue[i] ?? 0}/255, pollution ${life.pollution[i] ?? 0}/100, délinquance ${life.crime[i] ?? 0}/100`,
          ...(report ? describeReport(report) : []),
        ];
        return lines.filter(Boolean).join('\n');
      },
    },
    {
      name: 'construire_route',
      title: 'Construire une voie',
      description: `Trace une voie en ligne droite ou en L entre deux cases. Types : rue (${money(ROAD_SPECS[RoadType.Street].cost)}/case, la seule qui dessert les bâtiments avec l’avenue), avenue, autoroute (pas d’accès direct), bretelle (relie autoroute et rues). Une voie posée sur l’eau devient un pont (plus cher) ; « pont » choisit son style (0 = selon la longueur, ${BRIDGE_STYLES.filter(
        (k) => k,
      )
        .map((k) => `${k} ${BRIDGE_SPECS[k].name}`)
        .join(
          ', ',
        )}) et « viaduc » met tout le tracé droit en l’air, au-dessus de l’eau comme de la terre (les deux bouts sur la terre ferme). Les zones doivent toucher une rue ou une avenue pour se construire, et le courant et l’eau suivent les rues.`,
      inputSchema: {
        type: 'object',
        properties: {
          ...RECT,
          type: { type: 'string', enum: Object.keys(ROAD_KEYS), description: 'défaut rue' },
          pont: {
            type: 'integer',
            minimum: 0,
            maximum: 10,
            description: 'style de pont, défaut 0',
          },
          viaduc: { type: 'boolean', description: 'pont ou viaduc sur tout le tracé (droit)' },
        },
        required: RECT_KEYS,
      },
      run: (args) => {
        const a = tileArg(args, 'x1', 'y1');
        const b = tileArg(args, 'x2', 'y2');
        const key = choiceArg(
          args,
          'type',
          Object.keys(ROAD_KEYS) as (keyof typeof ROAD_KEYS)[],
          'rue',
        );
        const style = intArg(args, 'pont', 0, 10, 0);
        const elevated = args.viaduc === true;
        if (style || elevated) {
          const path = planLine(a, b);
          return act(
            sim.buildRoadPath(path, ROAD_KEYS[key], style, elevated),
            elevated ? `Pont (${BRIDGE_SPECS[style as BridgeStyle].name})` : `Voie (${key})`,
            b,
          );
        }
        return act(sim.buildRoad(a, b, ROAD_KEYS[key]), `Voie (${key})`, b);
      },
    },
    {
      name: 'zoner',
      title: 'Tracer une zone',
      description: `Zone tout le rectangle entre deux cases (coût par case : résidentiel ${ZONE_COST[Zone.Residential]} §, commercial ${ZONE_COST[Zone.Commercial]} §, industriel ${ZONE_COST[Zone.Industrial]} §). « aucune » efface. Les bâtiments poussent seuls si la zone touche une rue, a du courant et de l’eau, et s’il y a de la demande.`,
      inputSchema: {
        type: 'object',
        properties: { ...RECT, zone: { type: 'string', enum: Object.keys(ZONE_KEYS) } },
        required: [...RECT_KEYS, 'zone'],
      },
      run: (args) => {
        const a = tileArg(args, 'x1', 'y1');
        const b = tileArg(args, 'x2', 'y2');
        const key = choiceArg(args, 'zone', Object.keys(ZONE_KEYS) as (keyof typeof ZONE_KEYS)[]);
        return act(sim.zone(a, b, ZONE_KEYS[key]), `Zone ${key}`, b);
      },
    },
    {
      name: 'poser_reseau',
      title: 'Poser une ligne ou un tuyau',
      description:
        'Pose une ligne électrique ou un tuyau d’eau en ligne droite ou en L. Inutile le long des rues (elles portent déjà courant et eau) : sert à relier une centrale ou une pompe éloignée.',
      inputSchema: {
        type: 'object',
        properties: { ...RECT, reseau: { type: 'string', enum: ['electricite', 'eau'] } },
        required: [...RECT_KEYS, 'reseau'],
      },
      run: (args) => {
        const a = tileArg(args, 'x1', 'y1');
        const b = tileArg(args, 'x2', 'y2');
        const key = choiceArg(args, 'reseau', ['electricite', 'eau'] as const);
        const bit = key === 'eau' ? Net.WaterPipe : Net.PowerLine;
        return act(sim.layNet(bit, a, b), key === 'eau' ? 'Tuyau' : 'Ligne électrique', b);
      },
    },
    {
      name: 'construire',
      title: 'Construire un bâtiment',
      description: `Pose un bâtiment, coin haut-gauche en (x, y). Il doit toucher une rue pour fonctionner (sauf parcs), la pompe doit toucher l’eau, le barrage se pose en travers d’une rivière.\n${buildingCatalog()}`,
      inputSchema: {
        type: 'object',
        properties: { batiment: { type: 'string', enum: BUILDING_KEYS }, x: COORD, y: COORD },
        required: ['batiment', 'x', 'y'],
      },
      run: (args) => {
        const key = choiceArg(args, 'batiment', BUILDING_KEYS);
        const at = tileArg(args, 'x', 'y');
        const b = BUILDINGS[key];
        if (!b) throw new ToolError(`Bâtiment inconnu : ${key}`);
        const r =
          b.kind === 'structure' ? sim.placeStructure(b.type, at) : sim.placeLandmark(b.index, at);
        return act(r, key, at);
      },
    },
    {
      name: 'demolir',
      title: 'Démolir',
      description:
        'Rase tout ce qui est dans le rectangle entre deux cases (voies, bâtiments, réseaux, arbres).',
      inputSchema: { type: 'object', properties: RECT, required: RECT_KEYS },
      run: (args) => {
        const a = tileArg(args, 'x1', 'y1');
        const b = tileArg(args, 'x2', 'y2');
        return act(sim.bulldoze(a, b), 'Démolition', b);
      },
    },
    {
      name: 'annuler',
      title: 'Annuler',
      description: 'Annule la dernière construction ou démolition (et rembourse).',
      inputSchema: { type: 'object', properties: {} },
      run: () => act(sim.undo(), 'Annulation', { x: MAP_SIZE / 2, y: MAP_SIZE / 2 }),
    },
    {
      name: 'budget',
      title: 'Budget',
      readOnly: true,
      description:
        'Recettes et dépenses du mois en cours (prévision) et du dernier mois, taux d’impôts.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => {
        const b = await sim.getBudget();
        const report = (r: typeof b.forecast) =>
          [
            ...r.income.map((l) => `  + ${l.label} : ${money(l.amount)}`),
            ...r.expenses.map((l) => `  − ${l.label} : ${money(l.amount)}`),
            `  = solde ${money(r.net)}`,
          ].join('\n');
        return [
          `Impôts : résidentiel ${b.taxRates[Zone.Residential]} %, commercial ${b.taxRates[Zone.Commercial]} %, industriel ${b.taxRates[Zone.Industrial]} %`,
          `Mois en cours (prévision) :\n${report(b.forecast)}`,
          b.last ? `Dernier mois :\n${report(b.last)}` : 'Pas encore de mois clos.',
        ].join('\n');
      },
    },
    {
      name: 'regler_impots',
      title: 'Régler les impôts',
      description:
        'Change le taux d’impôt d’un type de zone (0 à 20 %, 9 % par défaut). Plus haut rapporte plus mais fait fuir.',
      inputSchema: {
        type: 'object',
        properties: {
          zone: { type: 'string', enum: Object.keys(TAX_KEYS) },
          taux: { type: 'integer', minimum: 0, maximum: 20 },
        },
        required: ['zone', 'taux'],
      },
      run: async (args) => {
        const key = choiceArg(args, 'zone', Object.keys(TAX_KEYS) as (keyof typeof TAX_KEYS)[]);
        const rate = intArg(args, 'taux', 0, 20);
        const b = await sim.setTaxRate(TAX_KEYS[key], rate);
        return `Impôt ${key} : ${b.taxRates[TAX_KEYS[key]]} %. Solde prévu ce mois : ${money(b.forecast.net)}.`;
      },
    },
    {
      name: 'vitesse',
      title: 'Vitesse du temps',
      description: '0 = pause, 1 = 1 jour/s, 2 = 3 jours/s, 3 = 8 jours/s.',
      inputSchema: {
        type: 'object',
        properties: { vitesse: { type: 'integer', minimum: 0, maximum: 3 } },
        required: ['vitesse'],
      },
      run: async (args) => {
        const speed = intArg(args, 'vitesse', 0, 3) as Speed;
        host.setSpeed(speed);
        return speed === 0 ? 'Temps en pause.' : `Vitesse ×${speed}.`;
      },
    },
    {
      name: 'attendre',
      title: 'Laisser passer le temps',
      description:
        'Fait passer des jours (vitesse maximale pendant l’attente, puis la vitesse d’avant revient) et renvoie l’état de la ville et les nouvelles du journal. 1 à 365 jours ; compter environ 1 seconde pour 8 jours.',
      inputSchema: {
        type: 'object',
        properties: { jours: { type: 'integer', minimum: 1, maximum: 365 } },
        required: ['jours'],
      },
      run: async (args) => {
        const days = intArg(args, 'jours', 1, 365);
        const before = host.speed();
        const start = (await sim.getSnapshot()).tick;
        const deadline = performance.now() + 160_000;
        let snap = await sim.getSnapshot();
        try {
          // Vitesse maximale, puis on ralentit à l'approche pour ne pas dépasser le jour visé.
          while (snap.tick < start + days && performance.now() < deadline) {
            const left = start + days - snap.tick;
            const speed: Speed = left > 24 ? 3 : left > 6 ? 2 : 1;
            if (host.speed() !== speed) host.setSpeed(speed);
            await new Promise((r) => setTimeout(r, 60));
            snap = await sim.getSnapshot();
          }
        } finally {
          host.setSpeed(before);
        }
        const news = (await sim.getJournal()).filter((j) => j.day >= start);
        const journal = news.length
          ? `\n\nJournal :\n${news.map((j) => `- ${formatDate(j.day)} ${j.title} : ${j.text}`).join('\n')}`
          : '';
        return `${snap.tick - start} jours passés.\n${describeSnapshot(snap)}${journal}`;
      },
    },
    {
      name: 'conseils',
      title: 'Conseillers et objectifs',
      readOnly: true,
      description:
        'Avis des conseillers municipaux (problèmes à régler), objectifs du prochain palier et derniers articles du journal.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => {
        const [advice, progress, journal] = await Promise.all([
          sim.getAdvice(),
          sim.getProgress(),
          sim.getJournal(),
        ]);
        const level = ['ok', 'à surveiller', 'URGENT'];
        const next = progress.tiers.find((t) => !t.reached);
        return [
          'Conseillers :',
          ...advice.map((a) => `- ${a.role} (${level[a.level]}) : ${a.title}. ${a.text}`),
          '',
          `Palier : ${TIER_NAMES[progress.tier] ?? progress.tier}`,
          next
            ? `Prochain palier ${next.name} (récompense ${money(next.reward)}) :\n${next.goals.map((g) => `- ${g.done ? '[fait]' : '[ ]'} ${g.label} : ${g.value}`).join('\n')}`
            : 'Tous les paliers sont atteints.',
          `Monuments débloqués : ${
            progress.landmarks
              .filter((l) => l.unlocked && !l.built)
              .map((l) => l.key)
              .join(', ') || 'aucun'
          }`,
          '',
          'Journal :',
          ...journal.slice(-5).map((j) => `- ${formatDate(j.day)} ${j.title}`),
        ].join('\n');
      },
    },
    {
      name: 'creer_ligne',
      title: 'Créer une ligne de transport',
      description: `Crée une ligne de bus, tram ou métro passant par des arrêts posés sur des rues ou avenues (2 arrêts au moins, dans l’ordre). ${TRANSIT_MODES.map((m) => `${m.name} : ${money(m.stopCost)}/arrêt + ${money(m.tileCost)}/case`).join(' ; ')}.`,
      inputSchema: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: Object.keys(TRANSIT_KEYS) },
          arrets: {
            type: 'array',
            minItems: 2,
            items: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2 },
            description: 'Liste de [x, y]',
          },
          nom: { type: 'string' },
        },
        required: ['mode', 'arrets'],
      },
      run: async (args) => {
        const key = choiceArg(
          args,
          'mode',
          Object.keys(TRANSIT_KEYS) as (keyof typeof TRANSIT_KEYS)[],
        );
        const raw = args.arrets;
        if (!Array.isArray(raw) || raw.length < 2)
          throw new ToolError('arrets : au moins deux [x, y]');
        const stops = raw.map((p, k) => {
          if (!Array.isArray(p)) throw new ToolError(`arrêt ${k + 1} : [x, y] attendu`);
          return tileArg({ x: p[0], y: p[1] }, 'x', 'y');
        });
        const mode = TRANSIT_KEYS[key] as TransitMode;
        const name =
          typeof args.nom === 'string' && args.nom.trim()
            ? args.nom.trim().slice(0, 40)
            : undefined;
        const r = await sim.createLine(mode, stops, name);
        const text = actionText(r, `Ligne de ${key}`);
        await host.transitChanged(r);
        return text;
      },
    },
    {
      name: 'transports',
      title: 'Lignes de transport',
      readOnly: true,
      description: 'Liste des lignes de bus, tram et métro avec leur fréquentation.',
      inputSchema: { type: 'object', properties: {} },
      run: async () => {
        const t = await sim.getTransit();
        if (!t.lines.length) return 'Aucune ligne.';
        const xy = (i: number) => `${i % MAP_SIZE},${Math.floor(i / MAP_SIZE)}`;
        return [
          `${t.riders} voyageurs/jour, recettes ${money(t.fares)}/mois, entretien ${money(t.upkeep)}/mois`,
          ...t.lines.map(
            (l) =>
              `- n° ${l.id} ${TRANSIT_MODES[l.mode]?.name ?? ''} « ${l.name} » : ${l.riders}/${l.capacity} voyageurs (demande ${l.demand})${l.broken ? ', INTERROMPUE' : ''}, arrêts ${l.stops.map(xy).join(' ')}`,
          ),
        ].join('\n');
      },
    },
    {
      name: 'supprimer_ligne',
      title: 'Supprimer une ligne',
      description: 'Supprime une ligne de transport par son numéro (voir transports).',
      inputSchema: {
        type: 'object',
        properties: { numero: { type: 'integer', minimum: 0 } },
        required: ['numero'],
      },
      run: async (args) => {
        const id = intArg(args, 'numero', 0, 1_000_000);
        const before = await sim.getTransit();
        if (!before.lines.some((l) => l.id === id)) throw new ToolError(`Pas de ligne n° ${id}`);
        await sim.deleteLine(id);
        await host.transitChanged();
        return `Ligne n° ${id} supprimée.`;
      },
    },
    {
      name: 'capture_ecran',
      title: 'Capture d’écran',
      readOnly: true,
      description:
        'Image de la ville telle que le joueur la voit. Centre la caméra sur (x, y) si donnés. Zoom 0 = toute la ville, 1 = quartier, 2 = rue (défaut), 3 = très près.',
      inputSchema: {
        type: 'object',
        properties: { x: COORD, y: COORD, zoom: { type: 'integer', minimum: 0, maximum: 3 } },
      },
      run: async (args) => {
        if (args.x !== undefined || args.y !== undefined) {
          const t = tileArg(args, 'x', 'y');
          host.lookAt(t.x, t.y, aiZoom(intArg(args, 'zoom', 0, 3, 2)));
        } else if (args.zoom !== undefined) {
          host.lookAt(-1, -1, aiZoom(intArg(args, 'zoom', 0, 3)));
        }
        const data = await host.screenshot(1280);
        return { text: 'Vue actuelle du jeu.', image: { data, mimeType: 'image/png' } };
      },
    },
    {
      name: 'sauvegarder',
      title: 'Sauvegarder',
      description: 'Enregistre la partie dans un emplacement (manuelle = sauvegarde rapide).',
      inputSchema: {
        type: 'object',
        properties: {
          emplacement: {
            type: 'string',
            enum: ['manuelle', 'emplacement-1', 'emplacement-2', 'emplacement-3'],
          },
        },
      },
      run: async (args) => {
        const slot = choiceArg(
          args,
          'emplacement',
          ['manuelle', 'emplacement-1', 'emplacement-2', 'emplacement-3'] as const,
          'manuelle',
        );
        const ok = await host.save(slot);
        if (!ok) throw new ToolError('La sauvegarde a échoué.');
        return `Partie enregistrée (${slot}).`;
      },
    },
  ];
}

/** Consignes données à l'IA quand elle se connecte. */
export const AI_INSTRUCTIONS = `Tu pilotes une partie de SlopCity, un jeu de gestion de ville en vue isométrique (carte de ${MAP_SIZE}×${MAP_SIZE} cases, x = colonne, y = rangée).
Pour bien démarrer : etat_ville, puis voir_carte pour repérer l'eau et la place libre. Une ville démarre avec une rue, une centrale (ou éolienne) et une pompe à eau qui touchent la rue (le courant et l'eau suivent les rues), puis des zones résidentielles, commerciales et industrielles le long des rues. Ensuite, attendre quelques semaines et lire la demande et les conseils.
Chaque action coûte de l'argent : vérifie le budget. Le joueur voit tout ce que tu fais en direct à l'écran.`;
