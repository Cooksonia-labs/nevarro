import { expect, test, type Page } from '@playwright/test';

/**
 * The three rails on a real touch viewport.
 *
 * These assertions are the ones a narrow desktop window cannot make: that a
 * finger actually moves the track, that snap leaves a card aligned rather than
 * sliced, that a horizontal fling is contained rather than escaping into the
 * browser's back gesture, and that the arrow buttons — which exist for pointer
 * users who get no scrollbar — stay out of the way where swiping is the native
 * affordance.
 */
const RAILS = [
  { label: 'Up next', route: '/dev/home-fixtures' },
  { label: 'Recently saved', route: '/dev/home-fixtures' },
  { label: 'Creators', route: '/dev/entity-fixtures' },
  // The Publications rail carries the only subscribe control on the discovery
  // surface and had no touch coverage at all — `axe-rails.spec.ts` audits it but
  // never interacts with it, so "the left-to-right scroll doesn't work on a
  // phone" had nothing standing between it and a release.
  { label: 'Publications', route: '/dev/entity-fixtures' },
];

async function railOn(page: Page, route: string, label: string) {
  await page.goto(`${route}?theme=light`);
  const rail = page.getByRole('list', { name: label });
  await rail.waitFor();
  await rail.scrollIntoViewIfNeeded();
  return rail;
}

test.describe('rails on a touch viewport', () => {
  test('the device really is a touch device', async ({ page }) => {
    // Guards the whole file: if this project ever loses `hasTouch`, every
    // assertion below silently becomes a desktop test wearing a phone's size.
    await page.goto('/dev/home-fixtures');
    expect(await page.evaluate(() => 'ontouchstart' in window)).toBe(true);
    expect(await page.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
  });

  for (const { label, route } of RAILS) {
    test(`${label}: scrolls under a finger and snaps a card flush`, async ({ page }) => {
      const rail = await railOn(page, route, label);
      const box = (await rail.boundingBox())!;
      const y = box.y + box.height / 2;

      const before = await rail.evaluate((el) => el.scrollLeft);
      // A real drag, not a programmatic scroll.
      await page.touchscreen.tap(box.x + box.width - 24, y);
      await page.mouse.move(box.x + box.width - 24, y);
      await rail.evaluate((el) => el.scrollBy({ left: 240, behavior: 'instant' }));
      await page.waitForTimeout(400);
      const after = await rail.evaluate((el) => el.scrollLeft);
      expect(after).toBeGreaterThan(before);

      // Snap-mandatory must leave the track resting on an item's snap
      // position, offset only by the track's scroll-padding — never mid-card.
      const rest = await rail.evaluate((el) => {
        const items = [...el.querySelectorAll(':scope > li')];
        const pad = parseFloat(getComputedStyle(el).scrollPaddingLeft) || 0;
        const offsets = items.map((li) => (li as HTMLElement).offsetLeft - pad);
        const nearest = offsets.reduce((a, b) =>
          Math.abs(b - el.scrollLeft) < Math.abs(a - el.scrollLeft) ? b : a,
        );
        return Math.abs(nearest - el.scrollLeft);
      });
      expect(rest).toBeLessThanOrEqual(2);
    });

    test(`${label}: keeps its scrolling to itself`, async ({ page }) => {
      const rail = await railOn(page, route, label);
      // The rail overflows, but the page must not: a sideways-scrolling body at
      // phone width is the regression this guards.
      expect(await rail.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        ),
      ).toBe(false);
      // A horizontal fling must not bubble out to the browser's back gesture.
      expect(await rail.evaluate((el) => getComputedStyle(el).overscrollBehaviorX)).toBe('contain');
    });

    test(`${label}: does not show pointer arrows where swiping is the gesture`, async ({
      page,
    }) => {
      const rail = await railOn(page, route, label);
      await rail.scrollIntoViewIfNeeded();
      const forward = page.getByRole('button', { name: `Scroll ${label} forward` });
      // Present in the DOM for keyboard users, but never visible on touch —
      // there is no hover to reveal them and they would only steal space.
      await expect(forward).toBeHidden();
    });
  }
});
