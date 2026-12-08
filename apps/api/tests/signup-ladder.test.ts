import { describe, expect, it, vi } from 'vitest';
import { runLadder } from '../src/services/signup/ladder.js';
import { SignupSession } from '../src/services/signup/http-session.js';

/**
 * The ladder's contract, and the two rules that are easy to get wrong.
 *
 * 1. **It escalates on evidence.** Rung 2 with the client fully fixed still got
 *    403 from all five Substacks in the live sample; rung 3 got ACCEPTED from a
 *    fresh one in 11 seconds. The cheap rung is right most of the time and wrong
 *    in a way only trying reveals.
 * 2. **A CAPTCHA stops the climb.** A heavier client does not answer a challenge
 *    — it is a request for a person. Escalating to a browser there would burn
 *    ~300MB and 11s to arrive at the same answer, and trying to defeat it is the
 *    CAPTCHA-solving this system refuses outright.
 */

const publicLookup = (async () => [{ address: '93.184.216.34', family: 4 }]) as never;

function sessionReturning(pageHtml: string, post: { status: number; body: string; url: string }) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push(`${method} ${url.toString()}`);
    if (method === 'GET') return new Response(pageHtml, { status: 200 });
    return new Response(post.body, { status: post.status, headers: { location: post.url } });
  }) as unknown as typeof fetch;
  return {
    calls,
    make: () =>
      new SignupSession({ fetchImpl, lookup: publicLookup, sleep: async () => {}, dwellMs: 0 }),
  };
}

const FORM = `<form action="/subscribe" method="post">
  <input type="hidden" name="list" value="7">
  <input type="email" name="email" id="em" value="">
  <button type="submit">Go</button>
</form>`;

describe('the signup ladder', () => {
  it('stops at rung 2 when the form post is accepted', async () => {
    const s = sessionReturning(FORM, {
      status: 200,
      body: '<p>Thanks for subscribing! Check your inbox.</p>',
      url: '/thanks',
    });
    const launchBrowser = vi.fn();
    const res = await runLadder(
      { makeSession: s.make, launchBrowser, lookup: publicLookup },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com' },
    );
    expect(res.rung).toBe(2);
    expect(res.accepted).toBe(true);
    expect(launchBrowser).not.toHaveBeenCalled(); // never pay for Chromium needlessly
  });

  it('records a replayable recipe when rung 2 wins', async () => {
    // The cache is the whole economics: first reader pays discovery, everyone
    // after replays in milliseconds.
    const s = sessionReturning(FORM, {
      status: 200,
      body: '<p>Thanks for subscribing!</p>',
      url: '/thanks',
    });
    const res = await runLadder(
      { makeSession: s.make, lookup: publicLookup, launchBrowser: vi.fn() },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com' },
    );
    expect(res.recipe).toMatchObject({
      engine: 'http/1',
      method: 'post',
      emailField: 'email',
    });
    expect(res.recipe?.hiddenFields).toContain('list');
    expect(res.recipe?.action).toBe('https://pub.example.com/subscribe');
  });

  it('escalates to the browser when rung 2 is refused — the Substack case', async () => {
    // Verbatim shape from the live sample: all five Substacks returned this.
    const s = sessionReturning(FORM, {
      status: 403,
      body: '<title>Error - Substack</title>Something has gone terribly wrong :(',
      url: '/',
    });
    const launchBrowser = vi.fn(async () => ({
      newPage: async () =>
        makeFakePage('<p>Thanks for subscribing!</p>', '/subscribe?just_signed_up=true'),
      close: async () => {},
    }));
    const res = await runLadder(
      { makeSession: s.make, launchBrowser: launchBrowser as never, lookup: publicLookup },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com' },
    );
    expect(res.attempts.map((a) => a.rung)).toEqual([2, 3]);
    expect(res.rung).toBe(3);
    expect(res.accepted).toBe(true);
    expect(res.recipe?.engine).toBe('browser/1');
  });

  it('does NOT escalate past a CAPTCHA — that is a request for a person', async () => {
    const s = sessionReturning(FORM, {
      status: 200,
      body: "<title>Bot check</title><script>turnstile.render('#w')</script>",
      url: '/',
    });
    const launchBrowser = vi.fn();
    const res = await runLadder(
      { makeSession: s.make, launchBrowser, lookup: publicLookup },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com' },
    );
    expect(launchBrowser).not.toHaveBeenCalled();
    expect(res.rung).toBe(4);
    expect(res.assisted?.reason).toBe('captcha');
  });

  it('never returns unsupported — the floor is a person', async () => {
    const s = sessionReturning('<p>no form at all</p>', { status: 200, body: '', url: '/' });
    const res = await runLadder(
      {
        makeSession: s.make,
        lookup: publicLookup,
        launchBrowser: async () => ({
          newPage: async () => makeFakePage('<p>still nothing</p>', '/'),
          close: async () => {},
        }),
      },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com' },
    );
    expect(res.accepted).toBe(false);
    expect(res.rung).toBe(4);
    expect(res.assisted).not.toBeNull();
    expect(res.assisted?.signupUrl).toBe('https://pub.example.com/');
  });

  it('a paid publication lands on rung 5 so the price can be stated', async () => {
    const s = sessionReturning('<p>no form</p>', { status: 200, body: '', url: '/' });
    const res = await runLadder(
      {
        makeSession: s.make,
        lookup: publicLookup,
        launchBrowser: async () => ({
          newPage: async () => makeFakePage('<p>nothing</p>', '/'),
          close: async () => {},
        }),
      },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com', paid: true },
    );
    expect(res.rung).toBe(5);
    expect(res.assisted?.paid).toBe(true);
  });

  it('keeps the full attempt trail, so "why rung 4" is answerable', async () => {
    const s = sessionReturning(FORM, { status: 500, body: 'boom', url: '/' });
    const res = await runLadder(
      {
        makeSession: s.make,
        lookup: publicLookup,
        launchBrowser: async () => ({
          newPage: async () => makeFakePage('<p>nope</p>', '/'),
          close: async () => {},
        }),
      },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com' },
    );
    expect(res.attempts).toHaveLength(2);
    expect(res.attempts[0]).toMatchObject({ rung: 2, outcome: 'REJECTED' });
    expect(res.attempts[0]?.detail).toContain('500');
  });

  it('skipBrowser keeps a caller off the slow path', async () => {
    const s = sessionReturning(FORM, { status: 500, body: 'boom', url: '/' });
    const launchBrowser = vi.fn();
    const res = await runLadder(
      { makeSession: s.make, launchBrowser, lookup: publicLookup },
      { signupUrl: 'https://pub.example.com/', email: 'p@e.com', skipBrowser: true },
    );
    expect(launchBrowser).not.toHaveBeenCalled();
    expect(res.rung).toBe(4);
  });
});

/** Minimal Playwright Page stand-in for the browser rung. */
function makeFakePage(afterHtml: string, afterPath: string) {
  let submitted = false;
  return {
    async goto() {},
    async content() {
      return submitted
        ? afterHtml
        : '<form method="post"><input type="email" name="email" id="em"><button type="submit">Go</button></form>';
    },
    url() {
      return submitted ? `https://pub.example.com${afterPath}` : 'https://pub.example.com/';
    },
    async waitForTimeout() {},
    locator(selector: string) {
      const isSubmit = selector.includes('submit');
      return {
        async count() {
          return 1;
        },
        first() {
          return {
            async pressSequentially() {},
            async click() {
              if (isSubmit) submitted = true;
            },
          };
        },
      };
    },
  } as never;
}
