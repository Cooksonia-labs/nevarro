import { describe, expect, it } from 'vitest';
import {
  buildShareUrl,
  clampExpiryDays,
  computeExpiry,
  DEFAULT_SHARE_EXPIRY_DAYS,
  generateShareToken,
  MAX_EXPIRY_DAYS,
  MIN_EXPIRY_DAYS,
} from '../../src/services/share-service.js';
import {
  decodeProxyTarget,
  encodeProxyTarget,
  sanitizeShareHtml,
} from '../../src/services/share-html.js';

describe('generateShareToken', () => {
  it('produces a URL-safe base64url string of at least 22 chars', () => {
    for (let i = 0; i < 50; i++) {
      const token = generateShareToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(token.length).toBeGreaterThanOrEqual(22);
    }
  });

  it('does not collide across 1k draws', () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 1000; i++) tokens.add(generateShareToken());
    expect(tokens.size).toBe(1000);
  });
});

describe('computeExpiry', () => {
  it('adds N days to the given now', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const out = computeExpiry(now, 30);
    expect(out.toISOString()).toBe('2026-01-31T00:00:00.000Z');
  });
});

describe('clampExpiryDays', () => {
  it('returns the default for non-finite input', () => {
    expect(clampExpiryDays(NaN)).toBe(DEFAULT_SHARE_EXPIRY_DAYS);
    expect(clampExpiryDays(Infinity)).toBe(DEFAULT_SHARE_EXPIRY_DAYS);
  });

  it('clamps to MIN/MAX', () => {
    expect(clampExpiryDays(0)).toBe(MIN_EXPIRY_DAYS);
    expect(clampExpiryDays(-7)).toBe(MIN_EXPIRY_DAYS);
    expect(clampExpiryDays(99999)).toBe(MAX_EXPIRY_DAYS);
  });

  it('floors fractional days', () => {
    expect(clampExpiryDays(7.9)).toBe(7);
  });

  it('passes through values in range', () => {
    expect(clampExpiryDays(30)).toBe(30);
  });
});

describe('buildShareUrl', () => {
  it('encodes the token and trims trailing slashes', () => {
    expect(buildShareUrl('https://nevarroapp.com/', 'abc_123')).toBe(
      'https://nevarroapp.com/s/abc_123',
    );
    expect(buildShareUrl('https://nevarroapp.com', 'abc_123')).toBe(
      'https://nevarroapp.com/s/abc_123',
    );
  });
});

describe('encodeProxyTarget / decodeProxyTarget', () => {
  it('round-trips http urls', () => {
    const url = 'https://cdn.example.com/foo/bar.png?x=1&y=2';
    const enc = encodeProxyTarget(url);
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeProxyTarget(enc)).toBe(url);
  });

  it('rejects non-http schemes after decode', () => {
    const enc = encodeProxyTarget('javascript:alert(1)');
    expect(decodeProxyTarget(enc)).toBeNull();
  });

  it('returns null for malformed encoding', () => {
    expect(decodeProxyTarget('not base64!@#')).toBeNull();
  });
});

