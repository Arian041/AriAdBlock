/* AriAdblock — service worker
   - Gère la liste des sites où le blocage est désactivé (règles de session "allow")
   - Agrège les statistiques de blocage envoyées par les content scripts
   - Initialise les réglages par défaut à l'installation */
"use strict";

const DEFAULTS = {
  enabled: true,
  blockAds: true,
  blockCookies: true,
  blockYouTube: true,
  blockRedirects: true,
  blockSponsor: true,
  twitchProtect: true,
  twitchAdSkip: true,
  disabledSites: []
};

const SESSION_RULE_BASE_ID = 100000;

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.sync.get(DEFAULTS);
  await chrome.storage.sync.set({ ...DEFAULTS, ...cur });
});

// ---------- Règles de session : autoriser le trafic sur les sites désactivés ----------
// Mutex : sérialise toutes les mises à jour de règles de session pour éviter les
// courses (deux appels concurrents qui lisent puis écrivent = IDs dupliqués).
let dnrLock = Promise.resolve();
function withDnr(fn) {
  const p = dnrLock.then(fn, fn);
  dnrLock = p.catch(() => {});
  return p;
}

async function refreshSessionRules() {
  return withDnr(async () => {
  const { disabledSites = [] } = await chrome.storage.sync.get("disabledSites");
  const oldRules = await chrome.declarativeNetRequest.getSessionRules();
  // Ne supprime que NOS règles (plage 100000-199999), pas celles de Twitch (300000+)
  const removeIds = oldRules
    .filter((r) => r.id >= SESSION_RULE_BASE_ID && r.id < SESSION_RULE_BASE_ID + 100000)
    .map((r) => r.id);
  const addRules = disabledSites.map((site, i) => ({
    id: SESSION_RULE_BASE_ID + i,
    priority: 10,
    action: { type: "allowAllRequests" },
    condition: { initiatorDomains: [site], resourceTypes: ["main_frame"] }
      // allowAllRequests sur main_frame autorise toute la page et ses sous-ressources
  }));
  // Variante par domaine de ressource (certaines pages chargent depuis d'autres domaines)
  const addRules2 = disabledSites.map((site, i) => ({
    id: SESSION_RULE_BASE_ID + 5000 + i,
    priority: 10,
    action: { type: "allow" },
    condition: { requestDomains: [site], resourceTypes: ["script", "image", "xmlhttprequest", "sub_frame", "stylesheet", "media", "font", "ping", "websocket"] }
  }));
  // Atomique : remove + add en UNE seule call
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: removeIds,
    addRules: [...addRules, ...addRules2]
  });
  });
}

// ---------- Activation des rulesets selon les réglages ----------
// Cohérence : si « Publicités » est désactivé, AUCUN blocage réseau n'est appliqué
// (rulesets statiques + règles dynamiques EasyList), même si le master est ON.
async function refreshRulesets() {
  const cfg = await chrome.storage.sync.get({
    blockRedirects: true, enabled: true, blockAds: true
  });
  const netOn = cfg.enabled && cfg.blockAds;
  const enable = [];
  const disable = [];
  if (netOn) enable.push("ads_ruleset"); else disable.push("ads_ruleset");
  if (netOn && cfg.blockRedirects) enable.push("redirect_ruleset"); else disable.push("redirect_ruleset");
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: enable,
    disableRulesetIds: disable
  });
  // Règles dynamiques EasyList : supprimées si les pubs sont désactivées
  const dyn = await chrome.declarativeNetRequest.getDynamicRules();
  const dynIds = dyn.filter((r) => r.id >= DYNAMIC_RULE_BASE).map((r) => r.id);
  if (!netOn && dynIds.length) {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: dynIds });
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  if (changes.disabledSites) refreshSessionRules();
  if (changes.blockRedirects || changes.enabled || changes.blockAds) refreshRulesets();
});
chrome.runtime.onStartup.addListener(() => {
  refreshSessionRules();
  refreshRulesets();
});
chrome.runtime.onInstalled.addListener(refreshRulesets);

