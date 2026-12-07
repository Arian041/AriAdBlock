# Publication d'AriAdblock — desktop & mobile

## 1. GitHub (à faire de ton côté)

Le dépôt local est initialisé et commité dans `D:\Mistral\AriAdblock`.

```bash
cd D:\Mistral\AriAdblock
git remote add origin https://github.com/<ton-compte>/AriAdblock.git
git branch -M main
git push -u origin main
```

**Attention** — Je ne pousse rien moi-même : il me faut ton autorisation explicite + l'URL du dépôt.
Licence recommandée : `LICENSE` MIT ou GPL-3.0 (à ajouter avant publication).

## 2. Chrome Web Store (desktop)

Pré-requis : compte Google développeur (5 $ einmalig), validation du domaine si demandé.

1. Créer `AriAdblock-store.zip` (déjà prêt à la racine du projet, hors `.git`/`_metadata`).
2. Ouvrir [chrome.google.com/webstore/devconsole](https://chrome.google.com/webstore/devconsole), importer le zip.
3. Fiche store : titre, description courte/longue, captures 1280×800, catégorie « Productivity », icône 128 px.
4. Onglet « Privacy » : déclarer `declarativeNetRequest`, `storage`, `scripting`, `alarms` + URLs hôtes `<all_urls>` ; cocher « bloque la publicité ».
5. Soumettre pour review (quelques jours).

**Attention** — Manifest V3 est obligatoire côté store. Firefox : même code, `about:debugging` ou AMO (compte Mozilla, review plus longue).

## 3. Mobile (Android / iOS)

| Option | Comment | Limites |
|---|---|---|
| **Kiwi Browser** (recommandé) | Navigateur Chromium Android qui charge les extensions Chrome MV3 → installer le zip via `chrome://extensions` | **OK** — DNR + content scripts fonctionnent presque à l'identique |
| **Firefox pour Android** | Extensions supportées, mais **MV2 surtout** ; notre MV3 ne passera pas tel quel | **Attention** — nécessiterait un portage MV2 (webRequest) conséquent |
| **Brave Android / Samsung Internet** | Shields intégrés, pas d'extensions custom | **Non** — notre extension non installable |
| **iOS** | Safari + extension via Xcode (Content Blocker API) | **Non** — architecture totalement différente (pas de DNR, pas de JS content script) → gros portage |
| **App hybride (Capacitor)** | WebView + listes de filtres en content blocker Safari-style | **Attention** — pas de SponsorBlock interactif, pas de sélecteur d'éléments |

**Recommandation mobile réaliste** : publier le guide « installer AriAdblock sur Kiwi Browser (Android) » — aucune refonte nécessaire. Une vraie app iOS/Safari ou un portage Firefox-Android MV2 sont des projets à part.

## 4. Ce que je peux / ne peux pas faire

- **OK** — Dépôt git local, commits, branches, package zip, doc, tests de validation.
- **OK** — Te guider pas à pas pour GitHub / Chrome Web Store / AMO.
- **Non** — Créer tes comptes, payer les 5 $, signer, pousser sur GitHub, soumettre au store (tes identifiants + autorisation requise).
- **Non** — Porter sur iOS Safari ou Firefox-Android MV2 moi-même sans un vrai projet dédié (budget temps conséquent).
