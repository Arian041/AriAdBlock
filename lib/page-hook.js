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

  function isBadHost(hostname) {
    if (!hostname) return false;
    if (KNOWN_BAD.some((d) => hostname === d || hostname.endsWith("." + d))) return true;
    if (hostname !== location.hostname && SUSPECT.test(hostname)) return true;
    return false;
  }

  // Fenêtre de grâce après un vrai clic utilisateur
  let allowPopupUntil = 0;
  document.addEventListener("click", () => {
    allowPopupUntil = Date.now() + 3000;
  }, true);

  const origOpen = window.open;
  window.open = function (url, target, features) {
    try {
      if (url) {
        const h = new URL(url, location.href).hostname;
        if (isBadHost(h)) {
          if (Date.now() < allowPopupUntil) {
            // Clic utilisateur : on ouvre, le site valide sa progression,
            // puis on ferme le pop-up tout seul au bout de 2 s.
            const w = origOpen.call(window, url, target, features);
            if (w) setTimeout(() => { try { w.close(); } catch (e) {} }, 2000);
            return w;
          }
          console.warn("[AriAdblock] pop-up bloqué :", url);
          return null;
        }
      }
    } catch (e) { /* URL invalide : on laisse passer */ }
    return origOpen.call(window, url, target, features);
  };
})();
