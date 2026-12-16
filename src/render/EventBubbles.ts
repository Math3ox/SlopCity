import { Assets, Container, Rectangle, Sprite, Texture } from 'pixi.js';
import iconsUrl from '../assets/icones.png';
import lifeIconsUrl from '../assets/icones-vie.png';
import type { CityEvent, CityEventKind } from '../shared/life';
import type { Heightmap } from './heightmap';
import { TILE_M, tileToWorld } from './iso';

/** Durée d'une bulle, en secondes. */
const LIFE = 3.2;
const MAX_BUBBLES = 40;

interface Bubble {
  sprite: Sprite;
  age: number;
  y0: number;
}

/**
 * Petites bulles qui montent au-dessus d'un bâtiment quand il se passe quelque chose :
 * un délit (masque), une arrestation (insigne de police), un feu éteint (flamme).
 */
export class EventBubbles {
  readonly container = new Container();
  private readonly bubbles: Bubble[] = [];

  private constructor(
    private readonly textures: Partial<Record<CityEventKind, Texture>>,
    private readonly size: number,
    private readonly heights: Heightmap,
  ) {}

  static async create(size: number, heights: Heightmap): Promise<EventBubbles> {
    const [icons, life] = await Promise.all([
      Assets.load<Texture>(iconsUrl),
      Assets.load<Texture>(lifeIconsUrl),
    ]);
    for (const t of [icons, life]) t.source.style.scaleMode = 'nearest';
    const cut = (t: Texture, k: number) =>
      new Texture({ source: t.source, frame: new Rectangle(k * 16, 0, 16, 16) });
    return new EventBubbles(
      {
        crime: cut(life, 4),
        arrest: cut(icons, 25),
        out: cut(icons, 26),
        full: cut(life, 6),
      },
      size,
      heights,
    );
  }

  /** Ajoute les bulles des événements du jour (les incendies ont leurs propres flammes). */
  add(events: readonly CityEvent[]): void {
    for (const e of events) {
      const tex = this.textures[e.kind];
      if (!tex) continue;
      if (this.bubbles.length >= MAX_BUBBLES) this.bubbles.shift()?.sprite.destroy();
      const x = e.tile % this.size;
      const y = Math.floor(e.tile / this.size);
      const z = Math.max(0, this.heights.heightAt((x + 0.5) * TILE_M, (y + 0.5) * TILE_M));
      const p = tileToWorld(x + 0.5, y + 0.5, z);
      const sprite = new Sprite(tex);
      sprite.anchor.set(0.5, 1);
      sprite.scale.set(2);
      const y0 = Math.round(p.y - 70);
      sprite.position.set(Math.round(p.x), y0);
      this.container.addChild(sprite);
      this.bubbles.push({ sprite, age: 0, y0 });
    }
  }

  /** Fait monter et s'effacer les bulles. */
  update(dt: number): void {
    for (let k = this.bubbles.length - 1; k >= 0; k--) {
      const b = this.bubbles[k];
      if (!b) continue;
      b.age += dt;
      if (b.age >= LIFE) {
        b.sprite.destroy();
        this.bubbles.splice(k, 1);
        continue;
      }
      // Monte de 24 px au pixel entier près, puis s'efface sur la dernière seconde.
      b.sprite.y = b.y0 - Math.round((b.age / LIFE) * 24);
      b.sprite.alpha = Math.min(1, (LIFE - b.age) / 1);
    }
  }
}
