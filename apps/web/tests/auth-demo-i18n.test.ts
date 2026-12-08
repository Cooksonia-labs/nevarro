import { describe, expect, it } from 'vitest';
import { SUPPORTED_LANGS } from '../src/lib/i18n/language';
import { AUTH_DEMO_COPY } from '../src/components/public/auth-demo.copy';
import { AUTH_SHELL_COPY } from '../src/components/public/AuthShell';

/**
 * The auth panel is fully translated, not English-with-a-fallback.
 *
 * This dictionary carried only `en` and `fr`, so eighteen languages silently
 * fell back to English on `/login` and `/signup` — reached from a nav that *is*
 * translated in all twenty, which is the combination that makes it a broken
 * promise rather than a gap. An external audit read the twenty-language picker
 * as over-promising; this file and `AuthShell`'s own copy were the only public
 * dictionaries it was right about.
 *
 * `useCopy` falls back to English *silently*, so there is nothing to notice: the
 * page renders perfectly, in the wrong language. Only a test catches that, and
 * `LocalizedCopy` deliberately requires just `en`, so the type cannot.
 */
describe('AUTH_DEMO_COPY', () => {
  it('covers every supported language', () => {
    expect(SUPPORTED_LANGS.filter((lang) => !AUTH_DEMO_COPY[lang])).toEqual([]);
  });

  it.each(SUPPORTED_LANGS)('%s is complete and non-empty', (lang) => {
    const t = AUTH_DEMO_COPY[lang]!;
    for (const act of [t.stacks, t.discover]) {
      expect(act.eyebrow.trim()).not.toBe('');
      expect(act.line.trim()).not.toBe('');
    }
  });

  /**
   * Coverage is not translation — a dictionary can be "complete" by having the
   * English pasted into all twenty slots, which is the failure this is really
   * guarding against.
   */
  it('actually translates the prose', () => {
    const reused = SUPPORTED_LANGS.filter(
      (lang) =>
        lang !== 'en' && AUTH_DEMO_COPY[lang]?.stacks.line === AUTH_DEMO_COPY.en.stacks.line,
    );
    expect(reused).toEqual([]);
  });

  /**
   * The eyebrows are surface names in the app, not words. The file documents
   * this rule for the mock labels; it applies to these for the same reason —
   * a translated label draws a screen that does not exist after sign-in.
   */
  it('leaves the surface names untranslated', () => {
    for (const lang of SUPPORTED_LANGS) {
      const t = AUTH_DEMO_COPY[lang];
      if (!t) continue;
      expect(t.stacks.eyebrow).toBe('Stacks');
      expect(t.discover.eyebrow).toBe('Discover');
    }
  });
});

/**
 * `AuthShell`'s own chrome copy, same bar.
 *
 * It was typed `Record<'en' | 'fr', …>` — which satisfies `LocalizedCopy`, so
 * nothing complained — leaving the section label, the home link's accessible
 * name and the footer tagline in English for eighteen languages.
 *
 * `appLanguage` is the one string here that exists *because* of the audit: the
 * picker offers twenty languages and the authed app is English-only, so this
 * says where the translation stops, at the moment a reader is one field away
 * from crossing that line. It has to be translated itself — an English-only
 * notice is no use to the reader who needs to read it.
 */
describe('AuthShell copy', () => {
  it('covers every supported language', () => {
    expect(SUPPORTED_LANGS.filter((lang) => !AUTH_SHELL_COPY[lang])).toEqual([]);
  });

  it.each(SUPPORTED_LANGS)('%s is complete and non-empty', (lang) => {
    const t = AUTH_SHELL_COPY[lang]!;
    for (const [key, value] of Object.entries(t)) {
      expect(value.trim(), `${lang}.${key} is empty`).not.toBe('');
    }
  });

  it('discloses that the app is English-only, in the reader’s language', () => {
    const reused = SUPPORTED_LANGS.filter(
      (lang) =>
        lang !== 'en' && AUTH_SHELL_COPY[lang]?.appLanguage === AUTH_SHELL_COPY.en.appLanguage,
    );
    expect(reused, 'the one notice a non-English reader needs is in English').toEqual([]);
  });
});
