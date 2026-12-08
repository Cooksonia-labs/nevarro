import { describe, expect, it, vi } from 'vitest';
import { createFeedNewsSearcher } from '../src/services/ask/news.js';
import {
  parseNewsFeedsConfig,
  selectFeeds,
  type NewsFeed,
} from '../src/services/ask/news-registry.js';
import { parseAskWindow } from '../src/services/ask/window.js';
import type { Config } from '../src/config.js';

/**
 * Ask's news leg.
 *
 * The happy path is the least interesting part. This sits inside the SSE
 * handler, so every failure mode must resolve to `[]` — the reader still gets
 * an answer from their own newsletters, which is the behaviour that existed
 * before this leg. A throw here breaks a conversation over a CDN hiccup.
 *
 * **Every case injects `lookup`.** `fetchPublicUrl` resolves the host before it
 * calls `fetchImpl`, so a test that stubs only fetch still performs real DNS
 * against a real news domain — slow, network-dependent, and silently different
 * in CI.
 */
const NOW = new Date('2026-09-19T12:00:00.000Z');
const WINDOW = parseAskWindow('past week', NOW)!;

/**
 * A public address, so the SSRF guard lets the request through.
 *
 * Returns an **array**: `assertPublicUrl` calls `lookup(host, { all: true })`.
 * A stub that returns a bare object makes `addresses.some` throw, every case
 * falls into the best-effort `[]` catch, and the whole suite goes green while
 * testing nothing — which is exactly what happened on the first run here.
 */
const publicLookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]) as never;

function config(over: Partial<Config> = {}): Config {
  return {
    ASK_NEWS_ENABLED: true,
    ASK_NEWS_TIMEOUT_MS: 1000,
    ASK_NEWS_MAX_FEEDS: 4,
    ASK_NEWS_MAX_ITEMS: 4,
    ...over,
  } as Config;
}

const FEEDS: NewsFeed[] = [{ name: 'Test Wire', url: 'https://news.test/rss', topics: ['ai'] }];

/** An RSS document with one item, `daysAgo` old. */
function rss(items: Array<{ title: string; daysAgo: number; body?: string }>): string {
  const entries = items
    .map(({ title, daysAgo, body }) => {
      const date = new Date(NOW.getTime() - daysAgo * 24 * 60 * 60 * 1000).toUTCString();
      return `<item><title>${title}</title><link>https://news.test/${encodeURIComponent(title)}</link><pubDate>${date}</pubDate><description>${body ?? title}</description></item>`;
    })
    .join('');
  return `<?xml version="1.0"?><rss version="2.0"><channel>${entries}</channel></rss>`;
}

