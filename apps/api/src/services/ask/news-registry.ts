/**
 * Where Ask's outside-the-library grounding comes from.
 *
 * A committed starter set of public RSS/Atom feeds, keyed by topic. Same
 * posture as `services/search/app/crawl/sources/registry.py`, whose header
 * calls its list "a tunable starter set" — the parsing is generic, so this can
 * be validated and expanded against live feeds without a code change, and
 * `ASK_NEWS_FEEDS` overrides it entirely for an operator who wants a different
 * set.
 *
 * ## Why RSS rather than a web-search vendor
 *
 * PR #258 **deliberately deleted** the live web leg (`live_web.py`, DuckDuckGo
 * + Brave, `BRAVE_API_KEY`) because for *newsletter discovery* the crawler-grown
 * catalog was the better answer. That decision stands and this is not a revert
 * of it: news grounding is a different capability serving a different question
 * ("what happened"), not newsletter discovery ("what could I subscribe to").
 *
 * Feeds win here on their own merits: no vendor, no credential, no per-query
 * billing, and they reuse a fetch guard (`utils/net-guard.js`) and a parser
 * (`newsletter-feed.ts`) that are already in production and already tested.
 * The cost is breadth — a feed only carries what its publisher published — and
 * `NewsSearcher` in `news.ts` is the seam where a vendor drops in later if that
 * breadth proves insufficient.
 *
 * ## Choosing what goes in here
 *
 * Every entry must be a publisher's own first-party feed, reachable without a
 * key, and general enough that citing it does not read as an endorsement. This
 * list is editorial surface: what lands here is what the assistant will quote
 * to a reader as "the news", so keep it small, mainstream and boring.
 */

/** One source Ask may ground on. `topics` is matched case-insensitively. */
export interface NewsFeed {
  /** Publisher name, shown as the citation's `senderName`. */
  name: string;
  url: string;
  /**
   * Topic words this feed is a good answer for. A feed with an empty list is a
   * general-news feed and is always eligible.
   */
  topics: readonly string[];
}

/**
 * The starter set. Order is not significance — ranking is done by
 * `rankPassages` against the reader's actual question, not by position here.
 */
export const DEFAULT_NEWS_FEEDS: readonly NewsFeed[] = [
  // General — always eligible.
  { name: 'NPR', url: 'https://feeds.npr.org/1001/rss.xml', topics: [] },
  { name: 'BBC News', url: 'https://feeds.bbci.co.uk/news/rss.xml', topics: [] },

  // Technology / AI.
  {
    name: 'Ars Technica',
    url: 'https://feeds.arstechnica.com/arstechnica/index',
    topics: ['ai', 'artificial intelligence', 'tech', 'technology', 'software', 'security'],
  },
  {
    name: 'The Verge',
    url: 'https://www.theverge.com/rss/index.xml',
    topics: ['ai', 'artificial intelligence', 'tech', 'technology', 'gadgets', 'apps'],
  },
  {
    name: 'MIT Technology Review',
    url: 'https://www.technologyreview.com/feed/',
    topics: ['ai', 'artificial intelligence', 'machine learning', 'research', 'science', 'tech'],
  },

  // Science.
  {
    name: 'BBC Science',
    url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml',
    topics: ['science', 'climate', 'environment', 'space', 'health'],
  },

  // Business / markets.
  {
    name: 'BBC Business',
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    topics: ['business', 'markets', 'economy', 'finance', 'stocks', 'investing'],
  },
];

/**
 * Parse the `ASK_NEWS_FEEDS` override.
 *
 * Format is `Name|https://url|topic,topic ; Name|https://url`. The topic list
 * is optional and an entry without one is treated as general news. Anything
 * unparseable is **skipped rather than thrown**: a typo in one entry must not
 * take the whole feature down, and the caller falls back to
 * {@link DEFAULT_NEWS_FEEDS} only when the override yields nothing at all.
 */
export function parseNewsFeedsConfig(raw: string | undefined): readonly NewsFeed[] {
  if (!raw?.trim()) return [];
  const feeds: NewsFeed[] = [];
  for (const entry of raw.split(';')) {
    const [name, url, topics] = entry.split('|').map((part) => part.trim());
    if (!name || !url) continue;
    // https only. `fetchPublicUrl` also refuses non-public hosts, but a scheme
    // check here keeps `file:` and `data:` out of an operator-supplied list
    // before it ever reaches the network.
    if (!url.startsWith('https://')) continue;
    feeds.push({
      name,
      url,
      topics: topics
        ? topics
            .split(',')
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean)
        : [],
    });
  }
  return feeds;
}

/**
 * The feeds worth fetching for `query`.
 *
 * A feed matches when the question mentions one of its topics; general feeds
 * (empty `topics`) always match. When **only** general feeds match — the reader
 * asked about something no specialist feed covers — that is still the right
 * answer, because general news is the honest source for an uncategorised
 * question.
 *
 * Capped by `limit` so an operator pasting forty feeds into `ASK_NEWS_FEEDS`
 * cannot turn one Ask turn into forty outbound requests.
 */
export function selectFeeds(
  feeds: readonly NewsFeed[],
  query: string,
  limit: number,
): readonly NewsFeed[] {
  const text = query.toLowerCase();
  const specific = feeds.filter((f) => f.topics.some((t) => text.includes(t)));
  const general = feeds.filter((f) => f.topics.length === 0);
  // Topic matches first: they are the ones likely to carry the answer, and the
  // cap should bite on the general feeds rather than on them.
  const ordered = [...specific, ...general.filter((g) => !specific.includes(g))];
  return ordered.slice(0, limit);
}
