# SlopCity

Jeu de gestion de ville en vue isométrique, pensé pour tourner sur une petite machine (Intel HD Graphics 520 minimum).

## Lancer le jeu

Il faut [Node.js](https://nodejs.org) 22 ou plus récent et [Rust](https://rustup.rs) (la simulation est écrite en Rust, compilée en WebAssembly) :

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
npm install
npm run dev
```

Puis ouvrir l'adresse affichée (par défaut http://localhost:5173).

## Version Windows (.exe)

Le jeu est aussi emballé en application Windows avec [Tauri](https://tauri.app). Chaque PR et chaque fusion dans `main` fabriquent :

- `SlopCity_x.y.z_x64-setup.exe` : l'installateur (installe WebView2 s'il manque) ;
- `SlopCity-portable.exe` : l'exe seul, à lancer sans installer (WebView2 est déjà présent sur Windows 10 et 11 à jour).

Les deux sont à télécharger dans l'onglet **Actions** du dépôt, workflow « Exe Windows », section **Artifacts**. Pousser un tag `v0.1.0` les publie en plus dans une Release.

Pour fabriquer l'exe soi-même sous Windows : installer Rust et wasm-bindgen comme ci-dessus, puis `npm run exe`.

## Commandes

| Commande            | Rôle                                                                                     |
| ------------------- | ---------------------------------------------------------------------------------------- |
| `npm run dev`       | Serveur de développement avec rechargement automatique                                   |
| `npm run build`     | Vérification des types puis build de production dans `dist/`                             |
| `npm run build:sim` | Compile la simulation Rust en WebAssembly (lancé tout seul par `dev`, `build` et `test`) |
| `npm test`          | Tests TypeScript (Vitest), sur le moteur compilé                                         |
| `npm run test:sim`  | Tests du moteur Rust (`cargo test`)                                                      |
| `npm run bench:sim` | Mesure d'un jour simulé sur une grande ville                                             |
| `npm run lint`      | Analyse du code (ESLint)                                                                 |
| `npm run format`    | Mise en forme du code (Prettier)                                                         |

## Organisation

- `src/main.ts` : démarrage et boucle d'affichage.
- `src/render/` : affichage. Le sol (relief, eau, routes, zones, aperçu des outils) est peint au pixel près par un shader (`groundShader.ts`), les arbres sont des sprites en pixel art.
- `sim-rs/` : la simulation (croissance, réseaux, services, habitants, trafic, vie de la ville, budget, quartiers, région), en Rust. Ses règles et constantes sont dans `sim-rs/src/consts.rs` ; celles de `src/shared/` ne servent plus qu'à l'affichage : changer une règle, c'est changer les deux.
- `src/sim/worker.ts` : le Web Worker qui fait tourner le moteur (compilé dans `src/sim/engine/`, non versionné) et garde la même interface (`SimApi`) pour l'affichage. `src/sim/mapgen.ts` reste en TypeScript pour l'écran de la région ; un test vérifie qu'il génère les mêmes cartes que le moteur.
- `src/shared/` : types communs à l'affichage et à la simulation (calendrier, budget, format de sauvegarde).
- `src/ui/` : panneaux HTML (temps, finances, sauvegarde).
- `src-tauri/` : l'emballage en application Windows (Tauri).

## Brancher un coût au budget

Une nouvelle dépense s'ajoute dans `Budget::report` (`sim-rs/src/budget.rs`) : le montant est recalculé chaque mois et apparaît tout seul dans le panneau Finances. Pour sauvegarder une nouvelle grille, ajouter son nom à `SAVED_LAYERS` dans `sim-rs/src/sim.rs` et dans `src/sim/engineSave.ts`.

## Sauvegardes

- Format (`src/shared/save.ts`) : JSON compressé en gzip puis base64, avec un numéro `version`. Un nouveau calque n'a pas besoin de nouvelle version (absent d'une ancienne partie, il garde sa valeur par défaut). Si on change le sens d'un champ, augmenter `SAVE_VERSION` et ajouter la conversion dans `MIGRATIONS`. Ne jamais en retirer : le test `save.test.ts` recharge une vraie partie de la version 1 (`src/shared/fixtures/save-v1.ts`).
- Emplacements (`src/ui/saves.ts`) : rapide (Ctrl+S), 3 emplacements, automatique (toutes les 2 min) et « partie d'avant » (l'autosauvegarde d'une autre ville est mise de côté au lieu d'être écrasée). Panneau Menu › Sauvegardes : charger, enregistrer, exporter / importer un fichier `.slopcity`, nouvelle partie.
- Navigateur : stockage local du navigateur. Exe : un fichier par emplacement dans `%APPDATA%\SlopCity\Sauvegardes` (commandes Rust dans `src-tauri/src/main.rs`), écrit via un fichier temporaire, ancienne version gardée en `.bak`. Ce dossier survit aux mises à jour et à la désinstallation. Au premier lancement, les parties gardées par la vue web des anciennes versions y sont recopiées.

## Laisser une IA jouer (MCP)

Le jeu ouvert est aussi un serveur [MCP](https://modelcontextprotocol.io) : une IA (Claude ou tout client MCP) peut lire la ville et y construire pendant qu'on regarde. Chaque action s'affiche à l'écran (« IA : … ») et coûte l'argent de la ville, comme pour le joueur.

- **Claude Code** (jeu ouvert) : `claude mcp add --transport http slopcity http://127.0.0.1:47800/mcp`
- **Claude Desktop** : dans `claude_desktop_config.json`, le jeu se lance tout seul s'il n'est pas ouvert :

  ```json
  {
    "mcpServers": {
      "slopcity": {
        "command": "C:\\Users\\MOI\\AppData\\Local\\SlopCity\\slopcity.exe",
        "args": ["--mcp"]
      }
    }
  }
  ```

  (chemin de l'exe installé, ou celui de `SlopCity-portable.exe`).

- **Développement** : avec `npm run dev`, même serveur sur `http://localhost:5173/mcp` (la page du jeu doit être ouverte).

Outils ville : `etat_ville`, `voir_carte` (la carte en texte, une lettre par case, ou valeur / pollution / délinquance / trafic / électricité / eau), `inspecter_case`, `construire_route`, `zoner`, `poser_reseau`, `construire` (centrales, services, parcs, monuments), `demolir`, `annuler`, `budget`, `regler_impots`, `vitesse`, `attendre` (fait passer N jours et résume ce qui s'est passé), `conseils`, `creer_ligne`, `transports`, `supprimer_ligne`, `capture_ecran` (image de la vue) et `sauvegarder`.

Outils région : `etat_region` (les 16 cases de la région, ressources, projets lançables et état des cinq grands projets), `voir_region` (carte texte 4×4 de la région), `lancer_grand_projet` (`type` parmi `aeroport`, `port`, `universite`, `nucleaire`, `solaire`, et `slot` de 0 à 15), `financer_grand_projet` (`type`, `montant` en §/mois parmi 0, 250, 500, 1 000, 2 000, 4 000) et `retirer_grand_projet` (`slot`, seulement si aucun versement n'a été fait). Les grands projets occupent une case entière de la région, exigent assez d'habitants dans la région et le bon terrain (règles dans `siteProblem`, `src/shared/region.ts`), et sont financés par les contributions mensuelles des villes depuis leur panneau Grands projets.

Fonctionnement : les outils sont écrits en TypeScript dans `src/ai/` et tournent dans la page, sur la même simulation que le joueur. Le relais `src-tauri/mcp/` (Rust, sans Tauri) écoute seulement `127.0.0.1:47800` (autre port : variable `SLOPCITY_MCP_PORT`), refuse les pages web d'autres sites, et passe chaque message JSON-RPC à la page ; `slopcity.exe --mcp` est le pont stdio pour les clients qui lancent un programme. Tests : `cargo test --manifest-path src-tauri/mcp/Cargo.toml` et `src/ai/mcp.test.ts`.

## Les habitants

La population est simulée par foyers (1 à 5 personnes) dans `sim-rs/src/population.rs` : chaque foyer a un logement, un lieu de travail, un bonheur de 0 à 100 et un avis qu'on lit en cliquant sur un bâtiment avec l'outil Sélection. Les gens arrivent quand il y a des logements libres et que la ville attire, et repartent s'ils restent malheureuxLes critères du bonheur sont dans `FACTORS` (`sim-rs/src/population.rs`) : leur ordre est écrit dans les sauvegardes, on n'ajoute un critère qu'à la fin.

## Les quartiers

Outil **Quartiers** de la colonne (pinceau `G`, gomme `X`) et panneau **M** : on peint des quartiers sur la carte
(gratuit, annulable avec Ctrl+Z), on les nomme, puis chaque quartier peut avoir :

- ses propres taux d'impôts habitants / commerces / industrie (bouton « ville » pour revenir au taux de la ville).
  Des impôts plus bas que 9 % attirent commerces et usines, plus hauts les font fuir ; côté habitants, c'est leur
  bonheur qui suit le taux de leur quartier ;
- des ordonnances municipales, payées chaque mois au nombre de bâtiments : police municipale, tri sélectif,
  détecteurs de fumée, zone 30, ville fleurie, normes antipollution, logement social, zone franche urbaine,
  secteur sauvegardé (pas de tours).

Le panneau donne les statistiques de chaque quartier (habitants, emplois, bonheur, valeur du terrain, délinquance,
pollution, impôts perçus, coût des ordonnances). Le code : `src/shared/districts.ts` (ordonnances et leurs effets),
`sim-rs/src/districts.rs` (règles locales), `src/render/DistrictRenderer.ts` et `src/ui/DistrictPanel.ts`.
Pour ajouter une ordonnance, il suffit d'une entrée dans `POLICIES` si ses effets existent déjà dans `PolicyEffects`.

## Météo, saisons et jour/nuit

- Simulation (`sim-rs/src/weather.rs`) : le temps est tiré par épisodes de trois jours selon la saison (pluie, neige, orage, canicule), à partir de la graine et du jour : rien à sauvegarder. La pluie des deux dernières semaines fait déborder la rivière (crue de 1 à 4 cases, bâtiments sous l'eau parfois perdus, chaque barrage abaisse la crue d'une case). Les orages mettent le feu par la foudre, les canicules triplent le risque d'incendie. Pas de catastrophe naturelle les 180 premiers jours. Menu : couper les catastrophes, déclencher une crue ou une tempête.
- Affichage (`src/render/Atmosphere.ts`) : cycle jour/nuit de 8 minutes réelles (arrêté en pause), lumière selon la météo, herbe et arbres selon la saison, neige au sol, pluie, flocons et éclairs. La lumière change par paliers pour ne repeindre le sol que rarement. La nuit, les fenêtres s'allument (`src/render/nightLights.ts` repère les vitres des planches de bâtiments) et les réverbères éclairent les trottoirs. Les vues d'information restent en plein jour.
