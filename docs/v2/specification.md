# Tuutuut · Bus Tracker, au-delà de la liste de véhicules

**Spécification fonctionnelle v2 · 11 décembre 2026 · Qualification et recette, sans modification du dépôt**

## 1. Décision proposée

**Privilégier les prochains départs au quai.** La carte de Bus Tracker (BT) expose des prévisions associées à des arrêts, des références de course, des tracés et une distinction entre positions transmises et calculées. La liste online-vehicles étudiée en v1 ne contient pas ces preuves à elle seule. La v2 remplace la conclusion de disponibilité de la v1 et conserve ses exigences d’exactitude.

| Capacité | Résultat dans le nouvel échantillon | Décision |
|---|---|---|
| Départs ciblés | 18 lignes de tableau, dont 11 avec realtime vrai et expectedTime | Priorité au tableau BT horodaté, sous conditions de la page 5 |
| Lien vers un suivi | 5 des 11 prévisions ont tracked vrai et journeyId | Afficher éventuellement le détail, sans créer de point |
| Points candidats | 24 sur 59 détails passent le filtre exploratoire à 60 s | Mesure de potentiel, aucune autorisation d’affichage |
| Véhicules réels prouvés | 0 sur 20 identités examinées en détail | Maintenir le verrou strict |
| Horaires locaux | Calendriers échus, T1 absente | Renouveler et contrôler les catalogues statiques |

**Pourquoi zéro ?** La provenance déclarée et l’âge apparent sont accessibles. Les limites d’erreur, la nature exacte de recordedAt et les garanties de continuité d’identité restent non établies. La complétude et la validité des liaisons locales ne sont pas démontrées. Zéro est la décision des règles strictes sur ce corpus. Ce n’est ni une mesure de la fiabilité réelle de BT ni le nombre de véhicules qui circulaient.

### Portée de la mesure

Le 11 décembre de 21:34:01 à 21:40:01 UTC, soit 22:34 à 22:40 à Paris. 13 relevés par ligne, trois séries de détails, trois suivis en direct et trois quais. Les fenêtres se recouvrent sans être simultanées. Ce créneau du soir ne couvre ni les pointes ni un cycle complet de fonctionnement. Les taux décrivent les lignes ciblées uniquement.

Révision du dépôt 3e6005126b59d014f8542df6b054e08a630e4907. Le classeur contient les 80 scénarios initiaux, 40 extensions et les mesures. Le dossier de preuves fournit les réponses, captures, scripts de recalcul et limites de lecture.

---

## 2. Parcours public vérifié dans Chromium

