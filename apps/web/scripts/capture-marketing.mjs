/**
 * Capture marketing/README screenshots from the live demo app.
 *
 *   pnpm --filter @nevarro/web exec node scripts/capture-marketing.mjs
 *
 * Requires the web app on :5173, the API on :3000, the search service on
 * :8090, and the seeded demo account (`pnpm --filter @nevarro/api db:seed:demo`).
 * Writes PNGs to docs/screenshots/. Each step is best-effort: a failure on one
 * shot logs and continues so a single flaky wait never loses the whole run.
 *
 * Two shots need data the demo seed does NOT create, so check them before
 * committing a fresh run — both fail into an empty state rather than an error:
 *   · stacks.png   — needs at least one stack (`POST /stacks` + `/stacks/:id/items`)
 *   · feedback.png — needs feedback with a published status/reply to show the loop
 *
 * A stale Prisma client also renders `feedback.png` as "Couldn't load your
 * feedback"; run `prisma generate` against the API you're capturing from.
 */
/* global document */
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = path.join(ROOT, 'docs/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const EMAIL = process.env.DEMO_EMAIL ?? 'demo@nevarroapp.com';
const PASSWORD = process.env.DEMO_PASSWORD ?? 'demo-password-1234';
const VIEWPORT = { width: 1440, height: 900 };

const log = (...a) => console.log('  ·', ...a);

async function shot(page, name, opts = {}) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, fullPage: false, ...opts });
  log('saved', path.relative(ROOT, file));
}

async function setTheme(page, theme) {
  await page.evaluate((t) => localStorage.setItem('nevarro:theme', t), theme);
}

/**
 * Clip rect covering every element matching `selector`, plus a little padding.
 * Fixture pages and settings sections sit inside a much taller scroll area, so
 * a plain viewport shot would frame the content against a sea of empty page.
 * Returns undefined when nothing matches, which Playwright treats as "no clip".
 */
