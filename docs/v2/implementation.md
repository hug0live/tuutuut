# Moteur v2 et périmètre de validation

La référence de recette est le commit `130260a`. Le rejeu initial a reproduit le [rapport historique](resultats.md) avec 5 réussites, 87 échecs et 28 scénarios en attente. Le fichier de résultats d'origine, la matrice, les captures, leurs empreintes et les sept tests de non-régression restent intacts.

## Exécuter localement

Avec les [prérequis du banc](README.md), depuis la racine du dépôt, exécuter les commandes suivantes.

```sh
npm test
node --test tests/v2/engine.test.mjs
node tests/v2/run.mjs --json
npm run build
```

Le lanceur v2 utilise par défaut `tests/v2/driver.mjs`. Il vérifie la couverture de 120 identifiants, les empreintes des captures, la sensibilité de chaque comparaison de contrat, le nombre de comparaisons exécutées et un témoin positif sur chaque profil. Les séries se recouvrent avec les contrôles Chromium et les sondes historiques. Les chiffres par catégorie ne doivent donc pas être additionnés comme des scénarios distincts.

## Décisions d'intégration

- `src/engine/acquisition.ts` et `bindings.ts` séparent les candidats de liste, les refus et les liaisons contrôlées. Ni le numéro commercial ni une correspondance de texte ne donnent accès aux positions.
- `motion.ts` et `verification.ts` contrôlent les intervalles temporels, la géométrie, l'épisode et la desserte. Le sens croissant provient de la forme orientée. Une mesure peut être trop ancienne pour un arrêt proche avant même la fin du budget GPS. Le fournisseur retire le marqueur à la première de ces limites. La réception de la liste ne date aucune mesure.
- `forecasts.ts` et `schedule.ts` conservent les provenances distinctes. La citation du tableau porte son heure de publication et une heure absolue. Elle ne crée aucun véhicule. L'interface réserve une carte à chaque provenance si les deux existent. Le GTFS ne comble aucune lacune GPS.
- `lifecycle.ts` contient les primitives de révision, de session, de révocation et de traitement des détails et trames en mémoire. Le pilote traduit les opérations du banc vers ces primitives. Les modules de transport de l'application utilisent `QualifiedProvider` et le contrat explicite de `access.ts`. Un abonnement WebSocket externe et un service de distribution des révisions ne sont pas fournis.
- `useLineData.ts` gère les abonnements par sélection. Le tableau et le GTFS peuvent être lus pendant une panne du suivi. Le schéma commun exige la même suite de quais physiques sans répétition. Les favoris anciens fondés sur des noms doivent être revalidés. La perte du stockage limite les préférences à la session.
- L'ancien fournisseur et le calcul local à 90 secondes restent utilisés comme témoins historiques. Aucun chemin d'affichage de l'application ne les appelle.

## Évolution du banc

Les sondes distinguent le candidat normalisé, le diagnostic géométrique et la publication. Le pilote fournit des entrées contrôlées aux fonctions du domaine. Les seuils de R14 sont réservés aux essais. Les captures n'ont pas reçu d'attestation de fraîcheur.

Les deux builds Chromium jetables injectent uniquement le port d'accès via la configuration Vite du banc. Les requêtes HTTP, la normalisation, le choix des itinéraires, la décision d'admission, l'expiration et le DOM traversent le code applicatif. Les profils de test fixent explicitement les quais parents et les variantes. Les tests de retrait partent d'un marqueur effectivement visible avec une mesure de test datée une seule fois. La configuration Vite ordinaire ne lit aucun objet de test.

Dans le montage initial, Q23.2 exigeait zéro marqueur après une précondition imposant au moins un marqueur sur la même capture. Q18.1 exigeait simultanément la présence de 9377. Le banc vérifie désormais la présence du véhicule dans la réponse, reproduit séparément les 109 secondes du fournisseur historique, puis exige l'absence de marqueur non prouvé, d'annonce d'approche et de badge réel. B39 vérifie aussi le tableau TBM du quai 4585 et un événement GTFS indépendant sur mobile, bureau et dans l'arbre d'accessibilité.

## Capacités fermées

L'accès utilisateur reste désactivé dans `src/engine/access.ts`. Aucune interface de diffusion autorisée, liaison complète et datée, limite d'erreur ou garantie d'âge de mesure n'est fournie. `lastSeenAt`, `since`, la réception HTTP et un champ GPS ne prouvent pas ces propriétés. Le [dossier de qualification](specification.md) établit zéro véhicule publiable sur les vingt identités étudiées en détail. Il ne permet pas de déduire le nombre de véhicules en circulation.

Les trois instantanés livrés ont des calendriers échus à la date de recette. Le catalogue lyonnais livré ne contient pas T1. Il faut des sources statiques valides, une vérification des liaisons, des droits, des limites de publication et du contrat de données avant ouverture réseau par réseau. Voir les [conditions Bus Tracker](bus-tracker-production.md). Aucun déploiement n'est effectué par la recette.

## Contrôles de livraison

- Le générateur GTFS prépare le JSON dans un fichier temporaire, puis le remplace sur le même volume après validation. Il consigne le SHA-256 de l'archive et le vérifie si une empreinte indépendante est fournie. Trois imports invalides contrôlent la conservation de la version précédente. Une empreinte calculée seule ne démontre ni l'authenticité ni la validité commerciale.
- Les micro-GTFS du banc utilisent le profil horaire Paris. Un fuseau explicite incompatible est refusé. Une archive sans déclaration de fuseau reste à qualifier avant exploitation. Les calendriers historiques au format agrégé ne permettent pas de reconstruire les identités de course et droits absents.
- Q10.1 examine également toutes les identités des neuf lots directement via le fournisseur, même lorsque le catalogue de l'application empêche toute requête en amont. Zéro publication est attendue sans attestation. Les témoins R14 contrôlent la publication positive séparément.
- Un contrôle local supplémentaire de la compilation ordinaire a chargé un favori T2C puis TBM sous Chromium. Le calendrier expiré et le suivi indisponible sont signalés. Aucun accès réseau métier, marqueur ou badge réel n'a été observé.
