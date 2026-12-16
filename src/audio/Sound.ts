/**
 * Moteur son du jeu : un contexte Web Audio, quatre bus (général, musique, effets,
 * ambiance) et les réglages du joueur. Le navigateur interdit le son avant le premier
 * geste du joueur : le contexte naît donc au premier clic ou à la première touche.
 */
import { Ambience, type AmbienceState } from './ambience';
import { MusicPlayer } from './music';
import {
  type Channel,
  type SoundSettings,
  loadSettings,
  saveSettings,
  sliderGain,
} from './settings';
import { type SfxName, playSfx } from './sfx';

/** Écart minimal entre deux fois le même bruitage, pour ne pas saturer. */
const SFX_COOLDOWN_S = 0.06;

export class Sound {
  readonly settings: SoundSettings = loadSettings();
  private ctx: AudioContext | undefined;
  private buses: Partial<Record<Channel, GainNode>> = {};
  private music: MusicPlayer | undefined;
  private ambience: Ambience | undefined;
  private readonly lastPlayed = new Map<SfxName, number>();
  /** Prévenu quand un morceau commence (pour l'afficher). */
  onTrack?: (title: string) => void;
  /** Prévenu quand un réglage change (pour l'interface). */
  onChange?: (s: SoundSettings) => void;

  constructor() {
    const unlock = () => {
      this.ensure();
      if (this.ctx?.state === 'running') {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      }
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    // Fenêtre cachée ou réduite : on coupe tout pour laisser le processeur tranquille.
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else if (!this.settings.muted) void this.ctx.resume();
    });
  }

  /** Crée le contexte au premier geste, puis le relance s'il s'était endormi. */
  private ensure(): void {
    if (!this.ctx) {
      const Ctx = window.AudioContext;
      if (!Ctx) return;
      // « playback » : tampons plus grands, moins de réveils du processeur.
      this.ctx = new Ctx({ latencyHint: 'playback' });
      const master = this.ctx.createGain();
      master.connect(this.ctx.destination);
      this.buses.master = master;
      for (const c of ['music', 'sfx', 'ambience'] as const) {
        const g = this.ctx.createGain();
        g.connect(master);
        this.buses[c] = g;
      }
      this.applyVolumes();
      this.music = new MusicPlayer(this.ctx, this.buses.music as GainNode);
      this.music.onTrack = (title) => this.onTrack?.(title);
      this.ambience = new Ambience(this.ctx, this.buses.ambience as GainNode);
      this.syncPlayers();
    }
    if (this.ctx.state === 'suspended' && !this.settings.muted && !document.hidden) {
      void this.ctx.resume();
    }
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = this.settings;
    this.buses.master?.gain.setTargetAtTime(s.muted ? 0 : sliderGain(s.master), t, 0.05);
    for (const c of ['music', 'sfx', 'ambience'] as const) {
      this.buses[c]?.gain.setTargetAtTime(sliderGain(s[c]), t, 0.05);
    }
  }

  /**
   * Lance ou arrête musique et ambiance selon les curseurs (rien ne tourne à zéro).
   * Couper le son endort seulement le contexte : le morceau reprend là où il était.
   */
  private syncPlayers(): void {
    const s = this.settings;
    const on = (c: Channel) => s.master > 0 && s[c] > 0;
    if (on('music')) this.music?.play();
    else this.music?.stop();
    if (on('ambience')) this.ambience?.start();
    else this.ambience?.stop();
    if (this.ctx) {
      if (s.muted) void this.ctx.suspend();
      else if (!document.hidden) void this.ctx.resume();
    }
  }

  setVolume(channel: Channel, value: number): void {
    this.settings[channel] = Math.min(1, Math.max(0, value));
    this.changed();
  }

  setMuted(muted: boolean): void {
    this.settings.muted = muted;
    this.changed();
  }

  toggleMute(): void {
    this.setMuted(!this.settings.muted);
  }

  private changed(): void {
    this.applyVolumes();
    this.syncPlayers();
    saveSettings(this.settings);
    this.onChange?.(this.settings);
  }

  /** Morceau suivant. */
  skipTrack(): void {
    this.music?.skip();
  }

  get track(): string | null {
    return this.music?.current ?? null;
  }

  /** Joue un bruitage, sauf si le même vient de sonner. */
  sfx(name: SfxName, delay = 0): void {
    const ctx = this.ctx;
    const out = this.buses.sfx;
    if (!ctx || !out || ctx.state !== 'running' || this.settings.muted) return;
    if (this.settings.sfx <= 0) return;
    const t = ctx.currentTime + delay;
    if (t - (this.lastPlayed.get(name) ?? -1) < SFX_COOLDOWN_S) return;
    this.lastPlayed.set(name, t);
    playSfx({ ctx, out }, name, t + 0.01);
  }

  updateAmbience(state: AmbienceState): void {
    this.ambience?.update(state);
  }
}

/** Le son de la partie, partagé par toute l'interface. */
export const sound = new Sound();
