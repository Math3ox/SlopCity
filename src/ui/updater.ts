/**
 * Mise à jour automatique de l'exe : au lancement, le jeu demande à GitHub s'il
 * existe une version plus récente (fichier latest.json de la dernière Release,
 * publié par .github/workflows/windows.yml à chaque fusion dans main). Si oui, il la
 * télécharge, vérifie sa signature, lance l'installateur et redémarre.
 *
 * Les sauvegardes sont dans %APPDATA%\SlopCity\Sauvegardes, hors du dossier du jeu :
 * l'installateur n'y touche pas. Le jeu démarre toujours sur une nouvelle partie, donc
 * rien n'est perdu si la mise à jour arrive juste après le lancement.
 *
 * Hors exe (navigateur, `npm run dev`), rien ne se passe. Sans réseau non plus.
 */
import { isDesktopApp } from './saves';

export async function checkForUpdate(): Promise<void> {
  if (!isDesktopApp()) return;
  const { getVersion } = await import('@tauri-apps/api/app');
  const versionLine = document.getElementById('app-version');
  if (versionLine) {
    versionLine.textContent = `Version ${await getVersion()}`;
    versionLine.hidden = false;
  }

  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) return;

    const banner = document.createElement('div');
    banner.id = 'update-banner';
    banner.className = 'panel';
    const text = document.createElement('div');
    text.textContent = `Nouvelle version ${update.version} : téléchargement…`;
    const bar = document.createElement('progress');
    banner.append(text, bar);
    document.body.append(banner);

    let total = 0;
    let received = 0;
    await update.downloadAndInstall((event) => {
      if (event.event === 'Started') total = event.data.contentLength ?? 0;
      else if (event.event === 'Progress') {
        received += event.data.chunkLength;
        if (total > 0) {
          bar.max = total;
          bar.value = received;
        }
      } else text.textContent = `Installation de la version ${update.version}…`;
    });
    // Sous Windows l'installateur ferme le jeu et le relance lui-même ; ailleurs on redémarre.
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  } catch (e) {
    // Pas de réseau, GitHub indisponible… On joue avec la version installée.
    console.warn('Mise à jour impossible :', e);
    document.getElementById('update-banner')?.remove();
  }
}
