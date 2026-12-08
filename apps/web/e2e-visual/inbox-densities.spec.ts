import { expect, test } from '@playwright/test';

const DENSITIES = ['comfortable', 'cozy', 'compact'] as const;
const THEMES = ['light', 'dark'] as const;

for (const theme of THEMES) {
  for (const density of DENSITIES) {
    test(`inbox row density: ${density} ${theme}`, async ({ page }) => {
      await page.goto(`/dev/inbox-fixtures?theme=${theme}`);

      const section = page.getByTestId(`fixture-${density}`);
      await expect(section).toBeVisible();
      await page.evaluate(() => document.fonts.ready);

      await expect(section).toHaveScreenshot(`inbox-${density}-${theme}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.01,
      });
    });
  }
}
