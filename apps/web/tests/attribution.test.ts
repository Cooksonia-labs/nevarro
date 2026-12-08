import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureLanding,
  getStoredLanding,
  redactCapabilityPath,
  referrerHostOf,
} from '../src/lib/attribution';

/**
 * Sibling to `utm.test.ts`, same jsdom mechanics: `history.replaceState` is what
 * moves `window.location` under jsdom.
 *
 * The assertion that matters most is the redaction one. A share link is a
 * capability — possession of `/s/<token>` is the whole permission to read that
 * edition — and a visitor can land on one and then sign up, so the landing path is
 * a live route by which a token reaches our database. The server re-redacts
 * (`apps/api/src/utils/redact.ts`, with its own tests) because a client value is a
 * claim; this half keeps the token from leaving the browser in the first place.
 */
function setPath(path: string) {
  window.history.replaceState({}, '', path);
}

/** `document.referrer` is a getter, so it has to be stubbed rather than assigned. */
function setReferrer(value: string) {
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(value);
}

describe('redactCapabilityPath', () => {
  it('replaces the token segment and keeps the shape', () => {
    // `/s/[redacted]` still says "this visit began on a share link", which is the
    // part worth measuring.
    expect(redactCapabilityPath('/s/AbC123_xyz-TOKEN')).toBe('/s/[redacted]');
    expect(redactCapabilityPath('/stack/sTok')).toBe('/stack/[redacted]');
    expect(redactCapabilityPath('/shares/tok99/og.svg')).toBe('/shares/[redacted]/og.svg');
  });

  it('leaves an ordinary marketing path untouched', () => {
    for (const path of ['/', '/newsletters', '/best/ai-newsletters', '/newsletter/stratechery']) {
      expect(redactCapabilityPath(path)).toBe(path);
    }
  });
});

describe('referrerHostOf', () => {
  it('reduces a referrer to its host', () => {
    expect(
      referrerHostOf('https://www.google.com/search?q=best+ai+newsletters', 'https://x.com'),
    ).toBe('www.google.com');
  });

  it('keeps the search terms out of the value entirely', () => {
    // The host is the whole acquisition signal. Someone's query is theirs, and a
    // full referrer URL would carry it into our database for no gain.
    const out = referrerHostOf('https://www.google.com/search?q=divorce+lawyer', 'https://x.com');
    expect(out).not.toContain('divorce');
    expect(out).not.toContain('?');
  });

  it('is null for a direct visit and for an internal navigation', () => {
    expect(referrerHostOf('', 'https://nevarroapp.com')).toBeNull();
    // Same-origin means they were already here — not an acquisition source.
    expect(
      referrerHostOf('https://nevarroapp.com/newsletters', 'https://nevarroapp.com'),
    ).toBeNull();
  });

  it('is null rather than throwing on a malformed referrer', () => {
    expect(referrerHostOf('not a url', 'https://nevarroapp.com')).toBeNull();
  });
});

describe('captureLanding', () => {
  beforeEach(() => {
    sessionStorage.clear();
    setPath('/');
    vi.restoreAllMocks();
  });
  afterEach(() => {
    sessionStorage.clear();
    setPath('/');
    vi.restoreAllMocks();
  });

  it('records the first path of the visit and the referrer host', () => {
    setPath('/best/ai-newsletters');
    setReferrer('https://www.google.com/search?q=ai+newsletters');
    captureLanding();
    expect(getStoredLanding()).toEqual({
      landingPath: '/best/ai-newsletters',
      referrerHost: 'www.google.com',
    });
  });

  it('is first-touch — a later page never overwrites the landing page', () => {
    setPath('/best/ai-newsletters');
    captureLanding();
    setPath('/signup');
    captureLanding();
    expect(getStoredLanding().landingPath).toBe('/best/ai-newsletters');
  });

  it('never stores a share token', () => {
    setPath('/s/LIVE_SHARE_TOKEN_abc123');
    captureLanding();
    const stored = getStoredLanding();
    expect(stored.landingPath).toBe('/s/[redacted]');
    // And nothing in sessionStorage holds it either — not just the value we read
    // back through the accessor.
    expect(JSON.stringify(sessionStorage)).not.toContain('LIVE_SHARE_TOKEN');
  });

  it('drops the query string', () => {
    // `window.location.pathname` excludes it by construction; this pins that the
    // accessor used is the one that does.
    setPath('/newsletters?q=my+private+search');
    captureLanding();
    expect(getStoredLanding().landingPath).toBe('/newsletters');
  });

  it('omits the referrer on a direct visit rather than storing an empty string', () => {
    // An absent key reads as "direct", which is the truth. An empty string reads
    // the same but is harder to query, and a null column that means two different
    // things is how a measurement stops being one.
    setPath('/');
    setReferrer('');
    captureLanding();
    expect(getStoredLanding()).toEqual({ landingPath: '/' });
  });

  it('does not throw when storage is blocked', () => {
    // Safari private mode and some embedded webviews throw on access.
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(() => captureLanding()).not.toThrow();
    expect(getStoredLanding()).toEqual({});
  });
});
