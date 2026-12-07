/* AriAdblock — listes de filtres partagées (chargées aussi dans les content scripts).
   Contient : sélecteurs cosmétiques publicitaires, bannières de cookies connues,
   et la configuration du traitement spécial YouTube. */
"use strict";

const ARI_FILTERS = {
  // Sélecteurs cosmétiques génériques (publicités, overlays, popups, trackers visibles)
  cosmeticSelectors: [
    // --- Génériques ---
    '[id*="ad-banner"]', '[class*="ad-banner"]',
    '[id*="adbanner"]', '[class*="adbanner"]',
    '[id*="ad-banner"]', '[class*="ad-banner"]',
    '[id^="ad_"]', '[class^="ad_"]',
    '[id*="advert"]', '[class*="advert"]',
    '[id*="-ads"]', '[class*="-ads"]',
    '[class*="adsbox"]', '[id*="adsbox"]',
    '.ad', '.ads', '.advertisement', '.advertising', '.ad-container', '.ad-wrapper',
    '.adsbygoogle', 'ins.adsbygoogle',
    '[data-ad-slot]', '[data-ad-client]', '[data-ad-slot]',
    'iframe[src*="doubleclick.net"]', 'iframe[src*="googlesyndication.com"]',
    'iframe[src*="adservice.google"]',
    '.sponsored', '.sponsored-content', '[data-sponsored]',
    '.popup-overlay', '.modal-overlay', '[class*="newsletter-modal"]',
    '[class*="cookie"]', '[id*="cookie"]',
    // --- Réseaux sociaux / vidéos ---
    '.ytp-ad-module', '.ytp-ad-overlay-container', '.ytp-ad-text-overlay',
    '.video-ads', '.ytp-ad-player-overlay', '.ytp-ad-image-overlay',
    // --- Lecteurs ---
    '[class*="jw-ad"]', '[class*="jwplayer"] [id*="ad"]',
    // Pubs preroll / overlays des lecteurs de streaming (videojs, jwplayer, plyr…)
    '[class*="preroll"]', '[id*="preroll"]', '[class*="ad-overlay"]', '[id*="ad-overlay"]',
    '[class*="ad-container"]', '[id*="ad-container"]', '.jw-ad', '.jw-ad-container',
    '.videojs .vjs-ad', '[class*="vast"]', '[id*="vast"]', '[class*="adbreak"]', '[id*="adbreak"]',
    // --- Boutons flottants génériques ---
    '.scroll-to-top', '[class*="back-to-top"]',
    // --- Twitch : couches d'interface des pubs ---
    '[data-a-target="player-ad-notice"]', '[data-a-target="animated-ad-banner"]',
    '[class*="player-ad"]', '[class*="video-ad"]', '.video-player__overlay-ad',
    '[class*="ad-banner"]', '[id*="ad-banner"]'
  ],

  // Bannières de consentement cookies : sélecteurs connus (OneTrust, Didomi, Quantcast, CMP courantes)
  cookieBannerSelectors: [
    '#onetrust-consent-sdk', '#onetrust-banner-sdk', '.onetrust-pc-dark-filter',
    '#didomiHost', '.didomi-popup-container', '#didomi-notice',
    '#qc-cmp2-container', '.qc-cmp2-container',
    '#axeptio_overlay', '#axeptio_container', '.axeptio-widget',
    '#gdpr-consent', '#gdpr-banner', '.gdpr-banner', '#gdpr-banner-container',
    '#cookie-banner', '.cookie-banner', '#cookieBanner', '.cookieBanner',
    '#cookie-consent', '.cookie-consent', '#cookieConsent', '.cookie-consent-banner',
    '#cookies-banner', '.cookies-banner', '#cookie-notice', '.cookie-notice',
    '#consent-banner', '.consent-banner', '#consentBanner',
    '#privacy-banner', '.privacy-banner', '#privacyBanner',
    '[class*="cookie-consent"]', '[id*="cookie-consent"]',
    '[class*="consent-banner"]', '[id*="consent-banner"]',
    '[class*="gdpr"]', '[id*="gdpr"]',
    '[role="dialog"][aria-label*="cookie" i]', '[role="dialog"][aria-label*="consentement" i]',
    '[class*="cmp-"]', '[id*="cmp-banner"]',
    '#usercentrics-root', '.uc-banner',
    '#CybotCookiebotDialog', '#CookieDeclaration',
    '.osano-cm-window', '#osano-cookie-banner',
    '.truste_overlay', '.truste_box_overlay', '#truste-banner',
    '.evidon-banner', '#evidon-banner',
    '.cli-modal', '#cookie-law-info-bar',
    '.modal-cookie', '#modal-cookie',
    '[data-testid="consent-banner"]', '[data-testid="cookie-banner"]',
    // CMP i41 / « Privacy Options » (The Independent, etc.)
    '[class*="privacy-options"]', '[id*="privacy-options"]',
    '[class*="i41"]', '[id*="i41"]',
    '[class*="privacy-banner"]', '[id*="privacy-banner"]',
    'iframe[src*="consent"]', 'iframe[src*="privacy"]',
    '[class*="cc-banner"]', '[class*="cc-window"]',
    // Twitch et CMP génériques : bannières + voiles sombres (backdrops)
    '[data-a-target*="consent" i]', '[class*="consent"]', '[id*="consent"]',
    '[data-a-target="consent-banner"]', '.consent-banner', '[class*="consentBanner"]',
    '[class*="cookiebanner"]', '[id*="cookiebanner"]',
    '[class*="backdrop"]', '[id*="backdrop"]',
    '[class*="modal-overlay"]', '[id*="modal-overlay"]',
    '[class*="scrim"]', '[id*="scrim"]',
    '.tw-modal', '[data-a-target="modal"]'
  ],

  // Sélecteurs SPECIFIQUES (IDs/classes de CMP connus) utilisés pour le CSS injecté.
  // Les sélecteurs génériques [class*="cookie"] etc. ne sont PAS mis en CSS :
  // ils peuvent matcher un conteneur de layout entier (page noire). Ils sont
  // traités en JS avec garde "ressemble à un bandeau".
  cookieCssSelectors: [
    "#onetrust-consent-sdk", "#onetrust-banner-sdk", ".onetrust-pc-dark-filter",
    "#didomiHost", ".didomi-popup-container", "#didomi-notice",
    "#qc-cmp2-container", ".qc-cmp2-container", "#axeptio_overlay", "#axeptio_container",
    "#gdpr-consent", "#gdpr-banner", "#cookie-banner", ".cookie-banner", "#cookieBanner",
    "#cookie-consent", ".cookie-consent", "#cookieConsent", "#consent-banner", ".consent-banner",
    "#usercentrics-root", ".uc-banner", "#CybotCookiebotDialog", ".osano-cm-window",
    ".truste_overlay", ".truste_box_overlay", "#evidon-banner", "#CookieDeclaration"
  ],

  // Mots-clés des boutons "Tout refuser" (cliquer dessus plutôt que fermer)
  rejectKeywords: [
    'tout refuser', 'tout rejeter', 'refuser tout', 'refuse all', 'reject all',
    'reject cookies', 'refuser les cookies', 'refuser', 'rejeter',
    'non merci', 'no thanks', 'decline', 'refuse', "tout désactiver",
    'désactiver tout', 'disable all', 'continuer sans accepter',
    'ne pas accepter', 'do not accept', 'refuser tout et fermer',
    // Consentement minimal (ex. « ESSENTIAL COOKIES ONLY » sur The Independent)
    'essential cookies only', 'cookies essentiels uniquement', 'cookies essentiels seulement',
    'essential cookies', 'necessary cookies only', 'cookies nécessaires uniquement',
    'refuser tout et fermer', 'fermer sans accepter', 'close without accepting'
  ],

  // Mots-clés des boutons d'acceptation (à éviter de cliquer)
  acceptKeywords: ['tout accepter', 'accept all', 'accepter tout', 'j\'accepte', 'ok', 'accept', 'accepter'],

  // Configuration spéciale YouTube
  youtube: {
    skipButtonSelectors: [
      '.ytp-ad-skip-button', '.ytp-skip-ad-button', '.ytp-ad-skip-button-modern',
      'button.ytp-ad-skip-button-container', '.ytp-ad-skip-button-slot'
    ],
    adModuleSelectors: [
      '.ytp-ad-module', '.video-ads', '.ytp-ad-player-overlay',
      '.ytp-ad-overlay-container', '#masthead-ad', '.ytd-promoted-shelf-renderer',
      'ytd-ad-slot-renderer', 'ytd-promoted-video-renderer',
      '.ytd-display-ad-renderer', 'ytd-banner-promo-renderer',
      '#player-ads', '.ytp-ad-text', 'ytd-video-masthead-ad-v3-renderer'
    ],
    // Quand une pub vidéo est détectée, on avance la vidéo
    adVideoClasses: ['ad-showing', 'ad-interrupting'],
    // Dialogues agaçants (ex. « Vous êtes déconnecté », confirmation « not a bot »)
    dialogSelectors: [
      'ytd-popup-container',
      'tp-yt-paper-dialog',
      'ytd-dialog-manager',
      'yt-confirm-dialog-renderer',
      'ytd-modal-with-title-and-button-renderer',
      'paper-dialog[role="dialog"]'
    ],
    // Boutons de fermeture des dialogues YouTube (« Annuler », « Cancel »…)
    dialogDismissKeywords: ['annuler', 'cancel', 'fermer', 'close', 'non merci', 'no thanks', 'no, thanks'],
    // Vitesse de vérification (ms) — faible pour rester réactif mais pas gourmand
    checkIntervalMs: 250
  },

  // ---------- Twitch : domaines critiques du lecteur à AUTORISER ----------
  // (bloquer l'un d'eux casse le player Amazon IVS → écran noir)
  twitchProtect: {
    enabled: true,
    // Domaines du lecteur / API à laisser passer quand le toggle Twitch est ON
    allowDomains: [
      "twitch.tv", "gql.twitch.tv", "edge.ads.twitch.tv", "ads.twitch.tv",
      "video.ads.twitch.tv", "aax-us-east.amazon-adsystem.com", "aax.amazon-adsystem.com",
      "amazon-adsystem.com", "*.ttvnw.net", "*.twitch.tv"
    ],
    allowPaths: ["/x/px/"] // sonde anti-adblock TWILIGHT_BLOCKER_PROBE
  },

  // ---------- SponsorBlock : segments sponsorisés par les vidéastes ----------
  sponsorBlock: {
    enabled: true,
    api: "https://sponsor.ajay.app/api/skipSegments",
    // Catégories sautées automatiquement (sponsor = pub intégrée par le YouTuber)
    categories: ["sponsor", "selfpromo", "interaction", "intro", "outro", "preview"],
    // Marge (s) pour ne pas couper la fin du segment
    skipPaddingSec: 0.05
  },

  // Domaines publicitaires bloqués au niveau réseau (complétés par le ruleset déclaratif)
  extraBlockedHosts: [],

  // ---------- Pages de redirect / interstitiels (sites de streaming, etc.) ----------
  // Pattern de nom de domaine "suspect" (pub / redirect / tracking)
  redirectSuspectPattern: "(^|\\.)(ads?|adserver|pop|popunder|click|redirect|tracker?|promo|banner|sponsor|adtech|yield|adcash|propeller)",

  // Mots d'UI à NE JAMAIS masquer (barre de progression, pause, plein écran, chat…)
  uiProtectedPattern: "control|progress|timeline|seek|play|pause|fullscreen|volume|lecture|lecteur|barre|slider|scrubber|track|rail|fill|buffer|duration|btn|button|send|emoji|chat|comment|message",

  // Domaines de raccourcisseurs / redirecteurs publicitaires bloqués au niveau réseau
  redirectHosts: [
    "adf.ly", "adfoc.us", "adfocus.in", "linkvertise.com", "ouo.io", "ouo.press",
    "shrinkme.io", "shrinkearn.com", "bc.vc", "shorte.st", "cutt.ly", "clk.sh",
    "adflike.com", "gplinks.in", "link1s.com", "linkcents.com", "adbypass.org",
    "lootlink.net", "tii.ai", "zegemo.com", "shortest.link", "earnlink.io",
    "money-link.net", "cutyion.com", "idsly.net", "spaste.com", "pdis.net",
    "nolatec.org", "popads.net", "popcash.net", "exoclick.com"
  ],

  // Mots-clés des boutons de passage des pages interstitielles
  // (volontairement restrictifs : jamais de mots génériques comme « voir » ou « télécharger"
  //  qui clicqueraient n'importe quel bouton sur YouTube ou ailleurs)
  redirectButtonKeywords: [
    "continuer", "passer l'annonce", "passer la pub", "skip ad", "skip this ad",
    "get link", "obtenir le lien", "accéder au lien", "go to link", "open link",
    "click to continue", "cliquez pour continuer", "proceed to", "procéder",
    "débloquer le lien", "lien suivant", "passer à la suite",
    // Portails de streaming (CineRegal, etc.) : bouton d'ouverture de pub requis
    "ouvrir une publicité", "ouvrir la publicité", "open ad", "view ad"
  ],

  // Sélecteurs d'éléments typiques des pages de redirect
  redirectPageSelectors: [
    '[class*="countdown"]', '[id*="countdown"]', '[class*="timer"]', '[id*="timer"]',
    '.skip-button', '.skip-ad', '[class*="skip"]', '[id*="skip"]',
    'form[action*="redirect"]', '[class*="redirect"]', '[id*="redirect"]'
  ]
};

// Exposition double : content script (window) et service worker (self)
if (typeof self !== "undefined") {
  self.ARI_FILTERS = ARI_FILTERS;
}
