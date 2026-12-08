/**
 * Maps an ISO 3166-1 alpha-2 country code to its dominant language (ISO 639-1),
 * used by `GET /geo` to auto-pick the public site's language from the visitor's
 * Cloudflare-resolved country. This is a *detection* hint only — the web app
 * decides whether it actually has a translation for that language and otherwise
 * falls back (browser language → English), so the map can safely be broad even
 * for languages the site doesn't translate yet.
 *
 * One dominant language per country (the most widely used for a general
 * audience). Multilingual countries pick the most common single choice
 * (e.g. CH→de, CA→en, IN→en for a product-marketing context).
 */
export const COUNTRY_TO_LANGUAGE: Readonly<Record<string, string>> = {
  // English
  US: 'en',
  GB: 'en',
  CA: 'en',
  AU: 'en',
  NZ: 'en',
  IE: 'en',
  ZA: 'en',
  IN: 'en',
  PK: 'en',
  NG: 'en',
  GH: 'en',
  KE: 'en',
  UG: 'en',
  ZW: 'en',
  SG: 'en',
  PH: 'en',
  MY: 'en',
  JM: 'en',
  TT: 'en',
  MT: 'en',
  // Spanish
  ES: 'es',
  MX: 'es',
  AR: 'es',
  CO: 'es',
  CL: 'es',
  PE: 'es',
  VE: 'es',
  EC: 'es',
  GT: 'es',
  CU: 'es',
  BO: 'es',
  DO: 'es',
  HN: 'es',
  PY: 'es',
  SV: 'es',
  NI: 'es',
  CR: 'es',
  PA: 'es',
  UY: 'es',
  PR: 'es',
  GQ: 'es',
  // Portuguese
  BR: 'pt',
  PT: 'pt',
  AO: 'pt',
  MZ: 'pt',
  CV: 'pt',
  GW: 'pt',
  ST: 'pt',
  TL: 'pt',
  // French
  FR: 'fr',
  BE: 'fr',
  LU: 'fr',
  MC: 'fr',
  SN: 'fr',
  CI: 'fr',
  ML: 'fr',
  CM: 'fr',
  CD: 'fr',
  CG: 'fr',
  GA: 'fr',
  BJ: 'fr',
  BF: 'fr',
  NE: 'fr',
  TG: 'fr',
  MG: 'fr',
  HT: 'fr',
  GN: 'fr',
  // German
  DE: 'de',
  AT: 'de',
  CH: 'de',
  LI: 'de',
  // Italian
  IT: 'it',
  SM: 'it',
  VA: 'it',
  // Dutch
  NL: 'nl',
  SR: 'nl',
  // Nordic
  SE: 'sv',
  NO: 'no',
  DK: 'da',
  FI: 'fi',
  IS: 'is',
  // Eastern Europe / Slavic
  RU: 'ru',
  BY: 'ru',
  KZ: 'ru',
  KG: 'ru',
  UA: 'uk',
  PL: 'pl',
  CZ: 'cs',
  SK: 'sk',
  BG: 'bg',
  RS: 'sr',
  HR: 'hr',
  SI: 'sl',
  MK: 'mk',
  BA: 'bs',
  // Other Europe
  GR: 'el',
  CY: 'el',
  RO: 'ro',
  MD: 'ro',
  HU: 'hu',
  AL: 'sq',
  EE: 'et',
  LV: 'lv',
  LT: 'lt',
  GE: 'ka',
  AM: 'hy',
  AZ: 'az',
  // East Asia
  JP: 'ja',
  KR: 'ko',
  KP: 'ko',
  CN: 'zh',
  TW: 'zh',
  HK: 'zh',
  MO: 'zh',
  MN: 'mn',
  // South / Southeast Asia
  TH: 'th',
  VN: 'vi',
  ID: 'id',
  KH: 'km',
  LA: 'lo',
  MM: 'my',
  BD: 'bn',
  LK: 'si',
  NP: 'ne',
  // Middle East / North Africa (Arabic + others)
  SA: 'ar',
  AE: 'ar',
  EG: 'ar',
  MA: 'ar',
  DZ: 'ar',
  TN: 'ar',
  LY: 'ar',
  IQ: 'ar',
  JO: 'ar',
  LB: 'ar',
  KW: 'ar',
  QA: 'ar',
  BH: 'ar',
  OM: 'ar',
  YE: 'ar',
  SY: 'ar',
  SD: 'ar',
  PS: 'ar',
  IL: 'he',
  IR: 'fa',
  AF: 'fa',
  TR: 'tr',
  // Sub-Saharan Africa (lingua franca choices)
  ET: 'am',
  TZ: 'sw',
  RW: 'rw',
  SO: 'so',
};

/** Cloudflare sends these pseudo-codes for unknown / anonymized clients. */
const UNKNOWN_COUNTRIES = new Set(['XX', 'T1', 'A1', 'A2', '', 'ZZ']);

/**
 * Resolve `{ country, language }` for a Cloudflare-style country code. Returns
 * a null country for unknown/anonymized clients, and a null language when the
 * (known) country isn't in the map — the caller falls back.
 */
export function resolveGeoLanguage(rawCountry: string | undefined | null): {
  country: string | null;
  language: string | null;
} {
  const country = (rawCountry ?? '').trim().toUpperCase();
  if (!country || UNKNOWN_COUNTRIES.has(country)) {
    return { country: null, language: null };
  }
  return { country, language: COUNTRY_TO_LANGUAGE[country] ?? null };
}
