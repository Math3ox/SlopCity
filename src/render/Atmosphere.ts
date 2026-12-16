import { Container, Graphics, Texture, TilingSprite } from 'pixi.js';
import { DAYS_PER_YEAR, MONTH_DAYS } from '../shared/calendar';
import { CLEAR_WEATHER, type WeatherInfo, WeatherKind } from '../shared/weather';

type RGB = readonly [number, number, number];

/** Mode du cycle jour/nuit, choisi dans le menu. */
export type DayNightMode = 'cycle' | 'day' | 'night';

/**
 * Part de chaque moment dans un cycle, en temps réel : longue journée, nuit plus courte.
 * Le cycle va de l'aube (0) à l'aube suivante.
 */
const PHASES = { dawn: 0.07, day: 0.6, dusk: 0.08, night: 0.25 } as const;
/** Durée d'un cycle complet (s), en temps réel, quand le temps n'est pas en pause. */
export const CYCLE_SECONDS = 8 * 60;

const DAY: RGB = [1, 1, 1];
const DUSK: RGB = [1, 0.74, 0.56];
const NIGHT: RGB = [0.34, 0.4, 0.64];

/** Lumière selon le temps qu'il fait (multipliée à celle de l'heure). */
const WEATHER_LIGHT: Record<WeatherKind, RGB> = {
  [WeatherKind.Clear]: [1, 1, 1],
  [WeatherKind.Cloudy]: [0.92, 0.93, 0.95],
  [WeatherKind.Rain]: [0.78, 0.82, 0.88],
  [WeatherKind.Storm]: [0.6, 0.64, 0.74],
  [WeatherKind.Snow]: [0.9, 0.93, 1],
  [WeatherKind.Heat]: [1, 0.97, 0.88],
};

/** Teinte de l'herbe au milieu de chaque mois (multiplie la rampe de verts du sol). */
const GRASS_BY_MONTH: RGB[] = [
  [0.9, 0.9, 0.98],
  [0.92, 0.92, 0.96],
  [0.97, 1, 0.94],
  [0.95, 1.04, 0.9],
  [0.96, 1.05, 0.88],
  [1, 1.03, 0.86],
  [1.06, 1, 0.8],
  [1.12, 0.98, 0.74],
  [1.06, 0.98, 0.8],
  [1.12, 0.95, 0.76],
  [1.02, 0.92, 0.86],
  [0.92, 0.9, 0.96],
];

/** Teinte des arbres au milieu de chaque mois : feuillage roux à l'automne, terne l'hiver. */
const TREES_BY_MONTH: RGB[] = [
  [0.86, 0.88, 0.9],
  [0.88, 0.9, 0.9],
  [0.92, 0.98, 0.92],
  [1, 1, 1],
  [1, 1, 1],
  [1, 1, 1],
  [1, 0.98, 0.94],
  [1, 0.96, 0.88],
  [1, 0.9, 0.74],
  [1, 0.72, 0.46],
  [0.94, 0.72, 0.52],
  [0.86, 0.86, 0.88],
];

