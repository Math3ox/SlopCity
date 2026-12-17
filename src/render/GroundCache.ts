import { Container, RenderTexture, Sprite, type Renderer } from 'pixi.js';

/**
 * Image du sol à la taille de l'écran, gardée d'une image à l'autre.
 *
 * Le shader du sol calcule chaque pixel de l'écran (relief, routes, eau…) : c'est
 * le plus gros travail du GPU. Or le sol ne change que si la caméra bouge, si ses
 * données changent ou quand l'eau avance (deux fois par seconde). Le reste du temps,
 * on réaffiche cette image au lieu de tout recalculer, ce qui soulage beaucoup les
 * petites cartes graphiques (Intel HD 520).
 */
export class GroundCache {
  /** À placer sous le monde, en coordonnées de l'écran. */
  readonly sprite: Sprite;
  private readonly holder = new Container();
  private readonly target: RenderTexture;
  /** Transformation du monde et taille de l'écran lors du dernier dessin. */
  private readonly last = [NaN, NaN, NaN, NaN, NaN];

  constructor(
    private readonly renderer: Renderer,
    ground: Container,
  ) {
    this.holder.addChild(ground);
    this.target = RenderTexture.create({
      width: renderer.screen.width,
      height: renderer.screen.height,
      resolution: renderer.resolution,
      scaleMode: 'nearest',
      antialias: false,
      // Sans `dynamic`, le sprite garde la taille de l'écran du lancement : en plein écran
      // (ou fenêtre agrandie) le sol ne couvrait plus qu'un coin et le reste restait noir.
      dynamic: true,
    });
    this.sprite = new Sprite(this.target);
  }

  /**
   * Repeint le sol si la caméra (transformation du monde), la taille de l'écran
   * ou le sol lui-même ont changé.
   */
  update(world: Container, groundChanged: boolean): void {
    const { width, height } = this.renderer.screen;
    const now = [world.x, world.y, world.scale.x, width, height];
    if (!groundChanged && now.every((v, k) => v === this.last[k])) return;
    now.forEach((v, k) => (this.last[k] = v));
    if (this.target.width !== width || this.target.height !== height) {
      this.target.resize(width, height, this.renderer.resolution);
    }
    this.holder.position.copyFrom(world.position);
    this.holder.scale.copyFrom(world.scale);
    this.renderer.render({ container: this.holder, target: this.target, clear: true });
  }
}
