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

  // ---------- Twitch : strip des pubs dans les playlists m3u8 ----------
  // Port de TwitchAdSolutions (strip/vaft) : on retire les segments pub
  // ("stitched-ad", marqueurs CUE-OUT/IN), on vide les lignes PREFETCH et on
  // neutralise les URLs de tracking de l'overlay pub. Si possible, on sert
  // d'abord une playlist "propre" demandée avec player=embed (les player types
  // backup sont souvent sans pub — technique vaft).
  function stripAdSegments(textStr) {
    const lines = textStr.replaceAll("\r", "").split("\n");
    // Garde vaft : si le dernier segment est live (bord du direct), ne RIEN stripper
    // (retirer le bord live fait staller le player → écran noir / buffering infini).
    for (let i = lines.length - 1; i >= 0; i--) {
      const t = lines[i].trim();
      if (t.startsWith("#EXTINF")) {
        if (t.includes(",live")) return textStr;
        break;
      }
    }
    const out = [];
    let inAd = false, removed = 0;
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      line = line
        .replaceAll(/(X-TV-TWITCH-AD-URL=")[^"]*(")/g, "$1https://twitch.tv$2")
        .replaceAll(/(X-TV-TWITCH-AD-CLICK-TRACKING-URL=")[^"]*(")/g, "$1https://twitch.tv$2");
      const t = line.trim();
      if (t.startsWith("#EXT-X-CUE-OUT")) { inAd = true; out.push(line); continue; }
      if (t.startsWith("#EXT-X-CUE-IN")) { inAd = false; out.push(line); continue; }
      if (t.startsWith("#EXT-X-TWITCH-PREFETCH:")) { out.push(""); continue; }
      if (line.startsWith("#EXTINF") && i < lines.length - 1 && lines[i + 1] && !lines[i + 1].startsWith("#")) {
        const seg = lines[i + 1];
        if (inAd || seg.includes("stitched")) { removed++; i++; out.push(""); out.push(""); continue; }
      }
      out.push(line);
    }
    if (removed) console.warn("[AriAdblock] m3u8 nettoyée :", removed, "segment(s) pub retiré(s)");
    return out.join("\n");
  }
  async function fetchCleanVariant(realFetch, url) {
    try {
      const u = new URL(url, location.href);
      if (!/ttvnw\.net/i.test(u.hostname)) return null;
      u.searchParams.set("player", "embed");
      const r = await realFetch(u.toString(), { credentials: "include" });
      if (!r.ok) return null;
      const t = await r.text();
      if (t.includes("#EXTINF") && !t.includes("stitched")) return t;
      return null;
    } catch (e) { return null; }
  }

  // Sur Twitch, on ne patch RIEN dans le monde MAIN (ni window.open, ni fetch/XHR,
  // ni Worker) : un wrapper Worker/fetch a fait planter le bootstrap de la page
  // (écran noir au chargement) et est détectable par l'anti-adblock. Le contournement
  // des pubs Twitch passe EXCLUSIVEMENT par le content script (monde isolé,
  // indétectable) : mute + masquage de l'overlay + badge. stripAdSegments reste
  // exposé pour les tests (tests/twitch-sandbox.mjs).
  window.__ariStripAdSegments = stripAdSegments;
})();
