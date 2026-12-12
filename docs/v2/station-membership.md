# Rattachement des quais aux stations

Instantané des références de stations et de quais déclaré par Bus Tracker, collecté le 13/12/2026 par l'interface HTTP existante `stops/markers?withStopPoints=true`, sur les trois réseaux. Les tuiles atteignant la limite de 1 500 stations sont subdivisées ; les deux gares signalées ont également été vérifiées par requêtes locales. Les identifiants contradictoires sont exclus. Les références physiques GTFS restent inchangées ; les stations distantes homonymes ne sont pas fusionnées sur la seule base du nom. Les quais non présents dans cet instantané utilisent les règles GTFS existantes. L'instantané n'est pas actualisé automatiquement.

- TCL: 3917 stations, 8911 quais, 0 conflits.
- T2C: 667 stations, 1284 quais, 0 conflits.
- TBM: 2168 stations, 3927 quais, 0 conflits.
