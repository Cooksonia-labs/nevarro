import { describe, expect, it, vi } from 'vitest';
import {
  AboutCache,
  fetchNewsletterAbout,
  isFetchableHostname,
  isRelevant,
  mergeAbout,
  siteDescriptionFromHtml,
  trimSummary,
  type NewsletterAbout,
} from '../src/services/newsletter-about.js';

/**
 * A fake `fetch` that routes Wikipedia REST calls vs. site fetches by URL, so a
 * single fake can drive the whole cascade.
 */
function makeFetch(opts: {
  wiki?: unknown;
  wikiOk?: boolean;
  wikiThrow?: boolean;
  siteHtml?: string;
  siteOk?: boolean;
  siteThrow?: boolean;
}): typeof fetch {
  return vi.fn(async (url: string | URL) => {
    const s = String(url);
    if (s.includes('wikipedia.org')) {
      if (opts.wikiThrow) throw new Error('wiki down');
      return { ok: opts.wikiOk ?? true, json: async () => opts.wiki ?? {}, text: async () => '' };
    }
    if (opts.siteThrow) throw new Error('site down');
    return {
      ok: opts.siteOk ?? true,
      json: async () => ({}),
      text: async () => opts.siteHtml ?? '',
    };
  }) as unknown as typeof fetch;
}

const disambiguation = { type: 'disambiguation', title: 'X', extract: 'X may refer to.' };

describe('isRelevant', () => {
  it('accepts a hit whose text mentions the newsletter name', () => {
    expect(
      isRelevant('Ben Thompson founded Stratechery, a newsletter.', 'Ben Thompson', {
        name: 'Stratechery',
        domain: 'stratechery.com',
      }),
    ).toBe(true);
  });

  it('accepts a hit whose text mentions the known author', () => {
    expect(
      isRelevant('Matt Levine is a columnist for Bloomberg News.', 'Matt Levine (columnist)', {
        name: 'Money Stuff',
        domain: 'bloomberg.com',
        author: 'Matt Levine',
      }),
    ).toBe(true);
  });

  it('rejects a redirect trap that mentions neither name nor author', () => {
    expect(
      isRelevant(
        'Business Insider is a New York City-based financial and business news website.',
        'Business Insider',
        { name: 'Morning Brew', domain: 'morningbrew.com', author: 'Alex Lieberman' },
      ),
    ).toBe(false);
  });
});

describe('trimSummary', () => {
  it('collapses whitespace and leaves short text intact', () => {
    expect(trimSummary('  A   daily\ntech read. ')).toBe('A daily tech read.');
  });

  it('caps long text at a sentence boundary', () => {
    const long = `${'First sentence is quite long and detailed here. '.repeat(6)}Tail.`;
    const out = trimSummary(long);
    expect(out.length).toBeLessThanOrEqual(361);
    expect(out.endsWith('.') || out.endsWith('…')).toBe(true);
  });
});

describe('siteDescriptionFromHtml', () => {
  it('prefers og:description over a plain meta description', () => {
    const html =
      '<meta name="description" content="Plain one.">' +
      '<meta property="og:description" content="The good social one.">';
    expect(siteDescriptionFromHtml(html)).toBe('The good social one.');
  });

  it('handles content appearing before the property attribute', () => {
    const html = '<meta content="Content first, property second." property="og:description">';
    expect(siteDescriptionFromHtml(html)).toBe('Content first, property second.');
  });

  it('decodes HTML entities', () => {
    const html =
      '<meta property="og:description" content="Finance &amp; markets, &#39;daily&#39;.">';
    expect(siteDescriptionFromHtml(html)).toBe("Finance & markets, 'daily'.");
  });

  it('returns null when there is no description meta', () => {
    expect(siteDescriptionFromHtml('<html><head><title>x</title></head></html>')).toBeNull();
  });
});

describe('isFetchableHostname', () => {
  it('accepts a normal public host', () => {
    expect(isFetchableHostname('thedailyupside.com')).toBe(true);
  });

  it.each([
    'localhost',
    '127.0.0.1',
    '10.0.0.5',
    '192.168.1.1',
    '169.254.1.1',
    'box.local',
    'nodot',
  ])('rejects the internal/invalid host %s', (h) => {
    expect(isFetchableHostname(h)).toBe(false);
  });
});

describe('mergeAbout', () => {
  const derived: NewsletterAbout = {
    summary: 'S',
    founder: null,
    launchYear: null,
    topics: [],
    sourceUrl: 'https://en.wikipedia.org/wiki/X',
    sourceLabel: 'Wikipedia',
  };

  it('lets curated catalog facts win', () => {
    const out = mergeAbout(
      { name: 'N', domain: 'n.com', author: 'Real Author', founded: '2013' },
      derived,
    );
    expect(out.founder).toBe('Real Author');
    expect(out.launchYear).toBe('2013');
    expect(out.sourceLabel).toBe('Wikipedia');
  });

  it('keeps the derived (null) values when the catalog has none', () => {
    const out = mergeAbout({ name: 'N', domain: 'n.com' }, derived);
    expect(out.founder).toBeNull();
    expect(out.launchYear).toBeNull();
  });
});

