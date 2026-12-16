/**
 * Outils des tests : charge le moteur Rust (WebAssembly) dans Node et l'enveloppe dans une
 * petite ville de test. Le moteur doit avoir été compilé (npm run build:sim).
 */
import type { ActionResult, BudgetInfo, SimSnapshot } from '../shared/api';
import type { RegionContext, RegionStatus, RegionReport } from '../shared/region';
import type { SaveData } from '../shared/save';
import type { Tile } from '../shared/roads';
import { tileIndex } from '../shared/world';
import { Engine, initSync } from './engine/engine';
import { engineFromSave, saveOf } from './engineSave';

let loaded = false;

/** Charge le moteur une fois (à appeler dans beforeAll). */
export async function loadEngine(): Promise<void> {
  if (loaded) return;
  const fsModule = 'node:fs';
  const fs = (await import(/* @vite-ignore */ fsModule)) as {
    readFileSync(path: string): Uint8Array;
  };
  initSync({ module: fs.readFileSync('src/sim/engine/engine_bg.wasm') });
  loaded = true;
}

const pt = (t: Tile) => [t.x, t.y] as const;

/** Une ville du moteur, avec des raccourcis pour les tests. */
export class City {
  constructor(
    readonly engine: Engine,
    readonly size: number,
  ) {}

  /** Nouvelle ville ; `flat` : toute en herbe, sans arbres. */
  static create(seed: number, size: number, flat = true): City {
    const city = new City(new Engine(seed, `test-${seed}`, size), size);
    if (flat) {
      city.engine.setLayer('terrain', new Uint8Array(size * size));
      city.engine.setLayer('trees', new Uint8Array(size * size));
    }
    return city;
  }

  static fromSave(data: SaveData): City {
    return new City(engineFromSave(data), data.size);
  }

  save(): SaveData {
    return saveOf(this.engine);
  }

  at(x: number, y: number): number {
    return tileIndex(x, y, this.size);
  }

  grid(name: string): Uint8Array {
    const g = this.engine.layer(name);
    if (!g) throw new Error(`calque inconnu : ${name}`);
    return g;
  }

  /** Change quelques cases d'un calque : [x, y, valeur]… */
  paint(name: string, cells: [number, number, number][]): void {
    const g = this.grid(name);
    for (const [x, y, v] of cells) g[this.at(x, y)] = v;
    this.engine.setLayer(name, g);
  }

  private act(json: string): ActionResult {
    return JSON.parse(json) as ActionResult;
  }

  road(from: Tile, to: Tile, type = 1): ActionResult {
    return this.act(this.engine.buildRoad(...pt(from), ...pt(to), type));
  }

  zone(from: Tile, to: Tile, zone: number): ActionResult {
    return this.act(this.engine.zone(...pt(from), ...pt(to), zone));
  }

  net(bit: number, from: Tile, to: Tile): ActionResult {
    return this.act(this.engine.layNet(bit, ...pt(from), ...pt(to)));
  }

  place(type: number, at: Tile): ActionResult {
    return this.act(this.engine.placeStructure(type, ...pt(at)));
  }

  bulldoze(from: Tile, to: Tile): ActionResult {
    return this.act(this.engine.bulldoze(...pt(from), ...pt(to)));
  }

  undo(): ActionResult {
    return this.act(this.engine.undo());
  }

  /** Fait passer `days` jours ; renvoie le dernier instantané. */
  step(days = 1): SimSnapshot {
    let snap = this.snapshot();
    for (let d = 0; d < days; d++) snap = JSON.parse(this.engine.step()) as SimSnapshot;
    return snap;
  }

  snapshot(): SimSnapshot {
    return JSON.parse(this.engine.snapshot()) as SimSnapshot;
  }

  budget(): BudgetInfo {
    return JSON.parse(this.engine.budget()) as BudgetInfo;
  }

  line(id: string): number | undefined {
    const r = this.budget().forecast;
    return [...r.income, ...r.expenses].find((l) => l.id === id)?.amount;
  }

  setRegion(ctx: RegionContext | null): void {
    this.engine.setRegion(ctx ? JSON.stringify(ctx) : '');
  }

  status(): RegionStatus {
    return JSON.parse(this.engine.regionStatus()) as RegionStatus;
  }

  report(): Omit<RegionReport, 'thumb'> {
    return JSON.parse(this.engine.regionReport()) as Omit<RegionReport, 'thumb'>;
  }
}
