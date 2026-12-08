# AriAdblock v1.4.5 — « Twitch : zéro patch monde page (fix écran noir) »

Symptôme constaté : la page Twitch devenait **noire au chargement** — le wrapper
`window.Worker` (réécriture de blobs) faisait planter le bootstrap de Twitch.

Décision : sur Twitch, le page-hook ne patch **plus rien** dans le monde MAIN
(ni `window.open`, ni `fetch`/`XHR`, ni `Worker`) → page toujours stable, aucune
détection possible. Le contournement des pubs passe exclusivement par le
content script (monde isolé) : **mute + masquage de l'overlay + badge**.
`stripAdSegments` reste dans le code et testé (sandbox 10/10 PASS) pour usage futur.

---

# AriAdblock v1.4.4 — « Détection du worker IVS par son source (blob: URL) »

Le hook Worker ne se déclenchait jamais : Twitch crée le wasmworker IVS via une
**blob: URL**, donc filtrer sur l'URL ne matchait rien. Corrigé :

- On lit le **source** de chaque worker (blob: ou http(s) same-origin, XHR synchrone)
  et on injecte le shim uniquement si le source contient `wasmworker` / `amazon-ivs`.
- Les workers non-IVS sont laissés tels quels.
- Sandbox : 13/13 tests, dont « worker IVS en blob: réécrit » et « worker normal intact ».

---

# AriAdblock v1.4.3 — « Garde bord live (anti-stall) »

La console montrait `Playhead stalling` : le strip pouvait retirer le **dernier
segment live** de la playlist, ce qui fait bloquer le player (écran noir /
buffering infini). Port de la garde `isLastSegmentLive` de vaft :

