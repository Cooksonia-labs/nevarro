import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { freezeForAudit } from './audit-helpers';

/**
 * Task 4.14 step 1: zero serious/critical axe violations on every route.
 *
 * Scope here is the *public* surface — routes that render without an
 * authenticated session. Authed routes (/inbox, /stats, /settings, ...)
 * need a seeded login fixture and the API; that pass is tracked in
 * followups/4.14-a11y-design-qa.md. Each public route is checked in both
 * light and dark so contrast violations surface per theme.
 */
const PUBLIC_ROUTES = [
  '/login',
  '/signup',
  '/',
  '/landing',
  '/pricing',
  '/privacy',
  '/terms',
  '/quiz',
  // The directory. 650 public pages had no a11y coverage at all here — this
  // list predates them. One listing and one publication page stand in for the
  // whole set, since they are two components rendered 649 times.
  '/newsletters',
  '/newsletters/ai',
  '/newsletter/stratechery',
  // The search results state, which is a different DOM: the listing grid is
  // replaced by a live region, and auditing only the empty box would audit the
  // half of this page that has no results in it.
  '/newsletters?q=climate',
  // A curated list and the opt-out form. Both carried the same dark-mode
  // contrast bug the publication page did, and neither was audited — which is
  // how one CTA style shipped broken in three places.
  '/best/ai-newsletters',
  // The comparison family. Same chrome as the directory, but its own table
  // markup — the only public page type with a data table.
  '/compare/nevarro-vs-meco',
  '/publishers/request',
  // NOTE: /dev/components (token + color gallery) and /dev/inbox-fixtures are
  // internal preview tools, not part of the real public product surface — they
  // intentionally render color swatches / fixture data with low contrast, so
  // they don't belong in the WCAG public-surface gate.
  '/this-route-does-not-exist', // 404 (NotFound)
] as const;

const THEMES = ['light', 'dark'] as const;

// Serious + critical are the merge-blocking tiers; minor/moderate are
// reported in CI output but don't fail the gate (step 1's wording).
const BLOCKING_IMPACTS = new Set(['serious', 'critical']);

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

for (const route of PUBLIC_ROUTES) {
  for (const theme of THEMES) {
    test(`a11y: ${route} [${theme}]`, async ({ page }) => {
      await page.goto(route, { waitUntil: 'networkidle' });

      if (theme === 'dark') {
        await page.evaluate(() => document.documentElement.classList.add('dark'));
      }
      // Snap transitions to their final values and let webfonts settle, so axe
      // measures the page at rest rather than mid-theme-change.
      await freezeForAudit(page);

      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();

      const blocking = results.violations.filter((v) => BLOCKING_IMPACTS.has(v.impact ?? ''));
      const summary = blocking
        .map((v) => `  [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`)
        .join('\n');

      expect(blocking, `\n${route} [${theme}] axe violations:\n${summary}`).toEqual([]);
    });
  }
}
