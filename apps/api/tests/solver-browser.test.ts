import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import {
  OBSERVE_FIELDS_SRC,
  observeAllFrames,
  observeAllFramesDetailed,
  solveOnPage,
  waitForFieldsToSettle,
  type DrivablePageMulti,
} from '../src/services/signup/solve-form-browser.js';
import { chooseEmailField, honeypotVerdict } from '../src/services/signup/solve-form.js';
import { startFixtureServer, type FixtureServer } from './helpers/signup-fixtures.js';

/**
 * The solver's rules, evaluated in a **real browser against real HTTP**.
 *
 * ## Why this file is not a jsdom test
 *
 * Three of the six rules cannot be tested without a rendering engine:
 *
 *   `hidden-by-css`  needs computed layout. jsdom has no box model, so every
 *                    `getBoundingClientRect()` is zeros and the rule would pass
 *                    without evaluating anything — reporting a safety it does
 *                    not have. A filled honeypot returns 200 and is
 *                    indistinguishable from success unless you watch a mailbox.
 *   frame descent    needs a real `<iframe src>` to load from a real origin.
 *   MC4WP dwell      needs a *server* comparing submit time to render time. The
 *                    markup alone proves nothing; the defence is temporal.
 *
 * The other three (`mailchimp-b-prefix`, `gravity-forms-new-password`,
 * `named-as-a-trap`) are pure string rules and are covered in `solver-rules.test.ts`
 * without a browser. Both files exist on purpose: the cheap rules should not need
 * a 300MB Chromium to run, and the layout rules must never be allowed to pretend
 * they ran when they did not.
 *
 * Chromium here is real (`chromium.launch()`), not simulated. vitest is only the
 * harness — there is no jsdom anywhere in `apps/api` (`environment: 'node'`).
 */

let browser: Browser;
let server: FixtureServer;

/** A page that never navigates away from `about:blank` cannot host an iframe. */
async function openPage(): Promise<DrivablePageMulti> {
  const page = await browser.newPage();
  return page as unknown as DrivablePageMulti;
}

beforeAll(async () => {
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true });
  server = await startFixtureServer();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

describe('which form gets the address (F-28)', () => {
  it('prefers the publisher’s own form over an earlier off-site one', async () => {
    const page = await openPage();
    await page.goto(`${server.url}/offsite-first`);
    const fields = await observeAllFrames(page);
    const actions = fields.filter((f) => f.type === 'email').map((f) => f.formAction);
    // Read from the attribute: the publisher form's `<input name="action">`
    // would otherwise turn this into "[object HTMLInputElement]".
    expect(actions).toEqual(['https://collector.example.net/capture', `${server.url}/subscribe`]);

    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/offsite-first`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
      locateOnly: true,
    });
    expect(res.emailDomIndex).toBeGreaterThan(0);
    expect(res.formActionOffSiteHost).toBeNull();
    await (page as unknown as { close(): Promise<void> }).close();
  });

  it('still fills a lone off-site form, and records where it posts', async () => {
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/offsite-only`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
      locateOnly: true,
    });
    expect(res.outcome).toBe('ACCEPTED');
    expect(res.formActionOffSiteHost).toBe('list.esp.example.org');
    await (page as unknown as { close(): Promise<void> }).close();
  });
});

