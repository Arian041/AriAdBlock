# AriAdblock — Bloque pubs, YouTube & cookies

Extension de navigateur (Manifest V3) qui bloque :

- 🚫 **Toutes les publicités** (réseau + éléments de page)
- ▶️ **Les pubs YouTube** (saut automatique, masquage des bannières sponsorisées)
- 🍪 **Les demandes de consentement aux cookies** (masquage + clic automatique sur « Tout refuser »)
- 🔀 **Les pages de redirect / interstitielles** (sites de streaming : adf.ly, Linkvertise, countdowns, boutons « Continuer » cliqués automatiquement, meta-refresh neutralisés)
- 💰 **Les segments sponsorisés YouTube** (SponsorBlock via API hachée SHA-256 : saut auto + marqueurs verts sur la barre de progression)
- 📜 **EasyList + EasyPrivacy** en règles dynamiques (mise à jour auto toutes les 24 h)
- 🎯 **Sélecteur d'éléments** (mode pipette depuis la popup) pour créer ses propres filtres par site
- 📊 **Stats globales + page d'options** (whitelist, filtres perso, compteurs)

## Installation (mode développeur)

### Chrome / Edge / Brave
1. Ouvrir `chrome://extensions/`
2. Activer le **Mode développeur** (coin supérieur droit)
3. Cliquer sur **« Charger l'extension non empaquetée »**
4. Sélectionner le dossier `AriAdblock`

### Firefox
1. Ouvrir `about:debugging#/runtime/this-firefox`
2. Cliquer sur **« Charger un module temporaire »**
3. Sélectionner le fichier `manifest.json` du dossier

## Utilisation

- Cliquer sur l'icône **AriAdblock** dans la barre d'outils pour ouvrir le panneau :
  - Interrupteur général (marche/arrêt)
  - Bloquer / autoriser le **site actuel**
  - Activer/désactiver chaque catégorie : pubs, cookies, YouTube, redirects
  - Compteurs de ce qui a été bloqué sur la page
- Aucune configuration requise : tout est actif par défaut.

## Architecture & performance

| Couche | Rôle | Pourquoi c'est performant |
|---|---|---|
| `filters/ruleset.json` | Blocage réseau des pubs via `declarativeNetRequest` | Filtrage natif par le navigateur, zéro coût JS |
| `filters/redirect_ruleset.json` | Blocage réseau des domaines de redirect (27 domaines) | Idem, activé/désactivé selon le réglage |
| `content/content.js` | Filtres cosmétiques, cookies, YouTube, redirects | `MutationObserver` étranglé (150 ms), `setInterval` YouTube à 250 ms, redirect à 400 ms, CSS injecté une seule fois |
| `background.js` | Règles de session pour les sites autorisés, statistiques | Règles déclaratives, pas d'écoute d'événements réseau |
| `popup/` | Interface de contrôle | Lecture unique du `storage` à l'ouverture |

## Fichiers

```
AriAdblock/
├── manifest.json          # Manifest V3
├── background.js          # Service worker (règles de session + stats)
├── lib/filters.js         # Listes de filtres partagées
├── content/
│   ├── content.js         # Content script (cosmétique, cookies, YouTube)
│   └── content.css        # Règles cosmétiques de base
├── filters/
│   ├── ruleset.json           # Règles réseau pubs (50 règles)
│   └── redirect_ruleset.json  # Règles réseau redirects (27 domaines)
├── popup/                 # Interface (HTML/CSS/JS) + sélecteur d'éléments
├── options/               # Page d'options (stats, whitelist, filtres perso, EasyList)
├── icons/                 # Icônes 16/48/128
└── _locales/fr/           # Localisation française
```
