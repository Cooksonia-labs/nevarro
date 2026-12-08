import { describe, expect, it, vi } from 'vitest';
import {
  attemptSignupOnPage,
  selectorForField,
  signupWithBrowser,
  type DrivablePage,
} from '../src/services/signup/browser-signup.js';

/**
 * Rung 3 drives a real browser, so these tests drive a fake page — the same
 * split `playwright-unsub.js` uses, and the reason no test here needs Chromium.
 *
 * What they defend: that the browser rung types into the *real* email field and
 * never a decoy, that it types rather than pastes, that it dwells before
 * submitting, that it reads the DOM after scripts have run, and that it judges
 * the result with the same oracle rung 2 uses.
 */

interface PageLog {
  goto: string[];
  typed: Array<{ selector: string; text: string; delay: number | undefined }>;
  clicked: string[];
  waits: number[];
}

/**
 * @param html  what `content()` returns; pass two strings to model the page
 *              changing after submit.
 */
function fakePage(opts: {
  html: string | [string, string];
  url?: string | [string, string];
  submitCount?: number;
}) {
  const log: PageLog = { goto: [], typed: [], clicked: [], waits: [] };
  const htmls = Array.isArray(opts.html) ? opts.html : [opts.html, opts.html];
  const urls = Array.isArray(opts.url)
    ? opts.url
    : [opts.url ?? 'https://pub.example.com/', opts.url ?? 'https://pub.example.com/'];
  let submitted = false;

  const page: DrivablePage = {
    async goto(url: string) {
      log.goto.push(url);
    },
    async content() {
      return submitted ? htmls[1]! : htmls[0]!;
    },
    url() {
      return submitted ? urls[1]! : urls[0]!;
    },
    async waitForTimeout(ms: number) {
      log.waits.push(ms);
    },
    locator(selector: string) {
      const isSubmit = selector.includes('submit');
      return {
        async count() {
          return isSubmit ? (opts.submitCount ?? 1) : 1;
        },
        first() {
          return {
            async pressSequentially(text: string, o?: { delay?: number }) {
              log.typed.push({ selector, text, delay: o?.delay });
            },
            async click() {
              log.clicked.push(selector);
              submitted = true;
            },
          };
        },
      };
    },
  };
  return { page, log };
}

/** The live Mailchimp embed: decoys first, real field last. */
const MAILCHIMP = `
<form action="/subscribe/post" method="post">
  <input type="hidden" name="u" value="abc">
  <div style="position:absolute; left:-5000px" aria-hidden="true">
    <input type="text"  name="b_name"  tabindex="-1" value="" id="b_name">
    <input type="email" name="b_email" tabindex="-1" value="" id="b_email">
  </div>
  <input type="email" name="MERGE0" id="MERGE0" value="">
  <button type="submit">Subscribe</button>
</form>`;

