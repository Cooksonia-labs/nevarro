import { expect, test } from '@playwright/test';

/**
 * Task 4.14 step 5 — visual regression across the public surface, each at two
 * viewports and both themes. Authed screens (inbox/stats/settings/reader/...)
 * need a seeded session and are tracked as a follow-up; this covers the
 * screens that render without the API.
 *
 * `reducedMotion: reduce` freezes the AuthShell panel (login/signup), whose
 * feature demo is otherwise animating, so baselines stay stable.
 *
 * It is applied **twice, deliberately**. `test.use` alone did not reach the
 * page here — `matchMedia('(prefers-reduced-motion: reduce)')` still read
 * `false`, so the panel kept animating and the screenshot caught whatever
 * frame the load happened to land on. That went unnoticed while the panel
 * rotated every 6s (a ~1s screenshot always caught frame 0); a demo with
 * sub-second beats turns the same latent bug into a flaky baseline. The
 * explicit `page.emulateMedia` below is what actually takes effect — verified
 * by reading `matchMedia` back in the page. Don't remove it in favour of the
 * declarative option without re-checking that value.
 *
 * Baselines are platform-specific (chromium-darwin); regenerate with
 * `pnpm --filter @nevarro/web test:visual:update` after an intentional change.
 */
test.use({ reducedMotion: 'reduce' });

const SCREENS = [
  { name: 'landing', path: '/landing' },
  { name: 'pricing', path: '/pricing' },
  { name: 'privacy', path: '/privacy' },
  { name: 'terms', path: '/terms' },
  { name: 'login', path: '/login' },
  { name: 'signup', path: '/signup' },
  { name: 'components', path: '/dev/components' },
  { name: 'not-found', path: '/this-route-does-not-exist' },
] as const;

const THEMES = ['light', 'dark'] as const;
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

for (const screen of SCREENS) {
  for (const vp of VIEWPORTS) {
    for (const theme of THEMES) {
      test(`${screen.name} · ${vp.name} · ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        // See the note at the top of this file — this, not `test.use`, is what
        // actually stops the auth panel's demo.
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(screen.path, { waitUntil: 'networkidle' });
        if (theme === 'dark') {
          await page.evaluate(() => document.documentElement.classList.add('dark'));
        }
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(`${screen.name}-${vp.name}-${theme}.png`, {
          fullPage: true,
          animations: 'disabled',
          maxDiffPixelRatio: 0.01,
        });
      });
    }
  }
}
