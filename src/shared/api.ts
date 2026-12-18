import type { FreightInfo } from './freight';
import type { BudgetReport, TaxedZone } from './budget';
import type { Speed } from './calendar';
import type { Tile } from './roads';
import type { SaveData } from './save';
import type { BuiltRoad, CarPaths, TrafficStats } from './traffic';
import type { TileReport } from './population';
import type { NetworkStats, Structure } from './utilities';
import type { Zone } from './zones';
import type { CityEvent, LifeLayers, LifeStats } from './life';
import type { DistrictInfo, PolicyId } from './districts';
import type { GrandStatus, RegionContext, RegionReport, RegionStatus } from './region';
import type { DisasterKind, WeatherInfo } from './weather';
import type { LineQuote, TransitMode, TransitState } from './transit';
import type { Advice, JournalEntry, ProgressStatus } from './progress';
import type { TourismResult, TourismStatus } from './tourism';
import type { CityHallAction, CityHallResult, CityHallStatus } from './cityhall';

/** État que la simulation renvoie à l'affichage à chaque tick. */
export interface SimSnapshot {
  /** Jours écoulés depuis le début de la partie (un tick = un jour). */
  tick: number;
  funds: number;
  /** Solde du dernier mois clos, ou null avant la fin du premier mois. */
  lastMonthNet: number | null;
  /** Production et demande d'électricité et d'eau, en tuiles. */
  power: NetworkStats;
  water: NetworkStats;
  population: number;
  jobs: number;
  /** Demande RCI entre -1 et 1. */
  demand: { r: number; c: number; i: number };
  traffic: TrafficStats;
  /** Niveau de trafic par case (0 à 255), présent quand un nouveau calcul vient d'aboutir. */
  trafficLevels?: Uint8Array;
  /** Itinéraires tirés au sort pour animer les voitures, envoyés avec trafficLevels. */
  carPaths?: CarPaths;
  /** Bonheur moyen des habitants (0 à 100), ou null dans une ville vide. */
  happiness: number | null;
  /** Actifs sans emploi. */
  unemployed: number;
  /** Bâtiments qui ont poussé ou décliné pendant ce tick : [index, niveau…]. */
  buildingChanges: number[];
  /** Arbres abattus par la croissance : [index, 0…]. */
  treeChanges: number[];
  /** Tuiles en feu. */
  fires: number[];
  /** Bilan du mois : incendies, délits, ordures, pollution. */
  lifeStats: LifeStats;
  /** Ce qui s'est passé pendant ce tick (incendies, délits, arrestations…). */
  events: CityEvent[];
  /** Ruines apparues ou déblayées : [index, jours…]. */
  ruinChanges: number[];
  /** Actifs qui vont au travail en bus, tram ou métro. */
  transitRiders: number;
  /** Change quand les lignes ou leur fréquentation changent. */
  transitVersion: number;
  /** Délinquance, pollution, ordures et ruines, présentes quand elles viennent de changer. */
  life?: LifeLayers;
  /** Électricité et eau par tuile, quand elles viennent de changer (vent sur les éoliennes). */
  services?: Uint8Array;
  /** Nouvelle couverture des services publics, quand elle vient de changer. */
  coverage?: Uint8Array;
  /** Nouvelle valeur du terrain, quand elle vient de changer. */
  landValue?: Uint8Array;
  /** Météo du jour, saison, neige au sol et crue en cours. */
  weather: WeatherInfo;
  /** Profondeur de la crue par case (0 au sec), présente quand elle vient de changer. */
  flood?: Uint8Array;
  /** Palier atteint (0 = hameau, 6 = métropole). */
  tier: number;
  /** Niveau acheté de l'hôtel de ville (1 à 5), pour son dessin. */
  hallLevel: number;
  /** Articles du journal parus pendant ce tick. */
  journal: JournalEntry[];
  /** Avis des conseillers, quand ils viennent de changer (chaque semaine au plus). */
  advice?: Advice[];
  /** Niveau de l'office du tourisme (0 = pas d'office). */
  tourismLevel: number;
  /** Port fluvial et péniches. */
  freight: FreightInfo;
  /** Gare de fret (même forme, quaySide inutilisé). */
  rail: FreightInfo;
}

/** Budget affiché dans le panneau des finances. */
export interface BudgetInfo {
  /** Prévision pour le mois en cours. */
  forecast: BudgetReport;
  /** Bilan du dernier mois clos. */
  last: BudgetReport | null;
  taxRates: Record<TaxedZone, number>;
}

