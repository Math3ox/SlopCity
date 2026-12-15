# SlopCity

Jeu de gestion de ville en vue isométrique, pensé pour tourner sur une petite machine (Intel HD Graphics 520 minimum).

## Lancer le jeu

Il faut [Node.js](https://nodejs.org) 22 ou plus récent.

```bash
npm install
npm run dev
```

Puis ouvrir l'adresse affichée (par défaut http://localhost:5173).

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
