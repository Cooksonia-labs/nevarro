import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const API = 'http://localhost:3000';

/**
 * The pointer drag that reorders a stack — in a real browser, with a real mouse.
 *
 * The jsdom suites drive dnd-kit's **keyboard** sensor, because jsdom does no
 * layout and a pointer drag there is measuring 0×0 rectangles. That leaves the
 * gesture almost everyone actually uses covered by nothing. This is that gap.
 *
 * Both gestures are covered: reordering a stack, and dropping one of your
 * newsletters into it.
 *
 * The drop was long assumed untestable here — the panel needs subscriptions,
 * and a fresh CI database has no senders. That assumption was wrong, and
 * measured rather than argued: `POST /subscriptions/subscribe` with catalog
 * metadata creates the sender and the subscription itself, and against a
 * `.example` domain (IANA-reserved, never resolves) it returns in ~0.2s with
 * `provisionState: VERIFICATION_REQUIRED` — the honest "could not provision"
 * state. No worker, no search service, no reachable host. So both tests here
 * are seeded entirely over HTTP and cannot fail for reasons unrelated to
 * dragging.
 */

const ITEMS = [
  { domain: 'stratechery.com', name: 'Stratechery' },
  { domain: 'thediff.co', name: 'The Diff' },
  { domain: 'platformer.news', name: 'Platformer' },
];

/**
 * Two full-screen overlays sit above the page and swallow every pointer event:
 * `SecurityCheckGate` (`fixed inset-0 z-[90]`, clears itself) and `HomeGuide`
 * (once per browser). Waiting for the *content* is not enough — it is visible
 * underneath them, so a click or drag silently hits the overlay instead and the
 * test reads as a broken feature.
 */
async function settle(page: Page) {
  await page.waitForFunction(
    () =>
      !document.querySelector('[data-testid="security-check-gate"]') &&
      !document.querySelector('[data-testid="home-guide"]'),
    null,
    { timeout: 30_000 },
  );
}

/**
 * The rendered order of the stack's rows, top to bottom.
 *
 * Keyed on a `data-testid`, not on a utility class. The first version read
 * `div.truncate` and broke the moment the row markup changed — the name moved
 * into a `<span>` and the same selector started returning the *domain* line
 * underneath it, so the test failed with a plausible-looking wrong answer
 * rather than a missing element.
 *
 * (`$$eval` is Playwright's selector API — it serialises this callback and runs
 * it against matched DOM nodes. It is not JavaScript `eval`.)
 */
function renderedOrder(page: Page) {
  return page.$$eval('ul > li[data-testid^="stack-item-"]', (rows) =>
    rows.map(
      (row) => row.querySelector('[data-testid="stack-item-name"]')?.textContent?.trim() ?? '?',
    ),
  );
}

