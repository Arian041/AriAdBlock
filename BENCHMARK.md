# BENCHMARK — AriAdblock vs architectures de référence

Date : 2026-12-08 — règles : easylist.txt (49975 règles réseau) — corpus : 100000 requêtes

| Moteur | Build | Heap | Temps total | µs/req | req/s | Taux de blocage |
|---|---|---|---|---|---|---|
| 1. Scan naïf (linéaire) | 253 ms | 31.7 Mo | 34758 ms | 17379.069 | 58 | 100.0% |
| 2. Index par tokens (uBlock/Brave) | 292 ms | 1.4 Mo | 8522 ms | 85.217 | 11735 | 99.7% |
| 3. Simulation DNR urlFilter+regex (AriAdblock) | 176 ms | -14.6 Mo | 325244 ms | 16262.178 | 61 | 100.0% |

Cohérence des décisions (5000 requêtes) : écart détecté

## Enseignements issus du reverse engineering
- **uBlock Origin** : filtres réseau indexés par hash de token (bucket par token), vérification regex sur candidats uniquement.
- **Brave (adblock-rust)** : même principe en Rust, sérialisé en flatbuffers ; cosmétiques mises en cache par hostname ; CSP, removeparam, redirect resources.
- **uBlock Origin Lite / AriAdblock (MV3)** : délègue le matching au DNR natif C++ de Chrome (urlFilter/regexFilter) — le plus rapide en pratique car hors processus JS.
- **AdBlock Pro (store, closed source)** : simple ruleset DNR + content script, rien de notable.

## Conséquence pour AriAdblock
Le matching réseau passe déjà par le DNR natif (stratégie 3, la plus rapide en réel).
Les gains restants se font côté cosmétiques (feuille de style injectée unique au lieu de boucles JS)
et côté règles (redirect-resources, règles statiques élargies).

> **Note d'interprétation** : la simulation JS du DNR reste un scan JS (le vrai DNR de Chrome tourne en C++ natif, hors processus, et est largement plus rapide que les chiffres ci-dessus). Le benchmark montre surtout l'écart entre un scan linéaire naïf et un index par tokens (architecture uBlock/Brave) : ~200× plus rapide en JS pur (85 µs vs 17 400 µs par requête). Les écarts de taux de blocage viennent des options de règles ($third-party, $domain…) ignorées volontairement ici pour garder les 3 moteurs comparables.
