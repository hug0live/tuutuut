# Bus Tracker · Conditions préalables à la production

**Décision au 11 décembre 2026 — exploitation non validée.** Le corpus décrit une consultation anonyme du [site public](https://bus-tracker.fr/) et de ses [fiches](https://bus-tracker.fr/data). Il ne contient ni autorisation de réutilisation établie, ni quota publié vérifié, ni engagement de stabilité. L’absence de pièce dans ce dossier ne permet pas de conclure à l’absence de conditions chez l’éditeur. Aucun accord ni quota chiffré n’est présumé.

## Autorisations à obtenir ou à vérifier

- Identifier le titulaire de chaque flux, les éventuelles conditions des réseaux amont et le texte applicable à l’usage prévu. Archiver sa version datée, la preuve d’accord si requise, le périmètre, la durée et les modalités de révocation.
- Vérifier séparément lecture automatisée, connexion WebSocket, accès direct depuis le navigateur, relais serveur, stockage temporaire, conservation d’extraits de test, affichage au public et redistribution. Vérifier les règles d’attribution et d’usage des marques. L’accès depuis la carte officielle ne suffit pas à autoriser un client tiers.
- Avant diffusion des fixtures hors du périmètre de recette, vérifier les droits sur ces extraits et la durée de conservation des identifiants et trajectoires. Minimiser les journaux. Ne pas déployer le répertoire de tests avec l’application. Examiner séparément les licences des catalogues GTFS statiques.
- Consigner pour chaque capacité le responsable, la pièce justificative, la date de révision et la procédure d’arrêt. En l’absence de droits établis, désactiver la capacité. Proposer le lien public et uniquement les horaires GTFS encore valides et identifiés.

## Quotas à instruire

Demander au fournisseur les plafonds par origine, client, compte, IP et réseau, les fenêtres glissantes, les rafales, le parallélisme, les volumes, les limites d’historique, les connexions WS et abonnements par connexion. Vérifier fréquence minimale, durée d’inactivité, reconnexion, politique de cache, en-têtes et procédure de suspension. Les intervalles de capture et le profil R14 (10 s, 8 s, 60 s) ne fixent aucun débit autorisé.

Budgéter les consultations réseau, ligne, détail, quai et reconnexion séparément. Pour N lignes distinctes interrogées toutes les P secondes, compter au moins 60 × N / P GET par minute par instance active, avant les détails, réessais et pointes de démarrage. Mesurer la charge agrégée, mutualiser seulement dans le périmètre permis et arrêter avant dépassement. Prévoir limites locales, temporisation progressive avec dispersion et coupure par capacité.

Sur 401 ou 403, interrompre les demandes concernées et vérifier l’autorisation. Sur 429, suspendre selon le périmètre indiqué et respecter Retry-After (date ou délai). En l’absence d’instruction sûre, maintenir la suspension. Ne changer ni origine, ni identité, ni fournisseur pour éluder un refus. Un échec ou une absence de preuve retire les sorties dépendantes.

## Dépendances observées

| Interface publique observée | Usage envisagé | Condition à établir |
|---|---|---|
| GET /api/networks/{id}?withDetails=true | Références, opérateurs, modes, archives | Schéma versionné, durée de validité, liaison contrôlée par révision |
| GET /api/lines/{id}/online-vehicles | Découverte de candidats | Portée et complétude, collisions, retraits. Cette liste seule ne qualifie aucun point |
| GET /api/vehicle-journeys/{markerId} | Position, course, appels | Nature de recordedAt, bornes temporelles et GPS, jour de service, réaffectation, révocation, sémantique des droits |
| /api/ws · markers, journey, journeyPaths | Périmètre cartographique et suivi | Protocole autorisé, instantané initial, ordre, portée de seq, retraits, reprise, version des tracés |
| /api/ws · stops, stopDepartures | Départs au quai | Identification du quai et de l’occurrence, fraîcheur du tableau, sens des prévisions et des suppressions |
| /api/vehicles/{id} et activités | Diagnostic historique | Aucune garantie d’historique GPS. Hors chemin de publication |

Le moteur actuel consomme les deux premières ressources via un préfixe local. Le proxy de développement Vite ne garantit aucune disponibilité sur un hébergement statique. Valider CORS, origine WS, hébergement, gestion des secrets éventuels côté serveur et restriction du relais aux seules routes autorisées. Tester l’exclusion du cache HTTP, CDN et service worker pour chaque préfixe. Q24.2 montre le risque hors de /api/.

Avant ouverture, contrôler les schémas sur un corpus récent autorisé, les versions, les champs critiques, les délais de bout en bout, le renouvellement des catalogues et la procédure de suspension. Qualifier chaque réseau et chaque canal indépendamment. Les tests hors ligne ne vérifient ni les droits ni la disponibilité du service. Bus Tracker reste la seule source temps réel.