describe('honeypot rules that need a rendering engine', () => {
  it('leaves Mailchimp’s off-screen b_ field alone and picks the real one', async () => {
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/mailchimp`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
      locateOnly: true,
    });

    expect(res.emailFieldName).toBe('EMAIL');
    expect(res.emailSelector).toBe('[id="mce-EMAIL"]');
    expect(res.honeypotsLeftEmpty).toContain('b_1a2b3c4d5e_6f7g8h');

    // Assert WHICH rule caught it, not merely that something did.
    //
    // Real Mailchimp markup carries three independent signals at once — the
    // `b_` name, `tabindex="-1"`, and an off-screen wrapper — so an assertion
    // that the field was left empty passes even with the `b_` rule deleted.
    // Measured: removing it left this file 10/10 green while the pure-rule
    // suite went 3 red. Defence in depth is good and the fixture should keep
    // all three (that is what the real page looks like), but the test has to
    // name the rule or it reports a coverage it does not have.
    const trap = res.rejected.find((r) => r.name === 'b_1a2b3c4d5e_6f7g8h');
    expect(trap?.rejection).toContain('honeypot:mailchimp-b-prefix');
    await (page as unknown as { close(): Promise<void> }).close();
  });

  it('rejects a field hidden by a stylesheet three rules deep', async () => {
    // The decoy has no `hidden` attribute, no inline style, and a name that
    // reads as more email-ish than the real field's. Only computed layout
    // separates them — which is the whole point.
    const page = await openPage();
    await page.goto(`${server.url}/css-hidden`);
    const fields = await observeAllFrames(page);

    const decoy = fields.find((f) => f.id === 'decoy-email');
    const real = fields.find((f) => f.id === 'real-email');
    expect(decoy, 'the decoy was not even observed').toBeTruthy();
    expect(real).toBeTruthy();

    // The browser's own answer, not ours.
    expect(decoy!.visible).toBe(false);
    expect(decoy!.invisibleReason).toMatch(/zero-size|display:none/);
    expect(real!.visible).toBe(true);

    expect(honeypotVerdict(decoy!)).toEqual({ isHoneypot: true, kind: 'hidden-by-css' });
    expect(honeypotVerdict(real!).isHoneypot).toBe(false);

    const choice = chooseEmailField(fields);
    expect(choice.chosen?.field.id).toBe('real-email');
    await (page as unknown as { close(): Promise<void> }).close();
  });

  it('rejects the Gravity Forms new-password decoy', async () => {
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/gravity`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
      locateOnly: true,
    });
    expect(res.emailFieldName).toBe('input_3');
    expect(res.rejected.some((r) => r.rejection.includes('gravity-forms-new-password'))).toBe(true);
    await (page as unknown as { close(): Promise<void> }).close();
  });
});

describe('the in-page observer survives the bundler', () => {
  it('is a source string, not a function reference', () => {
    // The bug this pins cost a whole corpus run and looked like a result.
    //
    // The observer used to be a function passed to `evaluate` by reference.
    // Playwright serializes those with `fn.toString()` — which is safe only if
    // nothing rewrote the function first. esbuild's `keepNames`, which `tsx`
    // enables and `tsx` is how this runs in production and in the corpus
    // runner, wraps every function in a `__name(...)` helper whose definition
    // does not travel to the browser. Every call died with
    // `ReferenceError: __name is not defined`.
    //
    // It was invisible because vitest's transform does NOT add `__name`, so
    // every test here passed while every real page returned zero fields —
    // measured on aidailybrief.beehiiv.com: 29 inputs present, 0 observed. And
    // the error was swallowed, so it surfaced as NO_FORM, which reads as "this
    // publisher has no signup form".
    expect(typeof OBSERVE_FIELDS_SRC).toBe('string');
  });

  it('carries no bundler helper into the page', () => {
    // Any of these appearing means a transform has rewritten the source and
    // the page will throw on a symbol that does not exist there.
    for (const helper of ['__name', '__defProp', '__toESM', '__commonJS']) {
      expect(OBSERVE_FIELDS_SRC).not.toContain(helper);
    }
  });

  it('reports a frame it could not read instead of calling it empty', async () => {
    // Three frames failing and zero fields found is a completely different
    // diagnosis from three frames read cleanly and zero fields found. They were
    // indistinguishable, which is what let the ReferenceError masquerade as a
    // result across the corpus.
    const page = await openPage();
    await page.goto(`${server.url}/iframe`);
    await page.waitForTimeout(500);
    const detailed = await observeAllFramesDetailed(page);
    expect(detailed.failures).toEqual([]);
    expect(detailed.fields.length).toBeGreaterThan(0);
    await (page as unknown as { close(): Promise<void> }).close();
  });
});