- Si le dernier `#EXTINF` de la playlist contient `,live`, la playlist n'est **pas**
  modifiée (le strip n'est appliqué que sur les playlists VOD / non-live).
- Sandbox : 11/11 tests (dont « playlist live non strippée »).

---

# AriAdblock v1.4.2 — « Hook du WASM Worker IVS (vraie source des m3u8) »

Analyse de la console Twitch : le player **Amazon IVS** récupère les playlists m3u8
depuis un **WASM Worker** — le hook `fetch` de la page ne les voyait jamais.
Port de la technique `hookWorkerFetch` de vaft/TwitchAdSolutions :

- `window.Worker` est wrappé (avec `toString()` usurpé, anti-détection) ; le blob du
  wasmworker est réécrit pour déléguer ses requêtes `.m3u8` vers le thread principal
  (`FetchRequest`/`FetchResponse`).
- Le thread principal strippe les segments pub (`stitched-ad`, CUE-OUT/IN, PREFETCH)
  avant de rendre la playlist au worker.
- Clean-stream `player=embed` réservé à la playlist master ; médias = strip seul.
- Fallback content script conservé (mute + overlay masqué + badge).
- Sandbox : 10/10 tests (`tests/twitch-sandbox.mjs`).

---

# AriAdblock v1.4.1 — « Fix voile noir Twitch »

Analyse approfondie de TwitchAdSolutions (issues.md : « Long black screen during ads »)
et des alternatives (TTV Ad Mute, ttv_adEraser, Purple AdBlock) :

- **Cause du voile noir** : mélanger la variante `player=embed` avec la playlist média
  fait écran noir (le player perd ses segments). Corrigé : la variante propre n'est
  demandée que pour la playlist **MASTER** (`EXT-X-STREAM-INF`) ; les playlists média
  sont simplement strippées.
- **Masquage total du voile** : pendant une pub détectée, `html[data-ari-ad]` neutralise
  tout overlay du player (`opacity:0`, sans pointeur) — plus de voile noir visible.
- Mute + badge conservés (fallback indétectable).

---

# AriAdblock v1.4.0 — « Intégration de TwitchAdSolutions (strip/vaft) »

Port du projet communautaire **TwitchAdSolutions** (strip/vaft) dans le page-hook, actif uniquement sur Twitch avec le toggle ON :

- **Strip des playlists m3u8** : segments `stitched-ad` et blocs `CUE-OUT/CUE-IN` retirés, lignes `PREFETCH` vidées, URLs de tracking de l'overlay neutralisées (`X-TV-TWITCH-AD-URL` → twitch.tv).
- **Clean-stream (technique vaft)** : si la playlist contient des pubs, on tente d'abord la variante `player=embed` de l'URL usher (souvent sans pub) avant de stripper.
- **Anti-détection renforcée** : `window.open` jamais patché sur Twitch ; `fetch`/`XHR.send` patchés avec `toString()` usurpé ("[native code]").
- Fallback content script conservé : mute + masquage overlay + badge pour les pubs SSAI non strippables.
- Sandbox mise à jour : 9/9 tests (`tests/twitch-sandbox.mjs`).

---

# AriAdblock v1.3.5 — « Toggle Twitch autonome »

- **Bug** : le bloqueur Twitch exigeait `blockAds` (toggle « Publicités ») — avec Publicités OFF et only le toggle Twitch ON, rien ne démarrait (vu en capture : compteurs à 0). Corrigé : le bloqueur Twitch est piloté par `twitchAdSkip` seul.
- Recherche de la `<video>` plus robuste (Shadow DOM + light DOM en fallback) pour le mute des pubs SSAI.

---

# AriAdblock v1.3.4 — « Twitch : zéro détection anti-adblock »

Retours sandbox (tests/twitch-sandbox.mjs, 8/8 PASS) après signalement de l'anti-adblock :

- **Plus aucun patch de `fetch`/`XHR`/`window.open` dans le monde MAIN sur Twitch** : un `fetch` modifié est détectable via `toString()` ("[native code]") et déclenchait l'anti-adblock. Le hook page n'y touche plus à rien.
- **Zéro requête bloquée côté Twitch** en mode toggle : les règles de session autorisent aussi `ads.twitch.tv`, `amazon-adsystem.com`, `supervisor.ext-twitch.tv` (un `ERR_BLOCKED_BY_CLIENT` sur un domaine pub est détecté par Twitch).
- Le contournement des pubs SSAI passe exclusivement par le content script (monde isolé, indétectable) : mute + masquage de l'overlay + badge.
- `tests/twitch-sandbox.mjs` : vérifie que window.open/fetch/XHR restent natifs sur twitch.tv, que window.open est bien patché ailleurs, et que le nettoyage m3u8 (CUE-OUT/IN, stitched) fonctionne.

---

# AriAdblock v1.3.3 — « Fix activation Twitch + popup de connexion »

- **Bug principal** : `twitchProtect` (toujours true par défaut) désactivait tout le content script sur Twitch → le bloqueur pub ne démarrait jamais. Corrigé : le mode « saut m3u8 » (`twitchAdSkip`) laisse le content script actif ; le mode legacy n'est actif que si `twitchAdSkip` est OFF.
- Le timer Twitch détecte la pub **avant** de chercher la `<video>` (le player Amazon IVS la cache dans un Shadow DOM profond) puis mute toutes les vidéos trouvées.
- **Popup de connexion Twitch** : garde ajoutée dans `hideCookieBanners` — aucun masquage d'élément contenant un champ mot de passe ou un texte « connexion / log in / sign up ».

---

# AriAdblock v1.3.2 — « Twitch SSAI : détection/mute corrigés »

Correctifs pour les pubs Twitch insérées côté serveur (SSAI), où le flux pub est
stitché dans la vidéo (le nettoyage m3u8 ne s'applique qu'aux pubs client-side) :

- Détection des overlays pub **à travers le Shadow DOM** du player (`deepQueryAll`)
  + repli par texte « Publicité (0:09) » dans tout le lecteur.
- **Mute de toutes les `<video>`** (y compris Shadow DOM) + `volume = 0` pendant la pub,
  restauration propre à la fin.
- Masquage renforcé : countdown, label, bannières animées, CTA « En savoir plus » de l'overlay pub.

---

# AriAdblock v1.3.1 — « UI simplifiée »

La popup passe de 7 à 5 toggles, sans contradictions possibles :

- **YouTube (pubs + sponsors)** : un seul toggle pilote pubs vidéo et segments SponsorBlock.
- **Twitch (saut des pubs m3u8)** : un seul toggle Twitch ; l'ancien mode « anti-détection » (allow-all) n'est plus exposé dans l'UI.
- Suppression des toggles « Segments sponsorisés » et « Twitch (anti-détection) » séparés.

---

# AriAdblock v1.3.0 — « Twitch : saut des pubs sans allow-all »

Nouveau mode Twitch basé sur l'étude de uBlock Origin / uBOL / Brave (scriptlets + réécriture de contenu) :

- **Nettoyage des playlists m3u8 dans le contexte page** (`lib/page-hook.js`) : les segments pub (marqueurs SCTE-35 `#EXT-X-CUE-OUT`/`CUE-IN`, URLs « stitched »/ad) sont retirés de la playlist HLS avant parsing par le lecteur — aucune requête bloquée, donc indétectable par l'anti-adblock.
- **Règles réseau ciblées** au lieu du passe-tout : seuls `gql.twitch.tv` et `ttvnw.net` (pipeline lecteur) sont autorisés en session ; `ads.twitch.tv` et le reste restent bloqués par le ruleset statique.
- **Nouveau toggle** dans la popup : « Sauter les pubs Twitch (m3u8) » (`twitchAdSkip`, activé par défaut). L'ancien mode « anti-détection » (allowAllRequests) reste disponible via le toggle Twitch existant.
- Le page-hook n'est plus ignoré sur Twitch : il ne patch `window.open` que hors Twitch.

---

# AriAdblock v1.2.0 — « Performance & benchmark »

Basé sur l'étude (reverse engineering) de uBlock Origin, Brave (adblock-rust) et uBlock Origin Lite :

- **Benchmark comparatif** inclus (`tests/benchmark.mjs`, rapport dans `BENCHMARK.md`) : scan naïf vs index par tokens (uBlock/Brave) vs simulation DNR sur 50k règles EasyList et 100k requêtes.
- **Cosmétiques accélérés** : une seule feuille de style injectée (`#ariadblock-cosmetic`) applique les ~8000 sélecteurs EasyList + filtres perso via le moteur CSS natif, au lieu d'une boucle JS par élément.
- **Ruleset élargi** : +9 domaines de pistage/pub (googletagmanager, chartbeat, mixpanel, adskeeper, zedo, smartadserver, adsafeprotected, moatads, serving-sys, 2mdn, adition, propellerads) → 76 règles statiques.
- Le matching réseau reste délégué au DNR natif de Chrome (stratégie la plus rapide en production).

---

# AriAdblock v1.1.0 — « Interface retravaillée »

Amélioration de l'interface de l'extension :

- **Plus aucun emoji** dans la popup, la page d'options et le badge Twitch : remplacés par des **icônes SVG inline** (bouclier, cookie, lecture, étiquette, redirect, cible, réglages, etc.).
- **Boutons agrandis** : padding et police augmentés dans la popup et les options, popup élargie (320 → 348 px), icônes intégrées dans les boutons d'action.
- Identifiants visuels colorés par catégorie dans la liste des réglages.

---

# AriAdblock v1.0.0 — « Release inaugurale »

Première version publique. Bloqueur de publicités, cookies, redirects et segments sponsorisés, en Manifest V3.

## Fonctionnalités

- **Publicités** : 59 règles réseau statiques + EasyList/EasyPrivacy en règles dynamiques (mise à jour auto 24 h), filtrage cosmétique intelligent (protection des lecteurs vidéo, Shadow DOM, rôles ARIA, restauration auto).
- **YouTube** : saut des pubs vidéo (« Ignorer » auto, avance rapide), fermeture des dialogues (« Vous êtes déconnecté »), masquage des éléments sponsorisés.
- **SponsorBlock** : saut automatique des segments sponsorisés par les vidéastes via l'API hachée (SHA-256, privacy) + marqueurs verts sur la barre de progression.
- **Cookies** : masquage des CMP majeurs, clic auto sur « Tout refuser » / « Essential cookies only », déblocage du scroll (html/body + wrappers).
- **Redirects & interstitiels** : 27 domaines de redirecteurs bloqués au réseau, pop-ups fermés (contextualisé streaming), `window.open` filtré, clics auto sur « Passer l'annonce ».
- **Twitch** : détection des pubs SSAI → son coupé + badge visuel pendant la pub.
- **Sélecteur d'éléments** (mode pipette) pour créer ses propres filtres par site.
- **Stats** par page et globales + page d'options (whitelist, filtres perso, gestion EasyList).

## Installation

1. Télécharger `AriAdblock-store.zip` dans les assets de cette release, le dézipper.
2. `chrome://extensions/` → Mode développeur → « Charger l'extension non empaquetée » → sélectionner le dossier.
3. Firefox : `about:debugging` → « Charger un module temporaire » → `manifest.json`.

## Mobile

Android : installer sur **Kiwi Browser** (Chromium, supporte les extensions MV3) via le même zip. Voir `PUBLICATION.md`.

## Roadmap

- Portage Firefox pour Android (MV2), version iOS Safari (Content Blocker), plus de catégories SponsorBlock.

---

# AriAdblock v1.0.1

## 🐛 Correctifs

- **Twitch / voiles noirs** : le conteneur plein écran du mur de consentement est désormais masqué avec le bandeau (fini le voile sombre résiduel) ; si le blocage cookies est désactivé, tout ce qui avait été masqué est **restauré automatiquement** (plus besoin de recharger).
- **CineRegal / portails pub** : pop-up « Ouvrir une publicité » autorisé lors d'un vrai clic (la progression du site s'incrémente), puis fermé automatiquement 2 s après ; fermeture agressive des onglets pub retardée de 2,5 s côté background.