function okFetch(body: string) {
  return vi.fn(async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
}

function search(cfg: Config, fetchImpl: typeof fetch, feedsOverride = FEEDS) {
  const withFeeds = {
    ...cfg,
    ASK_NEWS_FEEDS: feedsOverride.map((f) => `${f.name}|${f.url}|${f.topics.join(',')}`).join(';'),
  } as Config;
  return createFeedNewsSearcher({ config: withFeeds, fetchImpl, lookup: publicLookup });
}

describe('createFeedNewsSearcher', () => {
  it('returns ranked sources for a windowed question', async () => {
    const searcher = search(
      config(),
      okFetch(rss([{ title: 'A new AI model ships', daysAgo: 2, body: 'AI model release notes' }])),
    );
    const out = await searcher({ query: 'what is going on with AI', window: WINDOW, limit: 4 });

    expect(out).toHaveLength(1);
    expect(out[0]?.citation.kind).toBe('web');
    expect(out[0]?.citation.senderName).toBe('Test Wire');
    expect(out[0]?.citation.subject).toBe('A new AI model ships');
    expect(out[0]?.citation.url).toContain('https://news.test/');
    // Nothing in Nevarro to open — the UI must follow `url`, not `issueId`.
    expect(out[0]?.citation.issueId).toBe('');
  });

  it('drops items published before the window', async () => {
    const searcher = search(
      config(),
      okFetch(
        rss([
          { title: 'AI thing from today', daysAgo: 1, body: 'AI' },
          { title: 'AI thing from last year', daysAgo: 400, body: 'AI' },
        ]),
      ),
    );
    const out = await searcher({ query: 'AI', window: WINDOW, limit: 4 });
    expect(out.map((s) => s.citation.subject)).toEqual(['AI thing from today']);
  });

  it('drops an undated item when a window is in force', async () => {
    // An item whose age cannot be established must not be presented as this
    // week's news. The conservative direction is the only honest one.
    const undated =
      '<?xml version="1.0"?><rss><channel><item><title>AI something</title><description>AI</description></item></channel></rss>';
    const out = await search(
      config(),
      okFetch(undated),
    )({
      query: 'AI',
      window: WINDOW,
      limit: 4,
    });
    expect(out).toEqual([]);

    // ...but with no window the same item is fine.
    const noWindow = await search(
      config(),
      okFetch(undated),
    )({
      query: 'AI',
      window: null,
      limit: 4,
    });
    expect(noWindow).toHaveLength(1);
  });

  it('honours the item limit', async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      title: `AI story ${i}`,
      daysAgo: 1,
      body: 'AI',
    }));
    const out = await search(
      config(),
      okFetch(rss(many)),
    )({
      query: 'AI',
      window: WINDOW,
      limit: 2,
    });
    expect(out).toHaveLength(2);
  });

  it('decodes the HTML entities a real feed emits, in the title and the body', async () => {
    // The literal headline that exposed this against the live Verge feed.
    // `parseFeed`'s decoder covers a fixed NAMED set, so a numeric entity
    // reached the citation chip and the prompt raw.
    const xml =
      '<?xml version="1.0"?><rss><channel><item>' +
      '<title>Does AI need an exemption so it doesn&#8217;t kill everyone</title>' +
      '<link>https://news.test/x</link>' +
      `<pubDate>${new Date(NOW.getTime() - 86400000).toUTCString()}</pubDate>` +
      '<description>AI &amp; policy &#8212; the &#x201c;hard&#x201d; part</description>' +
      '</item></channel></rss>';

    const out = await search(
      config(),
      okFetch(xml),
    )({
      query: 'AI',
      window: WINDOW,
      limit: 4,
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.citation.subject).toBe(
      'Does AI need an exemption so it doesn\u2019t kill everyone',
    );
    expect(out[0]?.citation.snippet).toBe('AI & policy \u2014 the \u201chard\u201d part');
    // No entity of any form survives into what the model or the reader sees.
    expect(out[0]?.content).not.toMatch(/&#|&amp;|&quot;|&lt;/);
  });

  // --- every failure resolves to [] --------------------------------------

  it('returns [] when the feature is off', async () => {
    const fetchImpl = okFetch(rss([{ title: 'AI news', daysAgo: 1 }]));
    const out = await search(
      config({ ASK_NEWS_ENABLED: false }),
      fetchImpl,
    )({
      query: 'AI',
      window: WINDOW,
      limit: 4,
    });
    expect(out).toEqual([]);
    // And it must not have made the request at all.
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns [] on a non-2xx', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('nope', { status: 503 }),
    ) as unknown as typeof fetch;
    await expect(
      search(config(), fetchImpl)({ query: 'AI', window: WINDOW, limit: 4 }),
    ).resolves.toEqual([]);
  });

  it('returns [] on a thrown transport error', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNRESET');
    }) as unknown as typeof fetch;
    await expect(
      search(config(), fetchImpl)({ query: 'AI', window: WINDOW, limit: 4 }),
    ).resolves.toEqual([]);
  });

  it('returns [] on unparseable XML rather than throwing', async () => {
    await expect(
      search(config(), okFetch('<<<not xml at all'))({ query: 'AI', window: WINDOW, limit: 4 }),
    ).resolves.toEqual([]);
  });

  it('returns [] when the SSRF guard refuses the host', async () => {
    // A feed URL that resolves to a private address must never be fetched.
    const privateLookup = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }]) as never;
    const fetchImpl = okFetch(rss([{ title: 'AI news', daysAgo: 1 }]));
    const searcher = createFeedNewsSearcher({
      config: { ...config(), ASK_NEWS_FEEDS: 'Evil|https://evil.test/rss|ai' } as Config,
      fetchImpl,
      lookup: privateLookup,
    });
    await expect(searcher({ query: 'AI', window: WINDOW, limit: 4 })).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns [] when the question has no searchable terms', async () => {
    const fetchImpl = okFetch(rss([{ title: 'AI news', daysAgo: 1 }]));
    await expect(
      search(config(), fetchImpl)({ query: 'what is it', window: WINDOW, limit: 4 }),
    ).resolves.toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('survives one feed failing while another succeeds', async () => {
    const two: NewsFeed[] = [
      { name: 'Dead Wire', url: 'https://dead.test/rss', topics: ['ai'] },
      { name: 'Live Wire', url: 'https://live.test/rss', topics: ['ai'] },
    ];
    const fetchImpl = vi.fn(async (url: string) => {
      if (String(url).includes('dead.test')) throw new Error('down');
      return new Response(rss([{ title: 'AI ships', daysAgo: 1, body: 'AI' }]), { status: 200 });
    }) as unknown as typeof fetch;

    const out = await search(
      config(),
      fetchImpl,
      two,
    )({
      query: 'AI',
      window: WINDOW,
      limit: 4,
    });
    expect(out.map((s) => s.citation.senderName)).toEqual(['Live Wire']);
  });
});

