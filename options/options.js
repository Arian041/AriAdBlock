/* AriAdblock — page d'options : stats, whitelist, filtres perso, EasyList */
"use strict";

const $ = (id) => document.getElementById(id);

async function loadTotals() {
  const { totals } = await chrome.storage.sync.get("totals");
  const t = totals || { ads: 0, cookies: 0, yt: 0, redirects: 0 };
  $("tAds").textContent = t.ads;
  $("tCookies").textContent = t.cookies;
  $("tYt").textContent = t.yt;
  $("tRedirects").textContent = t.redirects;
}

async function loadSites() {
  const { disabledSites = [] } = await chrome.storage.sync.get("disabledSites");
  const ul = $("siteList");
  ul.innerHTML = "";
  $("noSites").style.display = disabledSites.length ? "none" : "block";
  for (const site of disabledSites) {
    const li = document.createElement("li");
    li.innerHTML = `<span>${site}</span>`;
    const btn = document.createElement("button");
    btn.className = "btn danger";
    btn.textContent = "Retirer";
    btn.onclick = async () => {
      const { disabledSites: cur = [] } = await chrome.storage.sync.get("disabledSites");
      await chrome.storage.sync.set({ disabledSites: cur.filter((s) => s !== site) });
      loadSites();
    };
    li.appendChild(btn);
    ul.appendChild(li);
  }
}

async function loadFilters() {
  const { customFilters = {} } = await chrome.storage.sync.get("customFilters");
  const box = $("filterList");
  box.innerHTML = "";
  const hosts = Object.keys(customFilters);
  $("noFilters").style.display = hosts.length ? "none" : "block";
  for (const host of hosts) {
    const h = document.createElement("div");
    h.className = "filter-host";
    h.textContent = host;
    box.appendChild(h);
    for (const sel of customFilters[host]) {
      const div = document.createElement("div");
      div.className = "filter-item";
      div.innerHTML = `<span>${sel}</span>`;
      const btn = document.createElement("button");
      btn.className = "btn danger";
      btn.textContent = "Supprimer";
      btn.onclick = async () => {
        const { customFilters: cur = {} } = await chrome.storage.sync.get("customFilters");
        cur[host] = (cur[host] || []).filter((s) => s !== sel);
        if (!cur[host].length) delete cur[host];
        await chrome.storage.sync.set({ customFilters: cur });
        loadFilters();
      };
      div.appendChild(btn);
      box.appendChild(div);
    }
  }
}

async function loadEasyList() {
  const local = await chrome.storage.local.get(["easylistUpdated", "easylistCosmetic"]);
  $("easyUpdated").textContent = local.easylistUpdated || "jamais";
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  $("easyCount").textContent = rules.length + " / 25000";
  $("easyCount").textContent = `${rules.length} règles dynamiques, ${(local.easylistCosmetic || []).length} filtres cosmétiques chargés`;
}

// Mode debug
const dbg = $("debugToggle");
chrome.storage.sync.get({ debugLog: false }).then(({ debugLog }) => { dbg.checked = debugLog; });
dbg.onchange = () => chrome.storage.sync.set({ debugLog: dbg.checked });

$("resetTotals").onclick = async () => {
  await chrome.storage.sync.set({ totals: { ads: 0, cookies: 0, yt: 0, redirects: 0 } });
  loadTotals();
};
$("updateEasy").onclick = async () => {
  $("updateEasy").textContent = "Mise à jour…";
  await chrome.runtime.sendMessage({ type: "ari:updateEasyList" });
  $("updateEasy").textContent = "Mettre à jour maintenant";
  loadEasyList();
};

loadTotals();
loadSites();
loadFilters();
loadEasyList();