// ---------- Statistiques de blocage ----------
// Les content scripts envoient {type:"ariadblock:count", tabId, ads, cookies, yt}
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "ariadblock:count" && sender.tab) {
    const tabId = sender.tab.id;
    chrome.storage.session.get(["counts"]).then(({ counts = {} }) => {
      const c = counts[tabId] || { ads: 0, cookies: 0, yt: 0, redirects: 0 };
      c.ads += msg.ads || 0;
      c.cookies += msg.cookies || 0;
      c.yt += msg.yt || 0;
      c.redirects += msg.redirects || 0;
      counts[tabId] = c;
      chrome.storage.session.set({ counts });
    });
    addTotals(msg.ads, msg.cookies, msg.yt, msg.redirects);
    sendResponse({ ok: true });
    return true;
  }
  if (msg && msg.type === "ariadblock:getCount") {
    chrome.storage.session.get(["counts"]).then(({ counts = {} }) => {
      sendResponse(counts[msg.tabId] || { ads: 0, cookies: 0, yt: 0, redirects: 0 });
    });
    return true; // réponse asynchrone
  }
});

// Nettoyage des stats quand un onglet se ferme
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.get(["counts"]).then(({ counts = {} }) => {
    if (counts[tabId]) {
      delete counts[tabId];
      chrome.storage.session.set({ counts });
    }
  });
});

// ---------- Fermeture automatique des onglets pop-up de redirect ----------
// Un site de streaming ouvre souvent la page de redirect dans un nouvel onglet
// (window.open). Si cet onglet pointe vers un domaine redirecteur connu, on le ferme.
const REDIRECT_HOSTS = [
  "adf.ly", "adfoc.us", "adfocus.in", "linkvertise.com", "ouo.io", "ouo.press",
  "shrinkme.io", "shrinkearn.com", "bc.vc", "shorte.st", "cutt.ly", "clk.sh",
  "adflike.com", "gplinks.in", "link1s.com", "linkcents.com", "adbypass.org",
  "lootlink.net", "tii.ai", "zegemo.com", "shortest.link", "earnlink.io",
  "money-link.net", "cutyion.com", "idsly.net", "spaste.com", "pdis.net"
];

// Domaines publicitaires connus : les pop-ups (window.open) qui y landing sont fermés
const AD_HOSTS = [
  "nolatec.org", "popads.net", "popcash.net", "exoclick.com", "adsrvr.org",
  "adsafeprotected.com", "moatads.com", "serving-sys.com", "ads.yieldmo.com",
  "doubleclick.net", "googlesyndication.com", "adservice.google.com", "ads.twitch.tv"
];

async function isRedirectBlockingOn() {
  const { enabled = true, blockRedirects = true } = await chrome.storage.sync.get(["enabled", "blockRedirects"]);
  return enabled && blockRedirects;
}

const SUSPECT_DOMAIN = /(^|\.)(ads?|adserver|pop|popunder|click|redirect|tracker?|promo|banner|sponsor|adtech|yield|adcash|propeller)/i;

// La fermeture AGRESSIVE de pop-ups cross-domain n'est appliquée que si la page
// qui a ouvert l'onglet est un site de streaming / lecteur vidéo (sinon un clic
// normal sur un résultat de recherche serait fermé à tort).
const STREAMING_OPENER = /(anime|voe\.|earnvids|vidmoly|vidcloud|streamtape|dood|uptomega|voiranime|stream|regal|cinem|lecteur|player|vostfr)/i;

// Chemin typique d'un portail de redirection servi par le MÊME domaine que la
// page (CineRegal ouvre par ex. /redirect?... puis saute vers la pub).
const REDIRECT_PATH = /\/(redirect|redir|out|go|link|click|pub|ads?|track|portal|advert|banner|sponsor|open)[/?=&]/i;

