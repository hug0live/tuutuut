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

Le 12 décembre, Chromium a reçu sur la carte officielle le tableau de 21 h 31 annonçant 21 h 37 vers HAILLAN-ROSTAND. La tentative directe depuis l'origine locale a reçu HTTP 403 pendant la négociation WebSocket. L'origine précise du refus reste inconnue. Ce tableau a été vérifié dans tuutuut par rejeu local. Le fonctionnement direct depuis l'application reste à valider avec un accès autorisé.
