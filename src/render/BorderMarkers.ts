import { Container, Graphics, Text } from 'pixi.js';
import type { Tile } from '../shared/roads';
import { CROSSING_TOLERANCE, type RegionContext, SIDES, type Side } from '../shared/region';
import { isMotorway } from '../shared/traffic';
import { tileIndex } from '../shared/world';
import { groundToWorld } from './iso';

/** Un point où raccorder une autoroute sur le bord de la carte. */
export interface BorderTarget {
  side: Side;
  /** Case du bord de la carte, côté ville jouée. */
  tile: Tile;
  /** Ce qu'on trouve en face : ville voisine ou grand projet. */
  label: string;
  /** Accès d'un grand projet (autoroute régionale attendue). */
  project: boolean;
}

/** Points de raccordement de la ville jouée, d'après ce que la région sait des voisines. */
export function borderTargets(ctx: RegionContext | null, size: number): BorderTarget[] {
  if (!ctx) return [];
  const out: BorderTarget[] = [];
  for (const side of SIDES) {
    const n = ctx.neighbors[side];
    if (!n) continue;
    for (const p of n.crossings) {
      const along = Math.max(0, Math.min(size - 1, Math.round(p)));
      const tile =
        side === 'n'
          ? { x: along, y: 0 }
          : side === 's'
            ? { x: along, y: size - 1 }
            : side === 'o'
              ? { x: 0, y: along }
              : { x: size - 1, y: along };
      out.push({
        side,
        tile,
        label: n.project ? `Accès ${n.name}` : `Vers ${n.name}`,
        project: n.project !== null,
      });
    }
  }
  return out;
}

/** Une autoroute de la ville touche-t-elle le bord à ce point (à la tolérance près) ? */
export function targetReached(t: BorderTarget, roads: Uint8Array, size: number): boolean {
  for (let k = -CROSSING_TOLERANCE; k <= CROSSING_TOLERANCE; k++) {
    const x = t.side === 'n' || t.side === 's' ? t.tile.x + k : t.tile.x;
    const y = t.side === 'n' || t.side === 's' ? t.tile.y : t.tile.y + k;
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    if (isMotorway(roads[tileIndex(x, y, size)] ?? 0)) return true;
  }
  return false;
}

/** Direction vers l'extérieur de la carte, en cases. */
const OUT: Record<Side, readonly [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  o: [-1, 0],
  e: [1, 0],
};

/**
 * Flèches au bord de la carte, là où arrivent les autoroutes des villes voisines et
 * l'accès des grands projets : on y raccorde son autoroute (l'outil s'y aimante). Jaune tant
 * que rien n'y arrive, vert une fois raccordé.
 */
export class BorderMarkers {
  readonly container = new Container();
  private readonly g = new Graphics();
  private readonly labels = new Container();
  private targets: BorderTarget[] = [];

  constructor(
    private readonly roads: Uint8Array,
    private readonly size: number,
  ) {
    this.container.addChild(this.g, this.labels);
  }

  get list(): readonly BorderTarget[] {
    return this.targets;
  }

  setContext(ctx: RegionContext | null): void {
    this.targets = borderTargets(ctx, this.size);
    this.draw();
  }

  /** À appeler quand les routes changent. */
  draw(): void {
    this.g.clear();
    for (const l of this.labels.removeChildren()) l.destroy();
    for (const t of this.targets) {
      const ok = targetReached(t, this.roads, this.size);
      const color = ok ? 0x46c46a : 0xffd84a;
      const [ox, oy] = OUT[t.side];
      // Case du bord, puis flèche qui arrive de l'extérieur.
      const cx = t.tile.x + 0.5;
      const cy = t.tile.y + 0.5;
      const a = groundToWorld(t.tile.x, t.tile.y);
      const b = groundToWorld(t.tile.x + 1, t.tile.y);
      const c = groundToWorld(t.tile.x + 1, t.tile.y + 1);
      const d = groundToWorld(t.tile.x, t.tile.y + 1);
      this.g.poly([a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y]).fill({ color, alpha: 0.45 });
      const tail = groundToWorld(cx + ox * 6, cy + oy * 6);
      const neck = groundToWorld(cx + ox * 2.2, cy + oy * 2.2);
      const tip = groundToWorld(cx + ox * 0.55, cy + oy * 0.55);
      // Ailes de la pointe : perpendiculaires à la flèche, au sol.
      const wl = groundToWorld(cx + ox * 2.2 - oy * 1.4, cy + oy * 2.2 + ox * 1.4);
      const wr = groundToWorld(cx + ox * 2.2 + oy * 1.4, cy + oy * 2.2 - ox * 1.4);
      this.g
        .moveTo(tail.x, tail.y)
        .lineTo(neck.x, neck.y)
        .stroke({ color: 0x1c1814, width: 22, alpha: 0.8 })
        .moveTo(tail.x, tail.y)
        .lineTo(neck.x, neck.y)
        .stroke({ color, width: 14 });
      this.g
        .poly([tip.x, tip.y, wl.x, wl.y, wr.x, wr.y])
        .fill({ color })
        .stroke({ color: 0x1c1814, width: 3, alpha: 0.8 });
      const at = groundToWorld(cx + ox * 8, cy + oy * 8);
      const text = new Text({
        text: ok ? `${t.label} ✓` : t.label,
        style: {
          fontFamily: 'SlopCity Pixel, monospace',
          fontSize: 36,
          fill: 0xfaecd2,
          stroke: { color: 0x1c1814, width: 6 },
        },
      });
      text.anchor.set(0.5, 0.5);
      text.position.set(at.x, at.y);
      this.labels.addChild(text);
    }
  }

  /** Point de raccordement proche d'une case (pour aimanter l'outil autoroute), ou undefined. */
  snap(t: Tile, reach = 4): Tile | undefined {
    let best: Tile | undefined;
    let bestD = reach + 1;
    for (const m of this.targets) {
      const d = Math.abs(m.tile.x - t.x) + Math.abs(m.tile.y - t.y);
      if (d < bestD) {
        bestD = d;
        best = m.tile;
      }
    }
    return best;
  }
}