describe('fetchNewsletterAbout cascade', () => {
  it('tier 1: uses Wikipedia when it matches, merging curated facts', async () => {
    const fetchImpl = makeFetch({
      wiki: {
        type: 'standard',
        title: 'Ben Thompson (analyst)',
        extract: 'Ben Thompson founded Stratechery, a subscription-based newsletter about tech.',
        content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Ben_Thompson_(analyst)' } },
      },
      siteHtml: '<meta property="og:description" content="ignored — wiki won">',
    });

    const out = await fetchNewsletterAbout(
      { fetchImpl },
      { name: 'Stratechery', domain: 'stratechery.com', author: 'Ben Thompson', founded: '2013' },
    );

    expect(out?.summary).toContain('Stratechery');
    expect(out?.founder).toBe('Ben Thompson');
    expect(out?.launchYear).toBe('2013');
    expect(out?.sourceLabel).toBe('Wikipedia');
    expect(out?.sourceUrl).toContain('en.wikipedia.org');
  });

  it('tier 2: falls to the site og:description when Wikipedia misses', async () => {
    const fetchImpl = makeFetch({
      wiki: disambiguation,
      siteHtml:
        '<meta property="og:description" content="Authoritative news and analysis on finance, economics, and investing.">',
    });

    const out = await fetchNewsletterAbout(
      { fetchImpl },
      { name: 'The Daily Upside', domain: 'thedailyupside.com' },
    );

    expect(out?.summary).toContain('Authoritative news');
    expect(out?.sourceLabel).toBe('thedailyupside.com');
    expect(out?.sourceUrl).toBe('https://thedailyupside.com');
  });

  it('tier 3: falls to the curated catalog description when Wikipedia and the site miss', async () => {
    const fetchImpl = makeFetch({
      wiki: disambiguation,
      siteHtml: '<html><head><title>nothing useful</title></head></html>',
    });

    const out = await fetchNewsletterAbout(
      { fetchImpl },
      {
        name: 'Exec Sum',
        domain: 'litquidity.io',
        description: "Litquidity's daily finance-news recap with a side of memes.",
      },
    );

    expect(out?.summary).toBe("Litquidity's daily finance-news recap with a side of memes.");
    expect(out?.sourceUrl).toBeNull();
    expect(out?.sourceLabel).toBeNull();
  });

  it('a redirect trap is rejected and the cascade falls through to the catalog', async () => {
    const fetchImpl = makeFetch({
      wiki: {
        type: 'standard',
        title: 'Business Insider',
        extract: 'Business Insider is a New York City-based business news website.',
      },
      siteHtml: '<html></html>',
    });

    const out = await fetchNewsletterAbout(
      { fetchImpl },
      {
        name: 'Morning Brew',
        domain: 'morningbrew.com',
        author: 'Alex Lieberman',
        description: 'A quick, witty daily rundown of business and finance news.',
      },
    );

    // Not the Business Insider blurb — the curated catalog copy.
    expect(out?.summary).toContain('witty daily rundown');
    expect(out?.sourceLabel).toBeNull();
  });

  it('returns null only when nothing produces a blurb', async () => {
    const out = await fetchNewsletterAbout(
      { fetchImpl: makeFetch({ wiki: disambiguation, siteHtml: '<html></html>' }) },
      { name: 'Tiny', domain: 'tiny.example', description: 'short' },
    );
    expect(out).toBeNull();
  });

  it('survives a Wikipedia network error and still uses the site', async () => {
    const fetchImpl = makeFetch({
      wikiThrow: true,
      siteHtml:
        '<meta name="description" content="A great daily newsletter about widgets and gadgets for makers.">',
    });

    const out = await fetchNewsletterAbout(
      { fetchImpl },
      { name: 'Widget Weekly', domain: 'widgetweekly.com' },
    );

    expect(out?.summary).toContain('widgets and gadgets');
    expect(out?.sourceLabel).toBe('widgetweekly.com');
  });
});

describe('AboutCache', () => {
  const value: NewsletterAbout = {
    summary: 'S',
    founder: null,
    launchYear: null,
    topics: [],
    sourceUrl: null,
    sourceLabel: null,
  };

  it('caches by domain, case-insensitively', () => {
    const cache = new AboutCache();
    cache.set('Stratechery.com', value);
    expect(cache.get('stratechery.com')).toEqual(value);
    expect(cache.get('unknown.com')).toBeUndefined();
  });

  it('expires entries after the TTL', () => {
    let now = 1000;
    const cache = new AboutCache(100, 10, () => now);
    cache.set('a.com', value);
    now = 1050;
    expect(cache.get('a.com')).toEqual(value);
    now = 1200; // past the 100ms TTL
    expect(cache.get('a.com')).toBeUndefined();
  });

  it('evicts the oldest entry past the size cap', () => {
    const cache = new AboutCache(10_000, 2);
    cache.set('a.com', value);
    cache.set('b.com', value);
    cache.set('c.com', value); // pushes a.com out
    expect(cache.get('a.com')).toBeUndefined();
    expect(cache.get('b.com')).toEqual(value);
    expect(cache.get('c.com')).toEqual(value);
  });
});
