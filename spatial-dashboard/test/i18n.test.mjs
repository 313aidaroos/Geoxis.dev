import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

// Same rules as every Ixis site (docs/I18N.md in Socixis.dev): 12 languages, keyed by English text,
// brand and plan names never translated.
const LOCALES = ["en", "es", "ar", "fr", "pt", "de", "zh", "hi", "tr", "ru", "ja", "ko"];
const BRANDS = ["Socixis", "Cixy", "Ixis", "Apixis", "Geoxis", "Apixis ID", "Apixis Wallet"];
const IXL = "public/ixl";
const PAGES = ["index.html", "pricing.html", "track.html", "fleet.html", "support.html", "login.html", "admin.html", "set-password.html", "terms.html", "privacy.html", "auth/callback.html", "public/companies.html", "public/feed.html"];
const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const dict = (locale) => JSON.parse(read(`${IXL}/${locale}.json`));

test("ships a dictionary for all 12 languages, covering every English string", () => {
  const english = Object.keys(dict("en"));
  assert.ok(english.length > 20);
  for (const locale of LOCALES) {
    assert.ok(existsSync(new URL(`${IXL}/${locale}.json`, root)), locale);
    const d = dict(locale);
    for (const key of english) assert.ok(typeof d[key] === "string" && d[key].trim(), `${locale}: ${key}`);
  }
});

test("brand and plan names stay in English in every language", () => {
  for (const locale of LOCALES) {
    for (const [english, text] of Object.entries(dict(locale))) {
      for (const brand of BRANDS) {
        if (new RegExp(`\\b${brand}\\b`).test(english)) assert.ok(text.includes(brand), `${locale}: ${brand} in "${text}"`);
      }
    }
  }
});

test("detection order is saved pick, then country, then browser, then English", () => {
  const src = read(`${IXL}/i18n.js`);
  const saved = src.indexOf("var saved = readCookie()");
  const country = src.indexOf('fetch("/api/locale"');
  assert.ok(saved > 0 && country > saved);
  assert.ok(src.includes('fromCountry || fromBrowser() || "en"'));
  assert.match(src, /RTL = \["ar"\]/);
  assert.match(read(`${IXL}/language-picker.js`), /SHARED_COOKIE_DOMAINS = \["apixis\.dev"\]/);
});

test("every page loads the translator in <head>", () => {
  for (const page of PAGES) {
    const html = read(page);
    const head = html.slice(0, html.search(/<\/head>/i));
    assert.ok(head.includes('<script src="/ixl/i18n.js" data-static></script>'), page);
  }
});

test("/api/locale maps the Vercel country header to a language", async () => {
  const { default: handler } = await import(new URL("api/locale.js", root));
  const call = (country) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
    handler({ headers: country ? { "x-vercel-ip-country": country } : {} }, res);
    return res;
  };
  assert.equal(call("SA").body.countryLocale, "ar");
  assert.equal(call("mx").body.countryLocale, "es");
  assert.equal(call("US").body.countryLocale, null);
  assert.equal(call(null).body.country, null);
  assert.equal(call("CN").headers["Cache-Control"], "private, no-store");
});
