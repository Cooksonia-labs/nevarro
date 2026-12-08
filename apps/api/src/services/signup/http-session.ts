/**
 * A browser-shaped HTTP session for rung-2 signup — a session, not a bare POST.
 *
 * ## Why every piece of this exists
 *
 * The first live sample posted ten real signup forms and measured what came
 * back. The harness sent **seven** headers where a browser form POST sends about
 * fifteen, and it POSTed with **zero delay** after reading the page. Both are
 * documented bot heuristics, and one has a named mechanism: MC4WP embeds a
 * `_mc4wp_timestamp` in the form and compares it against arrival time, silently
 * rejecting a sub-second submission **while returning 200 and re-rendering the
 * page**. Three of those ten sites carried timing fields of that kind. So:
 *
 * - **A cookie jar shared across GET → POST.** A CSRF token is minted for the
 *   session that served the page; without the cookie it is just a random string.
 * - **`Origin` and `Referer`.** Browsers send both on a cross-origin form POST
 *   and frameworks check them. Sending them is correct behaviour, not a
 *   disguise.
 * - **`Accept-Language`.** Its absence is among the cheapest bot tells.
 * - **A real dwell** between reading a form and submitting it.
 *
 * ## Redirects and cookies
 *
 * `fetchPublicUrl` follows redirects internally, re-validating the SSRF guard on
 * each hop — but it knows nothing about cookies, so a session cookie set on hop
 * 1 would be dropped before hop 2. This drives the hops itself with
 * `maxRedirects: 0`, keeping the guard on every hop *and* carrying the jar.
 *
 * ## Content-Encoding
 *
 * Deliberately **not** set. `undici` advertises what it can decode and
 * decompresses transparently. Overriding it means decoding by hand, and a body
 * we asked for and cannot read is worse than one we never asked for — it reads
 * downstream as "no success signal", which is indistinguishable from a rejected
 * signup. (The Python probe hit exactly this: `Accept-Encoding: identity`, which
 * is itself close to a bot signature.)
 *
 * ## The line this does not cross
 *
 * Everything here is true of us. No spoofed `User-Agent`, no forged client
 * hints, no borrowed TLS fingerprint. Where an honest client is refused, that is
 * the publisher answering, and the ladder escalates to a real browser (rung 3)
 * or to the reader (rung 4) — never to a disguise.
 */

import type { lookup as dnsLookup } from 'node:dns/promises';

import { assertPublicUrl, guardedFetch, readCapped } from '../../utils/net-guard.js';

/** Same shape `assertPublicUrl` accepts, so tests can inject a resolver. */
export type DnsLookup = typeof dnsLookup;

/** Names the product and carries a URL a publisher can look up. */
export const SIGNUP_USER_AGENT = 'NevarroNewsletterSignup/1.0 (+https://nevarroapp.com/bot)';
export const ACCEPT_HTML =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
export const ACCEPT_LANGUAGE = 'en-US,en;q=0.9';

const MAX_BODY_BYTES = 2_000_000;
const MAX_HOPS = 5;

/**
 * Reading a form and submitting it takes a person a few seconds. Anything under
 * a second is the signal MC4WP and Gravity Forms score against.
 */
export const DEFAULT_DWELL_MS = 4_000;

export interface SessionResponse {
  status: number;
  body: string;
  finalUrl: string;
  headers: Record<string, string>;
}

export interface SessionOptions {
  /** Injected in tests so no real timer runs. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected in tests. Passed through to the SSRF-guarded fetch. */
  fetchImpl?: typeof fetch;
  /**
   * DNS resolver, forwarded to the SSRF guard. Tests inject a public address so
   * a fixture host resolves without a real lookup — same shape the feed-refresh
   * and email-first suites already use.
   */
  lookup?: DnsLookup;
  dwellMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Cookies, scoped by host.
 *
 * Host-scoped rather than domain-scoped on purpose: a signup often posts to a
 * different origin than the page it was read from (`list-manage.com`,
 * `app.kit.com`), and a jar that leaked one publisher's session cookie to
 * another host would be both a bug and a privacy problem. Narrow is correct
 * here — the only cookies that matter are the ones the form's own origin set.
 */
class CookieJar {
  private byHost = new Map<string, Map<string, string>>();

