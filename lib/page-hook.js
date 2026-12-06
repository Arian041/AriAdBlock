/* AriAdblock — hook injecté dans la PAGE (monde MAIN) à document_start.
   Bloque window.open vers des domaines publicitaires / redirecteurs connus,
   y compris des domaines inconnus mais "suspects" (nom de domaine évoquant
   une pub), quand la cible est un domaine différent de la page courante.
   (Version éprouvée : PAS d'interception de clics ni de watchdog de navigation,
   qui cassent les lecteurs des sites de streaming.) */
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
  // Noms de domaine évoquant une pub / un redirect / un tracking
  const SUSPECT = /(^|\.)(ads?|adserver|pop|popunder|click|redirect|tracker?|promo|banner|sponsor|adtech|yield|rev|adcash|propeller)/i;

  function isBadHost(hostname) {
    if (!hostname) return false;
    if (KNOWN_BAD.some((d) => hostname === d || hostname.endsWith("." + d))) return true;
    // Domaine différent de la page courante ET nom suspect
    if (hostname !== location.hostname && SUSPECT.test(hostname)) return true;
    return false;
  }

  const origOpen = window.open;
  window.open = function (url, target, features) {
    try {
      if (url) {
        const h = new URL(url, location.href).hostname;
        if (isBadHost(h)) {
          console.warn("[AriAdblock] pop-up bloqué :", url);
          return null;
        }
      }
    } catch (e) { /* URL invalide : on laisse passer */ }
    return origOpen.call(window, url, target, features);
  };
})();
