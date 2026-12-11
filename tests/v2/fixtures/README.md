# Provenance des extraits de recette

Relevés Bus Tracker du 11 décembre 2026 UTC, issus des dossiers de preuves des qualifications v1 et v2. Les JSON sont réencodés, sans cookies ni en-têtes d’authentification. Les empreintes de ces fichiers et de la matrice figurent dans [empreintes.json](../empreintes.json). Ne jamais brancher ces données sur une instance utilisateur. Les dates, clés et coordonnées sont nécessaires pour reproduire des collisions, écarts temporels et erreurs de projection.

| Fichier | Source et transformation |
|---|---|
| tcl.json, t2c.json, tbm.json | Audit v1, réseau avec détails limité aux lignes utiles, neuf réponses online-vehicles intégrales et sélections des deux terminus issues des rejeux locaux T2C et TBM. Lyon T1 est absente du catalogue livré. Les enveloppes conservent url, status, date, ms et data |
| details.json | V2, 23 réponses du panel pour huit véhicules (20531, 20545, 20556, 20865, 51532, 51558, 9370 et 9446) et deux consultations anonymes. Clé réseau-lot-véhicule. Le champ ajouté online est la ligne du lot de découverte indiqué par src, reliée par vid. La liste et le détail sont asynchrones. Le champ t est en secondes Unix, start en millisecondes |
| *-suivi.json | V2 fL, fC et fB, trames journey de 20531, 51532 et 9392. Conservation de at et des champs d’identité, service, direction, position et tracé du détail. Aucun ajout de date de mesure |
| *-quai.json | V2 quaiL, campus et quaiB, premier événement stopDepartures pour 32119, UCACA et 4585. Conservation des autres lignes du tableau, dont F à Bordeaux, pour vérifier le filtrage |
| carte.json | Premier marqueur A du flux T2C et premier journeyPaths du suivi fC. Ce sont deux exemples distincts. La forme de 51532 sert à B16, le marqueur seul à B05 |
| macu.json | Événement stops du relevé macua, zone MACU avec les quais bus MACUB et MACUS. L’absence de MACUA dans cette vue ne prouve aucune absence de service tram |

Les mutations (statuts, changements de dates, collisions, lignes et restrictions simulées) vivent dans les tests. Les fichiers sources restent fixes. Ne pas déduire une garantie commerciale d’un champ rencontré dans cet échantillon. Les effectifs de la spécification portent parfois sur le dossier complet de qualification, plus large que les extraits versionnés ici.
