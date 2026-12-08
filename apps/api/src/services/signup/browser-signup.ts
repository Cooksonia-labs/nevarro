/**
 * Rung 3 — sign up using a real browser.
 *
 * ## Why this rung exists, with evidence
 *
 * Rung 2 was fixed to carry a session, `Origin`, `Referer`, `Accept-Language`
 * and a realistic dwell. Measured against nine publications it got four clean
 * acceptances — and **all five Substack publications returned 403**, byte for
 * byte identical, to `POST /api/v1/free?nojs=true`, the form action their own
 * page supplies. That is the same endpoint the rung-1 handler uses, so roughly
 * 71 catalog rows (~30%) are refused above the transport layer, where no header
 * fix reaches. The remaining variable is the client itself: TLS fingerprint,
 * HTTP/2, JS execution, client hints.
 *
 * So this rung does not *simulate* a browser. It drives one.
 *
 * ## The honesty line, and where it sits here
 *
 * Real Chromium is not impersonation — every claim it makes is true of it. It
 * really does execute the JS, present that TLS fingerprint, and speak HTTP/2.
 *
 * **The user agent is deliberately left alone.** Headless Chromium identifies
 * itself as `HeadlessChrome`, and stripping that to look like desktop Chrome
 * would be exactly the disguise the rest of this system refuses. If a publisher
 * blocks headless browsers, that is them answering, and the ladder escalates to
 * rung 4 — a real person, in their own browser, clicking once.
 *
 * ## Reuse, not reimplementation
 *
 * Field selection and response classification come from `form-extract`, the same
 * module rung 2 uses and the same one whose honeypot rules were derived from
 * live Mailchimp and Gravity Forms markup. One success oracle across every rung:
 * if the browser path judged success differently from the HTTP path, the recipe
 * cache would record two incompatible notions of "worked".
 */

import { assertPublicUrl, NetGuardError } from '../../utils/net-guard.js';
import { guardedChromiumLaunchOptions } from '../../utils/guarded-proxy.js';

import {
  classifyResponse,
  extractForms,
  isChallengePage,
  pickEmailField,
  pickSignupForm,
  type Outcome,
} from './form-extract.js';

const PAGE_TIMEOUT_MS = 30_000;

/** Per-keystroke delay. A person types; a script pastes. */
const TYPE_DELAY_MS = 80;
/** Pause after typing, before submitting — the gap MC4WP and Akismet score. */
const PRE_SUBMIT_DWELL_MS = 2_500;
/** How long to let the page settle after submitting before reading the result. */
const POST_SUBMIT_SETTLE_MS = 3_000;

const SUBMIT_SELECTOR =
  'button[type="submit"], input[type="submit"], button:not([type]), [role="button"][type="submit"]';

export interface BrowserSignupResult {
  outcome: Outcome | 'NO_FORM' | 'NO_SUBMIT_CONTROL' | 'BROWSER_ERROR' | 'CHALLENGE_ON_LOAD';
  emailField: string | null;
  emailSelector: string | null;
  finalUrl: string | null;
  /** Fields the form carried, for the recipe cache. */
  honeypotsLeftEmpty: string[];
  error?: string;
}

/**
 * A CSS selector for the field we decided is the email input.
 *
 * Built from the id when there is one, because a `name` can repeat across the
 * several forms a marketing page carries. The decoy is never selected — the
 * choice comes from `pickEmailField`, which rejects honeypots before ranking.
 */
export function selectorForField(field: { id: string; name: string }): string | null {
  // Attribute form rather than `#id`: real ids contain characters that need CSS
  // escaping (`MERGE0-1`, `mce-EMAIL`, dots from templating), and `CSS.escape`
  // is a browser global that does not exist in Node — so building `#${id}` here
  // both throws at runtime and would emit an invalid selector if it did not.
  if (field.id) return `[id="${field.id.replace(/"/g, '\\"')}"]`;
  if (field.name) return `[name="${field.name.replace(/"/g, '\\"')}"]`;
  return null;
}

/** The subset of Playwright's Page this rung uses, so a test can stand one in. */
export interface DrivablePage {
  goto(url: string, opts?: { waitUntil?: string }): Promise<unknown>;
  content(): Promise<string>;
  url(): string;
  waitForTimeout(ms: number): Promise<void>;
  locator(selector: string): {
    count(): Promise<number>;
    first(): {
      pressSequentially(text: string, opts?: { delay?: number }): Promise<void>;
      click(opts?: { timeout?: number }): Promise<void>;
    };
  };
}

/**
 * Drive one signup page. Separated from browser lifecycle so tests can pass a
 * fake page — the same split `playwright-unsub.js` uses.
 */
