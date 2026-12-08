import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGS } from '../src/lib/i18n/language';
import { PRICING_COPY, PRICING_META } from '../src/pages/marketing/pricing.copy';
import { SECTIONS_COPY } from '../src/pages/marketing/sections.copy';
import { VALUE_COPY } from '../src/pages/marketing/value.copy';
import { FEATURE_GRID, FEATURE_KEYS, PLAN_PRICING } from '../src/pages/marketing/pricing.data';

/**
 * Pricing is fully translated, not English-with-a-fallback.
 *
 * `useCopy` falls back to English silently, so an untranslated dictionary is
 * invisible — the page renders, just in the wrong language. It matters more
 * here than anywhere else on the site: the nav item leading to this page is
 * translated in all twenty languages, so a visitor is invited in in their own
 * language and would land on an English price list.
 */
describe('PRICING_COPY', () => {
  it('covers every supported language', () => {
    expect(SUPPORTED_LANGS.filter((lang) => !PRICING_COPY[lang])).toEqual([]);
    expect(SUPPORTED_LANGS.filter((lang) => !PRICING_META[lang])).toEqual([]);
  });

  it.each(SUPPORTED_LANGS)('%s is complete and two-tier', (lang) => {
    const t = PRICING_COPY[lang]!;

    // Two plans, in this order, keyed to the UserPlan enum.
    expect(t.plans.map((p) => p.id)).toEqual(['free', 'paid']);
    expect(Object.keys(t.columns).sort()).toEqual(['free', 'paid']);

    // Every row the matrix renders has a label in this locale, and no locale
    // carries a stray key the matrix would never show. `features` is typed
    // `Record<FeatureKey, string>`, so a *missing* key is already a compile
    // error — this catches the other direction and keeps the two files honest.
    expect(Object.keys(t.features).sort()).toEqual([...FEATURE_KEYS].sort());

    const labels = FEATURE_KEYS.map((k) => t.features[k]);
    for (const s of [...labels, t.h1, t.sub, t.teaserH2, t.teaserSub, t.compareLink]) {
      expect(s.trim()).not.toBe('');
    }
    for (const s of [t.included, t.comingSoon, t.unlimited]) {
      expect(s.trim()).not.toBe('');
    }
    for (const p of t.plans) {
      expect(p.name.trim()).not.toBe('');
      expect(p.tagline.trim()).not.toBe('');
      expect(p.ctaLabel.trim()).not.toBe('');
    }
    for (const s of [t.ctaCurrent, t.ctaManage, t.ctaUpgrade, t.mostPicked]) {
      expect(s.trim()).not.toBe('');
    }
  });

  it('actually translates — no language reuses the English headline', () => {
    const en = PRICING_COPY.en.h1;
    const reused = SUPPORTED_LANGS.filter((lang) => lang !== 'en' && PRICING_COPY[lang]?.h1 === en);
    expect(reused).toEqual([]);
  });

  // The matrix reads `FEATURE_GRID[key]` for every key it renders. The Record
  // type already demands exhaustiveness, but this pins the *order* list against
  // the entitlement map so a key deleted from one and not the other is caught.
  it('has an entitlement for every rendered row', () => {
    expect(Object.keys(FEATURE_GRID).sort()).toEqual([...FEATURE_KEYS].sort());
    expect(new Set(FEATURE_KEYS).size).toBe(FEATURE_KEYS.length);
  });

  // "Pro" names the plan and has to match the badge in the app, so it stays
  // untranslated in every locale — same treatment as "Stacks".
  it('keeps the plan name "Pro" untranslated everywhere', () => {
    for (const lang of SUPPORTED_LANGS) {
      expect(PRICING_COPY[lang]?.columns.paid).toBe('Pro');
      expect(PRICING_COPY[lang]?.plans[1]?.name).toBe('Pro');
    }
  });
});

/**
 * Price drift.
 *
 * `$19`/`$16` are hard-coded prose in twenty FAQ answers — they cannot be
 * interpolated without changing the dictionary type. So instead of preventing
 * the drift, this catches it: change a price without updating the copy and
 * this goes red instead of the site quietly quoting two different numbers.
 */
describe('prices in prose stay in step with PLAN_PRICING', () => {
  it.each(SUPPORTED_LANGS)('%s FAQ quotes the current prices', (lang) => {
    const answer = SECTIONS_COPY[lang]?.faq.items[4]?.a ?? '';
    expect(answer).toContain(String(PLAN_PRICING.paid.monthly));
    expect(answer).toContain(String(PLAN_PRICING.paid.annual));
  });
});

/**
 * The cut tier.
 *
 * A third per-seat tier was removed from the product. Copy that still sells it
 * is worse than stale — it advertises a plan a visitor cannot buy.
 */
describe('no surface still sells the removed per-seat tier', () => {
  const DEAD_TIER =
    /per[- ]seat|per seat|group plan|forfait de groupe|par siège|por asiento|pro Platz|per posto|за место|за місце|ανά θέση|per plats|za miejsce|kişi başı|theo chỗ|per kursi|za místo|per persoon|1席あたり|좌석당|席位/i;

  it.each(SUPPORTED_LANGS)('%s pricing copy is clean', (lang) => {
    const t = PRICING_COPY[lang];
    if (!t) return;
    const strings = [
      t.h1,
      t.sub,
      t.teaserH2,
      t.teaserSub,
      t.compareLink,
      t.columns.free,
      t.columns.paid,
      ...Object.values(t.features),
      ...t.plans.flatMap((p) => [p.name, p.tagline, p.ctaLabel]),
    ];
    for (const s of strings) expect(s).not.toMatch(DEAD_TIER);
  });

  it.each(SUPPORTED_LANGS)('%s personas no longer pitch a shared plan', (lang) => {
    const personas = VALUE_COPY[lang]?.who.personas ?? [];
    // Still four — the fourth was replaced, not deleted.
    expect(personas).toHaveLength(4);
    for (const p of personas) {
      expect(p.title).not.toMatch(DEAD_TIER);
      expect(p.body).not.toMatch(DEAD_TIER);
    }
  });
});

/**
 * `SECTIONS_COPY` is the largest dictionary in the app and had no coverage test
 * at all — the same gap that let two other sections ship English-only.
 */
describe('SECTIONS_COPY coverage', () => {
  it('covers every supported language', () => {
    expect(SUPPORTED_LANGS.filter((lang) => !SECTIONS_COPY[lang])).toEqual([]);
  });

  it.each(SUPPORTED_LANGS)('%s has the full FAQ', (lang) => {
    const faq = SECTIONS_COPY[lang]!.faq;
    expect(faq.items).toHaveLength(SECTIONS_COPY.en.faq.items.length);
    for (const item of faq.items) {
      expect(item.q.trim()).not.toBe('');
      expect(item.a.trim()).not.toBe('');
    }
  });
});
