import { servesBuildings } from '../shared/traffic';
import { Container, type Rectangle, Sprite, Texture } from 'pixi.js';
import { Terrain, inBounds, tileIndex } from '../shared/world';
import { Zone } from '../shared/zones';
import type { Heightmap } from './heightmap';
import { TILE_M, metresToWorld, worldToTile } from './iso';
import type { RoadCurves } from './roadCurves';

/** Piétons à l'écran au maximum, quelle que soit la taille de la ville. */
export const MAX_PEDESTRIANS = 140;
/** Sous ce zoom, les piétons font moins d'un pixel : on ne les montre pas. */
const MIN_ZOOM = 0.5;
/** Vitesse de marche, en mètres par seconde réelle. */
const WALK_SPEED = 1.6;
/** Distance du trottoir à l'axe de la rue, en mètres (chaussée 4 m, trottoir de 4 à 6 m). */
const SIDEWALK = 5;
/** Piétons par niveau de bâtiment habité ou commerçant au bord de la rue. */
const PER_LEVEL = 0.8;

/** Directions de marche : +x, -x, +y, -y. */
const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

interface Walker {
  sprite: Sprite;
  frames: readonly Texture[];
  /** Case de route en cours. */
  tx: number;
  ty: number;
  dir: number;
  /** Côté du trottoir : 1 ou -1. */
  side: number;
  /** Avancement dans la case, de 0 à 1. */
  t: number;
  /** Secondes restantes avant de rentrer chez soi. */
  life: number;
  phase: number;
}

/** Couleurs des vêtements et de la peau, dans la palette du jeu. */
const SHIRTS = [0xc8403a, 0x3d78c8, 0xe2c04a, 0x3fa44f, 0xf2efe4, 0x8a5aa8, 0xe07a30, 0x4a4e58];
const LEGS = [0x2c2a36, 0x3a4a6a, 0x5a4632, 0x6a6a70];
const HAIRS = [0x2a2018, 0x5a3a22, 0xc89a50, 0x8a8a8a, 0x1c1c22];
const SKINS = [0xf0c8a0, 0xd8a47a, 0xa86e48, 0x6e4630];

/**
 * Petits bonshommes de 3 × 7 px (1,75 m à 3,5 px/m : cheveux, visage, buste, jambes), deux images de marche.
 * Dessinés au pixel près sur un canvas, sans lissage.
 */
function buildFrames(variants: number): Texture[][] {
  const out: Texture[][] = [];
  for (let v = 0; v < variants; v++) {
    const shirt = SHIRTS[v % SHIRTS.length] ?? 0;
    const legs = LEGS[Math.floor(v / 2) % LEGS.length] ?? 0;
    const skin = SKINS[Math.floor(v / 3) % SKINS.length] ?? 0;
    const hair = HAIRS[v % HAIRS.length] ?? 0;
    const frames: Texture[] = [];
    for (let f = 0; f < 2; f++) {
      const canvas = document.createElement('canvas');
      canvas.width = 4;
      canvas.height = 8;
      const g = canvas.getContext('2d');
      if (!g) continue;
      const px = (x: number, y: number, c: number) => {
        g.fillStyle = `#${c.toString(16).padStart(6, '0')}`;
        g.fillRect(x, y, 1, 1);
      };
      // Ombre au sol, puis tête, buste et jambes (écartées sur l'image 1).
      g.fillStyle = 'rgba(20, 24, 30, 0.35)';
      g.fillRect(0, 7, 4, 1);
      px(2, 0, hair);
      px(2, 1, skin);
      for (let y = 2; y <= 3; y++) for (let x = 1; x <= 3; x++) px(x, y, shirt);
      if (f === 0) {
        px(2, 4, legs);
        px(2, 5, legs);
        px(2, 6, legs);
      } else {
        px(2, 4, legs);
        px(1, 5, legs);
        px(3, 5, legs);
        px(1, 6, legs);
        px(3, 6, legs);
      }
      const tex = Texture.from(canvas);
      tex.source.scaleMode = 'nearest';
      frames.push(tex);
    }
    out.push(frames);
  }
  return out;
}

/**
 * Quelques piétons qui marchent sur les trottoirs autour des logements et des
 * commerces. Purement décoratifs : ils vivent dans le fil d'affichage, en
 * nombre limité, et seulement dans la partie visible de la carte.
 */
