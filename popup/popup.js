/* AriAdblock — popup : réglages globaux, état du site courant, statistiques */
"use strict";

const $ = (id) => document.getElementById(id);
const els = {
  master: $("masterToggle"),
  ads: $("adsToggle"),
  cookies: $("cookiesToggle"),
  yt: $("ytToggle"),
  sponsor: $("sponsorToggle"),
  redirect: $("redirectToggle"),
  twitch: $("twitchToggle"),
  twitchSkip: $("twitchSkipToggle"),
  siteName: $("siteName"),
  siteToggle: $("siteToggle"),
  statAds: $("statAds"),
  statCookies: $("statCookies"),
  statYt: $("statYt"),
  statRedirects: $("statRedirects"),
  reload: $("reloadBtn"),
  picker: $("pickerBtn"),
  options: $("optionsBtn")
};

let currentTab = null;
let host = "";

async function getTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function render(cfg) {
  els.master.checked = cfg.enabled;
  els.ads.checked = cfg.blockAds;
  els.cookies.checked = cfg.blockCookies;
  els.yt.checked = cfg.blockYouTube;
  els.sponsor.checked = cfg.blockSponsor;
  els.redirect.checked = cfg.blockRedirects;
  els.twitch.checked = cfg.twitchProtect;
  els.twitchSkip.checked = cfg.twitchAdSkip;
  document.body.classList.toggle("off", !cfg.enabled);
  const disabled = (cfg.disabledSites || []).includes(host);
  els.siteToggle.textContent = disabled ? "Autorisé" : "Bloqué";
  els.siteToggle.classList.toggle("disabled", disabled);
}

async function load() {
  currentTab = await getTab();
  host = currentTab?.url ? new URL(currentTab.url).hostname : "";
  els.siteName.textContent = host || "page interne";
  const cfg = await chrome.storage.sync.get({
    enabled: true, blockAds: true, blockCookies: true, blockYouTube: true, blockRedirects: true, blockSponsor: true, twitchProtect: true, twitchAdSkip: true, disabledSites: []
  });
  render(cfg);

  // Stats de la page courante
  const counts = await chrome.storage.session.get(["counts"]);
  const c = (counts.counts || {})[currentTab.id] || { ads: 0, cookies: 0, yt: 0, redirects: 0 };
  els.statAds.textContent = c.ads;
  els.statCookies.textContent = c.cookies;
  els.statYt.textContent = c.yt;
  els.statRedirects.textContent = c.redirects;
}

async function set(key, value) {
  await chrome.storage.sync.set({ [key]: value });
  const cfg = await chrome.storage.sync.get({
    enabled: true, blockAds: true, blockCookies: true, blockYouTube: true, blockRedirects: true, blockSponsor: true, twitchProtect: true, twitchAdSkip: true, disabledSites: []
  });
  render(cfg);
}

els.master.addEventListener("change", () => set("enabled", els.master.checked));
els.ads.addEventListener("change", () => set("blockAds", els.ads.checked));
els.cookies.addEventListener("change", () => set("blockCookies", els.cookies.checked));
els.yt.addEventListener("change", () => set("blockYouTube", els.yt.checked));
els.sponsor.addEventListener("change", () => set("blockSponsor", els.sponsor.checked));
els.redirect.addEventListener("change", () => set("blockRedirects", els.redirect.checked));
els.twitch.addEventListener("change", () => set("twitchProtect", els.twitch.checked));
els.twitchSkip.addEventListener("change", () => set("twitchAdSkip", els.twitchSkip.checked));

els.siteToggle.addEventListener("click", async () => {
  const { disabledSites = [] } = await chrome.storage.sync.get("disabledSites");
  let next;
  if (disabledSites.includes(host)) {
    next = disabledSites.filter((s) => s !== host);
  } else {
    next = [...disabledSites, host];
  }
  await chrome.storage.sync.set({ disabledSites: next });
  const cfg = await chrome.storage.sync.get({
    enabled: true, blockAds: true, blockCookies: true, blockYouTube: true, blockRedirects: true, blockSponsor: true, twitchProtect: true, twitchAdSkip: true, disabledSites: []
  });
  render(cfg);
});

els.reload.addEventListener("click", async () => {
  if (currentTab?.id) await chrome.tabs.reload(currentTab.id);
  window.close();
});

els.options.addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

// ---------- Sélecteur d'éléments (mode pipette) ----------
els.picker.addEventListener("click", async () => {
  if (!currentTab?.id) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: currentTab.id, allFrames: true },
      func: () => {
        if (document.getElementById("ari-picker-overlay")) return;
        const overlay = document.createElement("div");
        overlay.id = "ari-picker-overlay";
        overlay.style.cssText =
          "position:fixed;inset:0;z-index:2147483647;background:rgba(47,111,237,0.12);cursor:crosshair;";
        const tip = document.createElement("div");
        tip.textContent = "Cliquez sur l'élément à bloquer — Échap pour annuler";
        tip.style.cssText =
          "position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483647;" +
          "background:#1a1e26;color:#e8eaf0;padding:8px 14px;border-radius:8px;font:13px system-ui;pointer-events:none;";
        document.documentElement.appendChild(overlay);
        document.documentElement.appendChild(tip);
        let highlight = null;
        const onMove = (ev) => {
          if (highlight) highlight.style.outline = "";
          const el = ev.target;
          if (el && el !== overlay && el !== tip) {
            highlight = el;
            el.style.outline = "2px solid #2f6fed";
          }
        };
        const onClick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const el = ev.target;
          if (!el || el === overlay || el === tip) return;
          // Construit un sélecteur robuste : id, sinon chemin de classes
          let sel = "";
          if (el.id) {
            sel = "#" + CSS.escape(el.id);
          } else {
            const parts = [];
            let node = el;
            while (node && node !== document.body && parts.length < 4) {
              let p = node.tagName.toLowerCase();
              if (node.className && typeof node.className === "string" && node.className.trim()) {
                p += "." + node.className.trim().split(/\s+/).slice(0, 2).map((c) => CSS.escape(c)).join(".");
              }
              parts.unshift(p);
              node = node.parentElement;
            }
            sel = parts.join(" > ");
          }
          chrome.runtime.sendMessage({ type: "ari:addFilter", host: location.hostname, selector: sel });
          cleanup();
          // Applique immédiatement
          try { document.querySelectorAll(sel).forEach((x) => (x.style.display = "none")); } catch (e) {}
        };
        const onKey = (ev) => { if (ev.key === "Escape") cleanup(); };
        function cleanup() {
          overlay.remove();
          tip.remove();
          if (highlight) highlight.style.outline = "";
          document.removeEventListener("mousemove", onMove, true);
          document.removeEventListener("click", onClick, true);
          document.removeEventListener("keydown", onKey, true);
        }
        document.addEventListener("mousemove", onMove, true);
        document.addEventListener("click", onClick, true);
        document.addEventListener("keydown", onKey, true);
      }
    });
  } catch (e) { /* page non injectable (chrome://, etc.) */ }
  window.close();
});

load();
