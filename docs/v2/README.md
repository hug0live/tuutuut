# Recette v2

La [mise en œuvre du moteur](implementation.md) décrit le code livré et ses limites. Le [rapport après refonte](resultats-moteur.md) complète le bilan historique. Le protocole et les constats ci-dessous décrivent la référence TDD avant refonte.

- [Spécification historique R1 à R17](specification.md) et [dictionnaire des 54 champs et 36 compléments](dictionnaire.md).
- [Matrice des 120 scénarios](../../tests/v2/matrice.json) et [provenance des fixtures](../../tests/v2/fixtures/README.md).
- [Résultats détaillés par identifiant](resultats.md) et [conditions de mise en production Bus Tracker](bus-tracker-production.md).

Le document de qualification est conservé dans son état du 11 décembre 2026. La matrice reprend la feuille Recette du classeur Qualification-tuutuut-v2, y compris son statut initial. Les résultats d’exécution sont publiés à part. Q01 à Q24 reprennent les 24 anomalies de l’audit. B01 à B40 ajoutent les contrôles de qualification. Une réussite ne couvre que les observations testées.

## Lancer hors ligne

Depuis la racine du dépôt, disposer au préalable des dépendances du verrou npm, de Python avec Playwright et de Chromium. Versions vérifiées sous Linux avec Node 24.22.3, Python 3.12, Playwright 1.62.0 et Chromium 156.0.8078.79. La variable CHROMIUM permet de choisir un exécutable local. Aucune installation ni capture n’est lancée par les tests. Deux serveurs éphémères sur 127.0.0.1 sont nécessaires pour Chromium.

```sh
npm test
node tests/v2/run.mjs
node tests/v2/run.mjs Q07.1 Q10.1 Q11.2 B15
node tests/v2/run.mjs --json > /tmp/tuutuut-v2.json
node tests/v2/run.mjs --markdown > /tmp/tuutuut-v2.md
```

La commande npm historique reste indépendante. Le lanceur v2 renvoie **1 dès qu’un scénario échoue ou attend une interface**. Aucun échec attendu n’est inversé. Une erreur de montage, une entrée absente, une empreinte incorrecte ou une précondition brisée interrompt le rapport. La sortie JSON inclut tous les écarts et les variantes. Si un identifiant Chromium est demandé, la campagne navigateur est mutualisée et le rapport est filtré. Les micro-GTFS sont préparés en répertoire temporaire.

## Niveaux et isolation

| Niveau | Exécution |
|---|---|
| Unitaire | Fonctions réelles de projection, direction, fraîcheur, choix de variante, occurrence, recouvrement et conversion des horaires. Les exports privés nécessaires sont ajoutés en mémoire par esbuild, déjà fourni avec Vite |
| Intégration | Fournisseur Bus Tracker et adaptateur réels, nouvelle VM par expérience, horloge contrôlée, fetch local, réponses différées, profils TCL 91, T2C 101 et TBM 4. Le générateur GTFS est copié à l’identique dans un dossier temporaire pour empêcher toute écriture dans src |
| Chromium | Deux builds Vite temporaires avec React de production puis de développement sous StrictMode. Horloge Playwright en pause, délais réseau virtuels, barrières MessageChannel, stockage vierge par cas, second onglet pour Q03.1. Aucun relais Vite actif. Q24.2 emploie le véritable service worker local, un redémarrage de page hors ligne et Cache Storage |
| Contrat | Séquences reproductibles pour les capacités absentes, avec événement, résultat exigé et vérifications intermédiaires. Le contrôle de sensibilité des oracles injecte une sortie sans champs et exige que chaque comparaison la rejette. Ce contrôle du banc ne compte jamais comme une réussite du moteur |

## Lire les preuves

Les fichiers de [tests/v2](../../tests/v2/) contiennent les identifiants littéraux. Le lanceur vérifie la couverture de la matrice, les doublons, les empreintes et le nombre de contrôles. Un cas peut comporter une sonde du moteur et un contrat plus complet. Une seule violation observable suffit à le classer en échec. Sans violation détectée, un contrat non branché garde le statut FUTUR. Par exemple, B14 rejette bien la fiche ancienne dans les deux sens, mais la lecture de recordedAt dans le détail reste à démontrer.

- **observations.mjs** exerce les caches, les 24 permutations de références TBM, les mutations d’identité et les deux ordres de sens sur les neuf lots. Les tests de normalisation inspectent les candidats avant publication. Q10.1 exige séparément zéro point et zéro passage réel sur ces listes seules.
- **catalogues.mjs** et **gtfs.py** vérifient les trois instantanés livrés, les services J−1 et J−2, les changements d’heure dans trois fuseaux clients, les droits et les fréquences. Les petits jeux reprennent les clés du format actuel. Une donnée absente ne doit jamais provoquer une qualification implicite.
- **probes.mjs** adapte uniquement les entrées que le moteur peut recevoir. Les champs supplémentaires ignorés, les résultats publics et les historiques sont observés. Q03.2 demande A, B, A et libère les réponses dans les six ordres. Quand A est mutualisée avec le premier appel, la troisième réponse indépendante ne peut pas exister. Q20 observe le catalogue encore servi après bascule simulée. La validation transactionnelle complète reste un contrat.
- **browser.py**, **browser-init.js** et **launch.py** examinent le DOM, les deux formats de carte et l’arbre accessible. Les assertions portant sur les badges DOM incluent les copies bureau et mobile. Quatre badges ne représentent donc pas quatre passages. B39 transpose une position calculée dans l’entrée actuelle. La composition complète des quatre provenances attend le pilote.
- **contracts.mjs** et **bus-tracker.mjs** isolent la qualification commerciale, l’incertitude, les abonnements, la chronologie, les détails et les tableaux. Les captures fixent les préconditions, notamment le changement de ligne 20556, l’échange de courses, les dates répétées, le saut de 9392, les effectifs par quai et les 25 secondes d’écart sur 9446.

