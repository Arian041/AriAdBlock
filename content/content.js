/* AriAdblock — content script
   - Filtre cosmétique des éléments publicitaires
   - Bloque les bannières de consentement cookies (cache + clic "Tout refuser")
   - YouTube : saute les pubs vidéo, masque les bannières et éléments sponsorisés
   Optimisé : MutationObserver étranglé, pas de boucle infinie. */
"use strict";

(() => {
  const F = self.ARI_FILTERS || {};
  const host = location.hostname;
  const isYouTube = /(^|\.)youtube\.com$/.test(host) || /(^|\.)youtube-nocookie\.com$/.test(host);
  const isTwitch = /(^|\.)twitch\.tv$/.test(host);
  // Calculé dynamiquement : YouTube est une SPA, le pathname change sans rechargement
  const isYouTubeWatch = () => isYouTube && /\/watch/.test(location.pathname);

  // Hook monde MAIN : bloque window.open vers les domaines pub/redirect AVANT les scripts de la page.
  // Le hook est injecté partout (y compris Twitch) : sur Twitch il ne patch PAS
  // window.open (détectable) mais peut nettoyer les playlists m3u8 (voir data-ari-twitch-skip).
  try {
    const s = document.createElement("script");
    s.src = chrome.runtime.getURL("lib/page-hook.js");
    s.onload = () => s.remove();
    (document.head || document.documentElement).appendChild(s);
  } catch (e) { /* ignore */ }

  // Flag lu par le page-hook (monde MAIN) pour activer le nettoyage m3u8 sur Twitch.
  function syncTwitchSkipFlag() {
    const on = isTwitch && state.enabled && state.blockAds && state.twitchAdSkip;
    document.documentElement.dataset.ariTwitchSkip = on ? "1" : "0";
  }

  // ---------- État lu depuis le stockage (une seule lecture, puis écoute des changements) ----------
  const state = {
    enabled: true,
    blockAds: true,
    blockCookies: true,
    blockYouTube: true,
    blockRedirects: true,
    blockSponsor: true,
    twitchProtect: true,
    twitchAdSkip: true,
    debugLog: false,
    siteDisabled: false
  };

  chrome.storage.sync.get(
    { enabled: true, blockAds: true, blockCookies: true, blockYouTube: true, blockRedirects: true, blockSponsor: true, twitchProtect: true, twitchAdSkip: true, debugLog: false, disabledSites: [] },
    (cfg) => {
      state.enabled = cfg.enabled;
      state.blockAds = cfg.blockAds;
      state.blockCookies = cfg.blockCookies;
      state.blockYouTube = cfg.blockYouTube;
      state.blockRedirects = cfg.blockRedirects;
      state.blockSponsor = cfg.blockSponsor;
      state.twitchProtect = cfg.twitchProtect;
      state.twitchAdSkip = cfg.twitchAdSkip;
      state.debugLog = cfg.debugLog;
      state.siteDisabled = (cfg.disabledSites || []).includes(host);
      syncTwitchSkipFlag();
      applyState();
    }
  );

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    let dirty = false;
    for (const k of ["enabled", "blockAds", "blockCookies", "blockYouTube", "blockRedirects", "blockSponsor", "twitchProtect", "twitchAdSkip", "debugLog"]) {
      if (changes[k]) { state[k] = changes[k].newValue; dirty = true; }
    }
    if (changes.disabledSites) {
      state.siteDisabled = (changes.disabledSites.newValue || []).includes(host);
      dirty = true;
    }
    if (dirty) { syncTwitchSkipFlag(); applyState(); }
  });

  // ---------- Masquage cosmétique intelligent (JS, pas CSS pur) ----------
  // Règle d'or : on ne masque jamais un élément qui contient une vidéo NI aucun
  // élément situé dans l'arbre d'un lecteur (barre de progression, boutons
  // plein écran, etc. sont des frères de la <video>, pas ses parents).
  function ci(sel) {
    // Rend les sélecteurs d'attributs insensibles à la casse ([class*="x" i])
    return sel.replace(/\[(class|id|data-a-target|data-test-selector)\*="([^"]+)"\]/g, '[$1*="$2" i]');
  }

  let uiRe = null;
  try { uiRe = new RegExp(F.uiProtectedPattern || "a^", "i"); } catch (e) { uiRe = null; }

  // querySelectorAll qui traverse aussi les Shadow DOM (lecteurs modernes)
  // Plafonné en nombre de shadow roots pour rester fluide sur les grosses pages
  function deepQueryAll(sel, root) {
    root = root || document;
    const out = [];
    let shadowCount = 0;
    const MAX_SHADOW = 300;
    const walk = (node) => {
      try { node.querySelectorAll(sel).forEach((el) => out.push(el)); } catch (e) {}
      if (shadowCount >= MAX_SHADOW) return;
      try {
        node.querySelectorAll("*").forEach((el) => {
          if (el.shadowRoot && shadowCount < MAX_SHADOW) {
            shadowCount++;
            try { el.shadowRoot.querySelectorAll(sel).forEach((x) => out.push(x)); } catch (e) {}
            walk(el.shadowRoot);
          }
        });
      } catch (e) {}
    };
    walk(root);
    return out;
  }

  function playerRoots() {
    const roots = [];
    deepQueryAll("video").forEach((v) => {
      // Remonte jusqu'au conteneur "player" ; à défaut, protège 4 niveaux au-dessus
      // de la vidéo (les contrôles sont souvent des frères du conteneur vidéo)
      let root = v.closest('[class*="player" i], [id*="player" i], [data-a-target*="player" i], [class*="lecteur" i], [id*="lecteur" i], [class*="video" i], [id*="video" i]');
      if (!root) {
        root = v.parentElement;
        while (
          root &&
          root !== document.body &&
          root.clientWidth < window.innerWidth * 0.95 &&
          root.clientHeight < window.innerHeight * 0.95
        ) {
          // Traverse aussi les frontières du Shadow DOM (via le host)
          const parent = root.parentElement || (root.getRootNode && root.getRootNode().host);
          if (!parent) break;
          root = parent;
        }
      }
      if (root) roots.push(root);
    });
    return roots;
  }

  let cosmeticTimer = null;
  let easylistTimer = null;
  const hiddenEls = [];
  // Filtres cosmétiques externes : EasyList (storage.local) + filtres perso par site
  let easylistCosmetic = [];
  let customCosmetic = [];
  // Feuille de style unique injectée dans le <head> : le moteur CSS natif du
  // navigateur applique les sélecteurs (O(1) par sélecteur, DOM dynamique géré
  // nativement) — bien plus rapide qu'une boucle JS par élément (technique
  // uBlock Origin / Brave cosmetic cache).
  let cosmeticStyle = null;
  function injectCosmeticStyle() {
    if (!state.blockAds) { removeCosmeticStyle(); return; }
    // EasyList + filtres perso uniquement : les sélecteurs internes (F.*)
    // restent traités en JS car ils nécessitent les gardes isProtected().
    // On exclut Twitch/YouTube et les iframes cross-origin (page noire sinon).
    if (isTwitch || isYouTube || window !== window.top) { removeCosmeticStyle(); return; }
    const sels = [...easylistCosmetic.slice(0, 8000), ...customCosmetic].map(ci).filter(Boolean);
    if (!sels.length) { removeCosmeticStyle(); return; }
    if (!cosmeticStyle) {
      cosmeticStyle = document.createElement("style");
      cosmeticStyle.id = "ariadblock-cosmetic";
      (document.head || document.documentElement).appendChild(cosmeticStyle);
    }
    const css = sels.join(",\n") + "{display:none !important;}\n";
    if (cosmeticStyle.textContent !== css) cosmeticStyle.textContent = css;
  }
  function removeCosmeticStyle() {
    if (cosmeticStyle) { cosmeticStyle.remove(); cosmeticStyle = null; }
  }
  function loadExtraCosmetic() {
    chrome.storage.local.get(["easylistCosmetic"], ({ easylistCosmetic: el }) => {
      easylistCosmetic = el || [];
      injectCosmeticStyle();
    });
    chrome.storage.sync.get(["customFilters"], ({ customFilters }) => {
      customCosmetic = (customFilters && customFilters[host]) || [];
      injectCosmeticStyle();
    });
  }
  loadExtraCosmetic();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.easylistCosmetic) loadExtraCosmetic();
    if (area === "sync" && changes.customFilters) loadExtraCosmetic();
  });
  // closest() qui traverse les frontières du Shadow DOM (via getRootNode().host)
  function closestShadow(el, selector) {
    let node = el;
    while (node) {
      try { if (node.matches && node.matches(selector)) return node; } catch (e) {}
      const parent = node.parentElement || (node.getRootNode && node.getRootNode().host);
      if (!parent || parent === node) break;
      node = parent;
    }
    return null;
  }

  function isProtected(el, roots) {
    if (!el.isConnected) return true;
    if (el === document.documentElement || el === document.body) return true;
    // Ne jamais masquer nos propres éléments (style ariadblock-*, badge…)
    if (el.id && el.id.indexOf("ariadblock-") === 0) return true;
    if (el.querySelector("video")) return true;
    if (roots.some((r) => r === el || r.contains(el))) return true;
    const cls = typeof el.className === "string" ? el.className : (el.getAttribute("class") || "");
    if (uiRe && uiRe.test((el.id || "") + " " + cls)) return true;
    const role = el.getAttribute && el.getAttribute("role");
    if (role === "slider" || role === "progressbar" || role === "button" || role === "scrollbar") return true;
    if (el.querySelector && el.querySelector('[role="slider"], [role="progressbar"]')) return true;
    if (closestShadow(el, '[class*="chat" i], [id*="chat" i], [class*="comment" i], [class*="message" i]')) return true;
    // En-tête / barre de recherche / menus des grosses plateformes : jamais masqués
    if (closestShadow(el,
      'ytd-masthead, #masthead, ytd-searchbox, #search-form, ytd-guide-renderer, ' +
      '[class*="masthead" i], [id*="masthead" i], [class*="searchbox" i], [id*="searchbox" i], ' +
      '[class*="topbar" i], [id*="topbar" i], [class*="navbar" i], [id*="navbar" i], header nav'
    )) return true;
    return false;
  }
  function smartHideCosmetic() {
    if (!state.blockAds) return;
    const roots = playerRoots();
    // Restauration : un élément masqué plus tôt qui est entre-temps devenu
    // protégé (lecteur chargé, vidéo arrivée…) est réaffiché
    for (let i = hiddenEls.length - 1; i >= 0; i--) {
      const el = hiddenEls[i];
      if (!el.isConnected) { hiddenEls.splice(i, 1); continue; }
      if (isProtected(el, roots)) {
        el.style.removeProperty("display");
        delete el.dataset.ariHidden;
        hiddenEls.splice(i, 1);
      }
    }
    applySelectors([...(F.cosmeticSelectors || []), ...customCosmetic], roots);
  }

  // Applique une liste de sélecteurs en UNE requête combinée (perf)
  function applySelectors(sels, roots) {
    const combined = sels.map(ci).join(",");
    if (!combined) return;
    let els;
    try { els = deepQueryAll(combined); } catch (e) { return; }
    els.forEach((el) => {
      if (el.dataset.ariHidden) return;
      if (isProtected(el, roots)) return;
      el.dataset.ariHidden = "1";
      el.style.setProperty("display", "none", "important");
      hiddenEls.push(el);
      if (state.debugLog) {
        console.info("[AriAdblock] masqué:", "<" + el.tagName.toLowerCase() + ">",
          "id=" + (el.id || "-"), "class=" + (typeof el.className === "string" ? el.className.slice(0, 80) : ""),
          "src=" + (el.currentSrc || el.src || "").slice(0, 80));
      }
    });
  }

  // Passe lente pour EasyList (milliers de sélecteurs) : toutes les 4 s
  function smartHideEasyList() {
    if (!state.blockAds || !easylistCosmetic.length) return;
    // Twitch / YouTube : les sélecteurs EasyList génériques peuvent masquer le
    // conteneur racine de l'appli → page noire. On s'en abstient sur ces sites.
    if (isTwitch || isYouTube) return;
    // Uniquement dans la page principale : dans les iframes cross-origin
    // (lecteurs JW/VOE, chat dodo…), EasyList peut masquer contrôles et images.
    if (window !== window.top) return;
    // On applique un sous-ensemble borné : au-delà, le coût de parsing dépasse le bénéfice
    applySelectors(easylistCosmetic.slice(0, 8000), playerRoots());
  }

  function startCosmeticHider() {
    if (cosmeticTimer) return;
    smartHideCosmetic();
    cosmeticTimer = setInterval(smartHideCosmetic, 1200);
    easylistTimer = setInterval(smartHideEasyList, 4000);
  }
  function stopCosmeticHider() {
    if (cosmeticTimer) { clearInterval(cosmeticTimer); cosmeticTimer = null; }
    if (easylistTimer) { clearInterval(easylistTimer); easylistTimer = null; }
    removeCosmeticStyle();
    // Restauration : si on désactive les pubs, tout ce qu'on a masqué est réaffiché
    for (const el of hiddenEls) {
      if (el.isConnected) {
        el.style.removeProperty("display");
        delete el.dataset.ariHidden;
      }
    }
    hiddenEls.length = 0;
  }

  // ---------- Bannières cookies ----------
  let cookieStyle = null;
  function injectCookieCSS() {
    if (cookieStyle || !state.blockCookies) return;
    cookieStyle = document.createElement("style");
    cookieStyle.id = "ariadblock-cookies";
    cookieStyle.textContent =
      (F.cookieCssSelectors || F.cookieBannerSelectors || []).map(ci).join(",\n") + "{display:none !important;}\n" +
      // Anti-verrouillage de scroll des CMP, quoi qu'ils fassent (style ou classe)
      "html, body{overflow:auto !important; position:static !important; height:auto !important; top:auto !important;}\n" +
      "[class*=\"no-scroll\"], [class*=\"overflow-hidden\"], [class*=\"modal-open\"]" +
      "{overflow:auto !important; position:static !important;}";
    (document.head || document.documentElement).appendChild(cookieStyle);
  }

  function removeCookieCSS() {
    if (cookieStyle) { cookieStyle.remove(); cookieStyle = null; }
  }

  // Restauration : quand le blocage cookies est désactivé, on réaffiche tout ce
  // qu'on avait masqué en inline (bandeaux, overlays, backdrops)
  function restoreCookieHiding() {
    document
      .querySelectorAll("[data-ari-handled], [data-ari-overlay], [data-ari-backdrop]")
      .forEach((el) => {
        el.style.removeProperty("display");
        delete el.dataset.ariHandled;
        delete el.dataset.ariOverlay;
        delete el.dataset.ariBackdrop;
      });
    consentDetected = false;
  }

  // Recherche heuristique d'un bouton "Tout refuser" dans une bannière visible
  function clickRejectButton(root) {
    const kw = F.rejectKeywords || [];
    const btns = (root || document).querySelectorAll(
      'button, [role="button"], a, input[type="button"], input[type="submit"], div[class*="button"]'
    );
    for (const b of btns) {
      const t = (b.innerText || b.value || b.getAttribute("aria-label") || "").toLowerCase().trim();
      if (t && kw.some((k) => t.includes(k))) {
        try { b.click(); return true; } catch (e) { /* ignore */ }
      }
    }
    return false;
  }

  // ---------- Compteurs (statistiques) ----------
  const counters = { ads: 0, cookies: 0, yt: 0, redirects: 0 };
  let countTimer = null;
  function reportCounts() {
    if (countTimer) return;
    countTimer = setTimeout(() => {
      countTimer = null;
      if (counters.ads || counters.cookies || counters.yt || counters.redirects) {
        try {
          chrome.runtime.sendMessage({
            type: "ariadblock:count",
            ads: counters.ads, cookies: counters.cookies, yt: counters.yt, redirects: counters.redirects
          });
        } catch (e) {}
        counters.ads = 0; counters.cookies = 0; counters.yt = 0; counters.redirects = 0;
      }
    }, 1000);
  }

  let consentDetected = false;
  function hideCookieBanners() {
    if (!state.blockCookies) return;
    // Page de consentement pleine page (consent.youtube.com, consent.google.com…)
    // : pas de bandeau à masquer, on clique directement sur « Tout refuser ».
    if (/^consent\.(youtube|google)\.com$/.test(host)) {
      if (!document.body.dataset.ariConsentClicked) {
        document.body.dataset.ariConsentClicked = "1";
        clickRejectButton(document);
      }
      return;
    }
    const sels = (F.cookieBannerSelectors || []).map(ci);
    for (const sel of sels) {
      document.querySelectorAll(sel).forEach((el) => {
        if (el.style.display === "none") return;
        // Garde : jamais un formulaire de connexion (champ mot de passe ou texte « connexion »)
        if (el.querySelector('input[type="password"]')) return;
        if (/connexion|se connecter|log ?in|sign ?up|inscription/i.test(el.innerText || "")) return;
        // Garde "ressemble à un bandeau" : jamais un conteneur d'appli
        // (plein écran avec beaucoup d'enfants, ou contenant une vidéo)
        if (!el.querySelector("video")) {
          const r = el.getBoundingClientRect();
          const bigApp = r.width >= window.innerWidth * 0.85 && r.height >= window.innerHeight * 0.85 && el.children.length > 4;
          if (bigApp) return;
        } else {
          return;
        }
        consentDetected = true;
        // On tente d'abord de cliquer sur "Tout refuser" à l'intérieur
        if (!el.dataset.ariHandled) {
          el.dataset.ariHandled = "1";
          clickRejectButton(el);
          counters.cookies++;
        }
        el.style.setProperty("display", "none", "important");
        el.removeAttribute("open");
        // Masque le conteneur plein écran UNIQUEMENT s'il ressemble vraiment à un
        // mur de consentement (fixe/absolute, plein écran, peu d'enfants, texte
        // cookies, pas de vidéo) — jamais la racine de l'appli (qui contient le
        // bandeau mais aussi tout le site).
        const CONSENT_TEXT = /cookie|consent|confidentialit|gdpr|donn[ée]es|privacy/i;
        let p = el.parentElement;
        for (let i = 0; i < 4 && p && p !== document.body; i++) {
          const cs = getComputedStyle(p);
          const r = p.getBoundingClientRect();
          const fullScreen = r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9;
          const looksLikeWall = (cs.position === "fixed" || cs.position === "absolute") && fullScreen &&
            !p.querySelector("video") && p.children.length <= 4 && CONSENT_TEXT.test(p.innerText || "");
          if (looksLikeWall) {
            if (!p.dataset.ariBackdrop) {
              p.dataset.ariBackdrop = "1";
              p.style.setProperty("display", "none", "important");
            }
            break;
          }
          p = p.parentElement;
        }
      });
    }
    // Nettoyage du verrouillage de scroll souvent imposé par les CMP
    // (style inline OU classes type no-scroll / overflow-hidden / position:fixed)
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      el.style.removeProperty("overflow");
      el.style.removeProperty("position");
      el.style.removeProperty("height");
      el.style.removeProperty("top");
      el.classList.remove("no-scroll", "overflow-hidden", "modal-open", "cookie-banner-open");
    }
    // Certains CMP verrouillent le scroll sur un div wrapper (#root, .app, etc.)
    // et pas sur html/body : on nettoie ces verrous uniquement si un bandeau
    // de consentement a été détecté, pour ne rien casser ailleurs.
    if (consentDetected) {
      document
        .querySelectorAll('[style*="overflow"], [class*="no-scroll"], [class*="overflow-hidden"], [class*="modal-open"]')
        .forEach((el) => {
          if (el === document.documentElement || el === document.body) return;
          if (el.querySelector("video")) return;
          el.style.removeProperty("overflow");
          el.style.removeProperty("position");
          el.style.removeProperty("height");
          el.style.removeProperty("top");
          el.classList.remove("no-scroll", "overflow-hidden", "modal-open", "cookie-banner-open");
        });
    }
    // Détection textuelle des bandeaux de consentement (aucun sélecteur requis,
    // ex. Twitch) : on cherche le PLUS PETIT div dont le texte parle de cookies
    // ET qui contient un bouton « refuser » → on clique, on masque, et on masque
    // aussi son ancêtre fixe plein écran (le voile). Limité à 800 divs (perf).
    {
      const CONSENT_RE = /cookie|consent|confidentialit|gdpr|donn[ée]es|privacy/i;
      const kw = F.rejectKeywords || [];
      const divs = document.querySelectorAll("div");
      const maxScan = 800;
      let best = null;
      for (let i = 0; i < divs.length && i < maxScan; i++) {
        const el = divs[i];
        if (el.dataset.ariOverlay || el.querySelector("video")) continue;
        const t = (el.innerText || "");
        if (t.length > 5000 || !CONSENT_RE.test(t)) continue;
        const btn = [...el.querySelectorAll("button, [role='button'], a")]
          .find((b) => kw.some((k) => (b.innerText || "").toLowerCase().includes(k)));
        if (btn && (!best || t.length < best.innerText.length)) best = el;
      }
      if (best) {
        consentDetected = true;
        if (!best.dataset.ariHandled) {
          best.dataset.ariHandled = "1";
          clickRejectButton(best);
          counters.cookies++;
        }
        best.dataset.ariOverlay = "1";
        best.style.setProperty("display", "none", "important");
        // masque l'ancêtre fixe plein écran (voile) UNIQUEMENT s'il ressemble à un
        // vrai mur de consentement (peu d'enfants + texte cookies) — jamais la
        // racine de l'appli, sinon la page entière devient noire (vu sur CineRegal).
        let p = best.parentElement;
        for (let i = 0; i < 6 && p && p !== document.body; i++) {
          const cs = getComputedStyle(p);
          const r = p.getBoundingClientRect();
          const isWall = (cs.position === "fixed" || cs.position === "absolute") &&
            r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.9 &&
            !p.querySelector("video") && p.children.length <= 4 && CONSENT_RE.test(p.innerText || "");
          if (isWall) {
            if (!p.dataset.ariBackdrop) {
              p.dataset.ariBackdrop = "1";
              p.style.setProperty("display", "none", "important");
            }
            break;
          }
          p = p.parentElement;
        }
      }
    }
    // Voiles sombres (backdrops) : UNIQUEMENT les overlays plein écran qui
    // contiennent un TEXTE de consentement (jamais au jugé sur la couleur :
    // c'est ce qui provoquait les écrans noirs sur les applis à fond sombre,
    // le fond de l'appli étant confondu avec un voile).
    if (!consentDetected) { reportCounts(); return; }
    const CONSENT_TEXT = /cookie|consent|confidentialit|gdpr|donn[ée]es|privacy/i;
    const allDivs = document.querySelectorAll("div");
    const maxBackdrop = 800; // limite pour ne pas ralentir les grosses pages
    for (let i = 0; i < allDivs.length && i < maxBackdrop; i++) {
      const el = allDivs[i];
      if (el.dataset.ariBackdrop || el.dataset.ariOverlay) continue;
      if (el.querySelector("video")) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed" && cs.position !== "absolute") continue;
      const r = el.getBoundingClientRect();
      if (r.width < window.innerWidth * 0.9 || r.height < window.innerHeight * 0.9) continue;
      const t = (el.innerText || "").trim();
      if (t.length > 5000) continue;
      if (!CONSENT_TEXT.test(t)) continue; // pas un voile de consentement
      el.dataset.ariBackdrop = "1";
      el.style.setProperty("display", "none", "important");
    }
    reportCounts();
  }

  // ---------- YouTube : saut des pubs vidéo + SponsorBlock ----------
  let ytTimer = null;
  let sponsorSegments = [];
  let sponsorVideoId = null;
  let sponsorSkipped = new Set();

  async function fetchSponsorSegments() {
    const cfg = (F.sponsorBlock || {});
    if (!isYouTubeWatch() || !state.blockSponsor) { sponsorSegments = []; return; }
    const vid = new URL(location.href).searchParams.get("v");
    if (!vid || vid === sponsorVideoId) return;
    sponsorVideoId = vid;
    sponsorSkipped = new Set();
    try {
      // Appel via le service worker (évite les soucis CORS) + API hachée (privacy)
      const resp = await chrome.runtime.sendMessage({
        type: "ari:sponsor",
        videoID: vid,
        categories: cfg.categories || ["sponsor"]
      });
      sponsorSegments = (resp && Array.isArray(resp.segments)) ? resp.segments : [];
    } catch (e) {
      sponsorSegments = []; // API indisponible : on ne saute rien
    }
    drawSponsorMarkers();
  }

  // ---------- Marqueurs de segments sponsorisés sur la barre de progression ----------
  let markerStyle = null;
  let markerKey = "";
  function drawSponsorMarkers() {
    if (!isYouTubeWatch()) return;
    const player = document.querySelector("video.html5-main-video");
    const bar = document.querySelector(".ytp-progress-list") || document.querySelector(".ytp-progress-bar");
    if (!bar) return;
    const dur = player && isFinite(player.duration) ? player.duration : 0;
    // Ne redessine que si la vidéo/durée a changé (évite le jank à chaque tick)
    const key = sponsorVideoId + "|" + Math.round(dur);
    if (key === markerKey && bar.querySelector(".ari-sponsor-marker")) return;
    markerKey = key;
    bar.querySelectorAll(".ari-sponsor-marker").forEach((m) => m.remove());
    if (!markerStyle) {
      markerStyle = document.createElement("style");
      markerStyle.textContent =
        ".ari-sponsor-marker{position:absolute;top:0;bottom:0;background:rgba(0,212,0,0.85);z-index:35;pointer-events:none;border-radius:2px;}";
      (document.head || document.documentElement).appendChild(markerStyle);
    }
    if (!dur) { markerKey = ""; return; }
    for (const seg of sponsorSegments) {
      const m = document.createElement("div");
      m.className = "ari-sponsor-marker";
      m.title = "Segment sponsorisé" + (seg.category ? " (" + seg.category + ")" : "");
      m.style.left = (seg.start / dur) * 100 + "%";
      m.style.width = Math.max(0.3, ((seg.end - seg.start) / dur) * 100) + "%";
      bar.appendChild(m);
    }
  }

  function skipSponsorIfNeeded(player) {
    if (!state.blockSponsor || !sponsorSegments.length || !player) return;
    const t = player.currentTime;
    for (const seg of sponsorSegments) {
      const key = seg.start + ":" + seg.end;
      if (t >= seg.start && t < seg.end && !sponsorSkipped.has(key)) {
        sponsorSkipped.add(key);
        try { player.currentTime = seg.end + ((F.sponsorBlock || {}).skipPaddingSec || 0); } catch (e) {}
        counters.yt++;
        reportCounts();
      }
    }
  }

  function startYouTubeBlocker() {
    if (!isYouTube || (!state.blockYouTube && !state.blockSponsor) || ytTimer) return;
    // Navigation SPA YouTube : on recharge les segments à chaque changement de vidéo
    document.addEventListener("yt-navigate-finish", fetchSponsorSegments);
    fetchSponsorSegments();
    ytTimer = setInterval(() => {
      const player = document.querySelector("video.html5-main-video");
      const adShowing = document.querySelector(".ad-showing, .ad-interrupting");
      // 1. Clic sur "Ignorer l'annonce" dès qu'il apparaît
      for (const sel of F.youtube.skipButtonSelectors || []) {
        const btn = document.querySelector(sel);
        if (btn && btn.offsetParent !== null) { try { btn.click(); } catch (e) {} }
      }
      // 2. Si une pub vidéo est en cours, on avance la vidéo et on coupe le son
      if (player && adShowing) {
        try {
          if (player.duration && isFinite(player.duration)) player.currentTime = player.duration;
          player.muted = true;
        } catch (e) {}
      }
      // 3. Masquage des modules sponsorisés
      if (state.blockAds) {
        for (const sel of F.youtube.adModuleSelectors || []) {
          document.querySelectorAll(sel).forEach((el) => {
            if (el.style.display !== "none") { counters.yt++; }
            el.style.setProperty("display", "none", "important");
          });
        }
      }
      // 4. Clic sur "Ignorer" = une pub sautée
      if (adShowing && player) counters.yt++;
      // 4b. Saut des segments sponsorisés (SponsorBlock)
      skipSponsorIfNeeded(player);
      // 4c. Met à jour les marqueurs (redessine uniquement si la vidéo/durée a changé)
      drawSponsorMarkers();
      // 5. Fermeture des dialogues YouTube agaçants (« Vous êtes déconnecté », etc.)
      for (const sel of (F.youtube.dialogSelectors || []).map(ci)) {
        document.querySelectorAll(sel).forEach((dlg) => {
          if (dlg.dataset.ariDialog) return;
          dlg.dataset.ariDialog = "1";
          // Clic sur le bouton « Annuler » / « Cancel » s'il existe
          const kw = F.youtube.dialogDismissKeywords || [];
          dlg.querySelectorAll('button, [role="button"], ytd-button-renderer, a').forEach((b) => {
            const t = (b.innerText || b.getAttribute("aria-label") || "").toLowerCase().trim();
            if (t && kw.some((k) => t.includes(k))) {
              try { b.click(); counters.yt++; } catch (e) {}
            }
          });
          dlg.style.setProperty("display", "none", "important");
          counters.yt++;
        });
      }
      reportCounts();
    }, F.youtube.checkIntervalMs || 250);
  }

  function stopYouTubeBlocker() {
    if (ytTimer) { clearInterval(ytTimer); ytTimer = null; }
  }

  // ---------- Pages de redirect / interstitiels (streaming, etc.) ----------
  let redirectTimer = null;
  const knownRedirectHost = (F.redirectHosts || []).some(
    (h) => host === h || host.endsWith("." + h)
  );

  function neutralizeMetaRefresh() {
    document.querySelectorAll('meta[http-equiv="refresh" i]').forEach((m) => m.remove());
  }

  // Tente d'extraire l'URL cible d'une page de redirect et d'y aller directement
  let suspectRe = null;
  try {
    suspectRe = new RegExp(F.redirectSuspectPattern || "a^", "i");
  } catch (e) { suspectRe = null; }
  function isRedirectHost(hostname) {
    if ((F.redirectHosts || []).some((h) => hostname === h || hostname.endsWith("." + h))) return true;
    // Ne JAMAIS suivre un lien vers un domaine au nom suspect (chaîne de redirects)
    if (suspectRe && hostname !== host && suspectRe.test(hostname)) return true;
    return false;
  }

  function extractAndGo() {
    // 1. Meta refresh : <meta http-equiv="refresh" content="5; url=...">
    const meta = document.querySelector('meta[http-equiv="refresh" i][content*="url="]');
    if (meta) {
      const m = /url=([^;]+)/i.exec(meta.getAttribute("content") || "");
      if (m && m[1] && /^https?:\/\//.test(m[1].trim())) { location.href = m[1].trim(); return true; }
    }
    // 2. Redirection JavaScript inline : location.href = "..." / location = '...' / window.open
    const html = document.documentElement ? document.documentElement.innerHTML : "";
    const jsPatterns = [
      /location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']/i,
      /window\.open\(\s*["'](https?:\/\/[^"']+)["']/i,
      /url=\s*["']?(https?:\/\/[^"'&>]+)/i
    ];
    for (const re of jsPatterns) {
      const m = re.exec(html);
      if (m && m[1]) {
        try {
          const u = new URL(m[1]);
          if (u.hostname !== host && !isRedirectHost(u.hostname)) {
            location.href = m[1];
            return true;
          }
        } catch (e) {}
      }
    }
    // 3. Lien explicite vers un domaine externe non-redirecteur
    const links = document.querySelectorAll('a[href^="http"]');
    for (const a of links) {
      try {
        const u = new URL(a.href);
        if (u.hostname !== host && !isRedirectHost(u.hostname)) {
          if ((a.innerText || "").trim().length > 0 || a.querySelector("img")) {
            location.href = a.href;
            return true;
          }
        }
      } catch (e) {}
    }
    return false;
  }

  // Une page ressemble à un interstitiel de redirect si elle contient un countdown
  // ou un gros bouton central — évite de clicoter sur les vraies pages (YouTube, etc.)
  function looksLikeInterstitial() {
    if (knownRedirectHost) return true;
    const markers = document.querySelectorAll(
      '[class*="countdown"], [id*="countdown"], [class*="timer"], [id*="timer"], ' +
      '[class*="skip"], [id*="skip"], [class*="redirect"], [class*="progression"]'
    );
    if (markers.length > 0) return true;
    // Page vide ou quasi vide (corps < 400 caractères, y compris 0) = souvent
    // une page d'attente de redirect qui redirige ensuite par JavaScript
    const textLen = (document.body ? document.body.innerText : "").trim().length;
    return textLen < 400;
  }

  function handleRedirectPage() {
    // 1. Supprime les meta-refresh (redirection temporisée)
    neutralizeMetaRefresh();

    // 2. Sur un domaine redirecteur connu, ou sur une page quasi vide (onglet
    //    « Redirect » blanc qui redirige par JS), essaie d'aller directement à la cible
    const textLen = (document.body ? document.body.innerText : "").trim().length;
    if ((knownRedirectHost || textLen < 50) && extractAndGo()) {
      counters.redirects++;
      reportCounts();
      return;
    }

    // 3. Sur les autres sites, n'agit que si la page ressemble vraiment à un interstitiel
    if (!looksLikeInterstitial()) return;

    // 4. Clique sur les boutons « Passer l'annonce / Get link » dès qu'ils sont visibles
    const kw = F.redirectButtonKeywords || [];
    const candidates = document.querySelectorAll(
      'button, a[href], [role="button"], input[type="button"], input[type="submit"]'
    );
    for (const el of candidates) {
      if (el.dataset.ariRedirect) continue;
      const t = (el.innerText || el.value || el.getAttribute("aria-label") || el.title || "").toLowerCase().trim();
      if (t && kw.some((k) => t.includes(k)) && el.offsetParent !== null) {
        el.dataset.ariRedirect = "1";
        try { el.click(); counters.redirects++; reportCounts(); } catch (e) {}
      }
    }

    // 5. Révèle les boutons cachés par un countdown (style display/visibility forcé)
    document.querySelectorAll('[style*="display: none"], [style*="visibility: hidden"]').forEach((el) => {
      const t = (el.innerText || el.value || "").toLowerCase();
      if (kw.some((k) => t.includes(k))) {
        el.style.removeProperty("display");
        el.style.removeProperty("visibility");
      }
    });
  }

  function startRedirectBlocker() {
    if (!state.blockRedirects || redirectTimer) return;
    // Jamais de clic automatique générique sur YouTube (déjà géré par le bloqueur YT)
    if (isYouTube) return;
    // Attendre que le DOM soit prêt : à document_start la page est vide et
    // ressemblerait faussement à un interstitiel
    const begin = () => {
      if (redirectTimer) return;
      handleRedirectPage();
      redirectTimer = setInterval(handleRedirectPage, 400);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", begin, { once: true });
    } else {
      begin();
    }
  }

  function stopRedirectBlocker() {
    if (redirectTimer) { clearInterval(redirectTimer); redirectTimer = null; }
  }

  // ---------- Twitch : pubs SSAI (insertion côté serveur) ----------
  // En MV3 on ne peut pas retirer le flux pub ; on détecte l'interface de pub
  // (badge « Publicité 0:25 », countdown, bannières) et on coupe le son tant
  // que la pub joue, avec un badge visuel pour confirmer que l'extension agit.
  let twitchTimer = null;
  let wasMutedByUs = false;
  let adBadge = null;
  const TWITCH_AD_SELECTORS = [
    '[data-a-target="video-ad-countdown"]',
    '[data-a-target="video-ad-label"]',
    '[data-a-target="player-ad-notice"]',
    '[data-a-target="animated-ad-banner"]',
    '[data-a-target="player-ad-banner"]',
    '[data-test-selector="ad-banner-default-text"]',
    '[data-test-selector="player-ad-notice"]',
    '[class*="video-ad"]', '[class*="ad-banner"]', '[id*="ad-banner"]'
  ];
  const AD_TEXT_RE = /(publicit[ée]\s*[:(]?\s*\d{1,2}[:.]\d{2}|ad\s*\d{1,2}:\d{2}|ad break|advertisement|advertisement break|\bads?\s+\d+\s*of\s*\d+\b)/i;
  function twitchAdPlaying() {
    // Sélecteurs pub : on traverse aussi le Shadow DOM (le player Twitch y est)
    for (const sel of TWITCH_AD_SELECTORS) {
      let els;
      try { els = deepQueryAll(sel); } catch (e) { els = [...document.querySelectorAll(sel)]; }
      for (const el of els) {
        if (el.offsetParent !== null || (el.getClientRects && el.getClientRects().length)) return true;
      }
    }
    // Repli : texte de pub ("Publicité (0:09)", "Ad 0:09"…) dans le lecteur puis la page
    const scopes = [
      ...deepQueryAll('[data-a-target="player-overlay"], [class*="video-player"], [class*="player"]'),
      document.body
    ];
    for (const sc of scopes) {
      if (sc && AD_TEXT_RE.test(sc.innerText || "")) return true;
    }
    return false;
  }
  function showAdBadge(on) {
    if (on && !adBadge) {
      adBadge = document.createElement("div");
      adBadge.id = "ariadblock-twitch-badge";
      adBadge.textContent = "AriAdblock — pub Twitch détectée, son coupé";
      adBadge.style.cssText =
        "position:fixed;bottom:16px;left:16px;z-index:2147483647;background:#1a1e26;color:#6fd3a0;" +
        "padding:8px 12px;border-radius:8px;font:13px system-ui;pointer-events:none;opacity:0.95;";
      document.body.appendChild(adBadge);
    } else if (!on && adBadge) {
      adBadge.remove();
      adBadge = null;
    }
  }
  // Voile noir Twitch : overlay "player-overlay-background" (affiché pendant les
  // pubs SSAI / détection adblock). On le masque par une règle dédiée Twitch,
  // indépendante de la protection lecteur (qui le protégeait à tort).
  let twitchOverlayStyle = null;
  function injectTwitchOverlayFix() {
    if (twitchOverlayStyle || !isTwitch) return;
    twitchOverlayStyle = document.createElement("style");
    twitchOverlayStyle.id = "ariadblock-twitch-overlay";
    twitchOverlayStyle.textContent =
      '[class*="player-overlay-background"]{display:none !important;}' +
      '[class*="player-overlay-ad"]{display:none !important;}' +
      '[data-a-target="player-overlay-ad"]{display:none !important;}' +
      '[data-a-target="video-ad-countdown"],[class*="video-ad-countdown"]{display:none !important;}' +
      '[data-a-target="video-ad-label"],[class*="video-ad-label"]{display:none !important;}' +
      '[data-a-target="animated-ad-banner"],[data-a-target="player-ad-banner"]{display:none !important;}' +
      '[class*="video-ad"],[class*="ad-banner"],[id*="ad-banner"]{display:none !important;}' +
      '[class*="adblock-detected"],[id*="adblock-detected"]{display:none !important;}' +
      // Voile noir générique : tout overlay du player est neutralisé quand une pub est détectée
      'html[data-ari-ad] [data-a-target="player-overlay"],' +
      'html[data-ari-ad] [class*="player-overlay"]{opacity:0 !important;pointer-events:none !important;}';
    (document.head || document.documentElement).appendChild(twitchOverlayStyle);
  }
  function removeTwitchOverlayFix() {
    if (twitchOverlayStyle) { twitchOverlayStyle.remove(); twitchOverlayStyle = null; }
  }

  function startTwitchBlocker() {
    if (!isTwitch || !state.twitchAdSkip || twitchTimer) return;
    injectTwitchOverlayFix();
    twitchTimer = setInterval(() => {
      // Détection d'abord (même si la <video> est introuvable : player IVS en Shadow DOM profond)
      const ad = twitchAdPlaying();
      let videos = deepQueryAll("video");
      if (!videos.length) videos = [...document.querySelectorAll("video")];
      if (ad) {
        for (const v of videos) {
          if (!v.muted) { v.muted = true; wasMutedByUs = true; }
          try { v.volume = 0; } catch (e) {}
        }
        document.documentElement.dataset.ariAd = "1"; // masque le voile noir (overlay player)
        showAdBadge(true);
        counters.yt++;
      } else {
        if (wasMutedByUs) {
          for (const v of videos) { v.muted = false; try { v.volume = 1; } catch (e) {} }
          wasMutedByUs = false;
        }
        delete document.documentElement.dataset.ariAd;
        showAdBadge(false);
      }
      reportCounts();
    }, 500);
  }
  function stopTwitchBlocker() {
    if (twitchTimer) { clearInterval(twitchTimer); twitchTimer = null; }
    removeTwitchOverlayFix();
    showAdBadge(false);
    delete document.documentElement.dataset.ariAd;
    if (wasMutedByUs) {
      for (const v of deepQueryAll("video")) { v.muted = false; try { v.volume = 1; } catch (e) {} }
      wasMutedByUs = false;
    }
  }

  // ---------- Déblocage permanent du scroll ----------
  // Certains sites verrouillent le scroll sur html/body ou via des classes.
  // On force le scroll dès le chargement, indépendamment du mode cookies.
  let scrollStyle = null;
  function injectScrollUnlock() {
    if (scrollStyle) return;
    scrollStyle = document.createElement("style");
    scrollStyle.id = "ariadblock-scroll-unlock";
    scrollStyle.textContent =
      "html, body{overflow:auto !important; position:static !important; " +
      "height:auto !important; min-height:100% !important; top:auto !important; " +
      "touch-action:auto !important; overscroll-behavior:auto !important;}\n" +
      '[class*="no-scroll" i], [class*="overflow-hidden" i], [class*="modal-open" i], ' +
      '[class*="scroll-lock" i], [class*="body-lock" i]{overflow:auto !important; position:static !important;}';
    (document.head || document.documentElement).appendChild(scrollStyle);
  }

  // ---------- Application de l'état ----------
  function applyState() {
    // Twitch : le mode « saut m3u8 » (twitchAdSkip, par défaut) laisse le content
    // script actif. Ce n'est que si twitchAdSkip est OFF (mode legacy anti-détection)
    // qu'on ne touche à rien sur twitch.tv.
    const twitchOff = isTwitch && state.twitchProtect && !state.twitchAdSkip;
    if (state.enabled && !state.siteDisabled && !twitchOff) injectScrollUnlock();
    const active = state.enabled && !state.siteDisabled && !twitchOff;
    if (active && state.blockAds) startCosmeticHider(); else stopCosmeticHider();
    if (active && state.blockCookies) { injectCookieCSS(); hideCookieBanners(); } else { removeCookieCSS(); restoreCookieHiding(); }
    if (active && isYouTube && (state.blockYouTube || state.blockSponsor)) startYouTubeBlocker(); else stopYouTubeBlocker();
    // Le toggle Twitch dédié pilote le bloqueur Twitch, indépendamment du toggle
    // global « Publicités » (sinon il ne démarre jamais si Publicités est OFF).
    if (active && isTwitch && state.twitchAdSkip) startTwitchBlocker(); else stopTwitchBlocker();
    if (active && state.blockRedirects) startRedirectBlocker(); else stopRedirectBlocker();
    observe();
  }

  // ---------- Observation du DOM (étranglée à 150 ms) ----------
  let observer = null;
  let pending = false;
  function observe() {
    if (observer) return;
    const active = state.enabled && !state.siteDisabled;
    if (!active) return;
    observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        if (state.blockCookies && state.enabled && !state.siteDisabled) hideCookieBanners();
      }, 500);
    });
    const start = () => {
      if (document.documentElement) {
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }
    };
    if (document.documentElement) start();
    else document.addEventListener("DOMContentLoaded", start, { once: true });
  }

  // Premier passage immédiat
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => applyState(), { once: true });
  } else {
    applyState();
  }
})();