describe('sanitizeShareHtml', () => {
  const proxy = (url: string) => `/proxy?u=${encodeProxyTarget(url)}`;

  it('strips <script> blocks', () => {
    const out = sanitizeShareHtml('<p>hi</p><script>alert(1)</script><p>bye</p>', {
      imageProxy: proxy,
    });
    expect(out).not.toContain('<script');
    expect(out).toContain('<p>hi</p>');
    expect(out).toContain('<p>bye</p>');
  });

  it('strips event handlers', () => {
    const out = sanitizeShareHtml('<a href="#" onclick="alert(1)">x</a>', { imageProxy: proxy });
    expect(out).not.toContain('onclick');
  });

  it('strips javascript: hrefs', () => {
    const out = sanitizeShareHtml('<a href="javascript:alert(1)">x</a>', { imageProxy: proxy });
    expect(out).not.toContain('javascript:');
  });

  it('rewrites http img src through the proxy', () => {
    const out = sanitizeShareHtml('<img src="https://tracker.example.com/pixel.gif">', {
      imageProxy: proxy,
    });
    expect(out).toContain('/proxy?u=');
    expect(out).not.toContain('tracker.example.com');
  });

  it('drops img src that is not http(s) or image-data', () => {
    const out = sanitizeShareHtml('<img src="javascript:alert(1)">', { imageProxy: proxy });
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('<img');
  });

  it('preserves inline data:image/png', () => {
    const tiny =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const out = sanitizeShareHtml(`<img src="${tiny}">`, { imageProxy: proxy });
    expect(out).toContain(tiny);
  });

  it('forces target=_blank rel=noopener on anchors', () => {
    const out = sanitizeShareHtml('<a href="https://example.com">x</a>', { imageProxy: proxy });
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
  });

  it('strips srcset to keep image rewrites authoritative', () => {
    const out = sanitizeShareHtml(
      '<img src="https://cdn.example.com/a.png" srcset="https://cdn.example.com/a.png 1x, https://cdn.example.com/a@2x.png 2x">',
      { imageProxy: proxy },
    );
    expect(out).not.toContain('srcset');
  });

  it('removes <iframe>, <object>, <embed>', () => {
    const out = sanitizeShareHtml(
      '<iframe src="https://evil.com"></iframe><object></object><embed src="x">',
      { imageProxy: proxy },
    );
    expect(out).not.toContain('<iframe');
    expect(out).not.toContain('<object');
    expect(out).not.toContain('<embed');
  });

  // Remote loads that never pass through `<img src>`, and so never reached the
  // image proxy. Each one is a direct request from the share recipient's
  // browser to the publisher: their IP, user-agent and the moment they opened
  // the link. `background` is the one that matters in practice — HTML email
  // uses it constantly.
  describe('remote-load vectors outside <img src>', () => {
    it.each([
      ['legacy table background', '<td background="https://tracker.example.com/px.gif">x</td>'],
      ['unquoted background', '<td background=https://tracker.example.com/px.gif>x</td>'],
      ['video poster frame', '<video poster="https://tracker.example.com/px.jpg"></video>'],
      [
        'picture source',
        '<picture><source srcset="https://tracker.example.com/px.jpg"><img src="https://cdn.example.com/a.png"></picture>',
      ],
      [
        'css background-image beacon',
        '<div style="background-image:url(https://tracker.example.com/px.gif)">x</div>',
      ],
      ['video src', '<video src="https://tracker.example.com/v.mp4"></video>'],
      ['audio src', '<audio src="https://tracker.example.com/a.mp3"></audio>'],
      ['self-closing audio', '<audio src="https://tracker.example.com/a.mp3"/>'],
      ['caption track', '<video><track src="https://tracker.example.com/t.vtt"></video>'],
    ])('never lets %s reach the publisher directly', (_label, html) => {
      const out = sanitizeShareHtml(html, { imageProxy: proxy });
      expect(out).not.toContain('tracker.example.com');
    });

    it('keeps the <img> fallback inside a <picture>, still proxied', () => {
      const out = sanitizeShareHtml(
        '<picture><source srcset="https://tracker.example.com/a.jpg"><img src="https://cdn.example.com/a.png"></picture>',
        { imageProxy: proxy },
      );
      expect(out).toContain('/proxy?u=');
      expect(out).not.toContain('cdn.example.com');
    });
  });

  // The old rule matched only `href="javascript:…"` — quoted, with the scheme
  // flush against the opening quote. Every other spelling a browser accepts
  // walked straight past it. Not a live XSS (the share view renders inside an
  // iframe with no `allow-scripts`), but the sanitizer's own contract was wrong.
  describe('URL scheme allowlist', () => {
    it.each([
      ['unquoted', '<a href=javascript:alert(1)>x</a>'],
      ['leading whitespace', '<a href=" javascript:alert(1)">x</a>'],
      ['decimal entity', '<a href="&#106;avascript:alert(1)">x</a>'],
      ['hex entity', '<a href="&#x6a;avascript:alert(1)">x</a>'],
      ['embedded tab', '<a href="java\tscript:alert(1)">x</a>'],
      ['mixed case', '<a href="JaVaScRiPt:alert(1)">x</a>'],
      ['entity colon', '<a href="javascript&colon;alert(1)">x</a>'],
      ['vbscript', '<a href="vbscript:msgbox(1)">x</a>'],
      ['data document', '<a href="data:text/html,<script>alert(1)</script>">x</a>'],
    ])('neutralises a %s javascript-style href', (_label, html) => {
      const out = sanitizeShareHtml(html, { imageProxy: proxy });
      expect(out).toContain('href="#"');
      expect(out.toLowerCase()).not.toContain('alert(1)');
      expect(out.toLowerCase()).not.toContain('msgbox');
    });

    it.each([
      ['absolute https', 'https://example.com/post'],
      ['absolute http', 'http://example.com/post'],
      ['mailto', 'mailto:hello@example.com'],
      ['relative path', '/archive/2026'],
      ['fragment', '#section-2'],
      ['relative with a colon in the query', '/search?q=a:b'],
    ])('leaves a legitimate %s href alone', (_label, href) => {
      const out = sanitizeShareHtml(`<a href="${href}">x</a>`, { imageProxy: proxy });
      expect(out).toContain(`href="${href}"`);
    });
  });
});