## Brancher le moteur futur

Définir TUUTUUT_V2_DRIVER avec le chemin d’un module ESM local de test exportant `open(profil)`. L’instance retournée fournit `step(événement)` et éventuellement `close()`. Les deux appels peuvent être asynchrones. Chaque séquence commence sur une instance neuve. Le pilote traduit les événements vers les interfaces de la refonte puis retourne l’état observé après stabilisation. Les résultats attendus ne lui sont jamais transmis. Les champs demandés sont comparés exactement, y compris l’ordre des tableaux, les valeurs nulles et les zéros.

Le profil synthétique de R14 contient le témoin positif C0, la forme orientée S0, la cible P à 900 m et une prévision à +90 s. Les coordonnées x et y sont en mètres, les délais et instants numériques du pilote en millisecondes. Les dates textuelles conservent leur zone et leur précision. Les événements publish appliquent leurs modifications au témoin. Les événements de capture remplacent les données du témoin sans importer ses garanties. Les entrées historiques ne sont jamais certifiées implicitement. Les champs points, forecasts et scheduled sont des effectifs distincts. Les tableaux visible, directions et historyGenerations décrivent les identités ou générations réellement présentes.

Avant toute exécution avec pilote, le témoin doit produire exactement un point en sens 0, une prévision et aucun doublon sur chacun des trois profils. La branche de compatibilité reste contrôlée en parallèle. Si la refonte remplace une API actuelle, adapter ses sondes au nouveau point d’observation en conservant les oracles. Aucun simulateur de décision métier n’est livré.

## Bilan de référence

Révision applicative `3e6005126b59d014f8542df6b054e08a630e4907`. Les sept tests historiques réussissent. La campagne v2 comporte 729 comparaisons contre le moteur actuel, dont 495 écarts. Plusieurs variantes peuvent démontrer la même anomalie. Ces écarts ne représentent donc pas 495 défauts indépendants.

| Exécution principale | Scénarios | Réussis | Échecs | À valider |
|---|---:|---:|---:|---:|
| Unitaire | 9 | 0 | 9 | 0 |
| Intégration | 63 | 4 | 58 | 1 |
| Chromium | 21 | 1 | 20 | 0 |
| Contrat seul | 27 | 0 | 0 | 27 |
| **Total** | **120** | **5** | **87** | **28** |

**Réussites observées.** Q01.3 n’appelle pas les positions sans sélection. Q06.1 ne relie pas T1 hors catalogue. Q08.6 ne crée pas de points à partir des seuls compteurs. Q14.3 rejette les coordonnées invalides testées. Q24.1 distingue l’indisponibilité 404 ou HTML du JSON exploitable sur les routes simulées. Ce dernier contrôle ne qualifie aucun hébergement de production.

**Échecs attendus avant refonte.** Le premier lot restauré reste sans publication à 100 ms sur les deux builds (Q01.1). Une réponse de génération 1 peut alimenter la troisième demande (Q03.2). La résolution TBM dépend de l’ordre des lignes (Q07.1). L’adaptateur émet six passages dits réels pour Floirac 5217 (Q13.1). Une extrapolation locale de 109 s sur 9377 reçoit une étiquette réelle (Q18.1). Les erreurs HTTP et le retour d’arrière-plan laissent des sorties résiduelles (Q16 et Q17). Le préfixe personnalisé du relais permet une restitution hors ligne de cinq fiches (Q24.2). Le normaliseur accepte les coordonnées calculées de 51532 quand elles sont présentées dans le format de la liste (B16).

**Ce qui reste ouvert.** Les 27 scénarios sans entrée applicative et le contrôle partiel B14 attendent principalement les détails, les tableaux, les abonnements et la traçabilité des preuves temporelles. Au total, 59 scénarios disposent aussi d’un contrat de refonte, y compris 31 qui échouent déjà sur une sonde actuelle. Les 269 séquences de ces contrats contiennent 1 052 comparaisons à exécuter sur le pilote futur. Elles sont exclues des 729 comparaisons applicatives.

**Limites du rejeu.** Les scénarios génériques du pilote utilisent les trois profils. Les parcours UI utilisent surtout les favoris T2C et TBM effectivement capturés. Lyon T1 ne dispose pas d’un favori exploitable dans l’application actuelle. Le test du générateur TCL vérifie ce blocage séparément. La permission de publication, les motifs par ID, les bornes certifiées, les engagements de l’opérateur et la restitution complète sur chaque réseau restent à vérifier avant toute activation. Le mode accessible inspecte le DOM et l’arbre Chromium sans lecteur d’écran physique.
