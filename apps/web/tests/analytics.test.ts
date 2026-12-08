import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initAnalytics, sanitizeProperties } from '../src/lib/analytics';

/**
 * Analytics are opt-in per deployment. A self-hosted copy, a contributor's
 * `pnpm dev` and the test suite must report to nobody; only a build given
 * `VITE_POSTHOG_KEY` loads PostHog.
 */
afterEach(() => {
  delete window.posthog;
  document.head.querySelectorAll('script[src*="posthog"]').forEach((s) => s.remove());
});

describe('initAnalytics', () => {
  it('does nothing without a key', () => {
    expect(initAnalytics({})).toBe(false);
    expect(initAnalytics({ key: '   ' })).toBe(false);
    expect(window.posthog).toBeUndefined();
    expect(document.head.querySelector('script[src*="posthog"]')).toBeNull();
  });

  it('loads the library from the host given, once', () => {
    expect(initAnalytics({ key: 'phc_test', host: 'https://eu.i.posthog.com' })).toBe(true);
    const script = document.head.querySelector<HTMLScriptElement>('script[src*="posthog"]');
    expect(script?.src).toBe('https://eu-assets.i.posthog.com/static/array.js');
    expect(window.posthog?._i[0]).toEqual([
      'phc_test',
      expect.objectContaining({ api_host: 'https://eu.i.posthog.com' }),
      undefined,
    ]);
    expect(initAnalytics({ key: 'phc_test' })).toBe(false);
  });
});

describe('sanitizeProperties', () => {
  it('redacts share and stack tokens from URL-shaped properties', () => {
    const out = sanitizeProperties({
      $current_url: 'https://nevarroapp.com/s/SECRET?x=1',
      $pathname: '/stack/TOKEN',
      other: '/s/keep-me',
    });
    expect(out.$current_url).toBe('https://nevarroapp.com/s/[redacted]?x=1');
    expect(out.$pathname).toBe('/stack/[redacted]');
    expect(out.other).toBe('/s/keep-me');
  });

  // F-13: what the reader is reading never leaves for analytics.
  it('drops page titles and clicked-element text', () => {
    const out = sanitizeProperties({
      title: 'Why Apple Wins — Nevarro',
      $title: 'Why Apple Wins — Nevarro',
      $el_text: 'Stratechery · Why Apple Wins',
      $elements_chain: 'a.row:text="Why Apple Wins"',
      $pathname: '/issue/cuid123',
      $event_type: 'click',
    });
    expect(out.title).toBe('[redacted]');
    expect(out.$title).toBe('[redacted]');
    expect(out.$el_text).toBe('[redacted]');
    expect(out.$elements_chain).toBe('[redacted]');
    // The useful, non-private parts survive.
    expect(out.$pathname).toBe('/issue/cuid123');
    expect(out.$event_type).toBe('click');
  });
});

describe('PostHog config (F-13)', () => {
  it('masks element text and attributes, and all text in replays', () => {
    initAnalytics({ key: 'phc_test' });
    const options = window.posthog?._i[0] as [string, Record<string, unknown>];
    expect(options[1]).toMatchObject({
      mask_all_text: true,
      mask_all_element_attributes: true,
      session_recording: { maskAllInputs: true, maskTextSelector: '*' },
    });
    expect(options[1].sanitize_properties).toBe(sanitizeProperties);
  });
});

describe('index.html', () => {
  it('hard-codes no analytics key', () => {
    const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
    expect(html).not.toMatch(/phc_[A-Za-z0-9]{10,}/);
    expect(html).not.toMatch(/posthog\.init/);
  });
});
