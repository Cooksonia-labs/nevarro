import { describe, expect, it } from 'vitest';
import { deriveFeedUrls, parseFeed } from '../src/services/newsletter-feed.js';

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>The Diff</title>
    <item>
      <title>Older issue</title>
      <link>https://thediff.co/p/older</link>
      <guid>https://thediff.co/p/older</guid>
      <pubDate>Mon, 02 Jun 2026 10:00:00 GMT</pubDate>
      <description>Short summary of the older one.</description>
      <content:encoded><![CDATA[<p>Full <strong>HTML</strong> body of older.</p>]]></content:encoded>
    </item>
    <item>
      <title>Newer issue</title>
      <link>https://thediff.co/p/newer</link>
      <guid>guid-newer</guid>
      <pubDate>Wed, 04 Jun 2026 10:00:00 GMT</pubDate>
      <content:encoded><![CDATA[<p>Newer body.</p>]]></content:encoded>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom News</title>
  <entry>
    <title>Atom Entry</title>
    <link rel="alternate" href="https://atom.example/e1"/>
    <id>tag:atom.example,2026:e1</id>
    <published>2026-06-01T08:00:00Z</published>
    <content type="html">&lt;p&gt;Escaped &lt;em&gt;HTML&lt;/em&gt; body.&lt;/p&gt;</content>
  </entry>
</feed>`;

describe('parseFeed (RSS)', () => {
  it('extracts items and sorts newest-first', () => {
    const items = parseFeed(RSS);
    expect(items).toHaveLength(2);
    expect(items[0]?.title).toBe('Newer issue');
    expect(items[1]?.title).toBe('Older issue');
  });

  it('prefers content:encoded and unwraps CDATA', () => {
    const items = parseFeed(RSS);
    const older = items.find((i) => i.title === 'Older issue');
    expect(older?.contentHtml).toContain('<strong>HTML</strong>');
    expect(older?.contentHtml).not.toContain('CDATA');
  });

  it('uses guid as the stable id, falling back to link', () => {
    const items = parseFeed(RSS);
    expect(items.find((i) => i.title === 'Newer issue')?.guid).toBe('guid-newer');
    expect(items.find((i) => i.title === 'Older issue')?.guid).toBe('https://thediff.co/p/older');
  });

  it('parses pubDate into a Date', () => {
    const newer = parseFeed(RSS).find((i) => i.title === 'Newer issue');
    expect(newer?.publishedAt?.toISOString()).toBe('2026-06-04T10:00:00.000Z');
  });
});

describe('parseFeed (Atom)', () => {
  it('extracts entry, alternate link, id, and decodes escaped HTML', () => {
    const items = parseFeed(ATOM);
    expect(items).toHaveLength(1);
    const e = items[0]!;
    expect(e.title).toBe('Atom Entry');
    expect(e.link).toBe('https://atom.example/e1');
    expect(e.guid).toBe('tag:atom.example,2026:e1');
    expect(e.contentHtml).toContain('<em>HTML</em>');
    expect(e.publishedAt?.toISOString()).toBe('2026-06-01T08:00:00.000Z');
  });
});

describe('parseFeed (defensive)', () => {
  it('returns [] for non-feed input', () => {
    expect(parseFeed('<html><body>not a feed</body></html>')).toEqual([]);
    expect(parseFeed('')).toEqual([]);
  });
});

describe('deriveFeedUrls', () => {
  it('puts an explicit feed URL first, then domain-derived candidates', () => {
    const urls = deriveFeedUrls('thediff.co', 'https://thediff.co/custom-feed');
    expect(urls[0]).toBe('https://thediff.co/custom-feed');
    expect(urls).toContain('https://thediff.co/feed');
    expect(urls).toContain('https://thediff.co/rss');
  });

  it('strips scheme/path from the domain and de-dupes', () => {
    const urls = deriveFeedUrls('https://news.example.com/about');
    expect(urls).toContain('https://news.example.com/feed');
    expect(new Set(urls).size).toBe(urls.length);
  });

  it('tries the www. host too — a Substack custom domain 404s on the apex', () => {
    // Not a redirect we could follow: `astralcodexten.com/feed` answers 404 and
    // `www.astralcodexten.com/feed` answers 200. Measured over the 245-entry
    // seed catalog, 108 publications resolved no feed from the apex alone and 18
    // of those resolve from `www.` — every one full text, and among them Astral
    // Codex Ten, Noahpinion, Not Boring, Big Technology and One Useful Thing.
    const urls = deriveFeedUrls('astralcodexten.com');
    expect(urls).toContain('https://www.astralcodexten.com/feed');
    expect(urls).toContain('https://www.astralcodexten.com/rss');
  });

  it('keeps every apex candidate ahead of the www. ones', () => {
    // Ordering is the whole cost control: a publication that resolves today must
    // not pay an extra round trip, so only a domain already headed for "no feed"
    // reaches the swapped host.
    const urls = deriveFeedUrls('example.com');
    expect(urls.slice(0, 3)).toEqual([
      'https://example.com/feed',
      'https://example.com/rss',
      'https://example.com/feed.xml',
    ]);
    expect(urls).toHaveLength(5);
  });

  it('swaps a www. host for its apex, not the other way round', () => {
    const urls = deriveFeedUrls('www.example.com');
    expect(urls).toContain('https://example.com/feed');
    expect(urls.every((url) => !url.startsWith('https://www.www.'))).toBe(true);
  });

  it('invents no host for a domain that already has a subdomain', () => {
    // `www.newsletter.example.com` is a name with no reason to exist; guessing it
    // buys two dead round trips on every feedless subdomain.
    const urls = deriveFeedUrls('newsletter.example.com');
    expect(urls).toHaveLength(3);
    expect(urls.every((url) => url.includes('//newsletter.example.com/'))).toBe(true);
  });
});