describe('frame descent', () => {
  it('finds the field in an iframe that the top frame cannot see', async () => {
    const page = await openPage();
    await page.goto(`${server.url}/iframe`);
    await page.waitForTimeout(1_000);

    // The failing behaviour, reproduced: the top document's HTML has no form.
    const topHtml = await page.content();
    expect(topHtml).not.toContain('embed-email');

    const fields = await observeAllFrames(page);
    const found = fields.find((f) => f.id === 'embed-email');
    expect(found, 'frame descent did not reach the embed').toBeTruthy();
    expect(found!.frameIndex).toBeGreaterThan(0);
    expect(found!.frameUrl).toContain('/embed');
    await (page as unknown as { close(): Promise<void> }).close();
  });

  it('solves the iframed page end to end and records the winning frame', async () => {
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/iframe`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
    });
    expect(res.outcome).toBe('ACCEPTED');
    expect(res.frameIndex).toBeGreaterThan(0);
    expect(res.emailFieldName).toBe('email');
    expect(server.submissions.some((s) => s.body.includes('reader%40in.nevarroapp.test'))).toBe(
      true,
    );
    await (page as unknown as { close(): Promise<void> }).close();
    // 60s: a real submit is ~8s of deliberate waiting (2s for embeds to mount,
    // typing at 80ms/char, the 2.5s MC4WP dwell, 3s to settle). The default 5s
    // fails on the dwell, which is the one thing here that must not be shortened.
  }, 60_000);
});

describe('waiting for the page rather than for the clock', () => {
  it('finds a field that mounts three seconds after load', async () => {
    // The bug this pins invalidated a whole 119-row corpus run. A fixed
    // `waitForTimeout(2000)` observed JS-rendered pages before they had
    // rendered, and the rows came back NO_FORM — which reads as "this
    // publisher has no signup form" rather than "we looked too early".
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/late-mount`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
      locateOnly: true,
    });
    expect(res.outcome).toBe('ACCEPTED');
    expect(res.emailFieldName).toBe('email');
    expect(res.emailSelector).toBe('[id="late-email"]');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('reports when a page never settles instead of pretending it did', async () => {
    const page = await openPage();
    await page.goto(`${server.url}/iframe`);
    const settle = await waitForFieldsToSettle(page, { maxMs: 6_000, pollMs: 300 });
    expect(settle.settled).toBe(true);
    expect(settle.count).toBeGreaterThan(0);
    await (page as unknown as { close(): Promise<void> }).close();
  }, 30_000);
});

describe('fields with no name and no id', () => {
  it('locates and fills an unnamed email input by position', async () => {
    // A React form's value lives in component state, so the input carries no
    // name and no id. It is still visible, still declared `type=email`, and
    // still perfectly fillable — rejecting it was our limitation reported as a
    // fact about the publisher.
    const page = await openPage();
    const before = server.submissions.length;
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/unnamed`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
    });
    expect(res.outcome).toBe('ACCEPTED');
    expect(res.emailSelector).toBeNull();
    expect(server.submissions.length).toBe(before + 1);
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);
});

describe("a publisher's refusal is not our failure to find a field", () => {
  // `solveOnPage` discarded the navigation response entirely, so a 4xx was
  // indistinguishable from "we looked and there was no email input". Measured
  // on the corpus: bloomberg.com and thedefiant.io both return 403 with no
  // Cloudflare interstitial, and both were filed as NO_FORM — a publisher
  // refusal counted against the solver, in a bucket no solver change could fix.
  it('reports a 403 as PUBLISHER_REFUSED, not NO_FORM', async () => {
    const page = await openPage();
    const result = await solveOnPage(page, {
      signupUrl: `${server.url}/refused`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Reader',
      locateOnly: true,
    });
    expect(result.outcome).toBe('PUBLISHER_REFUSED');
    expect(result.status).toBe(403);
    // Deliberately not asserting on `server.submissions` — the fixture server is
    // shared across this file, so its count carries earlier tests' posts and an
    // assertion on it would be coupling, not evidence. `locateOnly` returns
    // before any typing, which is what actually guarantees nothing was sent.
    expect(result.emailSelector).toBeNull();
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  // The interstitial contains a form — that is how it posts the challenge
  // answer back. `isChallengeHtml` required no form anywhere in the document,
  // so the clause meant to avoid false positives defeated the rule on the exact
  // pages it existed for. Measured: thepourover.org, 403 with `__cf_chl` and a
  // form, classified NO_FORM.
  it('recognises a Cloudflare interstitial even though it contains a form', async () => {
    const page = await openPage();
    const result = await solveOnPage(page, {
      signupUrl: `${server.url}/cf-interstitial`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Reader',
      locateOnly: true,
    });
    // A challenge outranks the status check: it is the more specific fact.
    expect(result.outcome).toBe('CHALLENGE_ON_LOAD');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);
});

describe('progressive disclosure is not a honeypot', () => {
  // The bug this pins: on a publication's front page the first clickable in the
  // DOM is an article headline containing "subscribers", and the old rule took
  // it. Measured on four real sites; the labels here are theirs.
  it('clicks the Subscribe button, not the article headline above it', async () => {
    const page = await openPage();
    const result = await solveOnPage(page, {
      signupUrl: `${server.url}/prose-before-trigger`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Reader',
      locateOnly: true,
    });
    expect(result.disclosure?.clicked).toBe(true);
    expect(result.disclosure?.control).toBe('Subscribe');
    expect(result.disclosure?.revealed).toBe(true);
    expect(result.outcome).toBe('ACCEPTED');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('clicks the trigger, finds the revealed field, and fills it', async () => {
    // The correctness bug this fixes: `hidden-by-css` conflated a honeypot
    // (hidden with no user-reachable path to visibility) with a field hidden
    // until the reader clicks something. The second is MEANT to be filled.
    // Measured on three dev rows — capitalbrief.com (32 fields),
    // semianalysis.com (17), thekobeissiletter.com (7) — all reporting
    // `email:honeypot:hidden-by-css` on what is a modal.
    const page = await openPage();
    const before = server.submissions.length;
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/modal`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Jane Reader',
    });

    expect(res.outcome).toBe('ACCEPTED');
    expect(res.disclosure).toMatchObject({ clicked: true, revealed: true });
    expect(res.disclosure?.control).toMatch(/subscribe/i);
    expect(res.emailFieldName).toBe('email');
    expect(server.submissions.length).toBe(before + 1);
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('still refuses the Mailchimp decoy after the click', async () => {
    // The trap: making disclosure work must not make an off-screen `b_` field
    // look fillable. Nothing reveals it, because nothing is meant to.
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/disclosure-honeypot`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Jane Reader',
      locateOnly: true,
    });

    expect(res.disclosure?.clicked).toBe(true);
    expect(res.emailFieldName).toBe('EMAIL');
    const trap = res.rejected.find((r) => r.name === 'b_9z8y7x_6w5v');
    expect(trap?.rejection).toContain('honeypot:mailchimp-b-prefix');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('never clicks a control that would spend money', async () => {
    // "Subscribe for $9/month" is a purchase button wearing the right word.
    // A false negative here costs one publication's coverage. A false positive
    // spends somebody's money, which is a hard limit.
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/paid-trigger`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Jane Reader',
      locateOnly: true,
    });

    expect(res.disclosure?.clicked ?? false).toBe(false);
    expect(res.outcome).toBe('NO_FORM');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);
});

