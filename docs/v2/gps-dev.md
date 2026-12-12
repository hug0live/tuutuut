# Positions déclarées · Bordeaux A

Le serveur de développement active le pilote par défaut sur `http://localhost:3000`. La configuration ne dépend ni de la date ni des options des prévisions. Pour désactiver le GPS localement, utiliser `VITE_BT_DEV_GPS=false npm run dev`. Le build Vercel active également le pilote Bordeaux A via le relais HTTP existant `/api/bus-tracker`. Les autres builds, dont GitHub Pages sans ce relais, restent désactivés par défaut. Les contrôles R5 et l’arrêt en cas de refus HTTP sont inchangés. Le WebSocket reste limité aux origines acceptées en développement. Les droits de réutilisation ne sont pas établis par cette activation ; les [conditions d’accès](bus-tracker-production.md) restent applicables.

```sh
npm run dev
```

Le pilote lit directement le réseau 4, les véhicules en ligne de la ligne 42 et les détails de course BT, avec au plus deux lectures de détail simultanées par sélection. Il suspend la session en cas de refus ou de limitation. L’historique de validation est propre à l’abonnement et au catalogue.

La liaison concerne uniquement la ligne GTFS 59 et les courses `t_` de la [révision TBM du 12 décembre](gtfs-20261212.md), sous Licence Ouverte 1.0. Pour régénérer les données statiques, utiliser `python3 scripts/build_dev_gps.py 83024.20261212.062029.313411.zip`. Toute nouvelle archive nécessite une requalification. À minuit à Paris, les preuves expirent et le moteur doit qualifier de nouvelles observations. L’activation permanente ne prolonge pas les services du catalogue.

Le préfixe de course BT, le tracé et le sens sont propres à ce réseau. Le pilote recoupe l’identifiant avec la course GTFS active, la forme, la destination, les appels restants dans l’ordre, leurs distances et horaires prévus et les droits au quai. Il limite le dessin au tronçon commun en amont du quai choisi. Un véhicule hors de ce tronçon peut donc être absent même avec un GPS récent.

Les paramètres géométriques de recette sont empiriques. Le point doit être à 15 m maximum du tracé. Les projections possibles doivent tenir dans un intervalle de 30 m. Cette marge exclut les extrémités de segment incertaines et réduit la distance restante pour le contrôle de franchissement. Le plafond de 25 m/s (90 km/h) sert à rejeter les sauts et à anticiper le retrait pour un tramway potentiellement rapide. Il ne sert jamais à déplacer le marqueur. Ces paramètres ne constituent aucune garantie métrologique de BT.

## Vérification ciblée

```sh
node --test tests/v2/{declared-gps,audit-vehicles}.test.mjs
GPS_ONLY=1 python3 -B tests/v2/launch.py
# Avec le serveur de développement ci-dessus
python3 -B tests/v2/dev-gps-browser.py
```

Le test `GPS_ONLY` vérifie notamment en environnement isolé deux véhicules distincts sur Bordeaux A au démarrage, sur mobile et ordinateur, puis leur retrait indépendant. Le rejeu Chromium intercepte les lectures BT et utilise deux détails capturés sur la course vers La Gardette, avec horloge contrôlée. La fiche de la liste sert uniquement à contrôler l’identité et l’affectation. Seuls les détails apportent la position datée. Le contrôle direct vers Le Haillan a affiché le véhicule 9409 après les points de 22 h 07 min 18 s et 22 h 07 min 38 s, heure de Paris.