const q = (v: number) => Math.round(Math.max(0, Math.min(2, v)) * 256) / 256;
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const mul = (a: RGB, b: RGB): RGB => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const quant = (a: RGB): RGB => [q(a[0]), q(a[1]), q(a[2])];
const toTint = (a: RGB): number =>
  (Math.round(Math.min(1, a[0]) * 255) << 16) |
  (Math.round(Math.min(1, a[1]) * 255) << 8) |
  Math.round(Math.min(1, a[2]) * 255);
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Valeur interpolée entre les milieux des mois, pour le jour de partie donné. */
function byMonth(table: readonly RGB[], days: number): RGB {
  let rest = (((days % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR) + 0.5;
  let m = 0;
  while (m < 11 && rest >= (MONTH_DAYS[m] ?? 31)) {
    rest -= MONTH_DAYS[m] ?? 31;
    m++;
  }
  const len = MONTH_DAYS[m] ?? 31;
  const pos = m + rest / len - 0.5; // 0 = milieu de janvier
  const a = Math.floor(pos);
  const t = pos - a;
  const from = table[(a + 12) % 12] ?? DAY;
  const to = table[(a + 13) % 12] ?? DAY;
  return mix(from, to, t);
}

/** Ce que l'affichage doit appliquer, recalculé par paliers pour ne pas tout repeindre à chaque image. */
export interface AtmosphereState {
  /** Lumière ambiante du sol (r, g, b). */
  ambient: RGB;
  /** Même lumière, en teinte Pixi pour les sprites. */
  tint: number;
  /** Fenêtres et réverbères allumés (0 à 1). */
  lights: number;
  /** Neige au sol (0 à 1). */
  snow: number;
  /** Teinte de l'herbe selon la saison. */
  grass: RGB;
  /** Teinte des arbres (saison × lumière). */
  treeTint: number;
  /** Vrai la nuit (pour l'icône du HUD). */
  night: boolean;
}

/** Calques teints par la lumière du moment. */
export interface AtmosphereTargets {
  ground: { setAtmosphere(a: AtmosphereState): void };
  buildings: { setNight(tint: number, lights: number): void };
  trees: Container;
  /** Voitures, piétons, ponts, réseaux… */
  others: Container[];
}

/** Petite planche répétée pour la pluie ou la neige (pixels nets, fond transparent). */
function particleTexture(kind: 'rain' | 'snow', seed: number): Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  let s = seed;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  if (ctx) {
    if (kind === 'rain') {
      for (let k = 0; k < 42; k++) {
        const x = Math.floor(rnd() * size);
        const y = Math.floor(rnd() * size);
        const len = 4 + Math.floor(rnd() * 4);
        ctx.fillStyle = rnd() < 0.3 ? 'rgba(225,235,250,0.75)' : 'rgba(180,200,225,0.55)';
        for (let i = 0; i < len; i++) {
          ctx.fillRect((x - Math.floor(i / 3) + size) % size, (y + i) % size, 1, 1);
        }
      }
    } else {
      for (let k = 0; k < 26; k++) {
        const x = Math.floor(rnd() * size);
        const y = Math.floor(rnd() * size);
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.95)' : 'rgba(225,232,242,0.85)';
        const big = rnd() < 0.3;
        ctx.fillRect(x, y, big ? 2 : 1, big ? 2 : 1);
      }
    }
  }
  const tex = Texture.from(canvas);
  tex.source.scaleMode = 'nearest';
  return tex;
}

/**
 * Atmosphère de la ville : cycle jour/nuit, lumière selon la météo, saisons, pluie, neige
 * et éclairs. La lumière ne change que par paliers (un repeint du sol tous les quelques
 * dixièmes de seconde au crépuscule, aucun le reste du temps), ce qui ménage les petites
 * cartes graphiques.
 */
export class Atmosphere {
  /** À poser au-dessus du monde, en coordonnées de l'écran. */
  readonly overlay = new Container();
  mode: DayNightMode = 'cycle';
  /** Position dans le cycle (0 = aube) ; la partie commence en matinée. */
  phase = PHASES.dawn + 0.05;
  private weather: WeatherInfo = CLEAR_WEATHER;
  private days = 0;
  private readonly rainFar: TilingSprite;
  private readonly rainNear: TilingSprite;
  private readonly snowFar: TilingSprite;
  private readonly snowNear: TilingSprite;
  private readonly flash = new Graphics();
  private flashLeft = 0;
  private nextFlash = 3;
  private time = 0;
  private key = '';
  private state: AtmosphereState | undefined;

  constructor(private readonly screen: { width: number; height: number }) {
    const tiling = (tex: Texture, scale: number) => {
      const t = new TilingSprite({ texture: tex, width: 1, height: 1 });
      t.tileScale.set(scale);
      t.visible = false;
      this.overlay.addChild(t);
      return t;
    };
    this.rainFar = tiling(particleTexture('rain', 7), 1);
    this.rainNear = tiling(particleTexture('rain', 99), 2);
    this.snowFar = tiling(particleTexture('snow', 3), 1);
    this.snowNear = tiling(particleTexture('snow', 51), 2);
    this.flash.rect(0, 0, 1, 1).fill(0xffffff);
    this.flash.alpha = 0;
    this.flash.visible = false;
    this.overlay.addChild(this.flash);
    this.overlay.eventMode = 'none';
  }

  /** Météo du jour et date (pour les saisons). */
  setWeather(w: WeatherInfo, days: number): void {
    this.weather = w;
    this.days = days;
  }

  /** Clarté du jour (1 plein jour, 0 nuit) et dominante orangée de l'aube et du crépuscule. */
  private daylight(): { light: number; warm: number } {
    if (this.mode === 'day') return { light: 1, warm: 0 };
    if (this.mode === 'night') return { light: 0, warm: 0 };
    const p = this.phase;
    const { dawn, day, dusk } = PHASES;
    if (p < dawn) {
      const t = p / dawn;
      return { light: smooth(t), warm: Math.sin(t * Math.PI) };
    }
    if (p < dawn + day) return { light: 1, warm: 0 };
    if (p < dawn + day + dusk) {
      const t = (p - dawn - day) / dusk;
      return { light: 1 - smooth(t), warm: Math.sin(t * Math.PI) };
    }
    return { light: 0, warm: 0 };
  }

