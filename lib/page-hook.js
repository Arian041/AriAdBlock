/* AriAdblock — hook injecté dans la PAGE (monde MAIN) à document_start.
   Gestion des pop-ups publicitaires (redirects, portails type CineRegal) :
   - Hors geste utilisateur : window.open vers un domaine pub est bloqué.
   - Pendant un vrai clic utilisateur (fenêtre de 3 s) : on laisse le pop-up
     s'ouvrir (certains sites ne valident leur bouton « Ouvrir une publicité »
     que si le pop-up s'ouvre vraiment), puis on le ferme automatiquement
     après 2 s. Le compteur du site s'incrémente, l'utilisateur ne voit pas la pub. */
"use strict";

(() => {
  const KNOWN_BAD = [
    "adf.ly", "adfoc.us", "adfocus.in", "linkvertise.com", "ouo.io", "ouo.press",
    "shrinkme.io", "shrinkearn.com", "bc.vc", "shorte.st", "cutt.ly", "clk.sh",
    "gplinks.in", "link1s.com", "linkcents.com", "adbypass.org", "lootlink.net",
    "tii.ai", "zegemo.com", "shortest.link", "earnlink.io", "money-link.net",
    "cutyion.com", "idsly.net", "spaste.com", "pdis.net", "nolatec.org",
    "popads.net", "popcash.net", "exoclick.com", "adsrvr.org", "adsafeprotected.com",
    "moatads.com", "serving-sys.com", "ads.yieldmo.com", "doubleclick.net",
    "googlesyndication.com", "ads.twitch.tv", "ads.youtube.com"
  ];
  const SUSPECT = /(^|\.)(ads?|adserver|pop|popunder|click|redirect|tracker?|promo|banner|sponsor|adtech|yield|rev|adcash|propeller)/i;
  // Chemin de portail redirect servi par le même domaine (CineRegal, etc.)
  const REDIRECT_PATH = /\/(redirect|redir|out|go|link|click|pub|ads?|track|portal|advert|banner|sponsor|open)[/?=&]/i;

  function isBadUrl(u) {
    if (!u) return false;
    try {
      const url = new URL(u, location.href);
      const h = url.hostname;
      if (KNOWN_BAD.some((d) => h === d || h.endsWith("." + d))) return true;
      if (h !== location.hostname && SUSPECT.test(h)) return true;
      // portail redirect sur le même domaine
      if (h === location.hostname && REDIRECT_PATH.test(url.pathname)) return true;
    } catch (e) { return false; }
    return false;
  }

  const IS_TWITCH = /(^|\.)twitch\.tv$/.test(location.hostname);

  // Fenêtre de grâce après un vrai clic utilisateur
  let allowPopupUntil = 0;
  document.addEventListener("click", () => {
    allowPopupUntil = Date.now() + 3000;
  }, true);

  // Sur Twitch, window.open modifié est détectable (anti-adblock) : on ne le patch pas.
  if (!IS_TWITCH) {
  const origOpen = window.open;
  window.open = function (url, target, features) {
    try {
      if (url) {
        if (isBadUrl(url)) {
          if (Date.now() < allowPopupUntil) {
            // Clic utilisateur : on ouvre, le site valide sa progression,
            // puis on ferme le pop-up tout seul au bout de 2 s.
            const w = origOpen.call(window, url, target, features);
            if (w) setTimeout(() => { try { w.close(); } catch (e) {} }, 1200);
            return w;
          }
          console.warn("[AriAdblock] pop-up bloqué :", url);
          return null;
        }
      }
    } catch (e) { /* URL invalide : on laisse passer */ }
    return origOpen.call(window, url, target, features);
  };
  } // fin if (!IS_TWITCH)

  // ---------- Twitch : retrait des segments pub des playlists m3u8 ----------
  // Au lieu d'un passe-tout réseau (allowAllRequests), on réécrit la playlist HLS
  // du lecteur dans le contexte page : les segments pub (marqueurs SCTE-35
  // #EXT-X-CUE-OUT…#EXT-X-CUE-IN, URLs « stitched »/ad) sont retirés avant que le
  // player ne les parse. Aucune requête n'est bloquée → indétectable par
  // l'anti-adblock de Twitch. Actif uniquement si le content script a posé
  // data-ari-twitch-skip="1" sur <html>.
  function adSkipEnabled() {
    return IS_TWITCH && document.documentElement.dataset.ariTwitchSkip === "1";
  }
  function stripAdSegments(m3u8) {
    const lines = m3u8.split("\n");
    const out = [];
    let inAd = false, removed = 0;
    for (const line of lines) {
      const t = line.trim();
      if (t.startsWith("#EXT-X-CUE-OUT")) { inAd = true; out.push(line); continue; }
      if (t.startsWith("#EXT-X-CUE-IN")) { inAd = false; out.push(line); continue; }
      if (t && !t.startsWith("#")) {
        if (inAd || /(stitched|[-?]ad[-?.=]|adbreak|advert)/i.test(t)) { removed++; continue; }
      }
      out.push(line);
    }
    if (!removed) return m3u8;
    console.warn("[AriAdblock] playlist m3u8 nettoyée :", removed, "segment(s) pub retiré(s)");
    return out.join("\n");
  }
  if (IS_TWITCH) {
    // On ne touche PAS à window.open sur Twitch (détectable) — patch ci-dessus déjà sauté plus haut.
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const p = origFetch.apply(this, arguments);
      if (!/\.m3u8/i.test(url)) return p;
      return p.then((resp) => {
        if (!adSkipEnabled()) return resp;
        return resp.text().then((txt) => new Response(stripAdSegments(txt), {
          status: resp.status, headers: { "content-type": "application/vnd.apple.mpegurl" }
        }));
      });
    };
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__ariUrl = u; return origOpen.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      if (/\.m3u8/i.test(this.__ariUrl || "") && adSkipEnabled()) {
        this.addEventListener("load", function () {
          try {
            const cleaned = stripAdSegments(this.responseText || "");
            Object.defineProperty(this, "responseText", { configurable: true, get: () => cleaned });
          } catch (e) {}
        });
      }
      return origSend.apply(this, arguments);
    };
  }
})();