// Domaines de pop-ups LÉGITIMES (OAuth, paiement…) qu'on ne fermera jamais
const POPUP_WHITELIST = [
  "accounts.google.com", "google.com", "youtube.com", "facebook.com", "instagram.com",
  "twitter.com", "x.com", "linkedin.com", "github.com", "apple.com", "icloud.com",
  "paypal.com", "stripe.com", "discord.com", "discord.gg", "twitch.tv", "amazon.com",
  "microsoft.com", "login.live.com", "reddit.com", "steamcommunity.com", "epicgames.com"
];

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url || tab.openerTabId == null) return;
  if (!(await isRedirectBlockingOn())) return;
  try {
    const u = new URL(changeInfo.url);
    const h = u.hostname;
    // Domaine connu pub/redirect…
    const known = [...REDIRECT_HOSTS, ...AD_HOSTS].some((d) => h === d || h.endsWith("." + d));
    let openerHost = "";
    try {
      const opener = await chrome.tabs.get(tab.openerTabId);
      openerHost = opener.url ? new URL(opener.url).hostname : "";
    } catch (e) { /* onglet ouvreur fermé entre-temps */ }
    // …ou domaine au nom suspect…
    const suspect = h !== openerHost && SUSPECT_DOMAIN.test(h);
    // …ou pop-up cross-domain agressif UNIQUEMENT depuis un contexte streaming
    // (lecteurs VOE/EarnVids qui redirigent via top.location vers des domaines
    // changeants), jamais depuis une navigation classique — sauf whitelist
    const whitelisted = POPUP_WHITELIST.some((d) => h === d || h.endsWith("." + d));
    const aggressive = h !== openerHost && !whitelisted && STREAMING_OPENER.test(openerHost);
    // Pop-up OUVERT SUR LE MÊME DOMAIN mais via un chemin de portail redirect
    // (CineRegal, etc.) : on le laisse vivre 1,2 s pour valider la progression,
    // puis on le ferme avant qu'il ne charge la page pub.
    const sameHostRedirect = h === openerHost && REDIRECT_PATH.test(u.pathname);
    if (known || suspect) {
      chrome.tabs.remove(tabId).catch(() => {});
    } else if (aggressive || sameHostRedirect) {
      // Délai de 1,2 s : laisse le portail (CineRegal, etc.) valider sa
      // progression « ouvrir une publicité » avant de fermer l'onglet pub.
      const urlAtOpen = changeInfo.url;
      setTimeout(() => {
        chrome.tabs.get(tabId).then((t) => {
          if (t && t.url === urlAtOpen) chrome.tabs.remove(tabId).catch(() => {});
        }).catch(() => {});
      }, 1200);
    }
  } catch (e) { /* URL invalide : on ignore */ }
});