/** Résultat d'une action du joueur (construire, démolir, annuler). */
export interface ActionResult {
  ok: boolean;
  /** Raison du refus, à afficher au joueur. */
  reason?: string;
  cost: number;
  funds: number;
  /** Tuiles de route modifiées, à plat : [index, valeur, index, valeur…]. */
  roadChanges: number[];
  /** Arbres modifiés, même format. */
  treeChanges: number[];
  /** Zones modifiées, même format. */
  zoneChanges: number[];
  /** Lignes et tuyaux modifiés, même format. */
  netChanges: number[];
  /** Bâtiments de service modifiés, même format. */
  structureChanges: number[];
  /** Bâtiments des zones rasés ou rendus par l'annulation, même format. */
  buildingChanges: number[];
  /** Modules des bâtiments de service modifiés, même format. */
  moduleChanges: number[];
  /** Quartiers peints ou effacés, même format. */
  districtChanges: number[];
  /** Ponts posés ou effacés (calque bridges, voir shared/bridges), même format. */
  bridgeChanges: number[];
  /** Nouvelle carte des services (bits Service), présente quand l'action a réussi. */
  services?: Uint8Array;
  /** Nouvelle couverture des services publics (voir computeCoverage), idem. */
  coverage?: Uint8Array;
  /** Nouvelle valeur du terrain, idem. */
  landValue?: Uint8Array;
}

