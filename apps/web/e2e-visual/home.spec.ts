import { expect, test } from '@playwright/test';

/**
 * Visual-regression baselines for the reading Home (the new inbox). Renders the
 * deterministic `/dev/home-fixtures` surface — rail + "Start here" hero + Up
 * next queue + insight line + grouped reading list — in light and dark, plus
 * the ⌘K command palette open. Like the inbox baselines, this is darwin-only
 * and intentionally not run in CI (see the visual-regression note in CLAUDE.md).
 */
const THEMES = ['light', 'dark'] as const;

for (const theme of THEMES) {
  test(`home canvas ${theme}`, async ({ page }) => {
    await page.goto(`/dev/home-fixtures?theme=${theme}`);
    const canvas = page.getByTestId('home-fixture');
    await expect(canvas).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await expect(canvas).toHaveScreenshot(`home-canvas-${theme}.png`, {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });

  test(`home command palette ${theme}`, async ({ page }) => {
    await page.goto(`/dev/home-fixtures?theme=${theme}&palette=1`);
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await expect(page).toHaveScreenshot(`home-palette-${theme}.png`, {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });

  // The beta banner sits above the rail/canvas row and changes the shell's
  // layout (the root becomes a column), so it gets its own baseline rather than
  // riding along on the canvas one.
  test(`home beta banner ${theme}`, async ({ page }) => {
    await page.goto(`/dev/home-fixtures?theme=${theme}&beta=1`);
    const canvas = page.getByTestId('home-fixture');
    await expect(canvas).toBeVisible();
    await expect(page.getByTestId('beta-banner')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    await expect(canvas).toHaveScreenshot(`home-beta-${theme}.png`, {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });

  test(`home quick guide ${theme}`, async ({ page }) => {
    await page.goto(`/dev/home-fixtures?theme=${theme}&guide=1`);
    await expect(page.getByTestId('home-guide')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    // The labelled rail miniature is the beat worth a baseline — it's the only
    // place the eight spaces are ever named, and the copy comes from spaces.tsx,
    // so a rail change that outgrows the two-column grid shows up here.
    await page.getByTestId('home-guide-next').click();

    await expect(page).toHaveScreenshot(`home-guide-${theme}.png`, {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    });
  });
}
