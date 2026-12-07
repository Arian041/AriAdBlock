# Bilan des tests — AriAdblock v1.1.17

## Méthode

- **Sandbox headless** (Chrome 158 + extension chargée) sur 16 sites : Frandroid, Clubic, 01net, Numerama, Le Monde, AlloCiné, JeuxVideo, Wikipédia, Reddit, Stack Overflow, Amazon.fr, Marmiton, leboncoin, Météo-France, Twitch, YouTube — avec capture d'écran + diagnostic DOM par site (texte visible, images cassées, éléments masqués par l'extension).
- **Analyse statique** d'une page Anime Sama complète (Ctrl+S) : structure lecteur (JW Player en iframe), iframes pub (`cadre-btag`), chat dodo (iframe dynamique).
- **Mode debug** (v1.1.14) côté utilisateur pour identifier les masquages réels.

## Résultats par site (sandbox)

| Site | État | Note |
|---|---|---|
| Frandroid, Clubic, 01net, Numerama, Le Monde, AlloCiné, Stack Overflow, Amazon, Marmiton, Météo-France, Wikipédia | ✅ OK | page complète, images OK, 0 élément masqué par erreur |
| Twitch | ✅ OK (fix v1.1.17) | page OK ; bandeau cookies désormais détecté (texte + bouton « Rejeter ») et masqué |
| YouTube | ✅ OK | structure OK ; page `consent.youtube.com` (profil neuf) gérée par clic auto « Tout refuser » |
| JeuxVideo, leboncoin, Reddit, Anime-Sama | ⚠️ bot-block | Cloudflare / « Prove your humanity » en headless — **pas lié à l'extension**, à retester en navigation réelle |

## Bugs trouvés et corrigés pendant le bilan

- v1.1.13 : EasyList cosmétique limité à la page principale (iframes lecteur/chat protégées).
- v1.1.15 : anti-auto-masquage (`ariadblock-*`) + allow scripts pub pour hébergeurs de lecteurs (détection `vidmolyadblocktest`).
- v1.1.16 : plus de voiles noirs cookies (pas de modales génériques, mur de consentement ciblé, balayage basé sur le texte).
- v1.1.17 : détection textuelle universelle des bandeaux cookies (texte consentement + bouton rejeter).

## Limites connues

- Sites avec anti-bot Cloudflare non testables en headless → à valider en navigation réelle.
- Twitch : pubs SSAI non supprimables du flux en MV3 (voile masqué + son coupé ; passthrough total via le toggle anti-détection).
