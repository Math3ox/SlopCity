/**
 * Réglages du son dans le menu (un curseur par bus), bouton haut-parleur de la barre
 * du haut et touche M pour couper le son.
 */
import type { Sound } from '../audio/Sound';
import { CHANNELS, CHANNEL_NAMES } from '../audio/settings';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Élément #${id} introuvable`);
  return el;
}

export function initSoundPanel(sound: Sound): void {
  const box = byId('sound-settings');
  const track = byId('sound-track');
  const toggle = byId('sound-toggle');
  const icon = toggle.querySelector<HTMLElement>('.ico');
  const title = byId('track-title');
  const sliders = CHANNELS.map((c) => {
    const label = document.createElement('label');
    const name = document.createElement('span');
    name.textContent = CHANNEL_NAMES[c];
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.step = '5';
    const out = document.createElement('output');
    label.append(name, input, out);
    box.insertBefore(label, track);
    input.addEventListener('input', () => sound.setVolume(c, Number(input.value) / 100));
    return { c, input, out };
  });

  const show = () => {
    const s = sound.settings;
    for (const { c, input, out } of sliders) {
      const v = Math.round(s[c] * 100);
      input.value = String(v);
      out.textContent = `${v} %`;
      input.disabled = s.muted;
    }
    icon?.style.setProperty('--i', s.muted ? '1' : '0');
    toggle.title = s.muted ? 'Remettre le son (M)' : 'Couper le son (M)';
    toggle.classList.toggle('active', s.muted);
  };
  show();
  sound.onChange = show;
  sound.onTrack = (t) => (title.textContent = t);

  toggle.addEventListener('click', () => sound.toggleMute());
  byId('track-next').addEventListener('click', () => {
    sound.skipTrack();
    title.textContent = '…';
  });
  // Le titre affiché suit aussi les silences entre deux morceaux.
  setInterval(() => (title.textContent = sound.track ?? (sound.settings.muted ? '–' : '…')), 2000);
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if ((e.target as Element | null)?.closest('input')) return;
    if (e.key.toLowerCase() === 'm') sound.toggleMute();
  });
}