  /**
   * Avance le temps (dt en secondes, `running` faux en pause). `plain` : vue d'information
   * ouverte (trafic, réseaux…), affichée en plein jour pour rester lisible.
   */
  update(
    dt: number,
    running: boolean,
    plain: boolean,
  ): { state: AtmosphereState; changed: boolean } {
    this.time += dt;
    if (running && this.mode === 'cycle') this.phase = (this.phase + dt / CYCLE_SECONDS) % 1;
    const w = this.weather;
    const { light, warm } = this.daylight();
    const sky = mul(mix(mix(NIGHT, DAY, light), DUSK, warm * 0.8), WEATHER_LIGHT[w.kind]);
    // Paliers : 48 pour la clarté, 10 pour la neige.
    const step = (v: number, n: number) => Math.round(v * n) / n;
    const ambient: RGB = plain ? DAY : quant(sky);
    const dark = 1 - Math.min(1, (ambient[0] + ambient[1] + ambient[2]) / 3);
    const lights = plain ? 0 : step(Math.max(0, Math.min(1, (dark - 0.18) / 0.35)), 16);
    const snow = step(w.snow, 10);
    const grass = quant(byMonth(GRASS_BY_MONTH, this.days));
    const treeColor = quant(mul(byMonth(TREES_BY_MONTH, this.days), ambient));
    const key = `${ambient.join()}|${lights}|${snow}|${grass.join()}|${treeColor.join()}`;
    const changed = key !== this.key;
    if (changed || !this.state) {
      this.key = key;
      this.state = {
        ambient,
        tint: toTint(ambient),
        lights,
        snow,
        grass,
        treeTint: toTint(treeColor),
        night: light < 0.5,
      };
    }
    this.animate(dt, running);
    return { state: this.state, changed };
  }

  /** Applique la lumière du moment aux calques (à appeler quand `update` signale un changement). */
  apply(s: AtmosphereState, t: AtmosphereTargets): void {
    t.ground.setAtmosphere(s);
    t.buildings.setNight(s.tint, s.lights);
    t.trees.tint = s.treeTint;
    for (const c of t.others) c.tint = s.tint;
  }

  /** Pluie, neige et éclairs, en coordonnées de l'écran. */
  private animate(dt: number, running: boolean): void {
    const w = this.weather;
    const { width, height } = this.screen;
    const rain = w.kind === WeatherKind.Rain || w.kind === WeatherKind.Storm;
    const snow = w.kind === WeatherKind.Snow;
    const storm = w.kind === WeatherKind.Storm;
    const move = running ? dt : dt * 0.15;
    for (const t of [this.rainFar, this.rainNear, this.snowFar, this.snowNear]) {
      t.width = width;
      t.height = height;
    }
    this.rainFar.visible = rain;
    this.rainNear.visible = rain && (storm || w.rain > 0.7);
    this.snowFar.visible = snow;
    this.snowNear.visible = snow;
    if (rain) {
      const slant = 40 + 160 * w.wind;
      this.rainFar.tilePosition.x -= slant * 0.5 * move;
      this.rainFar.tilePosition.y += 420 * move;
      this.rainNear.tilePosition.x -= slant * move;
      this.rainNear.tilePosition.y += 760 * move;
      this.rainFar.alpha = storm ? 0.9 : 0.7;
      this.rainNear.alpha = storm ? 0.6 : 0.4;
    }
    if (snow) {
      const sway = Math.sin(this.time * 0.8) * 12;
      this.snowFar.tilePosition.x += (sway - 6 * w.wind) * move;
      this.snowFar.tilePosition.y += 28 * move;
      this.snowNear.tilePosition.x += (sway * 1.6 - 14 * w.wind) * move;
      this.snowNear.tilePosition.y += 55 * move;
    }
    // Éclairs : un flash blanc bref, toutes les quelques secondes pendant un orage.
    if (storm && running) {
      this.nextFlash -= dt;
      if (this.nextFlash <= 0) {
        this.flashLeft = 0.18;
        this.nextFlash = 3 + Math.random() * 7;
      }
    }
    if (this.flashLeft > 0) {
      this.flashLeft = Math.max(0, this.flashLeft - dt);
      this.flash.visible = true;
      this.flash.width = width;
      this.flash.height = height;
      // Double éclat : fort, creux, puis plus faible.
      const t = this.flashLeft;
      this.flash.alpha = t > 0.12 ? 0.45 : t > 0.08 ? 0.08 : t * 2.5;
    } else if (this.flash.visible) {
      this.flash.visible = false;
    }
  }
}