describe('parseNewsFeedsConfig', () => {
  it('parses name|url|topics entries', () => {
    expect(parseNewsFeedsConfig('A|https://a.test/rss|ai,tech ; B|https://b.test/rss')).toEqual([
      { name: 'A', url: 'https://a.test/rss', topics: ['ai', 'tech'] },
      { name: 'B', url: 'https://b.test/rss', topics: [] },
    ]);
  });

  it('skips a malformed entry instead of throwing away the whole list', () => {
    const out = parseNewsFeedsConfig('broken ; Good|https://good.test/rss|ai');
    expect(out).toEqual([{ name: 'Good', url: 'https://good.test/rss', topics: ['ai'] }]);
  });

  it('refuses a non-https url', () => {
    expect(parseNewsFeedsConfig('X|file:///etc/passwd|ai')).toEqual([]);
    expect(parseNewsFeedsConfig('X|http://insecure.test/rss|ai')).toEqual([]);
  });

  it('is empty for empty input', () => {
    expect(parseNewsFeedsConfig(undefined)).toEqual([]);
    expect(parseNewsFeedsConfig('   ')).toEqual([]);
  });
});

describe('selectFeeds', () => {
  const feeds: NewsFeed[] = [
    { name: 'General', url: 'https://g.test/rss', topics: [] },
    { name: 'AI Desk', url: 'https://ai.test/rss', topics: ['ai'] },
    { name: 'Markets', url: 'https://m.test/rss', topics: ['markets'] },
  ];

  it('puts topic matches ahead of general feeds', () => {
    const out = selectFeeds(feeds, 'what is going on with ai', 3);
    expect(out[0]?.name).toBe('AI Desk');
    expect(out.map((f) => f.name)).toContain('General');
    expect(out.map((f) => f.name)).not.toContain('Markets');
  });

  it('falls back to general feeds for an uncategorised question', () => {
    expect(selectFeeds(feeds, 'what happened in parliament', 3).map((f) => f.name)).toEqual([
      'General',
    ]);
  });

  it('caps the number of outbound requests', () => {
    expect(selectFeeds(feeds, 'ai and markets', 1)).toHaveLength(1);
  });
});