export async function attemptSignupOnPage(
  page: DrivablePage,
  url: string,
  email: string,
): Promise<BrowserSignupResult> {
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  // Read the DOM *after* scripts have run — the whole point of this rung is
  // forms that do not exist in the served HTML.
  const html = await page.content();

  // A challenge page has no form either, and reporting that as NO_FORM
  // misattributes the cause: it would record "this publisher has no signup
  // form" when the truth is "we were never shown the page". Measured on
  // creatorscience.com, which serves headless Chromium
  // `<title>Just a moment...</title>` with zero forms — the run reported
  // NO_FORM and the distinction was lost.
  if (isChallengePage(html)) {
    return {
      outcome: 'CHALLENGE_ON_LOAD',
      emailField: null,
      emailSelector: null,
      finalUrl: page.url(),
      honeypotsLeftEmpty: [],
    };
  }

  const form = pickSignupForm(extractForms(html, page.url()));
  if (!form) {
    return {
      outcome: 'NO_FORM',
      emailField: null,
      emailSelector: null,
      finalUrl: page.url(),
      honeypotsLeftEmpty: [],
    };
  }

  const field = pickEmailField(form.fields);
  const selector = field ? selectorForField(field) : null;
  if (!field || !selector) {
    return {
      outcome: 'NO_FORM',
      emailField: null,
      emailSelector: null,
      finalUrl: page.url(),
      honeypotsLeftEmpty: [],
    };
  }

  const honeypots = form.fields
    .filter((f) => f.name && f.name !== field.name && isDecoy(f))
    .map((f) => f.name);

  await page.locator(selector).first().pressSequentially(email, { delay: TYPE_DELAY_MS });
  await page.waitForTimeout(PRE_SUBMIT_DWELL_MS);

  const submit = page.locator(SUBMIT_SELECTOR);
  if ((await submit.count()) === 0) {
    return {
      outcome: 'NO_SUBMIT_CONTROL',
      emailField: field.name,
      emailSelector: selector,
      finalUrl: page.url(),
      honeypotsLeftEmpty: honeypots,
    };
  }
  await submit.first().click({ timeout: PAGE_TIMEOUT_MS });
  await page.waitForTimeout(POST_SUBMIT_SETTLE_MS);

  const afterHtml = await page.content();
  const finalUrl = page.url();
  return {
    outcome: classifyResponse({
      // A browser that rendered a page got a 2xx to render it. Status is not
      // observable from the Page API, and the body and landing URL are the
      // signals that matter anyway.
      status: 200,
      body: afterHtml,
      finalUrl,
      emailFieldName: field.name,
    }),
    emailField: field.name,
    emailSelector: selector,
    finalUrl,
    honeypotsLeftEmpty: honeypots,
  };
}

/** Local mirror of the decoy test, kept private so form-extract owns the rules. */
function isDecoy(f: {
  tabindex: string;
  name: string;
  autocomplete: string;
  type: string;
}): boolean {
  return (
    f.tabindex.trim() === '-1' ||
    /^b_[a-z]/i.test(f.name) ||
    (f.type === 'text' && f.autocomplete.toLowerCase() === 'new-password')
  );
}

/**
 * Lazily import Playwright so the API process never loads it; only the
 * dedicated worker pays the ~300MB-per-instance cost.
 *
 * No `userAgent` option. See the honesty note at the top of this file.
 */
async function launchChromium(): Promise<{
  newPage(): Promise<DrivablePage & { setDefaultTimeout(ms: number): void }>;
  close(): Promise<void>;
}> {
  const { chromium } = await import('playwright');
  return chromium.launch(await guardedChromiumLaunchOptions()) as never;
}

export interface BrowserSignupDeps {
  launchBrowser?: () => Promise<{
    newPage(): Promise<DrivablePage & { setDefaultTimeout?(ms: number): void }>;
    close(): Promise<void>;
  }>;
  lookup?: Parameters<typeof assertPublicUrl>[1] extends { lookup?: infer L } ? L : never;
}

/**
 * Rung 3 entry point: one publication, one browser, one signup attempt.
 */
export async function signupWithBrowser(
  deps: BrowserSignupDeps,
  input: { signupUrl: string; email: string },
): Promise<BrowserSignupResult> {
  const fail = (error: string): BrowserSignupResult => ({
    outcome: 'BROWSER_ERROR',
    emailField: null,
    emailSelector: null,
    finalUrl: null,
    honeypotsLeftEmpty: [],
    error,
  });

  try {
    await assertPublicUrl(new URL(input.signupUrl), deps.lookup ? { lookup: deps.lookup } : {});
  } catch (err) {
    return fail(err instanceof NetGuardError ? `guard:${err.message}` : 'bad_url');
  }

  const launch = deps.launchBrowser ?? launchChromium;
  let browser: { newPage(): Promise<DrivablePage>; close(): Promise<void> } | null = null;
  try {
    browser = await launch();
    const page = await browser.newPage();
    (page as { setDefaultTimeout?(ms: number): void }).setDefaultTimeout?.(PAGE_TIMEOUT_MS);
    return await attemptSignupOnPage(page, input.signupUrl, input.email);
  } catch (err) {
    return fail(err instanceof Error ? err.message.slice(0, 200) : 'browser_error');
  } finally {
    // never leak a Chromium process, even on throw
    if (browser) await browser.close().catch(() => {});
  }
}
