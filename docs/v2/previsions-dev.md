# Tableaux Bus Tracker en développement

La compilation ordinaire exclut le raccordement WebSocket. En développement, la lecture est désactivée par défaut. Deux réglages Vite sont requis pour une session de test autorisée. `VITE_BT_DEV_BOARDS` indique le jour à Paris au format AAAA-MM-JJ. `VITE_BT_BOARD_BUDGET_MS` indique la durée maximale admise depuis la publication du tableau. Aucune valeur de production n'est établie. Les [conditions d'accès](bus-tracker-production.md) restent applicables.

Seuls deux périmètres ont une correspondance explicite dans les archives GTFS du 12 décembre 2026.

| Réseau | Ligne locale / BT | Quai BT | Sens GTFS | Terminus GTFS |
|---|---|---|---|---|
| TBM | 59 / 42 | TBM:StopPoint:4585 · Stade Chaban Delmas | 0 | 7337 |
| T2C | A / 23931 | T2C:StopPoint:UCACA · UCA - Campus Centre | 0 | PAGAA |

La sélection doit correspondre au réseau, à la révision, à la station et au sens du quai. Les destinations sont les libellés exacts des variantes aboutissant au terminus retenu. Les autres parcours, dont Lyon T1, restent fermés. Une évolution de catalogue impose une nouvelle qualification.

Le client ouvre directement le WebSocket de Bus Tracker et envoie la souscription publique `watch-stop` pour ce quai. Chaque tableau remplace le précédent. Sa citation conserve l'heure absolue, la destination et l'heure du tableau. Elle expire indépendamment du GTFS, sans badge de suivi ni marqueur. Les alertes non résolues, trames partielles, incohérences ou pertes de connexion retirent la citation. Le client suspend les nouvelles tentatives après un échec de connexion dans la page. Aucun relais ni changement d'origine.

## Rejeu Chromium isolé

Dans un premier terminal, lancer le serveur local de recette. Les valeurs suivantes concernent uniquement les captures figées du 11 décembre.

```sh
VITE_BT_DEV_BOARDS=2026-12-11 VITE_BT_BOARD_BUDGET_MS=60000 npm run dev -- --host 127.0.0.1 --port 5183 --strictPort
```

Dans un deuxième terminal, exécuter les contrôles ciblés.

```sh
node --test tests/v2/{audit-boards,audit-socket,dev-citation,audit-catalogs}.test.mjs
python3 tests/v2/dev-board-browser.py
```

Playwright intercepte le WebSocket avant la navigation et rejoue les événements capturés sur une horloge contrôlée. Le test vérifie la souscription, les deux présentations, le retrait à la coupure ou à expiration et le maintien du théorique. Il accepte également en argument un fichier JSON contenant un événement TBM brut pour ce quai avec le jour de test correspondant.

## Connexion directe en développement

Avec les deux réglages actifs, lancer `npm run dev` sans surcharge et ouvrir `http://localhost:3000`. Cette origine figure dans la [liste publique](https://github.com/kevinbioj/bus-tracker-2/blob/main/apps/server/src/server.ts#L27-L33) contrôlée [avant la négociation WebSocket](https://github.com/kevinbioj/bus-tracker-2/blob/main/apps/server/src/controllers/realtime.ts#L724-L730). Cette compatibilité technique ne vaut pas autorisation de production.

Le 12 décembre 2026, dans le même Chromium, le site officiel et cette origine ont obtenu HTTP 101, contre HTTP 403 pour le client sur `http://127.0.0.1:5183`. Après le message initial `{"type":"hello","version":1}`, le tableau de 21 h 50 a permis d’afficher à Stade Chaban Delmas une prévision à 21 h 56 vers HAILLAN-ROSTAND, distincte du départ théorique de 21 h 54.