async function sectionClip(page, selector, pad = 24) {
  const box = await page.evaluate(
    ({ sel, pad }) => {
      const nodes = [...document.querySelectorAll(sel)].filter((n) => {
        const r = n.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (!nodes.length) return null;
      const rects = nodes.map((n) => n.getBoundingClientRect());
      const left = Math.min(...rects.map((r) => r.left)) - pad;
      const top = Math.min(...rects.map((r) => r.top)) - pad;
      const right = Math.max(...rects.map((r) => r.right)) + pad;
      const bottom = Math.max(...rects.map((r) => r.bottom)) + pad;
      return {
        x: Math.max(0, left),
        y: Math.max(0, top),
        width: Math.min(right - Math.max(0, left), document.documentElement.clientWidth),
        height: bottom - Math.max(0, top),
      };
    },
    { sel: selector, pad },
  );
  return box ?? undefined;
}

async function gotoApp(page, route) {
  await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(700); // let lists/charts settle
}

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input[name="email"]', EMAIL);
  await page.fill('input[type="password"], input[name="password"]', PASSWORD);
  await page
    .getByRole('button', { name: /log ?in|sign ?in|continue/i })
    .first()
    .click()
    .catch(() => {});
  await page
    .waitForURL(/\/(home|inbox|dashboard|onboarding|$)/, { timeout: 15000 })
    .catch(() => {});
  await page.waitForTimeout(800);
  log('logged in →', new URL(page.url()).pathname);
}

async function run() {
  // Disable web security so the capture (web on :5273) can call the running
  // API (:3000) and search (:8090) whose CORS allowlists only the canonical
  // :5173 dev origin. Local, unattended capture only — never a runtime path.
  const browser = await chromium.launch({
    args: ['--disable-web-security', '--disable-features=IsolateOrigins,site-per-process'],
  });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  // Quiet the delight layer so it never photobombs a shot: mark every
  // milestone "seen" (so the celebration modal never pops) and default to
  // the light theme. Runs before every page load in this context.
  await context.addInitScript(() => {
    try {
      localStorage.setItem('nevarro:delight:milestones-seen', '["reads-100","streak-7"]');
      if (!localStorage.getItem('nevarro:theme')) localStorage.setItem('nevarro:theme', 'light');
    } catch {
      /* ignore */
    }
  });

  // Pre-seed the security-check "session pass" cookie so the client-side
  // verification overlay ("Checking your browser…") never shows — otherwise it
  // covers the login form and the whole capture stalls on the gate. The gate is
  // purely a client-side show (no server enforcement), so this only skips the
  // theatrics for a clean, unattended capture.
  await context.addCookies([{ name: 'flimsi_security_pass', value: '1', url: BASE }]);

  const page = await context.newPage();

  await login(page);

  // ---- INBOX (light) — the reading-first Home, the product's inbox ----
  try {
    await gotoApp(page, '/home');
    await page.waitForSelector('text=/start here/i', { timeout: 10000 });
    await page.waitForTimeout(600);
    await shot(page, 'inbox.png');
  } catch (e) {
    log('inbox.png failed:', e.message);
  }

  // ---- DISCOVERY — the Find-newsletters search, entered from the Discover space ----
  try {
    await page
      .getByRole('button', { name: /discover/i })
      .first()
      .click({ timeout: 5000 });
    await page.waitForTimeout(800);
    await page
      .getByRole('button', { name: /find newsletters/i })
      .first()
      .click({ timeout: 5000 });
    await page.waitForTimeout(1000);
    // Type a query so the ranked list populates.
    const search = page.getByPlaceholder(/search|topic|newsletter|find/i).first();
    if (await search.count()) {
      await search.fill('technology');
      await page.waitForTimeout(1500);
    }
    // Publisher logos come from Google's favicon CDN — wait for the batch to
    // actually land so the shot doesn't show blank squares.
    await page
      .waitForFunction(
        () => {
          const imgs = [...document.querySelectorAll('img[src*="favicons"]')];
          return imgs.length >= 4 && imgs.every((i) => i.complete && i.naturalWidth > 0);
        },
        { timeout: 15000 },
      )
      .catch(() => log('favicons still pending — shooting anyway'));
    await page.waitForTimeout(400);
    await shot(page, 'discovery.png');
    await page.keyboard.press('Escape').catch(() => {});
  } catch (e) {
    log('discovery.png failed:', e.message);
  }

  // ---- STATS (full page — heatmap + spend) ----
  try {
    await gotoApp(page, '/stats');
    await page.waitForTimeout(1200);
    await shot(page, 'stats.png', { fullPage: true });
  } catch (e) {
    log('stats.png failed:', e.message);
  }

  // ---- SUBSCRIPTIONS — the "What you pay for" money space (cost intelligence) ----
  try {
    await setTheme(page, 'light');
    await gotoApp(page, '/home');
    await page
      .getByRole('button', { name: /newsletters/i })
      .first()
      .click({ timeout: 5000 });
    await page.waitForSelector('text=/what you pay for/i', { timeout: 10000 });
    await page.waitForTimeout(800);
    await shot(page, 'subscriptions.png', { fullPage: true });
  } catch (e) {
    log('subscriptions.png failed:', e.message);
  }

  // ---- STACKS — the Stacks rail space (#288–#294) ----
  try {
    await gotoApp(page, '/home?space=stacks');
    await page.waitForSelector('text=/collections you curate/i', { timeout: 10000 });
    // First open shows the "How stacks work" coach, which blurs the space
    // behind it — dismiss it so the shot is the feature, not the tutorial.
    await page.waitForTimeout(900);
    const coachClose = page.getByRole('button', { name: /close|dismiss|skip/i }).first();
    if (await coachClose.count()) await coachClose.click().catch(() => {});
    else await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(1200);
    await shot(page, 'stacks.png');
  } catch (e) {
    log('stacks.png failed:', e.message);
  }

  // ---- ASSISTANT — "Ask your library", the grounded/cited chat (#242) ----
  try {
    await gotoApp(page, '/home?space=assistant');
    await page.waitForSelector('text=/ask your library/i', { timeout: 10000 });
    await page.waitForTimeout(700);
    await shot(page, 'assistant.png');
  } catch (e) {
    log('assistant.png failed:', e.message);
  }

  // ---- FEEDBACK — the in-app feedback loop in Settings (#297) ----
  try {
    await gotoApp(page, '/home?space=settings#feedback');
    await page.waitForTimeout(700);
    const feedback = page.locator('#feedback');
    await feedback.scrollIntoViewIfNeeded({ timeout: 10000 });
    await page.waitForTimeout(700);
    await shot(page, 'feedback.png', { clip: await sectionClip(page, '#feedback') });
  } catch (e) {
    log('feedback.png failed:', e.message);
  }

  // ---- STACK REVIEW — from the deterministic fixture route, not the demo
  // account: the review panels render nothing without ANTHROPIC_API_KEY, and
  // the fixture renders the same components with stable data. ----
  try {
    await page.goto(`${BASE}/dev/stack-review-fixtures`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    await shot(page, 'stack-review.png', { clip: await sectionClip(page, 'section.mb-9') });
  } catch (e) {
    log('stack-review.png failed:', e.message);
  }

  // ---- INBOX (dark) — the reading-first Home, dark; last since the theme sticks ----
  try {
    await setTheme(page, 'dark');
    // Newsletter bodies render in sandboxed iframes that theme off
    // `prefers-color-scheme` (not the app's `.dark` class) — emulate a dark
    // media preference so any embedded body matches the dark chrome.
    await page.emulateMedia({ colorScheme: 'dark' });
    await gotoApp(page, '/home');
    await page.waitForSelector('text=/start here/i', { timeout: 10000 });
    await page.waitForTimeout(600);
    await shot(page, 'inbox-dark.png');
  } catch (e) {
    log('inbox-dark.png failed:', e.message);
  }

  await browser.close();
  console.log('\nDone. Screenshots in', path.relative(ROOT, OUT));
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