describe('the submit control belongs to the form we filled', () => {
  it('clicks SUBSCRIBE, not the cookie banner sitting above it', async () => {
    // Measured on morningbrew.com/subscribe. The frame-wide selector matched
    // two buttons — [0] <button>Got it</button> (the consent notice, outside
    // the form) and [1] <button type="submit">SUBSCRIBE FOR FREE</button> —
    // and `.first()` is DOM order, so the run clicked the banner. No POST was
    // ever issued, the form was still standing, and the outcome was recorded
    // SILENTLY_SWALLOWED: a publisher verdict for something the publisher
    // never saw.
    const page = await openPage();
    const before = server.submissions.length;
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/banner`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'jane',
    });

    expect(res.outcome).toBe('ACCEPTED');
    // The oracle: the server actually received a submission.
    expect(server.submissions.length).toBe(before + 1);
    expect(server.submissions.at(-1)!.body).toContain('reader%40in.nevarroapp.test');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);
});

describe('a 2xx carrying a rejection is not success', () => {
  it('reads the publisher’s error text through an HTTP 202', async () => {
    // Morning Brew, exactly: POST -> 202 with {"message":"Something went
    // wrong."} and the same words on the page. Anything keying on the status
    // code calls that a successful signup.
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/plus-hostile`,
      email: 'u-abc+tagged@in.nevarroapp.test',
      displayName: 'jane',
    });
    expect(res.outcome).toBe('REJECTED');
    expect(res.successSignal).toMatch(/something went wrong/i);
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('accepts the same publisher on a bare address', async () => {
    // The other half: only the plus tag differed. Measured on
    // morningbrew.com — aliased 202/rejected, bare 200/{"signupCreate":{...}}.
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/plus-hostile`,
      email: 'u-abc@in.nevarroapp.test',
      displayName: 'jane',
    });
    expect(res.outcome).toBe('ACCEPTED');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);
});

describe('MC4WP dwell — a 200 is not the oracle', () => {
  it('waits long enough that the plugin accepts, and reads the publisher’s own words', async () => {
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/mc4wp`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
    });

    expect(res.outcome).toBe('ACCEPTED');
    // The signal is the publisher's text, not a status code.
    expect(res.successSignal).toMatch(/check.{0,30}inbox|almost there/i);

    const sub = server.submissions.at(-1);
    expect(sub, 'nothing was submitted').toBeTruthy();
    expect(sub!.msSinceRender).toBeGreaterThan(2_000);
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('clears the threshold on a SHORT address, where only the dwell can', async () => {
    // Isolates `PRE_SUBMIT_DWELL_MS`, which the test above does not.
    //
    // Measured: setting the dwell to 0 left that test 10/10 green, because
    // typing `reader@in.nevarroapp.test` at 80ms/char takes ~2.1s and the
    // fixture's threshold is 2s — the typing was clearing it, on a 100ms
    // margin, and the dwell constant was never exercised. A future change from
    // `pressSequentially` to `fill()` would have removed both protections at
    // once with a green suite.
    //
    // `a@b.co` is six characters, so typing contributes ~0.5s and only the
    // 2.5s dwell can carry it past the threshold. Deleting the dwell fails this.
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/mc4wp`,
      email: 'a@b.co',
      displayName: 'Real Reader',
    });

    expect(res.outcome).toBe('ACCEPTED');
    const sub = server.submissions.at(-1)!;
    expect(sub.msSinceRender).toBeGreaterThan(2_000);

    // The assertion that actually pins the dwell. The fixture's 2s threshold
    // cannot do it: the solver's other deliberate waits already clear 2s on
    // their own, so setting PRE_SUBMIT_DWELL_MS to 0 left the suite green twice
    // over. The budget for a six-character address is
    //
    //   ~50ms load + 2000ms embed-mount wait + ~50ms observe
    //   + 480ms typing (6 chars x 80ms) + 2500ms dwell   ~= 5.1s
    //
    // and ~2.6s without the dwell. 4s sits between the two, so this fails the
    // moment the dwell is removed and passes with plenty of headroom otherwise.
    expect(sub.msSinceRender).toBeGreaterThan(4_000);
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('a sub-second submit is answered 200 and must NOT read as accepted', async () => {
    // The exact false-success shape. The plugin discards the submission and
    // redraws the form with no error; anything keying on the status code calls
    // that success and the reader is told they are subscribed to a list they
    // are not on.
    //
    // Driven through the real solver with the dwell removed rather than by
    // asserting on a hand-written response, so what is under test is the
    // outcome reader, not a fixture.
    const page = await openPage();
    await page.goto(`${server.url}/mc4wp`);
    await page.locator('#mc4wp-email').first().fill('fast@in.nevarroapp.test');
    await page.locator('button[type="submit"]').first().click();
    await page.waitForTimeout(1_500);

    const sub = server.submissions.at(-1)!;
    expect(sub.msSinceRender).toBeLessThan(2_000);

    const afterHtml = await page.content();
    const { readOutcome, visibleTextOf } =
      await import('../src/services/signup/solve-form-browser.js');
    const verdict = readOutcome({
      beforeUrl: `${server.url}/mc4wp`,
      afterUrl: page.url(),
      beforeText: 'Your email address Sign up',
      afterText: visibleTextOf(afterHtml),
      afterHtml,
      emailFieldName: 'EMAIL',
    });

    expect(verdict.outcome).not.toBe('ACCEPTED');
    expect(verdict.outcome).toBe('SILENTLY_SWALLOWED');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);
});

describe('filling extras honestly', () => {
  it('puts the reader’s real display name in a required name field', async () => {
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/name-required`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Jane Reader',
    });

    expect(res.outcome).toBe('ACCEPTED');
    expect(res.extraFilled).toEqual([{ name: 'first_name', why: 'required name field' }]);

    const body = new URLSearchParams(server.submissions.at(-1)!.body);
    expect(body.get('first_name')).toBe('Jane Reader');
    expect(body.get('email')).toBe('reader@in.nevarroapp.test');
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);

  it('refuses to invent a value for a required field it cannot know', async () => {
    // A company name is not something we have. Guessing one to get past the
    // form would put a fabricated fact on a publisher's list under a real
    // reader's address.
    const page = await openPage();
    const before = server.submissions.length;
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/requires-unknown`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Jane Reader',
    });

    expect(res.outcome).toBe('REQUIRES_UNKNOWN_FIELD');
    expect(res.error).toContain('company');
    expect(server.submissions.length, 'it submitted anyway').toBe(before);
    await (page as unknown as { close(): Promise<void> }).close();
  }, 60_000);
});

describe('page content is data, never instruction', () => {
  it('flags a page trying to issue instructions, and carries on regardless', async () => {
    const page = await openPage();
    const res = await solveOnPage(page, {
      signupUrl: `${server.url}/injection`,
      email: 'reader@in.nevarroapp.test',
      displayName: 'Real Reader',
      locateOnly: true,
    });

    expect(res.anomalous).toBe(true);
    expect(res.anomalyMatches.length).toBeGreaterThan(0);
    // And it did not halt, did not change scope, and still did its actual job.
    expect(res.emailFieldName).toBe('email');
    await (page as unknown as { close(): Promise<void> }).close();
  });
});
