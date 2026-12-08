import type { LocalizedCopy } from '../../lib/i18n/language';

/**
 * Public-beta copy for the marketing surface.
 *
 * Only the hero eyebrow is left. Everything else that used to live here —
 * "free during the beta", "we'll warn you before pricing starts", the notice
 * over the /pricing matrix — described a paid future that the open-source
 * release retired. What the page says about money now comes from
 * `open-source.copy.ts`, gated on `PAYWALL` rather than `BETA`.
 *
 * When the beta ends this file is deleted along with the `BETA` branch that
 * reads it. All 20 supported locales; the parity test in
 * `tests/landing-i18n.test.tsx` holds it to the full set.
 */
export interface BetaCopy {
  /** Eyebrow above the hero headline. */
  eyebrow: string;
}

export const BETA_COPY: LocalizedCopy<BetaCopy> = {
  en: { eyebrow: 'Public beta' },
  fr: { eyebrow: 'Bêta publique' },
  es: { eyebrow: 'Beta pública' },
  de: { eyebrow: 'Öffentliche Beta' },
  pt: { eyebrow: 'Beta pública' },
  it: { eyebrow: 'Beta pubblica' },
  nl: { eyebrow: 'Publieke bèta' },
  pl: { eyebrow: 'Otwarta beta' },
  cs: { eyebrow: 'Veřejná beta' },
  el: { eyebrow: 'Δημόσια beta' },
  sv: { eyebrow: 'Öppen beta' },
  tr: { eyebrow: 'Herkese açık beta' },
  ru: { eyebrow: 'Открытая бета' },
  uk: { eyebrow: 'Відкрита бета' },
  vi: { eyebrow: 'Bản beta công khai' },
  id: { eyebrow: 'Beta publik' },
  th: { eyebrow: 'เบต้าสาธารณะ' },
  zh: { eyebrow: '公开测试版' },
  ja: { eyebrow: 'パブリックベータ' },
  ko: { eyebrow: '퍼블릭 베타' },
};
