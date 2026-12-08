import type { Page } from '@playwright/test';

/**
 * Freeze the page before handing it to axe.
 *
 * Both axe suites flip dark mode by adding a class and then audit immediately.
 * Anything with a CSS transition on `color` or `background-color` is still
 * moving at that moment, so axe samples a **blended** colour — and reports a
 * contrast failure for a pair that does not exist in either theme once the
 * transition lands.
 *
 * That is not hypothetical. `/quiz [dark]` failed a full run with
 * `#adb3bc` on `#535963` (~2.9:1) and passed in isolation seconds later; both
 * values are midway between the light and dark tokens. The authed suite hit the
 * same shape from a different angle — a rail tooltip caught mid-fade.
 *
 * Setting `transition: none` snaps every element to its final computed value,
 * so the audit measures what a user actually sees at rest. `animation: none`
 * covers the same problem for keyframed elements.
 *
 * This does not weaken the gate: it removes a source of *false* failures, and
 * a false failure in a merge-blocking check is worse than useless — it teaches
 * people to re-run until green.
 */
export async function freezeForAudit(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `*, *::before, *::after {
      transition: none !important;
      animation: none !important;
    }`,
  });
  // Webfonts change metrics, and axe measures rendered text.
  await page.evaluate(() => document.fonts.ready);
}
