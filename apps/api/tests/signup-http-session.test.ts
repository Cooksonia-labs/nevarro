import { describe, expect, it, vi } from 'vitest';
import {
  ACCEPT_LANGUAGE,
  SIGNUP_USER_AGENT,
  SignupSession,
  originOf,
  type DnsLookup,
} from '../src/services/signup/http-session.js';

/**
 * What a rung-2 signup POST must carry, and why each item is here.
 *
 * The first live sample posted ten real forms with seven headers and a
 * zero-second gap between reading the page and submitting it. Both are bot
 * heuristics; one has a named mechanism (MC4WP compares submit time against its
 * own `_mc4wp_timestamp` and silently rejects sub-second submissions with a
 * 200). Every assertion below defends one of those gaps.
 */

const publicLookup = (async () => [
  { address: '93.184.216.34', family: 4 },
]) as unknown as DnsLookup;

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/** Records every request, replies from a scripted queue. */
function recorder(
  replies: Array<{ status: number; headers?: Record<string, string>; body?: string }>,
) {
  const calls: Call[] = [];
  let i = 0;
  const fetchImpl = (async (url: string | URL, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[k.toLowerCase()] = v;
    }
    calls.push({
      url: url.toString(),
      method: init.method ?? 'GET',
      headers,
      body: typeof init.body === 'string' ? init.body : null,
    });
    const r = replies[Math.min(i++, replies.length - 1)];
    return new Response(r!.body ?? '<html></html>', {
      status: r!.status,
      headers: r!.headers ?? {},
    });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function session(fetchImpl: typeof fetch, sleep = vi.fn(async () => {})) {
  return {
    s: new SignupSession({ fetchImpl, lookup: publicLookup, sleep, dwellMs: 4000 }),
    sleep,
  };
}

describe('rung-2 signup session', () => {
  it('carries the session cookie from the GET into the POST', async () => {
    // A CSRF token is minted for the session that served the page. Without the
    // cookie the token is a random string and the POST is rejected.
    const { calls, fetchImpl } = recorder([
      { status: 200, headers: { 'set-cookie': 'sid=abc123; Path=/; HttpOnly' } },
      { status: 200 },
    ]);
    const { s } = session(fetchImpl);
    await s.get('https://pub.example.com/signup');
    await s.postForm(
      'https://pub.example.com/subscribe',
      { email: 'p@e.com' },
      'https://pub.example.com/signup',
    );

    expect(calls[0]!.headers.cookie).toBeUndefined();
    expect(calls[1]!.headers.cookie).toBe('sid=abc123');
  });

  it('sends Origin and Referer derived from the page the form was read from', async () => {
    const { calls, fetchImpl } = recorder([{ status: 200 }]);
    const { s } = session(fetchImpl);
    await s.postForm(
      'https://list-manage.com/subscribe/post',
      { EMAIL: 'p@e.com' },
      'https://pub.example.com/signup',
    );
    expect(calls[0]!.headers.origin).toBe('https://pub.example.com');
    expect(calls[0]!.headers.referer).toBe('https://pub.example.com/signup');
  });

  it('sends Accept-Language and an honest agent on every request', async () => {
    const { calls, fetchImpl } = recorder([{ status: 200 }, { status: 200 }]);
    const { s } = session(fetchImpl);
    await s.get('https://pub.example.com/signup');
    await s.postForm(
      'https://pub.example.com/s',
      { email: 'p@e.com' },
      'https://pub.example.com/signup',
    );
    for (const c of calls) {
      expect(c.headers['accept-language']).toBe(ACCEPT_LANGUAGE);
      expect(c.headers['user-agent']).toBe(SIGNUP_USER_AGENT);
    }
  });

  it('never claims to be a browser', async () => {
    // The ladder escalates to a real Chromium rather than to a disguise. A UA
    // naming Mozilla/Chrome would walk us past checks that are a publisher
    // saying no.
    expect(SIGNUP_USER_AGENT).toContain('Nevarro');
    expect(SIGNUP_USER_AGENT).toContain('+https://');
    for (const spoof of ['Mozilla', 'AppleWebKit', 'Chrome', 'Safari', 'Gecko']) {
      expect(SIGNUP_USER_AGENT).not.toContain(spoof);
    }
  });

  it('does not override Accept-Encoding, so undici keeps decoding for us', async () => {
    // Verified against httpbin: undici sends `br, gzip, deflate` and
    // decompresses transparently. Setting it by hand means decoding by hand, and
    // an undecoded body reads downstream as "no success signal" — identical to a
    // rejected signup. The python probe sent `identity`, which is itself a tell.
    const { calls, fetchImpl } = recorder([{ status: 200 }]);
    const { s } = session(fetchImpl);
    await s.get('https://pub.example.com/signup');
    expect(calls[0]!.headers['accept-encoding']).toBeUndefined();
  });

  it('dwells before the form is submitted', async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl } = recorder([{ status: 200 }]);
    const s = new SignupSession({ fetchImpl, lookup: publicLookup, sleep, dwellMs: 4000 });
    await s.dwell();
    expect(sleep).toHaveBeenCalledWith(4000);
  });

  it('does not leak one host cookie to another host', async () => {
    // A signup often posts to a different origin than the page it was read from.
    // A jar that shipped the publisher's session cookie to list-manage.com would
    // be both a bug and a privacy problem.
    const { calls, fetchImpl } = recorder([
      { status: 200, headers: { 'set-cookie': 'sid=secret; Path=/' } },
      { status: 200 },
    ]);
    const { s } = session(fetchImpl);
    await s.get('https://pub.example.com/signup');
    await s.postForm(
      'https://list-manage.com/subscribe',
      { EMAIL: 'p@e.com' },
      'https://pub.example.com/signup',
    );
    expect(calls[1]!.url).toContain('list-manage.com');
    expect(calls[1]!.headers.cookie).toBeUndefined();
  });

  it('keeps the jar across a redirect hop', async () => {
    // fetchPublicUrl follows redirects itself but knows nothing about cookies,
    // which is why this class drives the hops.
    const { calls, fetchImpl } = recorder([
      { status: 302, headers: { 'set-cookie': 'sid=hop1; Path=/', location: '/step-two' } },
      { status: 200 },
    ]);
    const { s } = session(fetchImpl);
    await s.get('https://pub.example.com/signup');
    expect(calls[1]!.url).toBe('https://pub.example.com/step-two');
    expect(calls[1]!.headers.cookie).toBe('sid=hop1');
  });

  it('continues a redirected POST as a GET, as a browser does', async () => {
    const { calls, fetchImpl } = recorder([
      { status: 303, headers: { location: '/thanks' } },
      { status: 200 },
    ]);
    const { s } = session(fetchImpl);
    await s.postForm(
      'https://pub.example.com/s',
      { email: 'p@e.com' },
      'https://pub.example.com/signup',
    );
    expect(calls[0]!.method).toBe('POST');
    expect(calls[1]!.method).toBe('GET');
    expect(calls[1]!.body).toBeNull();
  });

  it('reports the URL the chain actually landed on', async () => {
    // The landing URL is the most reliable success signal available — beehiiv
    // redirects to `?submission_success=true`. Losing it costs the oracle.
    const { fetchImpl } = recorder([
      { status: 302, headers: { location: '/subscribe?submission_success=true' } },
      { status: 200 },
    ]);
    const { s } = session(fetchImpl);
    const res = await s.postForm(
      'https://pub.example.com/create',
      { email: 'p@e.com' },
      'https://pub.example.com/',
    );
    expect(res.finalUrl).toBe('https://pub.example.com/subscribe?submission_success=true');
  });

  it('form-encodes the payload', async () => {
    const { calls, fetchImpl } = recorder([{ status: 200 }]);
    const { s } = session(fetchImpl);
    await s.postForm(
      'https://pub.example.com/s',
      { EMAIL: 'a+b@e.com', u: 'abc' },
      'https://pub.example.com/signup',
    );
    expect(calls[0]!.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(calls[0]!.body).toBe('EMAIL=a%2Bb%40e.com&u=abc');
  });

  it('originOf strips the path', () => {
    expect(originOf('https://a.example.com/deep/path?q=1')).toBe('https://a.example.com');
  });

  it('refuses a private address — the SSRF guard runs on this path too', async () => {
    // A signup_url comes from crawled catalog data, so it is attacker-influenced
    // input pointed at whatever host it names. This class drives its own
    // redirect hops instead of using fetchPublicUrl, so the guard has to be
    // re-asserted here; without this test that substitution silently drops it.
    const privateLookup = (async () => [
      { address: '127.0.0.1', family: 4 },
    ]) as unknown as DnsLookup;
    const { calls, fetchImpl } = recorder([{ status: 200 }]);
    const s = new SignupSession({ fetchImpl, lookup: privateLookup, sleep: async () => {} });
    await expect(s.get('https://internal.example.com/signup')).rejects.toThrow();
    expect(calls).toHaveLength(0); // never dialled
  });

  it('re-checks the guard on every redirect hop, not just the first', async () => {
    // The classic bypass: a public host that 302s to 169.254.169.254.
    let hop = 0;
    const lookup = (async () => [
      { address: hop++ === 0 ? '93.184.216.34' : '169.254.169.254', family: 4 },
    ]) as unknown as DnsLookup;
    const { calls, fetchImpl } = recorder([
      { status: 302, headers: { location: 'https://metadata.internal/latest' } },
      { status: 200, body: 'secrets' },
    ]);
    const s = new SignupSession({ fetchImpl, lookup, sleep: async () => {} });
    await expect(s.get('https://public.example.com/signup')).rejects.toThrow();
    expect(calls).toHaveLength(1); // the first hop only; the redirect was refused
  });
});