export class PedestrianRenderer {
  readonly container = new Container();
  private readonly walkers: Walker[] = [];
  private readonly frames: Texture[][];
  private readonly free: Sprite[] = [];
  private spawnBudget = 0;

  constructor(
    private readonly roads: Uint8Array,
    private readonly zones: Uint8Array,
    private readonly buildings: Uint8Array,
    private readonly terrain: Uint8Array,
    private readonly heights: Heightmap,
    private readonly size: number,
  ) {
    this.frames = buildFrames(12);
    this.container.sortableChildren = true;
  }

  get count(): number {
    return this.walkers.length;
  }

  /** Animation d'une image : `dt` en secondes réelles, `view` en coordonnées du monde. */
  update(dt: number, view: Rectangle, zoom: number): void {
    const step = Math.min(dt, 0.1);
    this.container.visible = zoom >= MIN_ZOOM;
    if (!this.container.visible) {
      this.clear();
      return;
    }
    const area = this.viewTiles(view);
    for (let k = this.walkers.length - 1; k >= 0; k--) {
      const w = this.walkers[k];
      if (!w) continue;
      w.life -= step;
      if (w.life <= 0 || !this.advance(w, step) || !this.inArea(w, area, 2)) {
        this.despawn(k);
        continue;
      }
      this.place(w);
    }
    // Remplit petit à petit jusqu'au nombre voulu pour la vue.
    const target = Math.min(MAX_PEDESTRIANS, Math.round(this.demand(area) * PER_LEVEL));
    this.spawnBudget = Math.min(8, this.spawnBudget + step * 6);
    for (
      let tries = 0;
      tries < 30 && this.walkers.length < target && this.spawnBudget >= 1;
      tries++
    ) {
      if (this.trySpawn(area)) this.spawnBudget -= 1;
    }
  }

  clear(): void {
    for (let k = this.walkers.length - 1; k >= 0; k--) this.despawn(k);
  }

  /** Cases visibles (boîte englobante sur la grille). */
  private viewTiles(view: Rectangle): { x0: number; y0: number; x1: number; y1: number } {
    const corners = [
      worldToTile(view.x, view.y),
      worldToTile(view.x + view.width, view.y),
      worldToTile(view.x, view.y + view.height),
      worldToTile(view.x + view.width, view.y + view.height),
    ];
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    return {
      x0: Math.max(0, Math.min(...xs)),
      y0: Math.max(0, Math.min(...ys) - 2),
      x1: Math.min(this.size - 1, Math.max(...xs) + 2),
      y1: Math.min(this.size - 1, Math.max(...ys)),
    };
  }

  private inArea(w: Walker, a: { x0: number; y0: number; x1: number; y1: number }, m: number) {
    return w.tx >= a.x0 - m && w.tx <= a.x1 + m && w.ty >= a.y0 - m && w.ty <= a.y1 + m;
  }

  private isRoad(x: number, y: number): boolean {
    if (!inBounds(x, y, this.size)) return false;
    const i = tileIndex(x, y, this.size);
    // Pas de trottoir le long des autoroutes et des bretelles.
    // Les piétons marchent sur les trottoirs droits : pas sur les routes courbes.
    return (
      servesBuildings(this.roads[i] ?? 0) &&
      this.terrain[i] !== Terrain.Water &&
      !this.curves?.curved[i]
    );
  }

  /** Routes courbes (les piétons les évitent). */
  curves: RoadCurves | undefined;