// ---------- SponsorBlock via API hachée (privacy) ----------
// Le content script envoie seulement le préfixe SHA-256 de l'ID vidéo ;
// on compare le hash complet localement, aucun ID de vidéo ne sort en clair.
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchSponsorSegments(videoID, categories) {
  const hash = await sha256Hex(videoID);
  const prefix = hash.slice(0, 4);
  const url = `https://sponsor.ajay.app/api/skipSegments/${prefix}?categories=${encodeURIComponent(JSON.stringify(categories))}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  // L'API hachée renvoie les candidats du préfixe ; on identifie la bonne vidéo
  // localement par son videoID (le serveur n'a jamais reçu l'ID complet).
  const match = data.find((v) => v.videoID === videoID) || data.find((v) => v.hash === hash);
  if (!match || !Array.isArray(match.segments)) return [];
  return match.segments
    .filter((s) => Array.isArray(s.segment) && s.segment.length === 2 && (!s.actionType || s.actionType === "skip"))
    .map((s) => ({ start: s.segment[0], end: s.segment[1], category: s.category }));
}

// ---------- Mise à jour EasyList / EasyPrivacy (règles dynamiques) ----------
const EASYLIST_SOURCES = [
  "https://easylist.to/easylist/easylist.txt",
  "https://easylist.to/easylist/easyprivacy.txt"
];
const DYNAMIC_RULE_BASE = 200000;
const MAX_DYNAMIC = 12000; // compromis couverture / perf (limite Chrome : 30 000)

function parseNetworkRules(text) {
  const rules = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("!") || l.startsWith("[")) continue;
    if (l.includes("##") || l.includes("#@#") || l.includes("#?#")) continue; // cosmétiques traités à part
    // Règles simples type ||domaine.tld^ ou @@||… (on ignore les options complexes $)
    if (/^\|\|[^/]*\^/.test(l) && !l.includes("$")) {
      const m = /^\|\|([^/^]+)\^/.exec(l);
      if (m) rules.push({ requestDomains: [m[1].toLowerCase()] });
    }
  }
  return rules;
}

function parseGenericCosmetics(text) {
  const sels = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes("##")) continue;
    if (line.includes("#@#") || line.includes("#?#")) continue;
    const idx = line.indexOf("##");
    const domainPart = line.slice(0, idx).trim();
    if (domainPart) continue; // spécifique à un site : ignoré (on a le sélecteur d'éléments pour ça)
    let sel = line.slice(idx + 2).trim();
    if (!sel || sel.startsWith("^")) continue;
    sels.add(sel);
  }
  return [...sels];
}

async function updateEasyLists() {
  try {
    // Si les pubs sont désactivées, on ne pose aucune règle dynamique
    const { enabled = true, blockAds = true } = await chrome.storage.sync.get(["enabled", "blockAds"]);
    if (!(enabled && blockAds)) {
      const old = await chrome.declarativeNetRequest.getDynamicRules();
      const oldIds = old.filter((r) => r.id >= DYNAMIC_RULE_BASE).map((r) => r.id);
      if (oldIds.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: oldIds });
      return;
    }
    const netRules = [];
    const cosmetic = new Set();
    for (const src of EASYLIST_SOURCES) {
      const res = await fetch(src);
      if (!res.ok) continue;
      const text = await res.text();
      for (const r of parseNetworkRules(text)) netRules.push(r);
      for (const s of parseGenericCosmetics(text)) cosmetic.add(s);
    }
    // Règles dynamiques DNR (blocage réseau EasyList)
    const old = await chrome.declarativeNetRequest.getDynamicRules();
    const oldIds = old.filter((r) => r.id >= DYNAMIC_RULE_BASE).map((r) => r.id);
    const addRules = netRules.slice(0, MAX_DYNAMIC).map((r, i) => ({
      id: DYNAMIC_RULE_BASE + i,
      priority: 1,
      action: { type: "block" },
      condition: {
        requestDomains: r.requestDomains,
        resourceTypes: ["script", "image", "xmlhttprequest", "sub_frame", "ping", "media", "font", "websocket", "stylesheet"]
      }
    }));
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: oldIds, addRules });
    await chrome.storage.local.set({
      easylistCosmetic: [...cosmetic],
      easylistUpdated: new Date().toISOString()
    });
    console.log(`[AriAdblock] EasyList: ${addRules.length} règles réseau, ${cosmetic.size} cosmétiques`);
  } catch (e) {
    console.warn("[AriAdblock] échec mise à jour EasyList:", e.message);
  }
}

chrome.alarms.create("easylist-update", { periodInMinutes: 24 * 60 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "easylist-update") updateEasyLists();
});
chrome.runtime.onInstalled.addListener(updateEasyLists);
chrome.runtime.onStartup.addListener(updateEasyLists);

// ---------- Stats globales ----------
async function addTotals(ads, cookies, yt, redirects) {
  const t = await chrome.storage.sync.get("totals");
  const tot = t.totals || { ads: 0, cookies: 0, yt: 0, redirects: 0, sponsors: 0 };
  tot.ads += ads || 0; tot.cookies += cookies || 0; tot.yt += yt || 0; tot.redirects += redirects || 0;
  await chrome.storage.sync.set({ totals: tot });
}

// ---------- Filtres personnalisés (sélecteur d'éléments) ----------
// { "example.com": ["selector1", ...] }
async function addCustomFilter(host, selector) {
  const { customFilters = {} } = await chrome.storage.sync.get("customFilters");
  const list = customFilters[host] || [];
  if (!list.includes(selector)) list.push(selector);
  customFilters[host] = list;
  await chrome.storage.sync.set({ customFilters });
}

// ---------- Gestionnaire de messages ----------
const extraHandler = (msg, sender, sendResponse) => {
  if (msg && msg.type === "ari:sponsor") {
    const cats = (msg.categories || ["sponsor"]);
    fetchSponsorSegments(msg.videoID, cats).then(
      (segments) => sendResponse({ segments }),
      () => sendResponse({ segments: [] })
    );
    return true;
  }
  if (msg && msg.type === "ari:addFilter" && msg.host && msg.selector) {
    addCustomFilter(msg.host, msg.selector).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg && msg.type === "ari:updateEasyList") {
    updateEasyLists().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
};

// On chaîne le gestionnaire existant
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (extraHandler(msg, sender, sendResponse)) return true;
  // les messages de stats continuent d'être traités par le listener principal
});

// ---------- Protection anti-détection Twitch (toggle dédié) ----------
// Quand activé : règles de session "allow" (priorité 100) sur les domaines
// critiques du lecteur Twitch, pour que le player Amazon IVS ne plante pas
// (écran noir) et que la sonde anti-adblock réussisse.
const TWITCH_SESSION_BASE = 300000;
const TWITCH_CRITICAL_DOMAINS = [
  "twitch.tv", "gql.twitch.tv", "ads.twitch.tv", "ttvnw.net", "amazon-adsystem.com"
];

async function refreshTwitchProtect() {
  return withDnr(async () => {
    const cfg = await chrome.storage.sync.get({ enabled: true, twitchProtect: true, twitchAdSkip: true });
    const old = await chrome.declarativeNetRequest.getSessionRules();
    const removeIds = old.filter((r) => r.id >= TWITCH_SESSION_BASE).map((r) => r.id);
    if (!(cfg.enabled && cfg.twitchProtect)) {
      if (removeIds.length) {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: removeIds });
      }
      return;
    }
    // Mode « saut des pubs m3u8 » (par défaut) : PAS de passe-tout total.
    // On autorise uniquement le pipeline critique du lecteur (API GQL + CDN vidéo
    // ttvnw.net) ; les segments pub sont retirés des playlists m3u8 par le
    // page-hook (contexte page), donc aucune requête pub n'est bloquée côté
    // réseau → indétectable par l'anti-adblock. Le reste (ads.twitch.tv, etc.)
    // reste bloqué par le ruleset statique.
    if (cfg.twitchAdSkip) {
      // On n'autorise pas seulement le player : aussi les domaines pub/tracking
      // (ads.twitch.tv, amazon-adsystem.com…). Ainsi AUCUNE requête n'est bloquée
      // côté Twitch (un ERR_BLOCKED_BY_CLIENT sur un domaine pub déclenche
      // l'anti-adblock de Twitch). Le contournement visuel passe par le content
      // script (mute + masquage overlay), indétectable.
      const addRules = ["gql.twitch.tv", "ttvnw.net", "ads.twitch.tv", "amazon-adsystem.com", "supervisor.ext-twitch.tv"].map((d, i) => ({
        id: TWITCH_SESSION_BASE + i,
        priority: 100,
        action: { type: "allow" },
        condition: {
          requestDomains: [d],
          resourceTypes: ["script", "xmlhttprequest", "sub_frame", "ping", "image", "media", "font", "stylesheet", "websocket", "other"]
        }
      }));
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: removeIds, addRules });
      return;
    }
    // Mode « protection anti-détection » classique : passe-tout total sur twitch.tv.
    const addRules = TWITCH_CRITICAL_DOMAINS.map((d, i) => ({
      id: TWITCH_SESSION_BASE + i,
      priority: 100,
      action: { type: "allow" },
      condition: {
        requestDomains: [d],
        resourceTypes: ["script", "xmlhttprequest", "sub_frame", "ping", "image", "media", "font", "stylesheet", "websocket", "other"]
      }
    }));
    addRules.push({
      id: TWITCH_SESSION_BASE + 100,
      priority: 100,
      action: { type: "allowAllRequests" },
      condition: { initiatorDomains: ["twitch.tv"], resourceTypes: ["main_frame"] }
    });
    // Atomique : remove + add en UNE seule call
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: removeIds, addRules });
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && (changes.twitchProtect || changes.twitchAdSkip || changes.enabled)) refreshTwitchProtect();
});
chrome.runtime.onStartup.addListener(refreshTwitchProtect);
chrome.runtime.onInstalled.addListener(refreshTwitchProtect);