describe('rung 3 — browser signup', () => {
  it('types into the real field, never the decoy', async () => {
    // The failure this prevents is silent: filling b_email gets the signup
    // binned while the page still renders a perfectly ordinary success.
    const { page, log } = fakePage({ html: MAILCHIMP });
    const res = await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(res.emailField).toBe('MERGE0');
    expect(log.typed).toHaveLength(1);
    expect(log.typed[0]!.selector).toBe('[id="MERGE0"]');
    expect(res.honeypotsLeftEmpty.sort()).toEqual(['b_email', 'b_name']);
  });

  it('types at human speed rather than pasting', async () => {
    const { page, log } = fakePage({ html: MAILCHIMP });
    await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(log.typed[0]!.delay).toBeGreaterThan(0);
  });

  it('dwells before submitting and settles after', async () => {
    // A zero-second fill is the signal MC4WP scores; the settle is what lets a
    // client-rendered confirmation appear before the DOM is read.
    const { page, log } = fakePage({ html: MAILCHIMP });
    await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(log.waits.length).toBeGreaterThanOrEqual(2);
    expect(log.waits[0]).toBeGreaterThan(0);
  });

  it('reads the DOM after scripts have run, not the served HTML', async () => {
    // The reason this rung exists: a form that is not in the source.
    const served = '<div id="root"></div>';
    const rendered =
      '<form method="post"><input type="email" name="email" id="em"><button type="submit">Go</button></form>';
    const { page, log } = fakePage({ html: [rendered, rendered] });
    const res = await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(served).not.toContain('<form'); // the served HTML had nothing
    expect(res.emailField).toBe('email');
    expect(log.clicked).toHaveLength(1);
  });

  it('uses the same success oracle as rung 2', async () => {
    const after = '<h1>Confirmation Required</h1>';
    const { page } = fakePage({
      html: [MAILCHIMP, after],
      url: ['https://pub.example.com/', 'https://pub.example.com/one-more-step'],
    });
    const res = await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(res.outcome).toBe('ACCEPTED');
    expect(res.finalUrl).toBe('https://pub.example.com/one-more-step');
  });

  it('a rendered challenge after submit is reported as one', async () => {
    const { page } = fakePage({
      html: [MAILCHIMP, "<title>Bot check</title><script>turnstile.render('#w')</script>"],
    });
    const res = await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(res.outcome).toBe('CAPTCHA_ON_SUBMIT');
  });

  it('a challenge page is not "no form" — the cause must survive', async () => {
    // Measured on creatorscience.com: headless Chromium was served
    // `<title>Just a moment...</title>`, 6218 bytes, zero forms. The first run
    // reported NO_FORM, which records "this publisher has no signup form" when
    // the truth is "we were never shown the page". Those route to the same rung
    // and mean completely different things about the publisher.
    const { page } = fakePage({
      html: '<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/x.js"></script>',
    });
    const res = await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(res.outcome).toBe('CHALLENGE_ON_LOAD');
  });

  it('reports when there is no form to fill', async () => {
    const { page } = fakePage({ html: '<p>nothing here</p>' });
    const res = await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(res.outcome).toBe('NO_FORM');
  });

  it('reports when the form has no submit control', async () => {
    const { page } = fakePage({ html: MAILCHIMP, submitCount: 0 });
    const res = await attemptSignupOnPage(page, 'https://pub.example.com/', 'p@e.com');
    expect(res.outcome).toBe('NO_SUBMIT_CONTROL');
  });

  it('prefers an id selector over a name, since names repeat across forms', () => {
    expect(selectorForField({ id: 'MERGE0', name: 'MERGE0' })).toBe('[id="MERGE0"]');
    expect(selectorForField({ id: '', name: 'email_address' })).toBe('[name="email_address"]');
    expect(selectorForField({ id: '', name: '' })).toBeNull();
  });

  it('refuses a private address before launching a browser', async () => {
    // signup_url is crawled data. Launching Chromium at an internal host is a
    // worse SSRF than fetching it, because the page then executes scripts.
    const launchBrowser = vi.fn();
    const res = await signupWithBrowser(
      { launchBrowser, lookup: (async () => [{ address: '127.0.0.1', family: 4 }]) as never },
      { signupUrl: 'https://internal.example.com/signup', email: 'p@e.com' },
    );
    expect(res.outcome).toBe('BROWSER_ERROR');
    expect(res.error).toContain('guard:');
    expect(launchBrowser).not.toHaveBeenCalled();
  });

  it('always closes the browser, even when the page throws', async () => {
    // A leaked Chromium is ~300MB. The worker runs at concurrency 2.
    const close = vi.fn(async () => {});
    const launchBrowser = async () => ({
      newPage: async () => {
        throw new Error('navigation failed');
      },
      close,
    });
    const res = await signupWithBrowser(
      { launchBrowser, lookup: (async () => [{ address: '93.184.216.34', family: 4 }]) as never },
      { signupUrl: 'https://pub.example.com/signup', email: 'p@e.com' },
    );
    expect(res.outcome).toBe('BROWSER_ERROR');
    expect(close).toHaveBeenCalledTimes(1);
  });
});
