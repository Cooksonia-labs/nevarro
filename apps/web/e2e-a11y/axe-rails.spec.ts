import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { freezeForAudit } from './audit-helpers';

/**
 * The three rails, audited on the routes that render them without an API.
 *
 * The rails live on authed surfaces, which the authed suite covers as whole
 * pages. This spec is narrower and web-only: it scopes axe to the rail itself
 * in both themes, so a contrast or naming regression in the shared primitive is
 * attributed to the primitive rather than lost in a page-wide run that needs a
 * database to boot.
 *
 * Guards `followups/4.14-a11y-design-qa.md` — the arrows' accessible names, the
 * `aria-disabled` end-stops, and the saved-at line's use of `--text-muted`
 * rather than the n-400/n-500 steps that fail AA for body text.
 */
const RAILS = [
  { label: 'Up next', route: '/dev/home-fixtures' },
  { label: 'Recently saved', route: '/dev/home-fixtures' },
  { label: 'Creators', route: '/dev/entity-fixtures' },
  // The entity-search rails. Their cards carry the only subscribe control on
  // this surface, so the arrows and the button share one scroll container.
  { label: 'People', route: '/dev/entity-fixtures' },
  { label: 'Publications', route: '/dev/entity-fixtures' },
];

for (const theme of ['light', 'dark'] as const) {
  for (const { label, route } of RAILS) {
    test(`${label} rail has no serious axe violations [${theme}]`, async ({ page }) => {
      await page.goto(`${route}?theme=${theme}`);
      const rail = page.getByRole('list', { name: label });
      await rail.waitFor();
      // Reveal the arrows so they are audited too — hidden controls are skipped
      // by axe, and their labels and contrast are exactly what needs checking.
      await rail.hover();
      await freezeForAudit(page);

      // Scoped to the whole Rail (`[data-rail]`), not the <ul>: the arrows are
      // siblings in the heading row, so scoping to the list's aria-label would
      // silently exclude the very controls this is here to check.
      const results = await new AxeBuilder({ page }).include(`[data-rail="${label}"]`).analyze();
      const serious = results.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical',
      );
      expect(serious, serious.map((v) => `${v.id}: ${v.help}`).join('\n')).toEqual([]);
    });
  }
}

test('the rail arrows carry distinct, real accessible names', async ({ page }) => {
  await page.goto('/dev/home-fixtures?theme=light');
  await page.getByRole('list', { name: 'Up next' }).waitFor();
  // Icon-only controls with no accessible name are the specific 4.14 failure
  // mode; two rails on one page sharing one name is the other.
  for (const label of ['Up next', 'Recently saved']) {
    await expect(page.getByRole('button', { name: `Scroll ${label} forward` })).toHaveCount(1);
    await expect(page.getByRole('button', { name: `Scroll ${label} backward` })).toHaveCount(1);
  }
});
