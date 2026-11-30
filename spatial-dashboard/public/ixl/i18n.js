/*
 * Ixis translations for this static site, plain JavaScript and no new dependencies. Same rules as
 * every Ixis site (docs/I18N.md in Socixis.dev):
 *
 *   1. the saved pick, the NEXT_LOCALE cookie on .apixis.dev shared by all Ixis sites, always wins;
 *   2. otherwise the visitor's country (from /api/locale, which reads x-vercel-ip-country);
 *   3. otherwise the browser's languages;
 *   4. otherwise English.
 *
 * Loaded from <head> of every page as <script src="/ixl/i18n.js" data-static></script>. It sets
 * <html lang dir> at once and translates as soon as the page has parsed. Translations live in
 * /ixl/<locale>.json, keyed by the English text: every text node (and aria-label, placeholder, title,
 * alt) whose whole text matches a key is swapped, including text the page's own scripts add later.
 * Anything without an entry stays English. Brand and plan names are never translated. English
 * visitors get no extra work at all.
 */
(function () {
  "use strict";
  var LOCALES = ["en", "es", "ar", "fr", "pt", "de", "zh", "hi", "tr", "ru", "ja", "ko"];
  var RTL = ["ar"];
  var DETECTED_KEY = "ixis-detected-locale";
  var ATTRS = ["aria-label", "placeholder", "title", "alt"];
  var doc = document.documentElement;

  function isLocale(v) { return typeof v === "string" && LOCALES.indexOf(v) >= 0; }
  function readCookie() {
    var m = document.cookie.match(/(?:^|;\s*)NEXT_LOCALE=([^;]+)/);
    var v = m && m[1].split("-")[0].toLowerCase(); // "zh-CN" (older pickers) counts as "zh"
    return isLocale(v) ? v : null;
  }
  function fromBrowser() {
    var langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""];
    for (var i = 0; i < langs.length; i++) {
      var base = String(langs[i] || "").toLowerCase().split("-")[0];
      if (isLocale(base)) return base;
    }
    return null;
  }
  function session(get, value) {
    try { return get ? sessionStorage.getItem(DETECTED_KEY) : sessionStorage.setItem(DETECTED_KEY, value); } catch (e) { return null; }
  }

  var written = typeof WeakMap === "function" ? new WeakMap() : { get: function () {}, set: function () {} };
  var normalize = function (s) { return s.replace(/\s+/g, " ").trim(); };
  function translateNode(node, dict) {
    if (node.nodeType === 3) {
      var raw = node.nodeValue, key = normalize(raw);
      // Skip text we wrote ourselves, so a translation never re-triggers itself.
      if (written.get(node) === raw) return;
      if (key && Object.prototype.hasOwnProperty.call(dict, key)) {
        var lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
        var next = lead + dict[key] + trail;
        if (next !== raw) node.nodeValue = next;
        written.set(node, next);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "TEXTAREA" || tag === "CODE" || node.hasAttribute("data-no-i18n")) return;
    if (node.getAttribute("translate") === "no") return;
    for (var a = 0; a < ATTRS.length; a++) {
      var v = node.getAttribute(ATTRS[a]);
      if (v && Object.prototype.hasOwnProperty.call(dict, normalize(v)) && dict[normalize(v)] !== v) node.setAttribute(ATTRS[a], dict[normalize(v)]);
    }
    if (tag === "INPUT" && (node.type === "submit" || node.type === "button") && dict[normalize(node.value || "")]) node.value = dict[normalize(node.value)];
    for (var c = node.firstChild; c; c = c.nextSibling) translateNode(c, dict);
  }

  function apply(locale, dict) {
    doc.lang = locale;
    doc.dir = RTL.indexOf(locale) >= 0 ? "rtl" : "ltr";
    if (dict) {
      var title = normalize(document.title || "");
      if (Object.prototype.hasOwnProperty.call(dict, title) && dict[title] !== document.title) document.title = dict[title];
      translateNode(document.body, dict);
      if (window.MutationObserver) {
        var busy = false;
        new MutationObserver(function (records) {
          if (busy) return;
          busy = true;
          for (var i = 0; i < records.length; i++) {
            var r = records[i];
            if (r.type === "characterData") translateNode(r.target, dict);
            else for (var j = 0; j < r.addedNodes.length; j++) translateNode(r.addedNodes[j], dict);
          }
          busy = false;
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
        // Client-side navigation swaps <title> in <head>.
        new MutationObserver(function () {
          var t = normalize(document.title || "");
          if (Object.prototype.hasOwnProperty.call(dict, t) && dict[t] !== document.title) document.title = dict[t];
        }).observe(document.head, { childList: true, subtree: true, characterData: true });
      }
    }
    doc.classList.remove("ixis-i18n-pending");
    loadPicker();
  }

  function loadPicker() {
    if (document.querySelector('script[data-ixis-picker]')) return;
    var s = document.createElement("script");
    s.src = "/ixl/language-picker.js";
    s.defer = true;
    s.setAttribute("data-ixis-picker", "");
    document.head.appendChild(s);
  }

  // Static pages: translate as soon as the HTML has parsed. (React pages wait for hydration instead.)
  var hydrated = false, queue = [];
  var isStatic = !!(document.currentScript && document.currentScript.hasAttribute("data-static"));
  window.__ixlHydrated = function () {
    if (hydrated) return;
    hydrated = true;
    var q = queue; queue = [];
    q.forEach(function (fn) { fn(); });
  };
  function whenReady(fn) {
    if (hydrated) return fn();
    queue.push(fn);
  }
  if (isStatic) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", window.__ixlHydrated);
    else window.__ixlHydrated();
  }
  window.addEventListener("load", function () { setTimeout(window.__ixlHydrated, 3000); });

  function start(locale) {
    if (locale === "en") return whenReady(function () { apply("en", null); });
    doc.classList.add("ixis-i18n-pending");
    doc.lang = locale;
    doc.dir = RTL.indexOf(locale) >= 0 ? "rtl" : "ltr";
    // Never leave the page hidden: show it in English if the translations are slow or missing.
    var giveUp = setTimeout(function () { doc.classList.remove("ixis-i18n-pending"); }, 2500);
    fetch("/ixl/" + locale + ".json", { credentials: "same-origin" })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(function (dict) { whenReady(function () { clearTimeout(giveUp); apply(locale, dict); }); })
      .catch(function () { whenReady(function () { clearTimeout(giveUp); apply("en", null); }); });
  }

  var style = document.createElement("style");
  style.textContent =
    "html.ixis-i18n-pending body{visibility:hidden}" +
    // Letter-spacing breaks Arabic joining and Devanagari.
    "html:lang(ar) *,html:lang(hi) *{letter-spacing:normal!important}" +
    "html[dir=rtl],html[dir=rtl] body{overflow-x:clip}";
  (document.head || doc).appendChild(style);

  window.IxisI18n = { translateNode: translateNode, isLocale: isLocale, fromBrowser: fromBrowser };

  var saved = readCookie();
  if (saved) return start(saved);
  var cached = session(true);
  if (isLocale(cached)) return start(cached);
  doc.classList.add("ixis-i18n-pending");
  var fallback = setTimeout(function () { finish(null); }, 1200);
  var done = false;
  function finish(fromCountry) {
    if (done) return;
    done = true;
    clearTimeout(fallback);
    var locale = fromCountry || fromBrowser() || "en";
    session(false, locale);
    doc.classList.remove("ixis-i18n-pending");
    start(locale);
  }
  fetch("/api/locale", { credentials: "same-origin" })
    .then(function (r) { return r.ok ? r.json() : {}; })
    .then(function (body) { finish(isLocale(body && body.countryLocale) ? body.countryLocale : null); })
    .catch(function () { finish(null); });
})();