async function centre(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`no bounding box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('a stack reorders by pointer drag, and the new order survives a reload', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);

  // Both first-run walkthroughs fail *closed* when storage is blocked, so they
  // must be marked seen before the first paint rather than dismissed after it.
  await context.addInitScript(() => {
    window.localStorage.setItem('nevarro:home:guide-seen', '1');
    window.localStorage.setItem('nevarro:stacks:intro-seen', '1');
  });

  const email = `e2e-dnd-${Date.now()}@example.com`;
  const password = 'e2e-password-1234';

  await page.goto('/signup');
  await page.getByLabel(/email/i).fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirm"]').fill(password);
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL('**/onboarding');

  // Finish onboarding over the API: `HomeShell` redirects anyone below
  // ONBOARDING_COMPLETE_STEP straight back here, so /stacks/:id is unreachable
  // until this lands. `page.request` carries the browser's session cookie.
  const done = await page.request.patch(`${API}/auth/onboarding`, { data: { step: 3 } });
  expect(done.ok()).toBe(true);

  const stack = await page.request
    .post(`${API}/stacks`, { data: { title: 'Morning reads' } })
    .then((r) => r.json());
  for (const item of ITEMS) {
    const added = await page.request.post(`${API}/stacks/${stack.id}/items`, { data: item });
    expect(added.ok()).toBe(true);
  }

  // Hold the reorder request open. Without this the "it did not snap back"
  // assertion is satisfied by the round trip simply completing quickly, and it
  // passes with the optimistic update deleted — measured, not assumed. Delayed,
  // the only thing that can put the row in its new place before the response is
  // the optimistic write itself.
  const REORDER_DELAY_MS = 3_000;
  await page.route('**/stacks/*/items/reorder', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, REORDER_DELAY_MS));
    await route.continue();
  });

  await page.goto(`/stacks/${stack.id}`);
  await settle(page);
  await page.waitForSelector('ul > li[data-testid^="stack-item-"]');

  const before = await renderedOrder(page);
  expect(before).toEqual(['Stratechery', 'The Diff', 'Platformer']);

  // Drag the first row onto the second. dnd-kit needs a move past its 6px
  // activation threshold and then *intermediate* moves — a single jump to the
  // destination never starts a drag at all.
  const handle = await centre(
    page,
    'ul > li[data-testid^="stack-item-"] >> nth=0 >> [data-testid="drag-handle"]',
  );
  const target = await centre(page, 'ul > li[data-testid^="stack-item-"] >> nth=1');

  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x, handle.y + 10, { steps: 5 });
  await page.mouse.move(target.x, target.y, { steps: 25 });
  await page.mouse.move(target.x, target.y, { steps: 3 });
  await page.mouse.up();

  // Well inside the delay above, so the server cannot have answered yet: the
  // row must already be in its new place. A snap-back — the row returning to
  // where it came from until the response lands — fails here.
  await expect
    .poll(() => renderedOrder(page), { timeout: REORDER_DELAY_MS / 3, intervals: [50] })
    .toEqual(['The Diff', 'Stratechery', 'Platformer']);

  // And the server agrees — asserted against the API, not the rendering, so a
  // purely client-side reorder cannot pass this.
  await expect
    .poll(
      async () => {
        const detail = await page.request.get(`${API}/stacks/${stack.id}`).then((r) => r.json());
        return detail.items.map((i: { name: string }) => i.name);
      },
      // Must outlast the artificial delay on the request.
      { timeout: REORDER_DELAY_MS + 10_000 },
    )
    .toEqual(['The Diff', 'Stratechery', 'Platformer']);

  await page.reload();
  await settle(page);
  await page.waitForSelector('ul > li[data-testid^="stack-item-"]');
  expect(await renderedOrder(page)).toEqual(['The Diff', 'Stratechery', 'Platformer']);
});

test('a newsletter drags out of the panel and into the stack, and then leaves the panel', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);

  await context.addInitScript(() => {
    window.localStorage.setItem('nevarro:home:guide-seen', '1');
    window.localStorage.setItem('nevarro:stacks:intro-seen', '1');
  });

  const email = `e2e-drop-${Date.now()}@example.com`;
  const password = 'e2e-password-1234';

  await page.goto('/signup');
  await page.getByLabel(/email/i).fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirm"]').fill(password);
  await page.getByRole('button', { name: /create account/i }).click();
  await page.waitForURL('**/onboarding');
  expect((await page.request.patch(`${API}/auth/onboarding`, { data: { step: 3 } })).ok()).toBe(
    true,
  );

  // A real, non-synthetic subscription — the panel deliberately hides senders on
  // `*.flimsi.local` (web clips, the welcome issue), so the welcome subscription
  // every account gets is not draggable and cannot stand in for this.
  const subscribed = await page.request.post(`${API}/subscriptions/subscribe`, {
    data: {
      newsletterId: 'e2e-probe',
      name: 'Probe Weekly',
      domain: 'probe.example',
      signupUrl: 'https://probe.example/subscribe',
    },
  });
  expect(subscribed.ok()).toBe(true);

  const stack = await page.request
    .post(`${API}/stacks`, { data: { title: 'Drop target' } })
    .then((r) => r.json());

  await page.goto(`/stacks/${stack.id}`);
  await settle(page);

  const row = page.locator('[data-testid^="library-newsletter-"]').first();
  await expect(row).toBeVisible();
  const handle = row.locator('[data-testid="drag-handle"]');

  const from = await centre(
    page,
    '[data-testid^="library-newsletter-"] >> nth=0 >> [data-testid="drag-handle"]',
  );
  const to = await centre(page, '[data-testid="stack-item-list"]');

  await handle.scrollIntoViewIfNeeded();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 10, from.y + 10, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 25 });
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up();

  // Asserted against the API, not the rendering: a drop that only moved pixels
  // cannot pass this.
  await expect
    .poll(
      async () => {
        const detail = await page.request.get(`${API}/stacks/${stack.id}`).then((r) => r.json());
        return detail.items.map((i: { domain: string }) => i.domain);
      },
      { timeout: 15_000 },
    )
    .toEqual(['probe.example']);

  // And it leaves the panel — a row you have already used is finished work
  // sitting in the way of the ones you have not.
  await expect(page.locator('[data-testid^="library-newsletter-"]')).toHaveCount(0);
});