Navigation anonyme sur [la carte](https://bus-tracker.fr/), [les données](https://bus-tracker.fr/data) et les fiches [20531](https://bus-tracker.fr/data/vehicles/20531), [51532](https://bus-tracker.fr/data/vehicles/51532), [9392](https://bus-tracker.fr/data/vehicles/9392). Clic sur « Cliquer pour voir en direct », consultation des tableaux en sélectionnant les quais sur la carte. Chromium 156, profil isolé, autorité TLS fournie par le cloud. Observation passive des trames du site. Aucun message WebSocket forgé. Aucune connexion à un compte, écriture sur le site ou tentative de forcer un accès refusé. Le contrôle automatique de session éditeur du site retourne 401 en navigation anonyme et reste hors étude.

| Ressource observée | Ce qu’elle apporte | Limite |
|---|---|---|
| Réseau avec détails, fiche de ligne, online-vehicles | IDs, références, marqueurs candidats, périodes actives | Une liste est déjà susceptible d’avoir changé au clic |
| /api/vehicles/{id} et /activities?month=… sous la fiche | Parc et périodes LINE_ACTIVITY | Pas d’historique GPS dans les chronologies vues |
| /api/vehicle-journeys/{id du marqueur} | vehicle, journeyRef, serviceDate, direction, destination, pathRef, position et calls | L’ID de consultation est réutilisable entre courses |
| /api/ws · markers | Ajouts, mises à jour et retraits de la vue, cap et type | Une pastille peut représenter une course sans véhicule |
| /api/ws · journey et journeyPaths | Détail suivi, chemin orienté avec distances, alertes | Des messages répètent la même mesure |
| /api/ws · stops et stopDepartures | Zones, quais, lignes, prévisions et heure du tableau | La vue departures ne signifie pas un sens de circulation |

**Méthode.** Les 39 instantanés de listes sont des GET HTTPS par curl, environ toutes les 30 s. Les 59 détails sont des GET via Chromium suivant la requête publique observée, avec les clés de marqueur des listes uniquement, espacés d’au moins 1,25 s. Deux lectures supplémentaires vérifient des clés de course sans numéro visibles sur la carte. Les pages, clics et trames apportent des contrôles distincts. Aucune source temps réel autre que BT.

**Historique.** Pour 9392, la première période du jour va de 05:32:53 à 22:34:44 locales sur A. Les champs startedAt et updatedAt coïncident ici avec activity.since et lastSeenAt de la fiche. Une telle plage peut recouvrir plusieurs missions. Elle ne contient pas une suite de points. Le seul historique de positions analysé a été constitué en observant le direct. Aucune conclusion sur des archives internes ou d’autres ressources non vues.

---

## 3. Sémantique du marqueur et du temps

### Certain dans les réponses et le client public

- Le module public vehicle-journey-attributes-BAcKxFzp.js classe GPS lorsque position.type vaut GPS. Sinon, il choisit la catégorie estimée si isAdded est vrai ou s’il existe un appel avec expectedTime et un statut différent de UNSCHEDULED. Dans les autres cas, il choisit la catégorie théorique. Il s’agit d’une règle de présentation observée dans cette version.
- Le texte d’aide du site décrit la position transmise comme issue d’une balise GPS **ou d’un odomètre**. La position estimée utilise horaires actualisés et tracé. La théorique utilise les horaires planifiés. Le rendu peut décaler légèrement les points COMPUTED. Ne pas mesurer un déplacement sur les pixels.
- Un marqueur T2C sans numéro de parc a donné un détail COMPUTED, aucun bloc vehicle, 33 appels planifiés sans expectedTime et un recordedAt. Un second a renvoyé 404. Un horodatage n’authentifie donc pas un véhicule.
- Le client calcule l’âge visible du détail depuis position.recordedAt. Les dates de mise à jour du détail et du point coïncident dans 58 des 59 réponses du panel. Sur 51558 elles diffèrent de 30 s environ. Les dates at des messages et du tableau datent des objets différents. Impossible de les substituer les unes aux autres.
- Les listes donnent 256 enregistrements pour 22 identités sur 39 lectures. Sur 234 paires consécutives du même véhicule, **81 changements de coordonnées à lastSeenAt constant** : 13 à Lyon, 19 à Clermont, 49 à Bordeaux. La réception ou la relecture ne rajeunit pas une mesure.

### Déductible sous réserve

Un id de marqueur stable permet de demander la mission courante. Sur les exemples suivis, direction et destination déclarées apportent une preuve bien plus précise que le nom de la ligne. Les champs journeyRef, serviceDate et pathRef permettent de tester la continuité d’un épisode. Aucun ne peut être présumé identique à une clé GTFS locale sans rapprochement validé.

### Inconnu ou impossible à garantir ici

Précision et latence maximales de la mesure, synchronisation des horloges, signification contractuelle de recordedAt par exploitant, exhaustivité des alertes, pérennité des identifiants, passage effectif et exactitude future d’une prévision. Il n’existe dans ce corpus ni vérité terrain indépendante ni engagement de disponibilité. L’accès public constaté ne constitue pas une autorisation de réutilisation industrielle. Vérifier conditions, quotas et droits avant intégration.

---

## 4. Quelle part peut-on afficher ?

### Comptage reproductible

Les trois séries totalisent 59 réponses de détail pour 20 identités distinctes. Deux des 22 identités des listes ne figurent pas dans ces séries. Chaque détail est évalué à sa propre réception. Une ligne du panel est une observation, pas un véhicule supplémentaire.

| Ligne | Détails / ID distincts | Type indiqué | Âge apparent min / médiane / max, s | <30 s | <60 s | <90 s |
|---|---|---|---|---|---|---|
| Lyon T1 | 26 / 9 | 26 GPS, dont un passé à T2 | 32,7 / 65,2 / 160,9 | 0 | 6 | 19 |
| Clermont A | 9 / 3 | 9 COMPUTED | 10,7 / 17,5 / 53,5 | 0 | 0 | 0 |
| Bordeaux A | 24 / 8 | 24 GPS | 14,2 / 43,2 / 517,2 | 6 | 18 | 23 |
| Ensemble | 59 / 20 | 50 GPS, 9 calculés | 10,7 / 48,0 / 517,2 | 6 | 24 | 42 |

**Filtre exploratoire.** Correspondance réseau, ligne et identifiants véhicule et marqueur avec une entrée online non archivée, type GPS, âge apparent non négatif sous le seuil, références de course et de tracé, jour, sens, destination et au moins un appel SCHEDULED avec expectedTime future. Le seuil varie à titre de sensibilité. Ce filtre ne vérifie pas la desserte d’un quai choisi, les droits de montée, la géométrie ou les garanties temporelles.

- À 60 s, 24/59 observations (40,7 %) et 13/20 véhicules au moins une fois (65 %). Par ville, 5/9, 0/3 et 8/8 véhicules au moins une fois. Seuls 3/20 passent aux trois relevés, tous à Bordeaux. Les relevés successifs donnent 7, 13 puis 4 candidats. Ces nombres ne sont pas un effectif simultané.
- Les mêmes règles exploratoires donnent 6/59 à 30 s et 42/59 à 90 s. Desserrer la limite maximise mécaniquement la quantité, sans prouver la qualité. Aucun de ces seuils n’est proposé comme garantie de production.
- **Règles strictes : 0/20 véhicules, 0/59 détails** pour une publication directionnelle certifiée. Les deux identités non détaillées restent non évaluées. La colonne strict du classeur matérialise la décision de politique pour ce corpus, pas le résultat d’un moteur déjà construit.

### Contre-épreuve sur trois quais

Cinq lignes suivies du premier tableau se rapprochent d’un détail du troisième relevé par marqueur et stopRef. Trois horaires coïncident, deux écarts valent −6 et +25 s. Les prises sont distantes de 18 à 43 s en valeur absolue. Quatre points GPS dépassent 60 s à la réception du détail et le cinquième est calculé. Aucun ne passe même le filtre à 60 s dans cette comparaison ciblée.

---

## 5. Départs au quai et architecture recommandée

### Bilan du premier tableau de chaque quai

| Quai et ligne sélectionnée | Départs | realtime vrai et heure prévue | Avec suivi | Horaire seul |
|---|---|---|---|---|
| TCL 32119 · Part-Dieu Auditorium T1 | 8 | 5 | 2 | 3 |
| T2C UCACA · UCA - Campus Centre A | 4 | 1 | 1 | 3 |
| TBM 4585 · Stade Chaban Delmas A | 6 | 5 | 2 | 1 |
| Total | 18 | 11 | 5 | 7 |

Données à 21:38:12 UTC pour Lyon et Bordeaux, 21:38:52 pour Clermont. Les autres lignes du même quai sont exclues. Six des onze prévisions ont tracked faux. Les 18 lignes ne représentent ni 18 véhicules ni une couverture de toute la soirée. La valeur SCHEDULED coexiste avec realtime vrai. Ne pas la lire comme « théorique » à elle seule. Sur 1 104 appels du panel, neuf comportent NO_PICKUP et cinq une heure d’arrivée distincte. Ne pas annoncer un départ comme une arrivée.

### Architecture à trois sorties indépendantes

1. **Tableau de quai en premier.** Obtenir une référence de quai exacte et validée via les zones et quais BT, en liaison avec le catalogue si disponible. Filtrer par réseau, ligne, quai, destination et contexte départ ou arrivée. Rejeter passages passés, sautés, interdits ou contradictoires. Si le contrat de diffusion le permet, afficher « Prévision Bus Tracker · tableau de 22:38 » avec l’heure absolue communiquée. Uniquement si realtime vrai, expectedTime valide et future et tableau daté. Un événement non lié à une course unique ne peut être qu’une citation du tableau, jamais un suivi de véhicule.
2. **Horaires séparés.** Un aimedTime seul est une heure planifiée communiquée par BT. Si affichée, l’attribuer au tableau et à sa date. Le GTFS valide fournit une offre théorique indépendante. Sans clé d’occurrence commune, ne pas agréger les deux en une liste artificielle. En cas d’indisponibilité, basculer explicitement sur le GTFS encore valide.
3. **Véhicules en option.** Charger les détails des seules entrées suivies pertinentes, puis appliquer toutes les règles R1–R7 et R13. Le détail n’est jamais nécessaire au rendu d’un simple horaire. Une défaillance de la carte ne doit pas bloquer un tableau valide. Autoriser une consultation directe de BT si la donnée ne peut pas être intégrée.

**Distinction nouvelle à valider.** Une citation horodatée indique ce que le tableau affichait, sans badge « Temps réel », compte à rebours ni garantie d’actualité. La retirer au plus tard au passage, à la perte de connexion, au changement de périmètre ou à l’expiration du budget de publication approuvé. Si ce budget ou les droits manquent, ne pas la republier. Une prévision qualifiée en direct reste soumise à une preuve d’événement et de fraîcheur propre.

---

## 6. Sens, branches et suivi longitudinal

Trois fiches ont été suivies dans la carte pendant environ deux minutes chacune. Les distances sont des diagnostics obtenus sur les chemins fournis par BT. Le décodage expérimental des tableaux v1 utilise des deltas signés, des coordonnées divisées par un million et des distances divisées par mille. Projection locale sur les segments, avec contrôle des coordonnées des appels. Ce procédé n’est pas un contrat de format ni une validation terrain.

| Véhicule | Déclaration BT | Trames / instants de point | Progression projetée |
|---|---|---|---|
| Lyon 20531 | INBOUND · Debourg | 15 / 3 | 4 246 → 4 474 → 4 488 m |
| Clermont 51532 | OUTBOUND · La Pardieu Gare | 5 / 5 | 8 953 → 9 284 m, calculé |
| Bordeaux 9392 | OUTBOUND · Le Haillan Rostand | 6 / 6 | 11 796 → 12 365 m, puis anomalie |

**Lyon.** La même date de point est rediffusée plusieurs fois. Sur 20531, deux séries du panel n’ont plus d’appel futur malgré une position GPS d’âge apparent inférieur à 60 s. Une direction explicite et un point récent ne suffisent donc pas à établir une desserte à venir.

**Clermont.** La projection des cinq points est pratiquement parfaite. La carte affiche pourtant « Estimée ». Une position construite à partir du tracé peut sembler plus cohérente qu’une mesure. Une série calculée ne devient pas une preuve indépendante de déplacement.

**Bordeaux.** À 22:36:34 puis 22:36:59 locales, 9392 passe de (44,830257, −0,604905) à (44,863697, −0,656111), soit environ 5 490 m à vol d’oiseau en 25 s. Le dernier point se situe à environ 781 m du tracé. Le même ID, la même course et le type GPS sont conservés. Suspendre la position et son historique. La cause du saut reste inconnue.

**Réaffectations.** Le marqueur de 20556 passe de 38666 vers Perrache à 38656 vers Porte des Alpes. Les références de course observées de 20545 et 20865 s’échangent entre deux lectures malgré la même destination. Il peut s’agir d’une correction de source. Clôturer les épisodes sans en déduire une permutation physique.

### Ordre de décision

Utiliser le sens déclaré dans le détail comme donnée de BT. Vérifier parcours, ordre et quai sur la course courante puis chercher des contradictions dans les mesures réellement distinctes. Un cap, une simple proximité ou un libellé de destination ne suppléent jamais une preuve absente. La section suivante conserve les garde-fous du moteur commun, avec les extensions v2 en fin de document.

---

## 7. Identité, course et desserte

### R1 · Résolution de la ligne

La clé d’entrée est le réseau BT configuré. Vérifier l’ID retourné, puis la cohérence du code, du territoire et du fuseau. Qualifier chaque correspondance par réseau, version GTFS, route_id exact, ID BT, référence exacte, mode, période de validité, provenance et date de revue. Les références restent des chaînes opaques avec casse, préfixes et zéros initiaux. Ne jamais convertir un numéro commercial en identifiant technique.

Un lien est admissible si la table contrôlée est valide, que la ligne BT existe encore, que archivedAt est explicitement nul et que chaque référence nécessaire est présente et non contradictoire. Une seule entité doit satisfaire la relation. Plusieurs alias vers la même entité sont possibles après revue. Aucun choix au premier résultat, au nom, à la couleur ou au volume d’activité. Refuser une ambiguïté, y compris après réordonnancement du tableau.

**Cas TBM.** La référence 59 désigne A, ID BT 42. Les liaisons à vérifier pour les bus 60 et 61 sont 460→696 et 461→678. Les valeurs 60 et 61 dans les références des trams B et C n’autorisent pas ces jointures. Sur TCL, une ligne absente du catalogue reste hors périmètre.

### R2 · Identité d’observation

- Clé de fiche = réseau BT + id entier positif sûr. La référence du véhicule et le markerId non vides corroborent un épisode de suivi. Un numéro de parc, un modèle, un tcId ou une coordonnée seuls ne suffisent jamais.
- Vérifier réseau, ligne active, mode, archive, statut, structure, coordonnées et cohérence opérateur. Les attributs facultatifs ne sont pas des preuves négatives. Refuser les champs critiques manquants ou mal typés. Conserver les incompatibilités dans un diagnostic sans les publier.
- Fusionner exclusivement les doublons identiques. Deux identités pour un même marqueur, deux positions incompatibles pour une mesure ou deux affectations simultanées contradictoires suspendent tous les candidats concernés. Un changement de ligne, de marqueur ou de référence ouvre un nouvel épisode après réconciliation.

### R3 · Distinguer les niveaux

La variante est une séquence ordonnée de quais avec occurrences, restrictions et forme orientée. La branche est la portion de parcours qui différencie des variantes. Une course correspond à une exécution datée, reliée par une preuve BT explicite à la version du trajet, au jour de service et, si nécessaire, à l’heure de démarrage. Un identifiant de course BT n’est pas assimilé à trip_id sans table de correspondance documentée.

Pour affirmer une desserte, exiger une course en service commercial, une occurrence future précise (trip_id, stop_sequence, stop_id), le droit applicable et une confirmation BT couvrant cette occurrence, sans suppression ni déviation contradictoire. Une course proche dans le temps, un terminus habituel ou le seul sens ne suffisent pas. Une preuve de desserte directe BT doit identifier sans ambiguïté la même exécution.

---

## 8. Contre-épreuve sur le catalogue local

### Corpus initial v1, distinct des relevés v2

Pour chaque point T2C A et TBM A, on projette les coordonnées sur toutes les cordes entre arrêts successifs des 4 et 39 variantes livrées. On mesure le plus petit écart par sens. Les distances sont approximatives, dans un plan local. Les abscisses du classeur suivent la première variante de chaque sens. Les catalogues sont anciens et ces cordes ne représentent pas nécessairement les voies réelles. Aucune topologie T1 locale disponible.

| Distance maximale aux deux sens | T2C A sur 15 | TBM A sur 30 | Ensemble sur 45 |
|---|---|---|---|
| 25 m | 10 | 26 | 36 |
| 50 m | 14 | 27 | 41 |
| 100 m | 15 | 30 | 45 |
| 450 m | 15 | 30 | 45 |

Pour 47449, l’abscisse du sens 0 diminue de 6 359 à 5 875 puis 5 647 m, tandis que celle du sens 1 augmente. Les trois points portent la même valeur lastSeenAt. Pour 51558, l’abscisse reste fixe. Pour 9392, elle progresse de 129 à 365 puis 795 m dans le sens 0. Les deux premiers points partagent le même lastSeenAt. **Une suite de coordonnées rend un mouvement plausible sans établir le moment ni la nature des mesures.** Il n’existe ici aucune vérité terrain permettant de calculer un taux de réussite ou de calibrer un seuil de production.

### R4 · Décision sur observations successives

1. Avant la sélection utilisateur, construire toutes les hypothèses pour la ligne, les deux sens, toutes les variantes et chaque occurrence proche. Conserver le candidat « hors itinéraire ». Exiger une forme orientée valide, une incertitude bornée et un ordre temporel démontré pour l’étude du mouvement.
2. Projeter sur chaque segment plausible en mètres. Représenter la progression par un intervalle tenant compte des erreurs de mesure, de forme et de projection. Ne pas écraser les passages multiples à une intersection. Un point au-delà d’un terminus ne devient pas automatiquement un point à quai.
3. N’associer que des mesures indépendantes dans un même épisode. Vérifier l’ordre strict des fenêtres temporelles, la continuité, les vitesses possibles et l’absence de retournement. Si les intervalles se chevauchent, la progression est indéterminée. Un doublon n’ajoute aucune preuve.
4. Retenir un **sens géométrique candidat** si tous les chemins admissibles partagent ce sens et si un déplacement significatif est démontré. Toute branche compatible reste candidate. Un tronc commun ne prouve pas une destination. Une contradiction avec une affectation BT suspend l’ensemble.
5. Le mouvement seul ne certifie jamais la course commerciale. Le sens déclaré par BT doit être qualifié et cohérent. Si la géométrie seule est disponible, conserver l’hypothèse pour diagnostic. Aucun marqueur directionnel réel. Repartir de zéro après rupture d’épisode.

---

## 9. Fraîcheur et admissibilité

### R5 · Borner l’âge, ne pas le deviner

Conserver séparément temps source déclaré, intervalle de mesure démontré, réception UTC, horloge monotone de réception, identifiant de révision et échéances. Date HTTP, activité depuis, dernier contact, instant d’affichage ou succès d’un nouveau GET ne renouvellent jamais une mesure.

**Voie A.** Si BT atteste une mesure comprise entre Mmin et Mmax et que l’heure courante est comprise entre Nmin et Nmax, l’âge possible est compris entre Nmin − Mmax et Nmax − Mmin. Les incertitudes d’horloges doivent être incluses. Sans bornes connues, classer l’âge inconnu.

**Voie B.** Sans horodatage individuel, admettre seulement une garantie documentée pour ce point, donnant à la réception un âge compris entre 0 et B. B inclut acquisition, traitement, caches, transport et erreurs. Après un délai monotone d, l’âge maximal vaut B + d, en intégrant une éventuelle erreur du compteur. Un délai annoncé de rafraîchissement ne constitue pas cette garantie. Sans identité de nouvelle mesure, conserver l’échéance la plus restrictive.

Accepter uniquement si âge minimal ≥ 0 et âge maximal strictement inférieur au budget H approuvé pour l’usage. À égalité, retirer. Si H, l’origine mesurée ou l’incertitude restent inconnus, **capacité désactivée**. Les lots actuels ne satisfont aucune des deux voies à un niveau démontré.

**Ajustement R5 validé le 12 décembre 2026 pour le développement.** Pour une position déclarée par Bus Tracker, accepter deux observations GPS du même épisode, chacune âgée de moins de 60 s au moment de la qualification, avec deux dates recordedAt strictement ordonnées et des positions cohérentes. Une rediffusion ne compte pas et ne renouvelle aucune échéance. Afficher l’âge depuis recordedAt sans interpolation ni extrapolation. Il s’agit du temps écoulé depuis l’heure déclarée par BT, sans certification de l’horloge physique. Les autres contrôles restent obligatoires, notamment la possibilité d’un franchissement antérieur à l’expiration. Voir le [pilote Bordeaux A](gps-dev.md).

### R6 · Cible potentiellement dépassée

Même un point frais peut être trop ancien pour une cible proche. Sur chaque variante, calculer la distance curviligne minimale restante D après prise en compte des incertitudes spatiales. Si D ≤ vitesse maximale justifiée × âge maximal, l’arrêt pourrait être franchi. Suspendre l’annonce « à venir » sauf preuve BT plus récente et explicite. À quai, exiger un événement qualifié distinct. Ne jamais avancer le marqueur par extrapolation.

### R7 · Vie des résultats

L’échéance d’une affirmation est le minimum des échéances de toutes ses preuves, du catalogue, de la liaison et de l’éventuel passage. Recalculer au moment de publier, à chaque échéance et avant de réafficher une page. Une erreur, une absence dans un lot complet, un conflit, une perte réseau ou un changement de contexte retire immédiatement les résultats concernés. Pour un flux différentiel documenté, exiger une base cohérente et la continuité de séquence. Sinon bloquer.

Une prévision BT autonome peut rester indépendante d’une position uniquement si elle possède sa propre preuve de course, d’occurrence, de fraîcheur et de validité. Elle ne crée aucun véhicule. Aucune ETA dérivée d’un point ne survit à ce point. Horloge instable ou reprise non bornée : invalider avant restitution et attendre une nouvelle preuve.

---

## 10. Catalogues et actualisation

### R8 · Trois validités indépendantes

- **Topologie** : lignes, modes, formes, stations, quais, occurrences, variantes et restrictions. Vérifier la période annoncée et les changements de réseau. Sans garantie de validité, une topologie ancienne reste utilisable pour analyse seulement.
- **Calendrier** : disponibilité par jour de service, course et occurrence. Distinguer « offre couverte sans départ », « période non couverte » et « source expirée ». Une date maximale globale ne certifie pas chaque ligne.
- **Correspondances** : version de chaque liaison GTFS ↔ BT, période d’effet, alias, mode et provenance de validation. Toute réaffectation impose une nouvelle revue. Une rupture ne doit pas faire disparaître les horaires statiques encore valides.

| Catalogue livré | Fin de service maximale | Dernière exception | Clés avec heure ≥24 h |
|---|---|---|---|
| TCL | 09/07/2026 | 29/08/2026 | 737 |
| T2C | 28/06/2026 | 26/06/2026 | 208 |
| TBM | 03/07/2026 | 03/07/2026 | 2 140 |

Les maxima sont des bornes, une exception peut retirer un service. La date de mise à jour publiée par BT pour son GTFS ne décrit pas la validité du fichier livré dans tuutuut.

### R9 · Cycle de publication proposé

1. Enregistrer pour chaque réseau l’éditeur statique autorisé, la licence, les modes couverts, l’URL, la date d’acquisition, la version, l’empreinte SHA-256, le fuseau, la période et le rapport de contrôle. Interroger au moins quotidiennement si permis, ainsi qu’à chaque notification de changement. Seuils d’alerte proposés à J−14, J−7 et J−1. Aucune prolongation automatique.
2. Préparer hors ligne une révision immuable. Vérifier fichiers obligatoires et alternatives GTFS, clés étrangères, doublons, géométrie, ordres, calendriers, exceptions, restrictions, fréquences et présence des lignes attendues. Comparer les pertes de lignes, quais et liaisons au dernier lot validé. T1 exige une source statique couvrant réellement le tram lyonnais.
3. Publier atomiquement manifeste et données à la date d’effet. Séparer chaque réseau. Isoler les capacités refusées et signaler les régressions. Changer de génération, vider les projections et revalider les favoris. Conserver la version précédente pour retour arrière uniquement si toujours admissible. Contrôler aussi les dates à chaque démarrage, réveil et changement de jour.
4. Si l’import échoue, conserver l’ancienne version dans sa seule fenêtre valide. À expiration, retirer les départs et toutes les affirmations dépendantes. Préserver les préférences comme intentions à revalider.

### R10 · Temps GTFS

Utiliser le fuseau agency_timezone vérifié. Construire le jour à partir de midi local moins douze heures écoulées puis ajouter les secondes GTFS, y compris au-delà de 24 h. Explorer chaque jour dont les horaires peuvent recouper la fenêtre, selon le maximum réel du flux. Appliquer calendar_dates, y compris sans calendar, préserver trip_id et stop_sequence. Séparer arrivée, départ, montée et descente. Ne pas inventer d’heure exacte issue d’une simple fréquence.

---

## 11. États, concurrence et restitution

### R11 · Machine d’états par contexte

Contexte = réseau, version statique, révision des liaisons, sélection et génération. Le transport est mutualisé par réseau et ligne BT. La qualification s’effectue par véhicule et épisode. La disponibilité d’une ligne ne s’étend pas à ses voisines.

| État | Condition d’entrée | Sortie et transition |
|---|---|---|
| À configurer | Pas de cible valide ou favori ambigu | Pas de demande de positions. Valider les identifiants avant activation. |
| Chargement | Contexte validé ou réveil | Demande immédiate, sans ancienne carte. Une réussite passe au contrôle. |
| Indisponible | Erreur HTTP, structure invalide, hors-ligne, interruption | Retrait des données touchées. Nouvelle tentative contrôlée. |
| Vide | Réponse valide vide | Aucun point reçu. Ne pas conclure à l’absence de service. |
| Non vérifiable | Preuve manquante ou chronologie non établie | Diagnostic explicite, aucun résultat réel concerné. |
| Ambigu ou contradictoire | Plusieurs hypothèses incompatibles, collision, retournement | Isoler, attendre une preuve non contradictoire et requalifier. |
| Admissible | Toutes les conditions de la capacité satisfaites | Publier un lot immuable et ses échéances. |
| Expiré | Échéance atteinte ou preuve révoquée | Retirer sans attendre le réseau. Requalification complète requise. |

Le statut du GTFS est indépendant : absent, futur, valide, expiré ou rejeté. Une ligne peut mêler des objets admis et refusés. Signaler alors une couverture partielle sans compléter les absents. Préserver tous les motifs de refus dans les tests.

### R12 · Cohérence des événements

- Une hydratation par génération. Stocker uniquement des références versionnées par ville. Les changements de texte invalident le brouillon. Ne jamais écrire un ancien instantané sous la nouvelle ville.
- Un appel en vol par clé, partagé par abonnés. Le départ du dernier annule l’appel. Toute réponse vérifie sa génération et sa séquence avant d’écrire dans un cache, un historique ou le rendu. Le dernier lot validé remplace atomiquement les données de sa ligne.
- Polling uniquement visible et connecté. Cadence et temporisation à valider selon les limites BT. Regrouper les événements de réveil. Délais finis distincts pour le catalogue et les appels BT, reprise progressive plafonnée, respect de Retry-After. Une erreur 403 persistante suspend les tentatives automatiques agressives.
- Aucun cache persistant de positions, y compris service worker et relais. Durées positives et négatives des métadonnées bornées par leur version et révoquées au premier conflit. Aucun succès d’une autre ligne ne met à jour leur fraîcheur.

---

## 12. Invariants bloquants et limites

### R13 · Contrats d’affichage

**Marqueur directionnel réel** = source BT + identité unique + liaison active + point de nature mesurée et fraîche + géométrie compatible + exécution commerciale établie + sens confirmé + branche pertinente prouvée + occurrence encore desservie + contexte courant. Tout prédicat faux ou inconnu bloque. Au plus un sens et une affectation cohérents par épisode à un instant donné. Deux arrêts peuvent partager une observation prouvée.

**Carte d’arrivée** = événement BT qualifié avec cible et échéance, ou horaire planifié explicitement étiqueté. Une éventuelle estimation locale constitue une troisième catégorie, désactivée tant que sa méthode et son incertitude ne sont pas validées. Une multiplication par 90 secondes ne constitue aucune preuve d’arrivée. Aucun statut « À l’approche » par simple compte à rebours.

**Horaire théorique** = course GTFS active, date couverte, occurrence et droit de service valides. Aucun vehicleId, marqueur, mouvement ni couleur de statut réel. Un lien entre prévision et horaire dépend exclusivement d’une clé de course et d’occurrence démontrée. Sinon, séparer les listes. Filtrer avant de trier et plafonner. Les annonces passées sont retirées sans délai de grâce.

**Rendu** = même modèle décisionnel pour bureau, mobile et technologies d’assistance. Libellé de provenance, mode et réseau exacts. Afficher l’heure de mesure connue ou une borne explicite. L’heure de récupération doit être désignée comme telle. En cas de chevauchement grouper les observations prouvées avec leur nombre. Ne pas déplacer les points sur l’axe pour faire croire à un écart. Si le graphe fusionné est ambigu, scinder ou retirer le schéma.

### Limites maintenues après qualification

Les nouvelles réponses apportent un sens déclaré, une référence de mission, des passages et une date associée au point. Elles ne suffisent pas à certifier l’exactitude physique de chaque observation ni l’arrivée effective. Une catégorie GPS ne prime jamais sur les tests de cohérence. Le contrat local de publication reste plus strict que le dessin de la carte publique.

### Protocole de décision

Pour une simple citation de départ, suivre la page 5 et R16. Pour une annonce qualifiée en direct, exiger un événement daté, une validité démontrée et une identité d’occurrence. Pour un point, exiger en plus le bloc véhicule et la preuve de position. Conserver pour chaque refus le motif principal et toutes les causes secondaires, séparément par capacité.
---

## 13. Stratégie de recette vérifiable

### R14 · Dispositif déterministe

Le socle initial du classeur contient 80 scénarios Q01.1 à Q24.3 regroupés par anomalie A01–A24. Chaque ligne précise la gravité, le niveau, les entrées, l’action et l’oracle. Les niveaux couvrent logique du domaine, intégration, interface, rejeu et hébergement contrôlé. Toutes les mutations d’une ligne de test sont à exécuter séparément. Tout scénario générique est décliné sur les trois profils réseau.

**Profil de test exclusivement.** Horloge initiale 2026-12-11T20:56:35Z, délai de requête 8 s, polling 10 s après résolution, budget H = 60 s, trou maximal de suivi 30 s, vitesse plafond 20 m/s. S est un parcours rectiligne de 1 000 m, sens 0 croissant et 1 décroissant. Points espacés de 10 s, erreur longitudinale ±10 m et rayon latéral 10 m sauf mention explicite. Exiger pour une hypothèse géométrique trois mesures ordonnées sur le même épisode et deux progressions strictes entre intervalles disjoints. Un écart maximal admissible est inclus, l’échéance temporelle est exclue. Ces valeurs ne sont ni une promesse BT ni des seuils de production.

**Témoin positif isolé.** Version synthétique valide du 1er au 31 décembre 2026, liaison univoque, véhicule et marqueur uniques, activité en ligne, mesure certifiée au temps courant, course C0 active, variante S0, arrêt à 900 m autorisé et confirmé par un événement BT simulé. Dernier point à 220 m. Prévision autonome simulée à +90 s, échéance à +60 s. Une seule direction, un seul point, une carte BT et aucune duplication sont attendus. Retirer une preuve à la fois. Ne jamais injecter les objets de test dans une instance utilisateur. Les scénarios historiques emploient leurs propres dates et services.

### Vérifications exigées avant activation

- Chaque scénario compare le lot brut, les décisions par ID avec motif, la variante et l’occurrence, la provenance, les échéances, le nombre de requêtes et les sorties visibles. Observer aussi les états transitoires. Une simple capture finale ne suffit pas.
- À chaque permutation des réponses, des candidats et des sélections, vérifier l’unicité, l’absence d’ancienne génération et l’expiration simultanée de tous les résultats dépendants. Les tests hors réseau doivent interdire tout accès externe.
- Les contrôles positifs empêchent qu’un moteur toujours vide passe la recette. Les contrôles négatifs exigent zéro faux positif et zéro rémanence. Toute violation bloque la capacité concernée. Aucune couverture minimale ne compense une erreur de vérité.
- Contrôler ensuite le contrat BT sur données nouvelles, séparément des tests figés. Une évolution non comprise suspend la capacité. Examiner les taux d’abstention par motif et les divergences par réseau sans conserver de trajectoires inutiles.

**État de validation.** Inventaire, analyses v1 et v2 et contrôle de couverture documentaire réalisés. Les 120 scénarios décrivent le futur moteur et n’ont pas été exécutés contre une refonte. Les seuils de production exigent un contrat de données et une validation indépendante.

---
## 14. Extensions normatives et validation v2

### R15 · Flux publics et cohérence

Les abonnements observés sur la carte sont des capacités du site, sans promesse de service pour un client tiers. Avant tout déploiement, vérifier les conditions BT, l’accès navigateur, les limites, le protocole et la compatibilité d’hébergement. Utiliser uniquement une interface autorisée. Un relais éventuel doit respecter les mêmes conditions et restreindre les routes. Ne pas redistribuer un flux complet ni contourner une restriction. En cas de refus, proposer le lien public et le théorique valide.

Un gestionnaire de souscriptions mutualise les tableaux et les détails utiles. À la reconnexion, changer de génération et reconstruire une base complète. Vérifier la révision du périmètre et les références dans chaque message. Ne pas interpréter seq comme un journal global garanti. Distinguer une mise à jour sans détail d’un retrait explicite. Une donnée absente ne renouvelle aucune preuve. Interdire toute fusion de coordonnées de résumé avec une ancienne date de détail.

### R16 · Priorité et conflit

Le tableau fournit le départ au quai. Le détail décrit le suivi. L’heure de tableau et l’heure de point sont deux horloges. Les conserver avec leurs sources et échéances. En cas de divergence, ne jamais prendre la moyenne ou retenir le passage le plus proche. Suspendre la jointure si la cohérence ne peut être démontrée. Un tableau indépendant peut être cité aux conditions de la page 5. Les corrections de course, sauts de position et conflits d’identité invalident immédiatement les données dérivées.

Distinguer le jour serviceDate, la référence journeyRef, le marqueur id et le véhicule vehicle.id. Dans les cinq rapprochements, journeyId du tableau pointe vers le marqueur. L’égalité avec journeyRef ne doit jamais être présumée. Si les identités sont absentes, préserver l’horaire communiqué dans sa catégorie sans enrichissement supposé.

### R17 · Recette et ouverture

La feuille Recette conserve les 80 scénarios initiaux et ajoute B01–B40. Les scénarios REJ s’appliquent aux preuves figées, les autres à des données contrôlées. Simuler l’horloge, l’ordre des trames et la perte d’abonnement. Les mesures du classeur ne sont pas des tests passés contre un moteur futur.

**Ordre recommandé.** Renouveler les catalogues et valider les liaisons. Valider les droits et le contrat du tableau par quai. Tester les prévisions sans carte. Évaluer les positions en mode diagnostic sur d’autres jours, heures de pointe, retournements et perturbations. Ouvrir séparément par réseau uniquement après démonstration des garanties et réussite des contrôles négatifs et positifs. Sans preuve supplémentaire, laisser les marqueurs désactivés.
