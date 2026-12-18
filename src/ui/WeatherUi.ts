import type { Remote } from 'comlink';
import type { SimApi } from '../shared/api';
import {
  SEASON_NAMES,
  type WeatherInfo,
  WeatherKind,
  weatherName,
  windKmh,
  windText,
  windVector,
} from '../shared/weather';
import { tileToWorld } from '../render/iso';
import type { Atmosphere, DayNightMode } from '../render/Atmosphere';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

/** Angle CSS (0 = vers le haut de l'écran) d'un vecteur de la carte vu en isométrie. */
export function screenAngle(v: { x: number; y: number }): number {
  const o = tileToWorld(0, 0, 0);
  const p = tileToWorld(v.x, v.y, 0);
  return (Math.atan2(p.x - o.x, -(p.y - o.y)) * 180) / Math.PI;
}

/** Texte d'un bouton du menu (après son icône). */
function setLabel(button: HTMLElement, text: string): void {
  const last = button.lastChild;
  if (last && last.nodeType === Node.TEXT_NODE) last.textContent = text;
  else button.append(text);
}

/** Icône de la planche icones-meteo.png pour un temps donné (6 = lune la nuit). */
function iconOf(w: WeatherInfo, night: boolean): number {
  if (w.flood > 0) return 7;
  if (night && (w.kind === WeatherKind.Clear || w.kind === WeatherKind.Heat)) return 6;
  return w.kind;
}

const MODE_NAMES: Record<DayNightMode, string> = {
  cycle: 'Jour et nuit : cycle',
  day: 'Jour et nuit : toujours le jour',
  night: 'Jour et nuit : toujours la nuit',
};
const MODES: DayNightMode[] = ['cycle', 'day', 'night'];
const MODE_KEY = 'slopcity:jour-nuit';

/**
 * Météo dans la barre du haut (temps, température, saison, crue) et réglages du menu :
 * mode jour/nuit, catastrophes naturelles, crue ou tempête à déclencher.
 */
export class WeatherUi {
  private readonly icon = byId('weather-icon');
  private readonly text = byId('weather');
  private readonly modeBtn = byId('daynight-mode');
  private readonly disastersBtn = byId('disasters-toggle');
  private readonly windArrow = byId('wind-arrow');
  private readonly windEl = byId('wind');
  private weather: WeatherInfo | undefined;
  private night = false;

  constructor(
    private readonly sim: Remote<SimApi>,
    private readonly atmosphere: Atmosphere,
    toast: (m: string) => void,
  ) {
    const saved = localStorage.getItem(MODE_KEY) as DayNightMode | null;
    if (saved && MODES.includes(saved)) atmosphere.mode = saved;
    this.showMode();
    this.modeBtn.addEventListener('click', () => {
      const next = MODES[(MODES.indexOf(atmosphere.mode) + 1) % MODES.length] ?? 'cycle';
      atmosphere.mode = next;
      localStorage.setItem(MODE_KEY, next);
      this.showMode();
    });
    this.disastersBtn.addEventListener('click', () => {
      const on = !(this.weather?.disasters ?? true);
      void sim.setDisasters(on).then((w) => {
        this.show(w);
        toast(on ? 'Catastrophes naturelles activées' : 'Catastrophes naturelles désactivées');
      });
    });
    byId('trigger-flood').addEventListener('click', () => {
      void sim.triggerDisaster('flood');
      toast('La rivière va déborder demain…');
    });
    byId('trigger-storm').addEventListener('click', () => {
      void sim.triggerDisaster('storm');
      toast('Une tempête approche…');
    });
  }

  private showMode(): void {
    setLabel(this.modeBtn, MODE_NAMES[this.atmosphere.mode]);
  }

  /** Nuit ou jour (change l'icône du soleil en lune). */
  setNight(night: boolean): void {
    if (night === this.night) return;
    this.night = night;
    if (this.weather) this.show(this.weather);
  }

  show(w: WeatherInfo): void {
    this.weather = w;
    this.icon.style.setProperty('--i', String(iconOf(w, this.night)));
    const flood = w.flood > 0 ? ` · crue (${w.floodTiles} cases)` : '';
    const label = `${w.temp} °C`;
    if (this.text.textContent !== label) this.text.textContent = label;
    this.text.parentElement?.setAttribute(
      'title',
      `${weatherName(w)}, ${w.temp} °C · ${SEASON_NAMES[w.season]}${w.snow > 0.05 ? ' · neige au sol' : ''}${flood}`,
    );
    this.text.parentElement?.classList.toggle('short', w.flood > 0 || w.kind === WeatherKind.Storm);
    const kmh = windKmh(w.wind);
    const windLabel = `${kmh} km/h`;
    if (this.windEl.textContent !== windLabel) this.windEl.textContent = windLabel;
    this.windArrow.style.setProperty('--a', `${Math.round(screenAngle(windVector(w.windDir)))}deg`);
    this.windArrow.style.visibility = kmh < 5 ? 'hidden' : 'visible';
    const turbines = Math.round(w.windPower * 100);
    this.windEl.parentElement?.setAttribute(
      'title',
      `${windText(w)[0]?.toUpperCase()}${windText(w).slice(1)} · la flèche montre où va l’air · éoliennes cette semaine : ${turbines} %`,
    );
    this.windEl.parentElement?.classList.toggle('short', w.wind >= 0.75);
    setLabel(
      this.disastersBtn,
      w.disasters ? 'Catastrophes naturelles : activées' : 'Catastrophes naturelles : désactivées',
    );
  }
}
