# Résultats de la recette v2

120 scénarios · 5 réussis · 87 en échec · 28 à valider sur la future architecture

Moteur de référence `3e6005126b59d014f8542df6b054e08a630e4907`. Voir le [protocole](README.md) et les [oracles complets](../../tests/v2/matrice.json). La colonne « Port » indique la capacité sans pilote et le nombre de contrôles qui en dépendent, même si une sonde actuelle démontre déjà une violation. Le nombre de contrôles exclut les vérifications de fixtures. Seul le premier écart est reproduit ici. Le format JSON en donne la liste exhaustive.

| ID | Niveau | État | Écarts / contrôles | Port | Observation |
|---|---|---|---:|---|---|
| Q01.1 | Chromium | ÉCHEC | 6 / 8 | — | production publication à 100 ms → false (attendu true) |
| Q01.2 | Chromium | ÉCHEC | 1 / 3 | — | nouveau sens immédiatement en charge → false (attendu true) |
| Q01.3 | Chromium | OK | 0 / 4 | — | Conforme sur le périmètre exécuté |
| Q02.1 | Chromium | ÉCHEC | 2 / 2 | — | focus → [["51532","47449","52705","47447","51558"],4] (attendu [[],0]) |
| Q02.2 | Unitaire | ÉCHEC | 1 / 1 | — | quai R → ["P","Q"] (attendu "undefined") |
| Q03.1 | Chromium | ÉCHEC | 2 / 5 | — | favoris Bordeaux → 1 (attendu 0) |
| Q03.2 | Intégration | ÉCHEC | 54 / 54 | générations et cache (216) | tcl 1,2,3 réponse courante → ["1"] (attendu ["3"]) |
| Q04.1 | Chromium | ÉCHEC | 1 / 1 | — | confirmation désactivée → false (attendu true) |
| Q04.2 | Chromium | ÉCHEC | 4 / 5 | — | denied démarrage → 0 (attendu 1) |
| Q05.1 | Chromium | ÉCHEC | 2 / 3 | — | X à 100 ms → false (attendu true) |
| Q05.2 | Chromium | ÉCHEC | 1 / 4 | — | annulation immédiate → false (attendu true) |
| Q05.3 | Chromium | ÉCHEC | 3 / 3 | — | à 8 s → [0,false] (attendu [0,true]) |
| Q06.1 | Intégration | OK | 0 / 3 | — | Conforme sur le périmètre exécuté |
| Q06.2 | Intégration | ÉCHEC | 1 / 2 | — | T1 sélectionnable → [] (attendu ["T1"]) |
| Q07.1 | Intégration | ÉCHEC | 24 / 48 | — | 43,44,696,678 route 460 → "lines/43/online-vehicles" (attendu "lines/696/online-vehicles") |
| Q07.2 | Intégration | ÉCHEC | 15 / 18 | — | tcl sans référence → ["lines/38666/online-vehicles"] (attendu []) |
| Q07.3 | Intégration | ÉCHEC | 3 / 9 | — | tcl collision → ["lines/38666/online-vehicles"] (attendu []) |
| Q08.1 | Intégration | ÉCHEC | 21 / 21 | — | tcl networkId → ["1","2"] (attendu ["2"]) |
| Q08.2 | Intégration | ÉCHEC | 12 / 18 | — | tcl number 0 → ["0"] (attendu []) |
| Q08.3 | Intégration | ÉCHEC | 12 / 12 | — | tcl 100 inversé=true → ["1","1"] (attendu ["1"]) |
| Q08.4 | Intégration | ÉCHEC | 6 / 6 | — | tcl conflit → ["1","2"] (attendu []) |
| Q08.5 | Intégration | ÉCHEC | 3 / 6 | — | tcl opérateur 999999 → ["1"] (attendu []) |
| Q08.6 | Intégration | OK | 0 / 1 | — | Conforme sur le périmètre exécuté |
| Q09.1 | Intégration | ÉCHEC | 3 / 6 | — | tcl nouvelle résolution → [true,0] (attendu [false,1]) |
| Q09.2 | Intégration | ÉCHEC | 3 / 3 | — | requêtes indépendantes → 1 (attendu 2) |
| Q09.3 | Intégration | ÉCHEC | 6 / 18 | — | tcl archive reprise → "undefined" (attendu 1) |
| Q10.1 | Intégration | ÉCHEC | 48 / 72 | — | t2c lot 0 ordre 0,1 sens 0 → ["51558","47449","51532","52705","47447"] (attendu []) |
| Q10.2 | Intégration | ÉCHEC | 12 / 24 | hypothèses de sens (30) | tcl géométrie seule 1 100 → ["1"] (attendu []) |
| Q10.3 | Intégration | ÉCHEC | 6 / 12 | affectation commerciale (12) | tcl 1,0 sens 1 → ["1"] (attendu []) |
| Q10.4 | Intégration | ÉCHEC | 3 / 6 | conflit de sens (9) | tcl conflit 1 → [["1"],0] (attendu [[],0]) |
| Q11.1 | Intégration | ÉCHEC | 3 / 3 | — | lot 0 → true (attendu false) |
| Q11.2 | Unitaire | ÉCHEC | 3 / 5 | âge certifié (15) | âge -1 → true (attendu false) |
| Q11.3 | Intégration | ÉCHEC | 9 / 15 | — | tcl 2026-12-11T21:56:35.000 → ["1"] (attendu []) |
| Q11.4 | Unitaire | ÉCHEC | 1 / 2 | incertitude temporelle (6) | erreur 1000 → true (attendu false) |
| Q11.5 | Intégration | ÉCHEC | 3 / 6 | borne de bout en bout (12) | tcl copie à 40000 → ["1"] (attendu []) |
| Q11.6 | Intégration | ÉCHEC | 6 / 6 | fenêtres de mesure (36) | tcl fenêtres 1 → "forward" (attendu "unknown") |
| Q12.1 | Unitaire | ÉCHEC | 4 / 6 | — | 100,102,99 / 102 → ["unknown","STOPPED"] (attendu ["unknown","UNKNOWN"]) |
| Q12.2 | Intégration | ÉCHEC | 6 / 18 | — | tcl 100 puis 200 → ["1"] (attendu []) |
| Q12.3 | Intégration | ÉCHEC | 12 / 12 | — | tcl markerId → [] (attendu ["UNKNOWN"]) |
| Q12.4 | Intégration | ÉCHEC | 6 / 12 | — | tcl 3 sens 1 → ["1"] (attendu []) |
| Q13.1 | Intégration | ÉCHEC | 1 / 1 | — | Floirac 5217 → ["11078","11217","9432","9370","64686","9768"] (attendu []) |
| Q13.2 | Intégration | ÉCHEC | 12 / 12 | branches (18) | tcl Y, x=100 → [["1"],1] (attendu [[],0]) |
| Q13.3 | Intégration | ÉCHEC | 9 / 9 | desserte commerciale (18) | tcl terminus → ["1"] (attendu []) |
| Q13.4 | Intégration | ÉCHEC | 6 / 6 | preuve de course (12) | tcl sans preuve, décalage 0 → ["1"] (attendu []) |
| Q13.5 | Intégration | ÉCHEC | 3 / 3 | franchissement possible (6) | tcl 200 m, 10 s à 20 m/s → ["1"] (attendu []) |
| Q14.1 | Unitaire | ÉCHEC | 2 / 2 | formes concurrentes (18) | voies 0,12 → "0" (attendu "undefined") |
| Q14.2 | Unitaire | ÉCHEC | 1 / 2 | corridor (12) | 11 m → true (attendu false) |
| Q14.3 | Intégration | OK | 0 / 7 | — | Conforme sur le périmètre exécuté |
| Q14.4 | Intégration | ÉCHEC | 6 / 9 | continuité GPS (15) | tcl saut 500 m → ["1"] (attendu []) |
| Q15.1 | Intégration | ÉCHEC | 1 / 1 | — | sites → [["1778","7245"]] (attendu [["1778"],["7245"]]) |
| Q15.2 | Unitaire | ÉCHEC | 2 / 2 | — | occurrence 2 → 1 (attendu 8) |
| Q15.3 | Intégration | ÉCHEC | 2 / 3 | — | stop-group:parc → ["2026-12-11T21:13:20.000Z","2026-12-11T21:13:50.000Z"] (attendu ["2026-12-11T21:13:20.000Z"]) |
| Q16.1 | Chromium | ÉCHEC | 8 / 14 | — | 503 retrait → [5,4] (attendu [0,0]) |
| Q16.2 | Chromium | ÉCHEC | 1 / 2 | — | aucun Y sous la date de X → true (attendu false) |
| Q16.3 | Intégration | ÉCHEC | 3 / 6 | — | tcl retour → [] (attendu ["UNKNOWN"]) |
| Q17.1 | Chromium | ÉCHEC | 2 / 2 | — | +12 s → [5,4] (attendu [0,0]) |
| Q17.2 | Chromium | ÉCHEC | 1 / 1 | — | première image → [5,4] (attendu [0,0]) |
| Q17.3 | Chromium | ÉCHEC | 2 / 2 | — | horloge -30000 → [5,4] (attendu [0,0]) |
| Q18.1 | Chromium | ÉCHEC | 3 / 3 | — | tbm 390 extrapolation → [4,false] (attendu [0,false]) |
| Q18.2 | Chromium | ÉCHEC | 4 / 4 | — | 390 théorique → [true,true] (attendu [true,false]) |
| Q18.3 | Intégration | ÉCHEC | 3 / 3 | prévision indépendante (18) | tcl provenance locale → ["REALTIME"] (attendu []) |
| Q19.1 | Unitaire | ÉCHEC | 2 / 6 | — | écart 89 → 1 (attendu 2) |
| Q19.2 | Intégration | ÉCHEC | 1 / 1 | — | deux dessertes valides → ["L0","L1"] (attendu ["L15","L16"]) |
| Q19.3 | Intégration | ÉCHEC | 3 / 4 | — | GTFS / 0 → [["THEORETICAL","A:39:80000","SCHEDULED"]] (attendu [["THEORETICAL",null,"SCHEDULED"]]) |
| Q20.1 | Intégration | ÉCHEC | 3 / 3 | — | tcl → "undefined" (attendu "EXPIRED") |
| Q20.2 | Intégration | ÉCHEC | 1 / 4 | activation datée (15) | bascule → [] (attendu ["2027-01-01T09:00:00.000Z"]) |
| Q20.3 | Intégration | ÉCHEC | 4 / 4 | validation de catalogue (24) | checksum → false (attendu true) |
| Q20.4 | Intégration | ÉCHEC | 4 / 4 | révision atomique (30) | r tardive=false → [] (attendu ["Nouveau"]) |
| Q20.5 | Intégration | ÉCHEC | 2 / 2 | — | complet=true → "undefined" (attendu "NO_DEPARTURES") |
| Q21.1 | Intégration | ÉCHEC | 3 / 3 | — | UTC → "2026-05-04T22:27:00.000Z" (attendu "2026-05-04T22:30:00.000Z") |
| Q21.2 | Unitaire | ÉCHEC | 4 / 6 | — | UTC 2026-03-29 → "2026-03-29T03:30:00.000Z" (attendu "2026-03-29T01:30:00.000Z") |
| Q21.3 | Intégration | ÉCHEC | 3 / 3 | — | UTC → [] (attendu ["2026-05-05T23:00:00.000Z"]) |
| Q22.1 | Intégration | ÉCHEC | 2 / 8 | — | t2c ajout → "calendar.txt requis" (attendu "import accepté") |
| Q22.2 | Intégration | ÉCHEC | 4 / 6 | — | t2c arrivals → ["2026-12-10T07:06:00.000Z"] (attendu ["2026-12-10T07:04:00.000Z","2026-12-10T07:05:00.000Z"]) |
| Q22.3 | Intégration | ÉCHEC | 4 / 6 | — | t2c O → ["2026-12-10T07:00:00.000Z"] (attendu []) |
| Q23.1 | Chromium | ÉCHEC | 6 / 6 | — | 390 aucun décalage longitudinal → 5 (attendu 1) |
| Q23.2 | Chromium | ÉCHEC | 12 / 12 | — | t2c 390 bus → true (attendu false) |
| Q24.1 | Intégration | OK | 0 / 18 | — | Conforme sur le périmètre exécuté |
| Q24.2 | Chromium | ÉCHEC | 2 / 4 | — | /bt/lines/23931/online-vehicles hors ligne → 5 (attendu 0) |
| Q24.3 | Intégration | ÉCHEC | 6 / 9 | — | tcl trace → false (attendu true) |
| B01 | Contrat | FUTUR | 0 / 0 | détail de suivi (4) | Interface requise pour détail de suivi |
| B02 | Contrat | FUTUR | 0 / 0 | détail de suivi (4) | Interface requise pour détail de suivi |
| B03 | Intégration | ÉCHEC | 2 / 2 | détail de suivi (2) | T2C-0-51532 liste seule 0 → ["51532"] (attendu []) |
| B04 | Intégration | ÉCHEC | 9 / 9 | détail de suivi (18) | tcl undefined → ["1"] (attendu []) |
| B05 | Contrat | FUTUR | 0 / 0 | détail de suivi (2) | Interface requise pour détail de suivi |
| B06 | Intégration | ÉCHEC | 1 / 1 | épisode de course (5) | T1 après changement de ligne → ["20556"] (attendu []) |
| B07 | Contrat | FUTUR | 0 / 0 | épisode de course (2) | Interface requise pour épisode de course |
| B08 | Contrat | FUTUR | 0 / 0 | épisode de course (9) | Interface requise pour épisode de course |
| B09 | Contrat | FUTUR | 0 / 0 | épisode de course (12) | Interface requise pour épisode de course |
| B10 | Contrat | FUTUR | 0 / 0 | temps de mesure (15) | Interface requise pour temps de mesure |
| B11 | Intégration | ÉCHEC | 2 / 2 | temps de mesure (2) | T2C-0-51558 liste seule 0 → ["51558"] (attendu []) |
| B12 | Intégration | ÉCHEC | 3 / 3 | temps de mesure (6) | tcl dernier contact seul → ["1"] (attendu []) |
| B13 | Contrat | FUTUR | 0 / 0 | temps de mesure (18) | Interface requise pour temps de mesure |
| B14 | Intégration | FUTUR | 0 / 2 | temps de mesure (3) | Interface requise pour temps de mesure |
| B15 | Intégration | ÉCHEC | 1 / 1 | tracé orienté (3) | 9392 saut 25 s → ["9392"] (attendu []) |
| B16 | Intégration | ÉCHEC | 5 / 5 | tracé orienté (15) | 2026-12-11T21:35:30.634552002Z COMPUTED → ["51532"] (attendu []) |
| B17 | Intégration | ÉCHEC | 6 / 6 | tracé orienté (12) | tcl corde null → ["1"] (attendu []) |
| B18 | Intégration | ÉCHEC | 9 / 9 | tracé orienté (18) | tcl cap null → ["0"] (attendu []) |
| B19 | Contrat | FUTUR | 0 / 0 | tracé orienté (4) | Interface requise pour tracé orienté |
| B20 | Contrat | FUTUR | 0 / 0 | occurrence et droits (9) | Interface requise pour occurrence et droits |
| B21 | Contrat | FUTUR | 0 / 0 | occurrence et droits (3) | Interface requise pour occurrence et droits |
| B22 | Contrat | FUTUR | 0 / 0 | occurrence et droits (12) | Interface requise pour occurrence et droits |
| B23 | Contrat | FUTUR | 0 / 0 | occurrence et droits (18) | Interface requise pour occurrence et droits |
| B24 | Contrat | FUTUR | 0 / 0 | occurrence et droits (6) | Interface requise pour occurrence et droits |
| B25 | Intégration | ÉCHEC | 1 / 1 | occurrence et droits (2) | quais bus groupés avec MACUA → true (attendu false) |
| B26 | Contrat | FUTUR | 0 / 0 | tableau de quai (5) | Interface requise pour tableau de quai |
| B27 | Contrat | FUTUR | 0 / 0 | tableau de quai (5) | Interface requise pour tableau de quai |
| B28 | Contrat | FUTUR | 0 / 0 | tableau de quai (5) | Interface requise pour tableau de quai |
| B29 | Contrat | FUTUR | 0 / 0 | tableau de quai (9) | Interface requise pour tableau de quai |
| B30 | Contrat | FUTUR | 0 / 0 | tableau de quai (3) | Interface requise pour tableau de quai |
| B31 | Contrat | FUTUR | 0 / 0 | occurrence et droits (2) | Interface requise pour occurrence et droits |
| B32 | Contrat | FUTUR | 0 / 0 | tableau de quai (4) | Interface requise pour tableau de quai |
| B33 | Contrat | FUTUR | 0 / 0 | tableau de quai (3) | Interface requise pour tableau de quai |
| B34 | Contrat | FUTUR | 0 / 0 | abonnement WS (24) | Interface requise pour abonnement WS |
| B35 | Contrat | FUTUR | 0 / 0 | abonnement WS (18) | Interface requise pour abonnement WS |
| B36 | Contrat | FUTUR | 0 / 0 | abonnement WS (9) | Interface requise pour abonnement WS |
| B37 | Contrat | FUTUR | 0 / 0 | abonnement WS (18) | Interface requise pour abonnement WS |
| B38 | Contrat | FUTUR | 0 / 0 | abonnement WS (5) | Interface requise pour abonnement WS |
| B39 | Chromium | ÉCHEC | 4 / 4 | rendu multicanal (36) | 390 point calculé → [["51532"],2] (attendu [[],0]) |
| B40 | Intégration | ÉCHEC | 6 / 18 | autorisation des flux (180) | 401 blocage true → ["catalog","networks/101?withDetails=true","networks/101?withDetails=true"] (attendu ["catalog","networks/101?withDetails=true"]) |
