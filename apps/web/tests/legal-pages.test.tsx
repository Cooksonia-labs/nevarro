import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../src/lib/i18n/language';
import { TermsPage } from '../src/pages/marketing/Terms';
import { PrivacyPage } from '../src/pages/marketing/Privacy';
import { PAYWALL } from '../src/lib/paywall';

/**
 * The legal pages had no test coverage at all, which is how an external audit
 * came to be the thing that noticed the Terms named no governing law and billed
 * for plans nobody can buy.
 *
 * These are deliberately structural rather than word-for-word. Pinning legal
 * prose to exact strings means every clarification breaks the suite, which
 * trains people to update the assertion without reading it. What is worth
 * failing on is a section going *missing* — that is the class of defect that
 * actually shipped.
 */
function renderIn(lang: string, ui: React.ReactElement) {
  localStorage.setItem('nevarro:lang', lang);
  return render(
    <LanguageProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </LanguageProvider>,
  );
}

describe('Terms of service', () => {
  it.each([
    ['en', 'Governing law'],
    ['fr', 'Droit applicable'],
  ])('names a governing law in %s', (lang, heading) => {
    renderIn(lang, <TermsPage />);
    expect(screen.getByRole('heading', { name: heading, level: 2 })).toBeInTheDocument();
  });

  /**
   * Jurisdiction, not just "some law". A clause that names a body of law but no
   * forum leaves nowhere to bring a claim, which is close to naming neither.
   */
  it.each([
    ['en', /Ontario/, /courts of Ontario/i],
    ['fr', /Ontario/, /tribunaux de l’Ontario|tribunaux de l'Ontario/i],
  ])('names the province and the forum in %s', (lang, province, forum) => {
    renderIn(lang, <TermsPage />);
    const body = document.body.textContent ?? '';
    expect(body).toMatch(province);
    expect(body).toMatch(forum);
  });

  /**
   * The audit's actual complaint about Billing: it described annual plans and a
   * 14-day refund window for a plan with no checkout behind it. With no paywall
   * — the open-source default — Billing says Nevarro is free and states no paid
   * terms at all; they only appear if `PAYWALL` is switched on.
   */
  it('says Billing is free while there is no paywall', () => {
    renderIn('en', <TermsPage />);
    const body = document.body.textContent ?? '';
    if (PAYWALL) {
      expect(body).toMatch(/non-refundable after 14 days/i);
    } else {
      expect(body).toMatch(/Nevarro is free/i);
      expect(body).toMatch(/no payment method/i);
      expect(body).not.toMatch(/non-refundable/i);
    }
  });

  it.each([
    ['en', 'Open-source software', /AGPL-3\.0/],
    ['fr', 'Logiciel libre', /AGPL-3\.0/],
  ])('separates the hosted service from the code licence in %s', (lang, heading, licence) => {
    renderIn(lang, <TermsPage />);
    expect(screen.getByRole('heading', { name: heading, level: 2 })).toBeInTheDocument();
    expect(document.body.textContent ?? '').toMatch(licence);
  });

  it('says when it was last updated, and is a real date', () => {
    renderIn('en', <TermsPage />);
    const body = document.body.textContent ?? '';
    const m = body.match(/Last updated (\d{4}-\d{2}-\d{2})/);
    expect(m, 'no last-updated date on the terms').toBeTruthy();
    expect(Number.isNaN(Date.parse(m![1]!))).toBe(false);
  });

  it('gives a way to reach a human', () => {
    renderIn('en', <TermsPage />);
    expect(screen.getByRole('link', { name: /hello@nevarroapp\.com/ })).toHaveAttribute(
      'href',
      'mailto:hello@nevarroapp.com',
    );
  });
});

describe('Privacy policy', () => {
  it('gives a privacy contact', () => {
    renderIn('en', <PrivacyPage />);
    expect(screen.getByRole('link', { name: /privacy@nevarroapp\.com/ })).toHaveAttribute(
      'href',
      'mailto:privacy@nevarroapp.com',
    );
  });

  /**
   * Not asserted: that either page names a legal entity or a data controller.
   * Neither does, and that is a recorded decision rather than a bug — see
   * followups/legal-entity-unnamed.md. A test demanding one would fail on
   * purpose-built behaviour; this comment is here so the absence is visible to
   * whoever reads this file looking for it.
   */
  it('says when it was last updated', () => {
    renderIn('en', <PrivacyPage />);
    expect(document.body.textContent ?? '').toMatch(/Last updated \d{4}-\d{2}-\d{2}/);
  });
});