  store(url: string, setCookies: string[]): void {
    if (setCookies.length === 0) return;
    const host = new URL(url).host;
    const jar = this.byHost.get(host) ?? new Map<string, string>();
    for (const raw of setCookies) {
      const pair = raw.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    this.byHost.set(host, jar);
  }

  header(url: string): string | null {
    const jar = this.byHost.get(new URL(url).host);
    if (!jar || jar.size === 0) return null;
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  get size(): number {
    let n = 0;
    for (const jar of this.byHost.values()) n += jar.size;
    return n;
  }
}

function setCookiesFrom(headers: Headers): string[] {
  // Node 18.14+/20 expose getSetCookie(); fall back to the folded header.
  const withGetter = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetter.getSetCookie === 'function') return withGetter.getSetCookie();
  const single = headers.get('set-cookie');
  return single ? [single] : [];
}

export function originOf(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.host}`;
}

export class SignupSession {
  readonly jar = new CookieJar();
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly lookup: DnsLookup | undefined;
  readonly dwellMs: number;

  constructor(opts: SessionOptions = {}) {
    this.sleep = opts.sleep ?? defaultSleep;
    this.fetchImpl = opts.fetchImpl;
    this.lookup = opts.lookup;
    this.dwellMs = opts.dwellMs ?? DEFAULT_DWELL_MS;
  }

  /** Pause for as long as reading a form takes a person. */
  async dwell(): Promise<void> {
    if (this.dwellMs > 0) await this.sleep(this.dwellMs);
  }

  private async send(
    url: string,
    init: RequestInit,
    extraHeaders: Record<string, string>,
  ): Promise<SessionResponse> {
    let current = url;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      const cookie = this.jar.header(current);
      const headers: Record<string, string> = {
        'User-Agent': SIGNUP_USER_AGENT,
        Accept: ACCEPT_HTML,
        'Accept-Language': ACCEPT_LANGUAGE,
        ...extraHeaders,
        ...(cookie ? { Cookie: cookie } : {}),
      };

      // `assertPublicUrl` + a manual fetch rather than `fetchPublicUrl`: that
      // helper follows redirects itself and, at `maxRedirects: 0`, *throws* on a
      // 3xx instead of handing it back — so there is no way to observe the hop
      // and store its cookie. The guard is what matters and it runs here on
      // every hop, which is the property `fetchPublicUrl` exists to provide.
      await assertPublicUrl(new URL(current), this.lookup ? { lookup: this.lookup } : {});
      const doFetch = this.fetchImpl ?? guardedFetch;
      const res = await doFetch(current, { ...init, headers, redirect: 'manual' });

      this.jar.store(current, setCookiesFrom(res.headers));

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return this.finish(res, current);
        current = new URL(location, current).toString();
        // A redirect chain following a POST continues as GET, as a browser does.
        init = { method: 'GET' };
        extraHeaders = {};
        continue;
      }
      return this.finish(res, current);
    }
    throw new Error('too many redirects');
  }

  private async finish(res: Response, finalUrl: string): Promise<SessionResponse> {
    const buf = await readCapped(res, MAX_BODY_BYTES);
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return {
      status: res.status,
      body: buf ? buf.toString('utf8') : '',
      finalUrl,
      headers,
    };
  }

  async get(url: string): Promise<SessionResponse> {
    return this.send(url, { method: 'GET' }, {});
  }

  /**
   * Submit a form. `referer` is the page the form was read from — it sets both
   * `Referer` and `Origin`, which is exactly what a browser derives them from.
   */
  async postForm(
    url: string,
    fields: Record<string, string>,
    referer: string,
  ): Promise<SessionResponse> {
    const body = new URLSearchParams(fields).toString();
    return this.send(
      url,
      { method: 'POST', body },
      {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: originOf(referer),
        Referer: referer,
      },
    );
  }
}
