# Dictionnaire Bus Tracker

Extrait du classeur Qualification-tuutuut-v2, 11 décembre 2026. Les décisions v2 et R15–R17 prévalent sur les interprétations initiales.

## Champs

| Champ | Effectifs observés | Fait vérifié | Interprétation possible | Inconnue ou limite | Règle proposée |
|---|---|---|---|---|---|
| N.id | 3 entier | Égale le paramètre réseau 91, 101 ou 4 et les networkId du lot associé. | Clé technique du réseau. | Permanence et réutilisation. | Exiger égalité stricte avec le réseau configuré. |
| N.ref | 3 texte | TCL, T2C, TBM. | Code de réseau. | Unicité nationale, alias. | Contrôle de cohérence. Jamais clé seule. |
| N.name | 3 texte | Libellés TCL, T2C et TBM. | Nom commercial. | Homonymie. La page cite aussi TCL Limoges. | Présentation. |
| N.authority | 3 texte | Libellés concordants avec Attributions. | Autorité organisatrice. | Statut juridique, stabilité. | Contexte humain. |
| N.countryCode | 3 texte | FR dans les trois réponses. | Code pays à deux lettres. | Référentiel garanti. | Présentation. |
| N.timezone | 3 texte | Europe/Paris dans les trois réponses. | Fuseau réseau IANA. | Application aux dates non zonées. | Comparer au fuseau GTFS. Dates BT avec offset obligatoire. |
| N.logoHref | 3 texte | URL de fichier SVG. | Logo clair. | Disponibilité, licence. | Présentation facultative. |
| N.darkModeLogoHref | 2 texte, 1 null | URL pour TCL, null ailleurs. | Logo sombre. | Sens exact du null. | Présentation facultative. |
| N.color | 3 texte | Six caractères hexadécimaux observés. | Couleur du réseau. | Convention pérenne. | Valider avant usage visuel. |
| N.textColor | 3 null | Toujours null. | Couleur du texte. | Type non nul et défaut. | Contraste local. |
| N.hasVehiclesFeature | 3 booléen | Vrai pour les trois réseaux. | Activation de la fonction parc. | Conditions, lien avec historique ou temps réel. | Aucune preuve de couverture. |
| N.regionId | 3 entier | 4 pour Lyon et Clermont, 10 pour Bordeaux. | Regroupement géographique interne. | Nomenclature et portée. | Jamais identifiant réseau. |
| N.embedMapCenter | 1 liste, 2 null | Triplet TCL, null ailleurs. | Longitude, latitude, zoom. | Ordre contractuel, unités. | Jamais position véhicule. |
| N.featuredOrder | 2 entier, 1 null | 1, null, 8. | Priorité de mise en avant. | Sens du tri. | Présentation. |
| N.operators | 3 liste | 10, 0 et 9 objets respectivement. | Répertoire d’exploitants. | Exhaustivité. | Relation facultative. |
| O.id | 19 entier | Les 42 operatorId renseignés trouvent un ID du même réseau. | Clé exploitant. | Unicité hors réseau. | Contrôle si renseigné. |
| O.ref | 19 texte | Code textuel dont TCL_RLY. | Référence exploitant. | Stabilité et autres espaces de noms. | Contexte. |
| O.name | 19 texte | Libellé dont RATP Dev Lyon. | Nom affiché. | Rôle sur une course précise. | Présentation. |
| O.logoHref | 19 null | Toujours null. | Logo opérateur. | Format non nul. | Ignorer. |
| O.sortOrder | 19 entier | Entiers. | Rang de présentation. | Égalités, priorités. | Présentation. |
| N.lines | 3 liste | 979, 61 et 155 objets, archivés inclus. | Catalogue des lignes BT. | Complétude instantanée. | Exiger tableau valide, versionner. |
| L.id | 1195 entier | 38666, 23931 et 42 donnent les routes interrogées et les activity.lineId correspondants. | Clé de ligne BT. | Unicité interréseau et permanence. | Associer au réseau et à une liaison validée. |
| L.references | 1195 liste | 0 à 3 chaînes par ligne. TBM:Line:59 pour A. 38 lignes TCL ont plusieurs valeurs. | Identifiants dans divers référentiels. | Garantie de correspondance GTFS et période. | Comparer une référence exacte qualifiée, conserver tous les alias justifiés. |
| L.number | 1195 texte | T1, A, Métro A, 60 ou B selon la ligne. | Numéro public. | Unicité et évolution. | Libellé, aucune jointure avec route_id. |
| L.girouetteNumber | 26 texte, 1169 null | 26 valeurs renseignées, dont A pour Métro A. | Code de girouette. | Équivalence au numéro ou au parcours. | Indice visuel uniquement. |
| L.cartridgeHref | 1063 texte, 132 null | URL ou null. | Image de cartouche. | Licence, stabilité. | Présentation. |
| L.color | 1184 texte, 11 null | Chaîne ou null, par exemple 831F82. | Couleur de ligne. | Association exclusive. | Présentation. |
| L.textColor | 1184 texte, 11 null | Chaîne ou null, par exemple FFFFFF. | Couleur de texte. | Contraste garanti. | Vérifier contraste. |
| L.type | 975 texte, 220 null | TRAMWAY pour les trois cibles. 220 valeurs nulles sur le catalogue. | Mode déclaré. | Liste complète, cas multimodaux. | Vérifier compatibilité via table de modes. |
| L.sortOrder | 1013 entier, 182 null | Entier ou null. | Ordre visuel. | Ordre opérationnel. | Jamais sens ou séquence. |
| L.archivedAt | 1024 null, 171 texte | 171 dates, exemple 2026-08-30T23:00:00Z. | Date d’archivage. | Effet exact, réactivation. | Écarter si non nul ou champ absent. Null ne prouve pas l’activité. |
| L.onlineMarkerCount | 1195 entier | Entier. TCL Métro A vaut 6 contre 0 véhicules. | Nombre de marqueurs en ligne. | Méthode, anonymes, délai. | Diagnostic agrégé seulement. |
| L.onlineVehicleCount | 1195 entier | 37 lignes ont des compteurs différents, dont T2C C à 4 véhicules pour 5 marqueurs. | Nombre de véhicules en ligne. | Synchronisation et définition en ligne. | Ne jamais compléter un effectif avec des points fictifs. |
| V.id | 75 entier | 25 clés réseau/id, 3 apparitions chacune. Trois fiches publiques retrouvées par id. | Identifiant technique d’une fiche. | Réemploi, fusion et unicité durable. | Entier positif sûr, clé réseau + id. Ne vaut pas identifiant de course. |
| V.networkId | 75 entier | Concorde avec la requête réseau pour les 75 objets. | Réseau de rattachement. | Mutations de parc. | Égalité obligatoire. |
| V.operatorId | 42 entier, 33 null | 42 renseignés et joignables, 33 nuls. | Lien à O.id. | Signification du null. | Null admis. Incohérence explicite à examiner. |
| V.ref | 75 texte | Exemple TCL:RD_LYON:Vehicle:834. | Référence du véhicule en amont. | Permanence, syntaxe et unicité. | Corroboration, rupture de suivi si changement inexpliqué. |
| V.type | 75 texte | TRAMWAY dans ces 75 objets. | Mode du véhicule. | Compatibilité avec toutes les substitutions. | Bloquer une contradiction non justifiée. |
| V.number | 75 texte | N° 834 sur la fiche 20605, 1829 sur 9392 et 23 sur 47449. | Numéro de parc. | Unicité, changement d’exploitant. | Affichage seulement. |
| V.designation | 75 texte | Exemple Alstom Citadis 302. | Modèle de matériel. | Exactitude et date d’inventaire. | Présentation. |
| V.tcId | 75 entier | Les trois fiches lient tc-infos.fr/vehicule/ suivi de cette valeur. | Clé externe de fiche TC Infos. | Stabilité et couverture. | Ne pas joindre. |
| V.airConditioning | 48 texte, 27 null | PRESENT ou null dans les exemples. | Équipement déclaré. | Fonctionnement actuel. | Hors décision. |
| V.usbPorts | 33 booléen, 42 null | Booléen ou null. | Équipement USB déclaré. | État physique, sens du null. | Hors décision. |
| V.lastSeenAt | 75 texte | Date UTC. 18 changements de coordonnées à valeur inchangée sur 50 paires. | Dernière détection connue d’un objet ou événement source. | Événement précis, délai, lien avec ce point. | Diagnostic uniquement. Ne date pas de façon démontrée chaque position. |
| V.archivedAt | 75 null | Toujours null. | Date d’archivage de la fiche. | Type non nul et cycles. | Refuser valeur non nulle ou absente. |
| V.archivedFor | 75 null | Toujours null. | Motif ou relation d’archivage possible. | Type et sens entièrement inconnus. | Quarantaine si non nul jusqu’à clarification. |
| V.activity | 75 objet | Objet sur les 75 entrées. | Activité courante du véhicule. | Absence et cycle de vie. | Requis pour une observation. |
| A.status | 75 texte | online sur les 75, y compris 20865 à lastSeenAt vieux de 517 s. | Statut de disponibilité BT. | Seuil de présence, service commercial, mouvement. | Exiger online, jamais suffisant. |
| A.since | 75 texte | Inchangé sur 50 transitions malgré déplacements. Exemple 05:22:45Z. | Début d’un épisode d’activité. | Déclencheur et réinitialisation. | Jamais date de position. Réexaminer si rupture. |
| A.lineId | 75 entier | Concorde avec l’ID BT de ligne demandé sur les 75 objets. | Affectation BT à cette ligne. | Destination, sens, engagement de desserte. | Exiger égalité exacte. |
| A.markerId | 75 texte | Chaîne distincte par objet dans chaque lot, stable sur les 50 transitions. | Référence de suivi d’un marqueur. | Réemploi, relation durable un à un. | Corroborer, isoler les collisions et changements. |
| A.position | 75 objet | Deux champs numériques, aucune date ni précision embarquée. | Position géographique associée au marqueur. | Mesure, interpolation, extrapolation, décalage, précision. | Point candidat uniquement. |
| P.latitude | 75 décimal | Coordonnée nord compatible avec les villes et arrêts testés. | Latitude en degrés décimaux. | Référentiel exact et erreur effective. | Nombre fini de −90 à 90 et dans le périmètre validé. |
| P.longitude | 75 décimal | Coordonnée est, négative dans les exemples bordelais. | Longitude en degrés décimaux. | Référentiel exact et erreur effective. | Nombre fini de −180 à 180 et dans le périmètre validé. |

