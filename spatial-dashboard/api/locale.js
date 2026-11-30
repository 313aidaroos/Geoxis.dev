// GET /api/locale: the visitor's country language, for /ixl/i18n.js. Only used when there is no
// saved pick (the NEXT_LOCALE cookie); the browser caches the answer for the session. Same country
// map as every Ixis site (src/i18n/config.ts in Socixis.dev). Reads one request header, nothing else.
export const COUNTRY_LOCALE = {
  // Arabic
  SA: "ar", AE: "ar", EG: "ar", YE: "ar", IQ: "ar", JO: "ar", KW: "ar", QA: "ar", BH: "ar", OM: "ar",
  LB: "ar", SY: "ar", PS: "ar", LY: "ar", TN: "ar", DZ: "ar", MA: "ar", SD: "ar", MR: "ar",
  // Spanish
  ES: "es", MX: "es", AR: "es", CO: "es", CL: "es", PE: "es", VE: "es", EC: "es", GT: "es", CU: "es",
  BO: "es", DO: "es", HN: "es", PY: "es", SV: "es", NI: "es", CR: "es", PA: "es", UY: "es", PR: "es", GQ: "es",
  // French
  FR: "fr", BE: "fr", LU: "fr", MC: "fr", SN: "fr", CI: "fr", CM: "fr", ML: "fr", BF: "fr", NE: "fr",
  TD: "fr", GN: "fr", BJ: "fr", TG: "fr", CD: "fr", CG: "fr", GA: "fr", MG: "fr", HT: "fr",
  // Portuguese
  BR: "pt", PT: "pt", AO: "pt", MZ: "pt", CV: "pt", GW: "pt", ST: "pt", TL: "pt",
  // German
  DE: "de", AT: "de", CH: "de", LI: "de",
  // Chinese (Simplified)
  CN: "zh", TW: "zh", HK: "zh", MO: "zh",
  // Others
  IN: "hi", TR: "tr", RU: "ru", BY: "ru", KZ: "ru", KG: "ru", JP: "ja", KR: "ko",
};

export default function handler(req, res) {
  const raw = req.headers["x-vercel-ip-country"];
  const country = (Array.isArray(raw) ? raw[0] : raw || "").trim().toUpperCase() || null;
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.statusCode = 200;
  res.end(JSON.stringify({ country, countryLocale: (country && COUNTRY_LOCALE[country]) || null }));
}