/** Fonctions exposées par le worker de simulation au fil principal. */
export interface SimApi {
  /** Crée une nouvelle carte à partir d'une graine (dans une case de région si `region` est donné). */
  newGame(seed: number, region?: RegionContext): void;
  /** Branche la ville sur sa région (voisins, accords). Renvoie les services recalculés. */
  setRegion(region: RegionContext | null): { services: Uint8Array; snapshot: SimSnapshot };
  /** Frontières, accords et demande régionale de la ville jouée. */
  getRegionStatus(): RegionStatus;
  /** Résumé et vignette de la ville, à écrire dans le fichier de région. */
  getRegionReport(): RegionReport;
  /** Renvoie une copie de la grille de terrain (un octet par tuile). */
  getTerrain(): Uint8Array;
  /** Ressources des filières industrielles : 0 aucune, 1 bois, 2 terres, 3 pierre. */
  getResources(): Uint8Array;
  /** Renvoie une copie de la grille des routes (0 = rien). */
  getRoads(): Uint8Array;
  /** Renvoie une copie du calque des ponts (style, 128 = au-dessus de la terre). */
  getBridges(): Uint8Array;
  /** Renvoie une copie de la densité d'arbres par tuile (0 à 3). */
  getTrees(): Uint8Array;
  /** Renvoie une copie de la grille des zones (valeurs de Zone). */
  getZones(): Uint8Array;
  /** Renvoie une copie des lignes et tuyaux (bits Net). */
  getNets(): Uint8Array;
  /** Renvoie une copie des bâtiments de service. */
  getStructures(): Uint8Array;
  /** Renvoie une copie des services reçus par tuile (bits Service). */
  getServices(): Uint8Array;
  /** Renvoie une copie du niveau de trafic par case (0 à 255). */
  getTrafficLevels(): Uint8Array;
  /** Renvoie les itinéraires des voitures du dernier calcul. */
  getCarPaths(): CarPaths;
  /** Renvoie une copie des niveaux de bâtiments des zones. */
  getBuildings(): Uint8Array;
  /** Renvoie une copie des modules des bâtiments de service. */
  getModules(): Uint8Array;
  /** Renvoie une copie de la couverture des services publics. */
  getCoverage(): Uint8Array;
  /** Renvoie une copie de la valeur du terrain. */
  getLandValue(): Uint8Array;
  getSnapshot(): SimSnapshot;
  /** Délinquance, pollution, ordures et ruines. */
  getLife(): LifeLayers;
  /** Remplissage des décharges (0 à 255, sur la tuile d'origine). */
  getStock(): Uint8Array;
  /** Profondeur de la crue par case (0 = au sec). */
  getFlood(): Uint8Array;
  /** Active ou coupe les catastrophes naturelles (crues, foudre). */
  setDisasters(on: boolean): WeatherInfo;
  /** Déclenche une catastrophe dès le lendemain. */
  triggerDisaster(kind: DisasterKind): boolean;
  /** Met le feu à un bâtiment (débogage, depuis la console : slop.sim.ignite(i)). */
  ignite(tile: number): boolean;
  /** Fiche d'un bâtiment des zones (habitants, avis, employés), ou null. */
  inspectTile(tile: Tile): TileReport | null;
  /** Construit une route en ligne droite ou en L entre deux tuiles. */
  /** Construit une voie (rue par défaut) ; poser un autre type sur une voie existante la remplace. */
  buildRoad(from: Tile, to: Tile, type?: BuiltRoad): ActionResult;
  /** Pose une voie le long d'un chemin de cases voisines (ponts et viaducs compris). */
  buildRoadPath(
    path: readonly Tile[],
    type?: BuiltRoad,
    style?: number,
    elevated?: boolean,
  ): ActionResult;
  /** Démolit les routes du rectangle entre deux tuiles. */
  bulldoze(from: Tile, to: Tile): ActionResult;
  /** Trace une zone (ou l'efface avec Zone.None) sur le rectangle entre deux tuiles. */
  zone(from: Tile, to: Tile, zone: Zone): ActionResult;
  /** Pose une ligne électrique ou un tuyau (bit Net) en ligne droite ou en L. */
  layNet(bit: number, from: Tile, to: Tile): ActionResult;
  /** Construit une centrale, une pompe ou un service public, coin haut en `at`. */
  placeStructure(type: Exclude<Structure, 0>, at: Tile): ActionResult;
  /** Installe le module n° `module` sur le bâtiment de service qui occupe `at`. */
  addModule(at: Tile, module: number): ActionResult;
  /** Renvoie une copie de la carte des quartiers (0 = hors quartier). */
  getDistrictMap(): Uint8Array;
  /** Quartiers, leurs règles et leurs statistiques. */
  getDistricts(): DistrictInfo;
  /** Crée un quartier (nom proposé si absent). Renvoie son numéro, ou null s'il y en a trop. */
  createDistrict(name?: string): number | null;
  /** Supprime un quartier. Renvoie les tuiles effacées [index, 0…] et la valeur du terrain. */
  deleteDistrict(id: number): { districtChanges: number[]; landValue: Uint8Array };
  renameDistrict(id: number, name: string): DistrictInfo;
  /** Taux propre au quartier (en %), ou null pour suivre la ville. */
  setDistrictTax(id: number, zone: TaxedZone, rate: number | null): DistrictInfo;
  /** Prend ou abroge une ordonnance. Renvoie aussi la nouvelle valeur du terrain. */
  setDistrictPolicy(
    id: number,
    policy: PolicyId,
    on: boolean,
  ): { info: DistrictInfo; landValue: Uint8Array };
  /** Peint un quartier (0 = retirer) sur le rectangle entre deux tuiles. Gratuit, annulable. */
  paintDistrict(from: Tile, to: Tile, id: number): ActionResult;
  /** Contribution mensuelle de la ville à un grand projet. Renvoie le nouvel état. */
  setGrandPledge(kind: number, amount: number): GrandStatus[];
  /** Grands projets vus de la ville jouée. */
  getGrand(): GrandStatus[];
  /** Prix et tracé d'une ligne de transports en commun avant de la créer. */
  quoteLine(mode: TransitMode, stops: readonly Tile[]): LineQuote;
  /** Trace une ligne (arrêts sur des rues ou des avenues). Pas d'annulation : on la supprime. */
  createLine(mode: TransitMode, stops: readonly Tile[], name?: string): ActionResult;
  deleteLine(id: number): TransitState;
  renameLine(id: number, name: string): TransitState;
  /** Lignes, tracés et fréquentation. */
  getTransit(): TransitState;
  /** Construit un monument débloqué par un palier (genre 0 hôtel de ville… 5 tour), coin en `at`. */
  placeLandmark(kind: number, at: Tile): ActionResult;
  /** Paliers, objectifs et monuments. */
  getProgress(): ProgressStatus;
  /** Hôtel de ville : niveau, impôts par classe, services, emprunts, taxe pollution. */
  getCityHall(): CityHallStatus;
  /**
   * Action sur l'hôtel de ville : `upgrade` ; `classRate` (classe 0-2, taux ou null) ;
   * `funding` (type de bâtiment de service, %) ; `borrow` (offre) ; `repay` (prêt) ;
   * `pollutionTax` (0 à 3).
   */
  cityHallAction(action: CityHallAction, a?: number, b?: number | null): CityHallResult;
  /** Journal de la ville, du plus ancien au plus récent article. */
  getJournal(): JournalEntry[];
  /** Avis actuels des conseillers. */
  getAdvice(): Advice[];
  /** Office du tourisme : niveaux, visiteurs et réglages. */
  getTourism(): TourismStatus;
  /** Agrandit l'office du tourisme d'un niveau. */
  upgradeTourism(): TourismResult;
  /** Taxe de séjour, en § par visiteur (0 à 0,5). */
  setTourismTax(tax: number): TourismResult;
  /** Campagne de publicité : 0 aucune, 1 régionale, 2 nationale. */
  setTourismCampaign(id: number): TourismResult;
  /** Lance un festival : 0 fête de quartier, 1 festival d'été, 2 marché de Noël. */
  startFestival(kind: number): TourismResult;
  /** Annule la dernière action de construction ou de démolition. */
  undo(): ActionResult;
  /** Démarre la boucle de ticks. Le callback reçoit un instantané après chaque tick. */
  start(onTick: (snapshot: SimSnapshot) => void): void;
  /** Met la simulation en pause. */
  pause(): void;
  /** Change la vitesse du temps : 0 = pause, 1 à 3 = ×1 à ×3. */
  setSpeed(speed: Speed): void;
  getBudget(): BudgetInfo;
  /** Change le taux d'impôt d'un type de zone (en %, borné de 0 à 20). */
  setTaxRate(zone: TaxedZone, rate: number): BudgetInfo;
  /** Exporte la partie en cours. */
  exportSave(): SaveData;
  /** Remplace la partie en cours par une sauvegarde. */
  loadGame(data: SaveData): void;
}