  /** Niveau habité ou commerçant autour d'une case de route. */
  private lifeAround(x: number, y: number): number {
    let sum = 0;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny, this.size)) continue;
      const i = tileIndex(nx, ny, this.size);
      const z = this.zones[i];
      if (z === Zone.Residential || z === Zone.Commercial) sum += this.buildings[i] ?? 0;
    }
    return sum;
  }

  /** Animation voulue pour la vue : somme des niveaux bordant les rues visibles (échantillonnée). */
  private demand(a: { x0: number; y0: number; x1: number; y1: number }): number {
    let sum = 0;
    const stride = 2;
    for (let y = a.y0; y <= a.y1; y += stride) {
      for (let x = a.x0; x <= a.x1; x += stride) {
        if (this.isRoad(x, y)) sum += this.lifeAround(x, y);
      }
    }
    return sum * stride * stride * 0.25;
  }

  private trySpawn(a: { x0: number; y0: number; x1: number; y1: number }): boolean {
    const x = a.x0 + Math.floor(Math.random() * (a.x1 - a.x0 + 1));
    const y = a.y0 + Math.floor(Math.random() * (a.y1 - a.y0 + 1));
    if (!this.isRoad(x, y)) return false;
    const life = this.lifeAround(x, y);
    if (!life || Math.random() * 6 > life) return false;
    const dirs = [0, 1, 2, 3].filter((d) => {
      const [dx, dy] = DIRS[d] ?? [0, 0];
      return this.isRoad(x + dx, y + dy);
    });
    if (!dirs.length) return false;
    const frames = this.frames[Math.floor(Math.random() * this.frames.length)] ?? [];
    const sprite = this.free.pop() ?? new Sprite();
    sprite.texture = frames[0] ?? Texture.EMPTY;
    sprite.anchor.set(0.5, 1);
    sprite.alpha = 1;
    this.container.addChild(sprite);
    const w: Walker = {
      sprite,
      frames,
      tx: x,
      ty: y,
      dir: dirs[Math.floor(Math.random() * dirs.length)] ?? 0,
      side: Math.random() < 0.5 ? 1 : -1,
      t: Math.random(),
      life: 20 + Math.random() * 40,
      phase: Math.random(),
    };
    this.walkers.push(w);
    this.place(w);
    return true;
  }

  /** Avance le piéton ; renvoie false s'il n'a plus de trottoir devant lui. */
  private advance(w: Walker, dt: number): boolean {
    w.t += (WALK_SPEED * dt) / TILE_M;
    w.phase = (w.phase + dt * 3) % 1;
    while (w.t >= 1) {
      w.t -= 1;
      const [dx, dy] = DIRS[w.dir] ?? [0, 0];
      w.tx += dx;
      w.ty += dy;
      // Au carrefour, on tourne parfois ; au bout de la rue, on tourne ou on fait demi-tour.
      const ahead = DIRS[w.dir] ?? [0, 0];
      const straight = this.isRoad(w.tx + ahead[0], w.ty + ahead[1]);
      const options = [0, 1, 2, 3].filter((d) => {
        const [ex, ey] = DIRS[d] ?? [0, 0];
        return (d ^ 1) !== w.dir && d !== w.dir && this.isRoad(w.tx + ex, w.ty + ey);
      });
      if (options.length && (!straight || Math.random() < 0.3)) {
        w.dir = options[Math.floor(Math.random() * options.length)] ?? w.dir;
      } else if (!straight) {
        w.dir ^= 1;
        w.side = -w.side;
      }
      if (!this.isRoad(w.tx, w.ty)) return false;
    }
    return true;
  }

  private place(w: Walker): void {
    const along = w.t * TILE_M;
    const across = TILE_M / 2 + w.side * SIDEWALK;
    let mx: number;
    let my: number;
    if (w.dir < 2) {
      mx = w.tx * TILE_M + (w.dir === 0 ? along : TILE_M - along);
      my = w.ty * TILE_M + across;
    } else {
      mx = w.tx * TILE_M + across;
      my = w.ty * TILE_M + (w.dir === 2 ? along : TILE_M - along);
    }
    const p = metresToWorld(mx, my, this.heights.heightAt(mx, my));
    w.sprite.position.set(Math.round(p.x), Math.round(p.y));
    w.sprite.texture = w.frames[w.phase < 0.5 ? 0 : 1] ?? w.sprite.texture;
    // Les piétons qui vont vers la gauche de l'écran sont retournés.
    const screenDx = w.dir === 0 || w.dir === 3 ? 1 : -1;
    w.sprite.scale.x = screenDx;
    // Fondu à l'arrivée et au départ.
    w.sprite.alpha = Math.min(1, w.life / 1.5);
    w.sprite.zIndex = p.y;
  }

  private despawn(k: number): void {
    const w = this.walkers[k];
    if (!w) return;
    w.sprite.removeFromParent();
    this.free.push(w.sprite);
    this.walkers[k] = this.walkers[this.walkers.length - 1] ?? w;
    this.walkers.pop();
  }
}
