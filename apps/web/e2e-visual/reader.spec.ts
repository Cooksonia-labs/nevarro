import { expect, test } from '@playwright/test';

/**
 * Visual-regression baselines for the reading surface.
 *
 * `prose.css` styles every publisher's HTML on both reader surfaces and had no
 * screenshot coverage at all — `public-screens.spec.ts` excludes authed screens
 * because they need a session, so a change to the one file that decides how an
 * edition looks was invisible to the whole suite.
 *
 * `/dev/reader-fixtures` is deliberately the ugly shapes real newsletters send:
 * nested layout tables, a genuine data table beside them, h1–h6, an image with
 * no intrinsic size, a 1×1 tracking remnant, and an unbreakable URL.
 *
 * darwin-only and intentionally not run in CI, like the other visual specs.
 */
const THEMES = ['light', 'dark'] as const;

for (const theme of THEMES) {
  test(`reader prose ${theme}`, async ({ page }) => {
    await page.goto(`/dev/reader-fixtures?theme=${theme}`);
    await expect(
      page.getByRole('heading', { name: 'The week in capital intensity' }),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await expect(page).toHaveScreenshot(`reader-prose-${theme}.png`, {
      fullPage: true,
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });
}

test('reader prose large type', async ({ page }) => {
  await page.goto('/dev/reader-fixtures?theme=light&size=lg');
  await expect(page.getByRole('heading', { name: 'The week in capital intensity' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  await expect(page).toHaveScreenshot('reader-prose-large.png', {
    fullPage: true,
    animations: 'disabled',
    maxDiffPixelRatio: 0.01,
  });
});
