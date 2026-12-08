#!/usr/bin/env node
/*
 * Sandbox de test Twitch pour AriAdblock.
 * Charge lib/page-hook.js dans un faux environnement « twitch.tv » (via vm) et vérifie :
 *   1. window.open / fetch / XMLHttpRequest restent NATIFS sur Twitch (anti-détection :
 *      Twitch teste fetch.toString() === "function fetch() { [native code] }" etc.)
 *   2. Sur un autre site, window.open est bien patché (blocage des pop-ups actif).
 *   3. stripAdSegments nettoie une playlist m3u8 avec segments pub (CUE-OUT/IN, stitched).
 *   4. Une playlist propre n'est pas modifiée.
 * Usage : node tests/twitch-sandbox.mjs
 */
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hookSrc = fs.readFileSync(path.join(ROOT, "lib/page-hook.js"), "utf8");

function makeEnv(hostname) {
  const listeners = {};
  const documentElement = { dataset: {}, setAttribute() {}, getAttribute() { return null; } };
  const fakeFetch = function fetch() { return Promise.resolve(); };
  const fakeOpen = function open() { return null; };
  const xhrProto = { open() {}, send() {} };
  class XMLHttpRequest { constructor() { Object.assign(this, xhrProto); } }
  const sandbox = {
    console,
    location: { hostname, href: "https://" + hostname + "/" },
    document: {
      documentElement,
      addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
      createElement: () => ({ style: {}, set textContent(v) {}, remove() {} }),
      head: null,
    },
    window: null,
    XMLHttpRequest,
    Response: class Response {},
    setTimeout,
  };
  sandbox.window = sandbox;
  sandbox.window.fetch = fakeFetch;
  sandbox.window.open = fakeOpen;
  sandbox.window.Worker = class Worker {};
  sandbox.Blob = class Blob { constructor(parts) { this.parts = parts; } };
  sandbox.URL = Object.assign(function URL(u) { return new URL(u); }, URL, { createObjectURL: () => "blob:fake" });
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return { sandbox, fakeFetch, fakeOpen, xhrProto, documentElement };
}

let failures = 0;
const check = (name, cond) => {
  console.log((cond ? "PASS" : "FAIL") + "  " + name);
  if (!cond) failures++;
};

// --- 1. Environnement twitch.tv : rien ne doit être patché ---
const tw = makeEnv("www.twitch.tv");
vm.runInContext(hookSrc, tw.sandbox);
check("twitch.tv: window.open non patché (toString natif)",
  tw.sandbox.window.open === tw.fakeOpen && /\[native code\]|function open/.test(tw.sandbox.window.open.toString()));
check("twitch.tv: fetch patché MAIS toString() usurpé (natif)",
  tw.sandbox.window.fetch !== tw.fakeFetch && tw.sandbox.window.fetch.toString().includes("[native code]"));
check("twitch.tv: XHR.send patché MAIS toString() usurpé (natif)",
  tw.sandbox.XMLHttpRequest.prototype.send !== tw.xhrProto.send && tw.sandbox.XMLHttpRequest.prototype.send.toString().includes("[native code]"));
// Worker wrappé (délégation fetch du WASM IVS) mais toString natif
check("twitch.tv: Worker wrappé MAIS toString() usurpé (natif)",
  typeof tw.sandbox.window.Worker === "function" && tw.sandbox.window.Worker.toString().includes("[native code]"));
// Worker créé via blob: URL contenant le wasmworker IVS → doit être réécrit (shim injecté)
// (environnement frais pour ne pas polluer les tests précédents)
let createdWith = null;
class FakeNativeWorker { constructor(u) { createdWith = u; } addEventListener() {} postMessage() {} }
const tw2 = makeEnv("www.twitch.tv");
tw2.sandbox.window.Worker = FakeNativeWorker;
const xp = tw2.xhrProto;
xp.overrideMimeType = function () {};
xp.open = function (m, u) { this.__url = u; };
xp.send = function () {
  this.responseText = /^blob:/i.test(this.__url || "") && /twitch\.tv/i.test(this.__url || "")
    ? "/* amazon-ivs-wasmworker content */ self.postMessage({});"
    : "/* normal worker */";
};
vm.runInContext(hookSrc, tw2.sandbox);
new tw2.sandbox.window.Worker("blob:https://www.twitch.tv/abc123");
check("twitch.tv: worker IVS (blob:) réécrit avec le shim", createdWith === "blob:fake");
createdWith = null;
new tw2.sandbox.window.Worker("https://example.com/normal-worker.js");
check("twitch.tv: worker non-IVS laissé tel quel", createdWith === "https://example.com/normal-worker.js");
check("twitch.tv: stripAdSegments exposé pour tests",
  typeof tw.sandbox.window.__ariStripAdSegments === "function");

// --- 2. Autre site : window.open doit être patché ---
const other = makeEnv("example.com");
vm.runInContext(hookSrc, other.sandbox);
check("example.com: window.open patché (blocage pop-ups actif)",
  other.sandbox.window.open !== other.fakeOpen);

// --- 3. stripAdSegments sur playlist avec pub ---
const strip = tw.sandbox.window.__ariStripAdSegments;
const m3u8Ad = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  "#EXTINF:6.0,",
  "seg1.ts",
  "#EXT-X-CUE-OUT:30.0",
  "#EXTINF:6.0,",
  "https://video-weaver.fra01.hls.ttvnw.net/v1/segment/stitched-ad-1.ts",
  "#EXTINF:6.0,",
  "https://video-weaver.fra01.hls.ttvnw.net/v1/segment/stitched-ad-2.ts",
  "#EXT-X-CUE-IN",
  "#EXT-X-TWITCH-PREFETCH:https://video-weaver.fra01.hls.ttvnw.net/v1/segment/stitched-ad-3.ts",
  "#EXTINF:6.0,",
  "seg2.ts",
  "#EXT-X-ENDLIST",
].join("\n");
const cleaned = strip(m3u8Ad);
check("m3u8: segments pub stitched-ad retirés", !cleaned.includes("stitched-ad"));
check("m3u8: lignes PREFETCH vidées", !cleaned.includes("PREFETCH:https"));
check("m3u8: segments légitimes conservés", cleaned.includes("seg1.ts") && cleaned.includes("seg2.ts"));
const m3u8Clean = "#EXTM3U\n#EXTINF:6.0,\nseg1.ts\n#EXT-X-ENDLIST\n";
check("m3u8 propre: inchangé", strip(m3u8Clean) === m3u8Clean);
// Garde bord live (vaft) : playlist live avec pub ne doit PAS être strippée (évite le stall)
const m3u8Live = "#EXTM3U\n#EXTINF:6.0,\nseg1.ts\n#EXT-X-CUE-OUT:30.0\n#EXTINF:6.0,\nstitched-ad.ts\n#EXT-X-CUE-IN\n#EXTINF:2.0,live\nseg-live.ts\n";
check("m3u8 live: NON strippée (garde bord live, anti-stall)", strip(m3u8Live) === m3u8Live);

console.log(failures ? `\n${failures} test(s) en échec` : "\nTous les tests passent");
process.exit(failures ? 1 : 0);
