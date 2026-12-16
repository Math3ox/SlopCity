# Scripts graphiques

Les sprites sont dessinés pixel par pixel à leur taille finale (1 m = 3,5 px, case de 16 m = 112 px),
sans filtre ni lissage, par un petit rastériseur isométrique maison.

- `isopix.py` : moteur de dessin (murs, toits, pentes, cylindres, contour sombre).
- `quartier.py` : palette et bâtiments de la scène de référence du style.
- `batiments.py` : génère la planche des bâtiments des zones.

```sh
pip install numpy pillow
python3 tools/art/batiments.py src/assets/batiments.png
```

- `services.py` : génère la planche des services publics (4 bâtiments × 4 combinaisons de modules).

```sh
python3 tools/art/services.py src/assets/services.png
```

- `vie.py` : planche « vie de la ville » (décharge × modules, square, jardin à la française, pétanque,
  ruines, flammes, sacs-poubelle). `icones_vie.py` : icônes correspondantes, dans une planche à part.

```sh
python3 tools/art/vie.py src/assets/vie.png
cd tools/art && python3 icones_vie.py ../../src/assets/icones-vie.png
```
