# Scripts graphiques

Les sprites sont dessinés pixel par pixel à leur taille finale (1 m = 3,5 px, case de 16 m = 112 px),
sans filtre ni lissage, par un petit rastériseur isométrique maison.

- `isopix.py` : moteur de dessin (murs, toits, pentes, cylindres, contour sombre).
- `quartier.py` : palette et bâtiments de la scène de référence du style.
- `batiments.py` : génère la planche des bâtiments des zones, style français (9 colonnes R/C/I × niveaux 1-3,
  12 variantes chacune, 108 bâtiments : pavillons, longères, haussmanniens, HLM, boulangeries, cafés, halles, usines à sheds…).
  Indépendant de `quartier.py`. `ONLY=R1` ne régénère qu'une colonne pour itérer vite.
- `batiments2.py` : deuxième planche, même format, 108 autres bâtiments (variantes 13 à 24 : longère bretonne,
  maisons alsaciennes, corons, tours, halles Baltard, palace, briqueterie, terminal de conteneurs, data center…),
  écrits dans `batiments2_r.py`, `batiments2_c.py`, `batiments2_i.py`. Le jeu tire la variante parmi les 24.
- `apercu_quartier.py` : pose la planche dans un petit quartier à routes (planche de test).

```sh
pip install numpy pillow
python3 tools/art/batiments.py src/assets/batiments.png
python3 tools/art/batiments2.py src/assets/batiments2.png
python3 tools/art/apercu_quartier.py src/assets/batiments.png /tmp/apercu.png 2
```

- `services.py` : génère la planche des services publics, style français (commissariat, caserne, maison de santé,
  école communale × 4 combinaisons de modules). Réutilise les primitives de `batiments.py`.

```sh
python3 tools/art/services.py src/assets/services.png
```

- `vie.py` : planche « vie de la ville » (décharge × modules, square, jardin à la française, pétanque,
  ruines, flammes, sacs-poubelle). `icones_vie.py` : icônes correspondantes, dans une planche à part.

```sh
python3 tools/art/vie.py src/assets/vie.png
cd tools/art && python3 icones_vie.py ../../src/assets/icones-vie.png
```

- `reseaux.py` : génère la planche des réseaux, style français d'après les vraies centrales, sans logo
  (centrale au charbon 3×3, station de pompage 2×2 avec château d'eau, centrale nucléaire 3×3, éolienne).
  Réutilise `batiments.py` et `services.py`.

```sh
python3 tools/art/reseaux.py src/assets/reseaux.png
```

- `chantier.py` : planche des chantiers pour l'animation de construction (terrain de chantier avec grillage,
  bungalow et matériaux ; échafaudage d'un étage en deux emprises, parties arrière et avant ; mât et tête de
  grue à tour dans 4 directions). Le bâtiment lui-même monte sans planche en plus : le jeu découpe sa texture
  sous un plan qui s'élève étage par étage (`src/render/construction.ts`).

```sh
python3 tools/art/chantier.py src/assets/chantier.png
```

- `grands_projets.py` : planche des grands projets régionaux (grand aéroport 10 × 5, port de commerce 6 × 4
  avec le quai tourné vers l'eau des quatre côtés, université 5 × 5), en chantier et terminés. Les tailles de
  case et origines imprimées sont recopiées dans `GRAND_CELLS` (`src/render/BuildingRenderer.ts`).
  `icones.py` contient aussi leurs icônes (avion, ancre, toque) et celle du barrage.

```sh
python3 tools/art/grands_projets.py src/assets/grands-projets.png
cd tools/art && python3 icones.py ../../src/assets/icones.png
```

- `monuments.py` : planche des monuments débloqués par les paliers de la ville (hôtel de ville 3 × 3, fontaine 2 × 2,
  cathédrale 4 × 4, opéra 3 × 3, arche 2 × 2, tour panoramique 2 × 2). Les cases et origines imprimées sont recopiées
  dans `LANDMARK_CELLS` (`src/render/BuildingRenderer.ts`). Icônes journal, conseiller, coupe et mairie dans `icones.py`.

```sh
python3 tools/art/monuments.py src/assets/monuments.png
```
