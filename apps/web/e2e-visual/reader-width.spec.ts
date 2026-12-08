import { expect, test } from '@playwright/test';

/**
 * "Nothing may cause the page body to scroll horizontally; wide tables and code
 * blocks scroll inside their own container."
 *
 * Asserted by **measurement**, not by reading the stylesheet. The rule that was
 * supposed to contain wide data tables read `display: table; overflow-x: auto`,
 * and that pair is inert — `overflow` has no effect on a table box, so the
 * declaration was dropped and the table went on widening the page. It looked
 * correct in the CSS and carried a comment saying it worked. Only
 * `scrollWidth > clientWidth` on the real document catches that.
 *
 * 390px is the narrow phone case where a `width="600"` layout table has nowhere
 * to go; 1280px is where a genuinely wide data table still exceeds the reading
 * measure.
 */

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
] as const;

const THEMES = ['light', 'dark'] as const;

for (const theme of THEMES) {
  for (const vp of VIEWPORTS) {
    test(`reader body does not scroll horizontally — ${theme} @ ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`/dev/reader-fixtures?theme=${theme}`);
      await page.evaluate(() => document.fonts.ready);

      const overflow = await page.evaluate(() => {
        const se = document.scrollingElement!;
        return { scrollWidth: se.scrollWidth, clientWidth: se.clientWidth };
      });

      // A tolerance of 0 on purpose. Any horizontal page scroll at all is the
      // defect; there is no "slightly" here.
      expect(
        overflow.scrollWidth,
        `page scrolls horizontally: ${overflow.scrollWidth} > ${overflow.clientWidth}`,
      ).toBeLessThanOrEqual(overflow.clientWidth);
    });

    test(`wide blocks scroll inside themselves — ${theme} @ ${vp.name}`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`/dev/reader-fixtures?theme=${theme}`);
      await page.evaluate(() => document.fonts.ready);

      const blocks = await page.evaluate(() =>
        [...document.querySelectorAll('.prose-nevarro table, .prose-nevarro pre')].map((el) => {
          const cs = getComputedStyle(el);
          return {
            tag: el.tagName.toLowerCase(),
            // A data table announces itself with a `th` or a `caption`; a layout
            // table is scaffolding. They are treated differently on purpose:
            // layout tables collapse to block flow and *reflow*, so they need no
            // scroll container, while a data table must keep its columns and
            // therefore needs one.
            isDataTable: !!el.querySelector('th, caption'),
            display: cs.display,
            overflowX: cs.overflowX,
            clientWidth: el.clientWidth,
            scrollWidth: el.scrollWidth,
            parentClientWidth: (el.parentElement as HTMLElement).clientWidth,
          };
        }),
      );

      expect(blocks.length, 'fixture should contain tables and code blocks').toBeGreaterThan(0);
      expect(
        blocks.some((b) => b.tag === 'table' && b.isDataTable),
        'fixture must contain a real data table, or this test asserts nothing about them',
      ).toBe(true);

      for (const b of blocks) {
        // Never wider than what contains it — that is what keeps any overflow on
        // the block instead of on the page.
        expect(
          b.clientWidth,
          `${b.tag} (display=${b.display}) is wider than its container`,
        ).toBeLessThanOrEqual(b.parentClientWidth);

        // Whatever genuinely overflows must be able to scroll. Checking the
        // measured overflow rather than the tag keeps this honest: a block that
        // fits needs nothing, and a block that does not fit needs a real
        // container.
        if (b.scrollWidth > b.clientWidth) {
          expect(
            ['auto', 'scroll'].includes(b.overflowX),
            `${b.tag} overflows (${b.scrollWidth} > ${b.clientWidth}) but overflow-x is ${b.overflowX}`,
          ).toBe(true);
        }

        // A data table must never be left as a table box, because `overflow`
        // does not apply to one — the declaration is dropped silently and the
        // column widens instead.
        if (b.tag === 'table' && b.isDataTable) {
          expect(
            b.display,
            'data table is display:table — overflow does not apply to a table box',
          ).not.toBe('table');
        }
      }
    });
  }
}
