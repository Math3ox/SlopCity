# Scripts graphiques

Les sprites sont dessinés pixel par pixel à leur taille finale (1 m = 3,5 px, case de 16 m = 112 px),
sans filtre ni lissage, par un petit rastériseur isométrique maison.

- `isopix.py` : moteur de dessin (murs, toits, pentes, cylindres, contour sombre).
- `quartier.py` : palette et bâtiments de la scène de référence du style.
- `batiments.py` : génère la planche des bâtiments des zones, style français (9 colonnes R/C/I × niveaux 1-3,
  6 variantes chacune : pavillons, longères, haussmanniens, HLM, boulangeries, cafés, halles, usines à sheds…).
  Indépendant de `quartier.py`. `ONLY=R1` ne régénère qu'une colonne pour itérer vite.
- `apercu_quartier.py` : pose la planche dans un petit quartier à routes (planche de test).

```sh
pip install numpy pillow
python3 tools/art/batiments.py src/assets/batiments.png
python3 tools/art/apercu_quartier.py src/assets/batiments.png /tmp/apercu.png 2
```

- `services.py` : génère la planche des services publics (4 bâtiments × 4 combinaisons de modules).

```sh
python3 tools/art/services.py src/assets/services.png
```