## Compléments v2

| Donnée | Constat ou portée | Décision fonctionnelle |
|---|---|---|
| Marqueur · id | Peut être VehicleTracking ou ServiceJourney daté. | Identifie un marqueur dans le contexte, jamais une preuve de véhicule. |
| Marqueur · lineNumber, vehicleNumber | Le second peut manquer pour une course. | Affichage seulement. Vérifier la ligne par ID au détail. |
| Marqueur · color, fillColor | Couleurs de rendu. | Jamais clés de rapprochement. |
| Marqueur · position | Latitude, longitude, bearing et type. Pas de recordedAt dans les résumés examinés. | Demander le détail avant toute qualification. |
| WS · at, markers.seq | Heure de message et valeur renvoyée associée au périmètre souscrit. | Ni heure de mesure ni preuve d’un journal exhaustif. |
| WS · upsert, remove | Changements de la vue courante. | Retirer de la vue, ne pas déduire une fin de service. Resynchroniser après coupure. |
| Détail · id | Correspond à la clé de suivi demandée. | Valider avec le marqueur et le contexte courant. |
| Détail · networkId, countryCode, lineId | Ligne 38666 devenue 38656 pour le même id de suivi. | Réévaluer à chaque réponse. Aucune réaffectation implicite. |
| Détail · vehicle.id, number, type, designation | Bloc présent dans les 59 détails du panel, absent sur la course anonyme examinée. | ID obligatoire pour un point véhicule. Libellés secondaires. |
| Détail · vehicle.airConditioning, usbPorts | Attributs de matériel facultatifs. | Sans effet sur la circulation. |
| Détail · voitureNumber, wheelchairAccessible, girouette | Attributs facultatifs. Texte et pages de girouette observés. | Aucune clé d’identité ni preuve de service, sémantique de voitureNumber à confirmer. |
| Détail · journeyRef, serviceDate | Référence de course et jour déclaré. Deux véhicules ont échangé leurs références observées. | Clé composite avec réseau et ligne, pas de jointure GTFS automatique. |
| Détail · pathRef | Identifiant de tracé, également renvoyé dans journeyPaths. | Rejeter tout tracé d’un autre épisode. |
| Détail · direction | INBOUND ou OUTBOUND observés. | Sens déclaré. Aucun codage GTFS universel. |
| Détail · destination | Plusieurs destinations possibles dans un sens. | Ne suffit pas à identifier la branche ou le quai. |
| Détail · updatedAt | 58 égalités avec recordedAt sur 59. Écart de 30 s environ sur 51558. | Version de détail candidate, pas une date fiable de chaque prévision. |
| Position · type | GPS ou COMPUTED. Le site décrit GPS ou odomètre et distingue les estimations des horaires théoriques. | GPS nécessaire mais non suffisant. Tout calcul exclu des marqueurs réels. |
| Position · recordedAt | Utilisé par le client pour l’âge affiché. Présent même sur COMPUTED. | Horodatage déclaré du point. Instant exact de capture physique et erreur inconnus. |
| Position · bearing | Valeur de cap, parfois 0. | Indice de cohérence, ne suffit pas au sens commercial. |
| Position · atStop | Booléen distinct de l’identifiant d’arrêt. | Ne pas attribuer automatiquement le quai voisin. |
| Position · distanceTraveled | Présent pour les 9 détails calculés du panel. | Progression fournie sur chemin, pas une mesure de mouvement. |
| Appels · stopRef, stopOrder, stopName | Référence physique, ordre et nom. | Exiger occurrence unique et parcours compatible. |
| Appels · latitude, longitude, distanceTraveled | Coordonnées et distance le long du trajet. | Vérifier sur la bonne forme. Aucune position véhicule. |
| Appels · aimedTime, expectedTime | Heure visée et heure prévue, parfois antérieures à la réception. | Respecter le contexte de départ. Aucune garantie de passage effectif. |
| Appels · aimedArrivalTime, expectedArrivalTime | Seulement 5 des 1 104 lignes d’arrêt du panel. | Ne pas inventer d’arrivée à partir de l’heure de départ. |
| Appels · flags, callStatus | 9 NO_PICKUP. SCHEDULED observé aussi avec prévision. | Contrôler restrictions, arrêts sautés et ambiguïtés. |
| WS · journeyPaths.paths.path | v, points, distances. Décodage expérimental contrôlé sur les arrêts. | Versionner le décodeur. Aucune garantie de format pérenne. |
| WS · journeyAlerts, stopAlerts | Enveloppes de perturbations. | Une liste vide ne certifie pas l’absence de perturbation. |
| Quai · stop, stopPoints, stopPointRef | Zone et points physiques distincts. | Référence du quai obligatoire. Réconcilier les périmètres. |
| Quai · direction, at | departures indique la vue temporelle. Date du tableau. | Ne pas confondre avec INBOUND et OUTBOUND ou la mesure. |
| Départ · lineId, lineNetworkId, stopRef | Identifiants de passage côté tableau. | Vérifier ligne, réseau et quai. |
| Départ · realtime, tracked, journeyId | Les deux indicateurs sont indépendants. journeyId facultatif, correspond au marqueur dans cinq cas. | Ne pas assimiler journeyId à journeyRef. Aucun véhicule sur tracked seul. |
| Départ · origin, atStop, destination | Informations de contexte du passage. | Aucune confirmation autonome du mouvement. |
| Départ · expectedTime, aimedTime, callStatus | Un horaire peut exister sans expectedTime ni realtime. | Sans preuve de prévision, pas de libellé temps réel. |
| Historique · timeline.date, activities | Chronologie mensuelle d’activité par date. | Ne fournit pas les points antérieurs. |
| Activité · type, startedAt, updatedAt, lineId | LINE_ACTIVITY et périodes d’affectation dans les exemples. | Ne pas interpoler la période, ne pas en déduire une course unique. |