# AriAdblock v1.1.2

## 🐛 Correctif

- **Twitch page noire** : le passage cosmétique EasyList est désormais désactivé sur Twitch et YouTube (ses sélecteurs génériques masquaient le conteneur racine de l'appli). Si on désactive « Publicités », tout ce qui avait été masqué est restauré immédiatement.

# AriAdblock v1.1.3

## 🐛 Correctif

- **Twitch écran noir** : la sonde anti-adblock de Twitch (`aax-*.amazon-adsystem.com/x/px/TWILIGHT_BLOCKER_PROBE`) est désormais autorisée (règle allow prioritaire) pour que Twitch ne détecte plus le bloqueur ; les vraies requêtes pub `edge.ads.twitch.tv` restent bloquées.

# AriAdblock v1.1.4

## 🐛 Correctif

- **Voile noir Twitch pendant les pubs** : masquage dédié de l'overlay `player-overlay-background` (voile sombre affiché pendant les pubs SSAI / détection adblock), via une règle CSS injectée sur twitch.tv, indépendante de la protection lecteur.

# AriAdblock v1.1.5

## 🐛 Correctif

- **Twitch écran noir (cause racine)** : les endpoints pub du lecteur (`edge.ads.twitch.tv`, `ads.twitch.tv`) sont désormais **autorisés** (règles allow prio 100) — les bloquer faisait planter le player Amazon IVS (écran noir) même avec tous les toggles off, car le master active les règles réseau. Les pubs restent neutralisées côté interface : voile `player-overlay-background` masqué + son coupé automatiquement.

# AriAdblock v1.1.6

## 🐛 Correctif

- **Cohérence master/toggles** : si « Publicités » est désactivé, plus aucune règle réseau n'est appliquée (rulesets statiques désactivés + règles EasyList dynamiques supprimées), même avec le master ON. « Tout décoché = aucun blocage », comme attendu. (Évite le voile noir Twitch quand tout est off mais le site reste « Bloqué ».)

# AriAdblock v1.1.7

## ✨ Nouveau toggle « Twitch (anti-détection) »

- Règles de session « allow » (prio 100) sur les domaines critiques du lecteur (`twitch.tv`, `gql.twitch.tv`, `ads.twitch.tv`, `ttvnw.net`, `amazon-adsystem.com`) : le player Amazon IVS ne plante plus (plus d'écran noir) et la sonde anti-adblock réussit.
- Règle statique « allow » ajoutée pour `gql.twitch.tv` (API interne, son blocage causait des erreurs player).
- Le voile `player-overlay-background` reste masqué et le son coupé pendant les pubs.

# AriAdblock v1.1.8

## 🐛 Correctif

- **Erreur « Rule with id 300000 does not have a unique ID »** : les mises à jour des règles de session (sites autorisés + protection Twitch) faisaient remove et add séparément, en concurrence → IDs dupliqués. Désormais : mutex de sérialisation + remove/add **atomiques** en un seul appel, et chaque gestionnaire ne touche que sa propre plage d'IDs.

# AriAdblock v1.1.9

## 🐛 Correctif

- **Twitch écran noir (détection DOM)** : sur twitch.tv, le hook `window.open` (page-hook.js) n'est plus injecté — un `window.open` modifié est détectable par Twitch/IVS (`window.open.toString()`) et déclenchait l'écran anti-adblock. La protection Twitch reste 100 % réseau (domaines critiques autorisés + sonde + voile masqué + son coupé).

# AriAdblock v1.1.10

## 🐛 Correctifs

- **Anime Sama — interface shadowbox** : la protection du lecteur traverse désormais les frontières du Shadow DOM (via `getRootNode().host`) lors de la remontée d'ancêtres → plus aucun contrôle du lecteur masqué.
- **Anime Sama — redirects lents à fermer** : délais de fermeture des pop-ups pub ramenés à 1,2 s (hook page + background), la validation des portails type CineRegal se fait à l'ouverture du pop-up.

# AriAdblock v1.1.11

## 🧪 Bilan de tests sandbox (Chrome headless + extension chargée)

- **Twitch** : page rendue correctement (header, recherche, live, vidéo, chat) — plus d'écran noir en conditions sandbox.
- **YouTube** : structure OK (header/sidebar conservés). Point mineur connu : la page `consent.youtube.com` (profil neuf uniquement) tente un clic auto sur « Tout refuser ».
- **Anime Sama** : non testable en headless (Cloudflare bloque les bots).

## 🐛 Correctifs

- **Chat dodo / shadowbox** : les protections (chat, commentaires, masthead, lecteur) traversent désormais les frontières du Shadow DOM (`closestShadow` via `getRootNode().host`) → plus d'images/éléments d'interface masqués dans les shadow roots.
- **Consentement** : sélecteurs renforcés (`consent-banner`, dialogues modaux) + clic auto « Tout refuser » sur les pages `consent.youtube.com` / `consent.google.com`.

# AriAdblock v1.1.12

## 🐛 Correctif Twitch (définitif)

- Le toggle **« Twitch (anti-détection) »** agit maintenant comme un « Autorisé » complet sur twitch.tv : règle de session `allowAllRequests` (aucune requête bloquée) **et** le content script ne touche plus du tout à la page (plus de style injecté, plus de hook). Résultat : aucun signal détectable par Twitch/IVS → plus de voile noir, quoi que soient les autres toggles.

# AriAdblock v1.1.13

## 🧪 Analyse d'une page Anime Sama sauvegardée (HTML complet)

- Lecteur = **JW Player** en iframe (`jwplayer`, `jw-controlbar`, `jw-progress`) : aucun sélecteur maison ne matche, les classes UI sont protégées.
- Chat « dodo » = iframe cross-origin chargée en dynamique.
- **Correctif** : le passage cosmétique EasyList ne s'applique plus que dans la **page principale** (`window === window.top`) — les iframes (lecteurs, chat) ne sont plus touchées par les milliers de sélecteurs génériques → plus de contrôles ni d'images de chat masqués.

# AriAdblock v1.1.15

## 🐛 Correctifs (diagnostic via mode debug)

- **Auto-masquage** : l'extension masquait sa propre balise `<style id="ariadblock-cookies">` (match `[id*="cookie"]`) → les IDs `ariadblock-*` sont désormais exclus du masquage.
- **Barre de progression lecteur disparue** : le lecteur (ansembed/vidmoly, test `vidmolyadblocktest`) détecte l'adblock quand ses scripts pub sont bloqués et masque ses contrôles → les domaines pub (`googlesyndication`, `doubleclick`, `googleadservices`, `amazon-adsystem`) sont **autorisés quand l'initiateur est un hébergeur de lecteur connu** (ansembed.net, voe.sx, earnvids.tv, vidmoly, vidcloud, streamtape, dood, uptomega, sendvid).

# AriAdblock v1.1.16

## 🐛 Correctif majeur : voiles noirs liés au consentement cookies

- Suppression du sélecteur trop large `div[role="dialog"][aria-modal="true"]` (masquait n'importe quelle modale).
- La remontée « parent plein écran » ne masque plus que les vrais murs de consentement (fixe/absolute, plein écran, ≤ 4 enfants, texte cookies, pas de vidéo) — plus jamais la racine de l'appli.
- Le balayage des voiles sombres ne se fie plus à la couleur : uniquement les overlays plein écran **contenant un texte de consentement**. Fini les écrans noirs sur les applis à fond sombre.

# AriAdblock v1.1.17

## 🐛 Correctif (détecté en analysant la vraie page Twitch)

- Le bandeau de consentement Twitch est une **boîte centrée** (pas un overlay plein écran) : la détection par sélecteurs ne le trouvait jamais. Nouvelle détection textuelle : le plus petit div au texte « cookies/consentement » **contenant un bouton « Rejeter »** → clic auto + masquage + masquage du voile fixe plein écran au-dessus. Fonctionne quel que soit le CMP.

# AriAdblock v1.1.18

## 🐛 Correctif (vu sur CineRegal)

- **Page noire quand « Consentement cookies » est ON** : la détection textuelle des bandeaux (v1.1.17) masquait l'ancêtre « fixe plein écran » sans vérifier que c'est un vrai mur de consentement → sur CineRegal, la racine de l'appli était masquée → page noire. Désormais l'ancêtre n'est masqué que s'il a ≤ 4 enfants directs ET un texte de consentement (jamais la racine de l'appli).

# AriAdblock v1.1.19

## 🐛 Correctif (CineRegal toujours noir avec cookies ON)

- Le **CSS cookies injecté** masquait d'un coup tous les `[class*="cookie"]` / `[class*="consent"]` — sur CineRegal, un conteneur de layout porte une telle classe → page noire. Désormais le CSS ne contient que les sélecteurs **spécifiques** (IDs de CMP connus), et les sélecteurs génériques ne sont appliqués qu'en JS avec une garde « ressemble à un bandeau » (jamais un conteneur plein écran avec +4 enfants, jamais avec une vidéo).

# AriAdblock v1.1.20

## 🐛 Correctif : portail « Ouvrir une publicité » de CineRegal (clics « bizarres », onglets pub qui restent ouverts / chargent la page)

- **Pop-ups same-domain avec chemin de portail** (`/redirect`, `/out`, `/pub`, `/click`…) : jusqu'ici, un portail servi par le même domaine que la page (CineRegal) n'était jamais fermé → l'onglet pub s'ouvrait, chargeait la page pub, et n'était fermé qu'après la redirection. Désormais : fermeture auto après **1,2 s** (le temps que le portail valide la progression « ouvrir une publicité »), dans `background.js` (onglet) ET dans `page-hook.js` (`window.close()` de secours).
- **Portails de streaming** : la fermeture agressive cross-domain s'applique désormais aussi aux hôtes type `cineregal`, `cinem…`, `lecteur`, `player`, `vostfr` (regex `STREAMING_OPENER` élargie) → toute pub cross-domain ouverte depuis ces sites est fermée après 1,2 s, même si le domaine pub est inconnu.
- Hors clic utilisateur, les `window.open` vers ces chemins de portail same-domain sont carrément **bloqués**.
