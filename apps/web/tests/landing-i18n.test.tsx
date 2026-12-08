import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider, SUPPORTED_LANGS } from '../src/lib/i18n/language';
import { StacksSection } from '../src/pages/marketing/stacks-section';
import { STACKS_COPY } from '../src/pages/marketing/stacks-section.copy';
import { ComparisonSection } from '../src/pages/marketing/value';
import { COPY as LANDING_COPY } from '../src/pages/marketing/Landing';
import { publications } from '@nevarro/catalog';
import { VALUE_COPY } from '../src/pages/marketing/value.copy';

/**
 * The landing is fully translated, not English-with-a-fallback.
 *
 * The fallback in `useCopy` is deliberate and useful, but it also means a
 * missing language is invisible — the page still renders, just in the wrong
 * language. That's exactly how both of these sections shipped English-only
 * without anything failing. These lock the coverage so adding a language to
 * SUPPORTED_LANGS fails here instead of shipping English to that audience.
 */
beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('Stacks landing copy', () => {
  it('covers every supported language', () => {
    const missing = SUPPORTED_LANGS.filter((lang) => !STACKS_COPY[lang]);
    expect(missing).toEqual([]);
  });

  it.each(SUPPORTED_LANGS)('has complete, non-empty copy for %s', (lang) => {
    const copy = STACKS_COPY[lang]!;
    expect(copy.h2.trim().length).toBeGreaterThan(0);
    expect(copy.sub.trim().length).toBeGreaterThan(0);
    expect(copy.cta.trim().length).toBeGreaterThan(0);
    expect(copy.beats).toHaveLength(3);
    for (const beat of copy.beats) {
      expect(beat.title.trim().length).toBeGreaterThan(0);
      expect(beat.body.trim().length).toBeGreaterThan(0);
    }
  });

  it('actually translates — no language reuses the English headline', () => {
    const english = STACKS_COPY.en.h2;
    const untranslated = SUPPORTED_LANGS.filter(
      (lang) => lang !== 'en' && STACKS_COPY[lang]?.h2 === english,
    );
    expect(untranslated).toEqual([]);
  });
});

describe('Value landing copy', () => {
  it('covers every supported language', () => {
    const missing = SUPPORTED_LANGS.filter((lang) => !VALUE_COPY[lang]);
    expect(missing).toEqual([]);
  });

  it.each(SUPPORTED_LANGS)('has complete, non-empty copy for %s', (lang) => {
    const copy = VALUE_COPY[lang]!;
    for (const text of [
      copy.compare.h2,
      copy.compare.sub,
      copy.compare.colStatusQuo,
      copy.compare.colNevarro,
      copy.compare.cta,
      copy.compare.yes,
      copy.compare.limited,
      copy.compare.no,
      copy.who.h2,
      copy.who.sub,
      copy.trust.h2,
      copy.trust.sub,
      copy.trust.footPre,
      copy.trust.footLink,
    ]) {
      expect(text.trim().length).toBeGreaterThan(0);
    }
    expect(copy.who.personas).toHaveLength(4);
    expect(copy.trust.points).toHaveLength(3);
    for (const item of [...copy.who.personas, ...copy.trust.points]) {
      expect(item.title.trim().length).toBeGreaterThan(0);
      expect(item.body.trim().length).toBeGreaterThan(0);
    }
  });

  /**
   * The marks are product facts, not copy — a translation that "fixed" one
   * would silently make the comparison table claim something untrue in that
   * language only. Pin them to English.
   */
  it.each(SUPPORTED_LANGS)('keeps the comparison marks identical to English for %s', (lang) => {
    const rows = VALUE_COPY[lang]!.compare.rows;
    expect(rows).toHaveLength(VALUE_COPY.en.compare.rows.length);
    rows.forEach((row, i) => {
      expect(row.statusQuo).toBe(VALUE_COPY.en.compare.rows[i]!.statusQuo);
      expect(row.nevarro).toBe(VALUE_COPY.en.compare.rows[i]!.nevarro);
    });
  });

  it('actually translates — no language reuses the English headline', () => {
    const english = VALUE_COPY.en.compare.h2;
    const untranslated = SUPPORTED_LANGS.filter(
      (lang) => lang !== 'en' && VALUE_COPY[lang]?.compare.h2 === english,
    );
    expect(untranslated).toEqual([]);
  });

  it('renders the active language, not English', () => {
    localStorage.setItem('nevarro:lang', 'ja');
    render(
      <LanguageProvider>
        <MemoryRouter>
          <ComparisonSection />
        </MemoryRouter>
      </LanguageProvider>,
    );
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(VALUE_COPY.ja!.compare.h2);
  });
});

describe('StacksSection rendering', () => {
  function renderIn(lang: string) {
    localStorage.setItem('nevarro:lang', lang);
    return render(
      <LanguageProvider>
        <MemoryRouter>
          <StacksSection />
        </MemoryRouter>
      </LanguageProvider>,
    );
  }

  it('renders the active language, not English', () => {
    renderIn('de');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(STACKS_COPY.de!.h2);
    expect(screen.getByRole('link', { name: STACKS_COPY.de!.cta })).toHaveAttribute(
      'href',
      '/signup',
    );
  });

  it('keeps the feature name untranslated so it matches the in-app label', () => {
    renderIn('fr');
    // The prose is French, but the surface is still called "Stacks" in the app.
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(STACKS_COPY.fr!.h2);
    expect(screen.getByText('Stacks')).toBeInTheDocument();
  });
});

/**
 * The hero demo inbox invents its publications.
 *
 * It used to list Stratechery, Platformer, Money Stuff and The Information
 * against subject lines none of them published, and pulled each one's real
 * logo in beside it — a fabricated headline on a real masthead, which reads as
 * an endorsement none of them gave. An external audit flagged exactly this.
 *
 * Checked against the product's own catalogue rather than a denylist of the
 * four names, so the rule keeps working as the catalogue grows: the point is
 * "no real publication", not "not those four". Scoped to the demo inbox
 * because real names are legitimate elsewhere on this page (the discover mock
 * and the stacks shelf show publications we actually carry, with no invented
 * content attached).
 */
describe('landing demo inbox', () => {
  const catalogue = new Set(publications.map((p) => p.name.trim().toLowerCase()));

  it('has a catalogue to check against', () => {
    expect(catalogue.size).toBeGreaterThan(100);
  });

  it.each(SUPPORTED_LANGS)('invents every publication it shows (%s)', (lang) => {
    const inbox = LANDING_COPY[lang]?.inbox;
    if (!inbox) return;
    const shown = [...inbox.rows, ...inbox.earlier];
    expect(shown.length).toBeGreaterThan(0);
    for (const row of shown) {
      expect(
        catalogue.has(row.name.trim().toLowerCase()),
        `the demo inbox attributes "${row.subject}" to "${row.name}", a real publication in our own catalogue`,
      ).toBe(false);
    }
  });

  /**
   * The names are the same in every locale by design — only `subject` is
   * translated. That is what let the fix swap four names without touching
   * twenty translations, and a drift here would mean a locale was edited by
   * hand and could reintroduce a real masthead in one language only.
   */
  it('shows the same publications in every locale', () => {
    const en = LANDING_COPY.en.inbox;
    const names = (i: typeof en) => [...i.rows, ...i.earlier].map((r) => r.name);
    for (const lang of SUPPORTED_LANGS) {
      const inbox = LANDING_COPY[lang]?.inbox;
      if (!inbox) continue;
      expect(names(inbox), `${lang} renamed a demo publication`).toEqual(names(en));
    }
  });
});
