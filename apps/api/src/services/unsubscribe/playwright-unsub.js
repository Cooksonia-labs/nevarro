import { assertPublicUrl, NetGuardError } from '../../utils/net-guard.js';
import { guardedChromiumLaunchOptions } from '../../utils/guarded-proxy.js';

const PAGE_TIMEOUT_MS = 30_000;

const UNSUB_BUTTON_PATTERN = /unsubscribe|opt.?out|remove me|stop emails/i;
const CONFIRM_BUTTON_PATTERN = /^(confirm|yes|ok|unsubscribe)$/i;

/**
 * Drive one unsubscribe page: find the unsubscribe button/link, click it,
 * confirm if a second step appears. Separated from browser lifecycle so
 * tests can pass a fake page.
 *
 * @param {*} page  Playwright Page (or test double)
 * @param {string} url
 * @returns {Promise<{ clicked: boolean, confirmed: boolean }>}
 */
export async function attemptUnsubscribeOnPage(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  const button = page
    .getByRole('button', { name: UNSUB_BUTTON_PATTERN })
    .or(page.getByRole('link', { name: UNSUB_BUTTON_PATTERN }));

  let clicked = false;
  if ((await button.count()) > 0) {
    await button.first().click();
    clicked = true;
  }

  let confirmed = false;
  const confirm = page.getByRole('button', { name: CONFIRM_BUTTON_PATTERN });
  if ((await confirm.count()) > 0) {
    await confirm.first().click();
    confirmed = true;
  }

  return { clicked, confirmed };
}

/**
 * Default browser launcher — imports Playwright lazily so the API process
 * never loads it; only the dedicated worker (concurrency 2) pays the
 * ~300MB-per-instance cost.
 */
async function launchChromium() {
  const { chromium } = await import('playwright');
  return chromium.launch(await guardedChromiumLaunchOptions());
}

/**
 * Tier 3 — headless-browser unsubscribe. Navigates the sender's
 * List-Unsubscribe page and clicks through. Success marks the
 * subscription UNSUBSCRIBED; any failure (no URL, guard violation,
 * timeout, nothing clickable) lands on MANUAL_REQUIRED so the UI can
 * hand the link to the user.
 *
 * @param {object} deps
 * @param {import('@prisma/client').PrismaClient} deps.prisma
 * @param {{ info: Function, warn: Function }} deps.logger
 * @param {() => Promise<*>} [deps.launchBrowser]
 * @param {import('node:dns/promises').lookup} [deps.lookup]
 * @param {string} subscriptionId
 * @returns {Promise<import('./rfc8058.js').UnsubResult>}
 */
export async function unsubscribePlaywright(deps, subscriptionId) {
  const { prisma, logger } = deps;

  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { id: true, listUnsubscribeHttp: true },
  });
  if (!subscription) return { success: false, tier: 3, error: 'not_found' };

  /**
   * @param {string} error
   * @returns {Promise<import('./rfc8058.js').UnsubResult>}
   */
  const manualRequired = async (error) => {
    await prisma.subscription.update({
      where: { id: subscriptionId },
      data: { unsubState: 'MANUAL_REQUIRED', unsubUpdatedAt: new Date() },
    });
    logger.warn({ subscriptionId, tier: 3, error }, 'playwright unsubscribe failed');
    return { success: false, tier: 3, error };
  };

  if (!subscription.listUnsubscribeHttp) return manualRequired('no_http_url');

  try {
    await assertPublicUrl(
      new URL(subscription.listUnsubscribeHttp),
      deps.lookup ? { lookup: deps.lookup } : {},
    );
  } catch (err) {
    return manualRequired(err instanceof NetGuardError ? `guard:${err.message}` : 'bad_url');
  }

  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: { unsubState: 'BROWSER_ATTEMPTED', unsubUpdatedAt: new Date() },
  });

  const launch = deps.launchBrowser ?? launchChromium;
  /** @type {*} */
  let browser = null;
  try {
    browser = await launch();
    const page = await browser.newPage();
    page.setDefaultTimeout(PAGE_TIMEOUT_MS);

    const { clicked } = await attemptUnsubscribeOnPage(page, subscription.listUnsubscribeHttp);
    if (!clicked) return manualRequired('no_unsubscribe_control');

    await prisma.subscription.update({
      where: { id: subscriptionId },
      data: { unsubState: 'UNSUBSCRIBED', status: 'UNSUBSCRIBED', unsubUpdatedAt: new Date() },
    });
    logger.info({ subscriptionId, tier: 3 }, 'unsubscribed via headless browser');
    return { success: true, tier: 3 };
  } catch (err) {
    return manualRequired(err instanceof Error ? err.message : 'browser_error');
  } finally {
    // never leak a Chromium process, even on throw
    if (browser) await browser.close().catch(() => {});
  }
}
