/*
 * Ixis language picker, plain JavaScript (no framework). Same behaviour as the next-intl picker on
 * Socixis (docs/I18N.md there): the pick is saved in the NEXT_LOCALE cookie on .apixis.dev, so it
 * follows the visitor across every Ixis site, and it always wins over country and browser detection.
 * The server reads that cookie and renders the page in the chosen language; this file only draws
 * the 🌐 button and saves the pick. The current language is <html lang>.
 *
 * Mounts into every [data-language-picker] element, or, if there is none, into a slim strip at the
 * top of <body>. data-language-picker="compact" shows the language code (e.g. "ES") instead of its name.
 */
(function () {
  "use strict";
  if (window.__ixisLanguagePicker) return;
  window.__ixisLanguagePicker = true;

  var LOCALES = ["en", "es", "ar", "fr", "pt", "de", "zh", "hi", "tr", "ru", "ja", "ko"];
  var NAMES = {
    en: "English", es: "Español", ar: "العربية", fr: "Français", pt: "Português", de: "Deutsch",
    zh: "中文（简体）", hi: "हिन्दी", tr: "Türkçe", ru: "Русский", ja: "日本語", ko: "한국어",
  };
  var LABEL = {
    en: "Language", es: "Idioma", ar: "اللغة", fr: "Langue", pt: "Idioma", de: "Sprache",
    zh: "语言", hi: "भाषा", tr: "Dil", ru: "Язык", ja: "言語", ko: "언어",
  };
  var SHARED_COOKIE_DOMAINS = ["apixis.dev"];
  var MAX_AGE = 60 * 60 * 24 * 365;

  var CSS =
    ".ixl-strip{display:flex;justify-content:flex-end;padding:4px 16px;background:#11161f;position:relative;z-index:1000}" +
    ".ixl{position:relative;display:inline-block;font:500 13px/1.2 system-ui,-apple-system,'Segoe UI',sans-serif;letter-spacing:normal;text-transform:none}" +
    ".ixl-button{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;border:1px solid #ffffff55;background:transparent;color:#fff;font:inherit;cursor:pointer}" +
    ".ixl-light .ixl-button{border-color:#0000002e;color:inherit}" +
    ".ixl-button:hover,.ixl-button[aria-expanded=true]{border-color:currentColor}" +
    ".ixl-menu{position:absolute;inset-inline-end:0;top:calc(100% + 6px);min-width:200px;max-height:min(70vh,440px);overflow-y:auto;margin:0;padding:6px;list-style:none;border-radius:10px;border:1px solid #d5d9e6;background:#fff;color:#1b1b3a;box-shadow:0 12px 32px #0006;z-index:1001;text-align:start}" +
    ".ixl-menu li{display:flex;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:6px;cursor:pointer}" +
    ".ixl-menu li:hover,.ixl-menu li:focus-visible,.ixl-menu li[aria-selected=true]{background:#eef1f8;outline:none}";

  function current() {
    var lang = (document.documentElement.getAttribute("lang") || "en").toLowerCase().split("-")[0];
    return LOCALES.indexOf(lang) >= 0 ? lang : "en";
  }

  function cookieDomain(host) {
    host = String(host || "").toLowerCase();
    for (var i = 0; i < SHARED_COOKIE_DOMAINS.length; i++) {
      var d = SHARED_COOKIE_DOMAINS[i];
      if (host === d || host.slice(-(d.length + 1)) === "." + d) return "." + d;
    }
    return null;
  }

  function save(locale) {
    var domain = cookieDomain(location.hostname);
    document.cookie =
      "NEXT_LOCALE=" + locale + "; Path=/; Max-Age=" + MAX_AGE + "; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "") + (domain ? "; Domain=" + domain : "");
  }

  function mount(host) {
    if (host.getAttribute("data-ixl-ready")) return;
    host.setAttribute("data-ixl-ready", "1");
    var active = current();
    var compact = host.getAttribute("data-language-picker") === "compact";
    var root = document.createElement("div");
    root.className = "ixl";
    var button = document.createElement("button");
    button.type = "button";
    button.className = "ixl-button";
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", LABEL[active] + ": " + NAMES[active]);
    button.innerHTML = '<span aria-hidden="true">🌐</span><span></span><span aria-hidden="true">▾</span>';
    button.children[1].textContent = compact ? active.toUpperCase() : NAMES[active];
    var menu = document.createElement("ul");
    menu.className = "ixl-menu";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", LABEL[active]);
    menu.hidden = true;
    LOCALES.forEach(function (locale) {
      var li = document.createElement("li");
      li.setAttribute("role", "option");
      li.tabIndex = 0;
      li.lang = locale;
      li.dir = locale === "ar" ? "rtl" : "ltr";
      li.setAttribute("aria-selected", String(locale === active));
      li.setAttribute("data-locale", locale);
      li.innerHTML = "<span></span>" + (locale === active ? '<span aria-hidden="true">✓</span>' : "");
      li.firstChild.textContent = NAMES[locale];
      menu.appendChild(li);
    });
    root.appendChild(button);
    root.appendChild(menu);
    host.appendChild(root);

    function setOpen(open) {
      menu.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      if (open) (menu.querySelector('[aria-selected="true"]') || menu.firstChild).focus();
    }
    function choose(locale) {
      setOpen(false);
      if (locale === active) return;
      save(locale);
      location.reload();
    }
    button.addEventListener("click", function () { setOpen(menu.hidden); });
    menu.addEventListener("click", function (e) {
      var li = e.target.closest("[data-locale]");
      if (li) choose(li.getAttribute("data-locale"));
    });
    menu.addEventListener("keydown", function (e) {
      var li = e.target.closest("[data-locale]");
      if (!li) return;
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(li.getAttribute("data-locale")); }
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        var items = Array.prototype.slice.call(menu.children);
        var i = items.indexOf(li);
        items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
      }
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !menu.hidden) { setOpen(false); button.focus(); } });
    document.addEventListener("mousedown", function (e) { if (!root.contains(e.target)) setOpen(false); });
  }

  function init() {
    if (!document.getElementById("ixl-css")) {
      var style = document.createElement("style");
      style.id = "ixl-css";
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    var hosts = document.querySelectorAll("[data-language-picker]");
    if (!hosts.length) {
      var strip = document.createElement("div");
      strip.className = "ixl-strip";
      strip.setAttribute("data-language-picker", "");
      document.body.insertBefore(strip, document.body.firstChild);
      hosts = [strip];
    }
    Array.prototype.forEach.call(hosts, mount);
  }

  window.IxisLanguagePicker = { save: save, cookieDomain: cookieDomain, current: current, init: init };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
