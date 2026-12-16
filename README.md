# SlopCity

Jeu de gestion de ville en vue isométrique, pensé pour tourner sur une petite machine (Intel HD Graphics 520 minimum).

## Lancer le jeu

Il faut [Node.js](https://nodejs.org) 22 ou plus récent.

```bash
npm install
npm run dev
```

Puis ouvrir l'adresse affichée (par défaut http://localhost:5173).

## Version Windows (.exe)

Le jeu est aussi emballé en application Windows avec [Tauri](https://tauri.app). Chaque PR et chaque fusion dans `main` fabriquent :

- `SlopCity_x.y.z_x64-setup.exe` : l'installateur (installe WebView2 s'il manque) ;
- `SlopCity-portable.exe` : l'exe seul, à lancer sans installer (WebView2 est déjà présent sur Windows 10 et 11 à jour).

Les deux sont à télécharger dans l'onglet **Actions** du dépôt, workflow « Exe Windows », section **Artifacts**. Pousser un tag `v0.1.0` les publie en plus dans une Release.

Pour fabriquer l'exe soi-même sous Windows : installer [Rust](https://rustup.rs), puis `npm run exe`.

## Commandes

| Commande         | Rôle                                                         |
| ---------------- | ------------------------------------------------------------ |
| `npm run dev`    | Serveur de développement avec rechargement automatique       |
| `npm run build`  | Vérification des types puis build de production dans `dist/` |
| `npm test`       | Tests de la simulation (Vitest)                              |
| `npm run lint`   | Analyse du code (ESLint)                                     |
| `npm run format` | Mise en forme du code (Prettier)                             |

## Organisation

- `src/main.ts` : démarrage et boucle d'affichage.
- `src/render/` : affichage. Le sol (relief, eau, routes, zones, aperçu des outils) est peint au pixel près par un shader (`groundShader.ts`), les arbres sont des sprites en pixel art.
- `src/sim/` : la simulation, qui tourne dans un Web Worker séparé.
- `src/shared/` : types communs à l'affichage et à la simulation (calendrier, budget, format de sauvegarde).
- `src/ui/` : panneaux HTML (temps, finances, sauvegarde).
- `src-tauri/` : l'emballage en application Windows (Tauri).

## Brancher un coût au budget

Un nouveau bâtiment ajoute sa ligne de dépense dans la simulation :

```ts
sim.budget.addExpense({
  id: 'centrales',
  label: 'Centrales',
  monthly: (s) => nbCentrales(s) * 300,
});
```

Le montant est recalculé chaque mois et apparaît tout seul dans le panneau Finances. Pour sauvegarder une nouvelle grille, ajouter son nom à `SAVED_LAYERS` dans `src/sim/simulation.ts`.

## Sauvegardes

- Format (`src/shared/save.ts`) : JSON compressé en gzip puis base64, avec un numéro `version`. Un nouveau calque n'a pas besoin de nouvelle version (absent d'une ancienne partie, il garde sa valeur par défaut). Si on change le sens d'un champ, augmenter `SAVE_VERSION` et ajouter la conversion dans `MIGRATIONS`. Ne jamais en retirer : le test `save.test.ts` recharge une vraie partie de la version 1 (`src/shared/fixtures/save-v1.ts`).
- Emplacements (`src/ui/saves.ts`) : rapide (Ctrl+S), 3 emplacements, automatique (toutes les 2 min) et « partie d'avant » (l'autosauvegarde d'une autre ville est mise de côté au lieu d'être écrasée). Panneau Menu › Sauvegardes : charger, enregistrer, exporter / importer un fichier `.slopcity`, nouvelle partie.
- Navigateur : stockage local du navigateur. Exe : un fichier par emplacement dans `%APPDATA%\SlopCity\Sauvegardes` (commandes Rust dans `src-tauri/src/main.rs`), écrit via un fichier temporaire, ancienne version gardée en `.bak`. Ce dossier survit aux mises à jour et à la désinstallation. Au premier lancement, les parties gardées par la vue web des anciennes versions y sont recopiées.

## Les habitants

La population est simulée par foyers (1 à 5 personnes) dans `src/sim/population.ts` : chaque foyer a un logement, un lieu de travail, un bonheur de 0 à 100 et un avis qu'on lit en cliquant sur un bâtiment avec l'outil Sélection. Les gens arrivent quand il y a des logements libres et que la ville attire, et repartent s'ils restent malheureux.

Un nouveau service se branche sur le bonheur comme une dépense sur le budget :

```ts
sim.population.addFactor({
  id: 'police',
  label: 'Quartier mal protégé',
  weight: 2,
  perHome: true, // la note ne dépend que du logement
  score: (s, home) => couverturePolice(s, home), // de 0 à 1, ou null si sans objet
  complaint: 'On n’ose plus sortir le soir.',
  praise: 'Le quartier est très sûr.',
});
```

`sim.population.happinessAt(tuile)` et `sim.population.averageHappiness` donnent le bonheur, et `sim.population.commutes()` les trajets domicile-travail regroupés (format `Commute` de `src/shared/commute.ts`).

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
`src/sim/districts.ts` (règles locales), `src/render/DistrictRenderer.ts` et `src/ui/DistrictPanel.ts`.
Pour ajouter une ordonnance, il suffit d'une entrée dans `POLICIES` si ses effets existent déjà dans `PolicyEffects`.
