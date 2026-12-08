import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { freezeForAudit } from './audit-helpers';

/**
 * Task 4.14 step 1 — authed surface. Zero serious/critical axe violations on
 * the logged-in routes that render without a specific resource id. Uses the
 * session from auth.setup.ts. /issue/:id (needs an id) and /admin/editorial
 * (needs an admin role) are out of scope here.
 */
const AUTHED_ROUTES = [
  '/inbox',
  '/home',
  '/onboarding',
  '/stats',
  '/stats/advanced',
  '/subscriptions',
  '/recommendations',
  '/settings',
  '/settings/digest',
] as const;

const THEMES = ['light', 'dark'] as const;
const BLOCKING_IMPACTS = new Set(['serious', 'critical']);
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/**
 * The reading Home swaps its spaces client-side (no route change), so `/home`
 * above only audits the default space. Walk the rail — Home · Assistant ·
 * Library · Discover · Newsletters & spend · Settings — plus the ⌘K command
 * palette, running axe on each, so every space's landmarks/roles/contrast are
 * held to the same zero-serious/critical bar.
 */
const HOME_SPACE_LABELS = [
  'Home',
  'Intelligence',
  'Assistant',
  'Library',
  'Discover',
  'Newsletters & spend',
  'Settings',
] as const;

/**
 * Space ids whose first-open walkthrough must be marked seen before the suite
 * walks the rail. **Must track `SPACE_INTROS`** in
 * `components/home/space-intros/index.tsx` — these are ids, not the labels
 * above, and the two lists are not interchangeable.
 *
 * Without this the rail walk deadlocks rather than fails cleanly: clicking
 * "Intelligence" auto-opens its demo, whose backdrop is `fixed inset-0` and
 * `aria-modal`, so the NEXT rail click retries against an intercepting overlay
 * until the test times out. The reported error is a 60s timeout on a button
 * Playwright can see perfectly well, which reads like a flake and is not one.
 *
 * Seeded via `addInitScript` rather than dismissed after load because these
 * gates **fail closed** — `hasSeenSpaceIntro` returns `true` when storage
 * throws — so they are read during the first render, before any afterwards
 * hook could click anything. Same reason `stacks-dnd.spec.ts` seeds its two.
 */
const SPACE_INTRO_IDS = [
  'intelligence',
  'assistant',
  'library',
  'discover',
  'money',
  'settings',
] as const;

test.beforeEach(async ({ page }) => {
  await page.addInitScript((ids: readonly string[]) => {
    for (const id of ids) window.localStorage.setItem(`nevarro:space:${id}:intro-seen`, '1');
    // The other two first-run walkthroughs, which own their own keys.
    window.localStorage.setItem('nevarro:home:guide-seen', '1');
    window.localStorage.setItem('nevarro:stacks:intro-seen', '1');
  }, SPACE_INTRO_IDS);
});

for (const route of AUTHED_ROUTES) {
  for (const theme of THEMES) {
    test(`authed a11y: ${route} [${theme}]`, async ({ page }) => {
      await page.goto(route, { waitUntil: 'networkidle' });
      if (theme === 'dark') {
        await page.evaluate(() => document.documentElement.classList.add('dark'));
      }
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

async function auditNow(page: Page, where: string) {
  await freezeForAudit(page);
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const blocking = results.violations.filter((v) => BLOCKING_IMPACTS.has(v.impact ?? ''));
  const summary = blocking
    .map((v) => `  [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s))`)
    .join('\n');
  expect(blocking, `\n${where} axe violations:\n${summary}`).toEqual([]);
}

for (const theme of THEMES) {
  test(`authed a11y: /home spaces + ⌘K palette [${theme}]`, async ({ page }) => {
    await page.goto('/home', { waitUntil: 'networkidle' });
    if (theme === 'dark') {
      await page.evaluate(() => document.documentElement.classList.add('dark'));
    }

    for (const label of HOME_SPACE_LABELS) {
      await page.getByRole('button', { name: label, exact: true }).click();
      // The canvas <main> relabels to the active space once it swaps in.
      await expect(page.locator(`main[aria-label="${label}"]`)).toBeVisible();
      // `.click()` leaves the pointer parked on the rail button, so its
      // `group-hover` tooltip fades in — and auditing during that fade hands
      // axe a partially transparent label whose contrast is whatever the
      // transition happened to be at. That is a real serious-impact failure at
      // no fixed ratio, on a pair (`--n-50` on `--n-800`) that is fine once the
      // fade completes. Park the pointer off the rail and wait for the tooltips
      // to actually be gone rather than sleeping.
      await page.mouse.move(600, 400);
      await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await auditNow(page, `/home space "${label}" [${theme}]`);
    }

    // ⌘K command palette (portalled dialog).
    await page.keyboard.press('Meta+k');
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await auditNow(page, `/home ⌘K palette [${theme}]`);
  });

  // The first-run quick guide is the very first thing a new account sees, so it
  // is held to the same bar. Replayed from the account menu rather than waiting
  // on first-run, which the auth setup has already consumed.
  test(`authed a11y: /home quick guide [${theme}]`, async ({ page }) => {
    await page.goto('/home', { waitUntil: 'networkidle' });
    if (theme === 'dark') {
      await page.evaluate(() => document.documentElement.classList.add('dark'));
    }

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Quick guide' }).click();
    await expect(page.getByTestId('home-guide')).toBeVisible();

    // Audit every beat — each one draws a different mock.
    for (let step = 1; ; step += 1) {
      await auditNow(page, `/home quick guide step ${step} [${theme}]`);
      const next = page.getByTestId('home-guide-next');
      if ((await next.textContent())?.trim() === 'Next') await next.click();
      else break;
    }
  });
}
