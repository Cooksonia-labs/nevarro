/**
 * Ask's outside-the-library grounding leg.
 *
 * `library` mode could only ever answer from editions the reader already
 * subscribes to. That is the right default for "what did Stratechery say about
 * X", and the wrong one for "what is going on with AI in the past week" — a
 * question about the world, which the reader's own six newsletters can only
 * partially cover. This module fetches public news feeds, ranks their items
 * against the question with the **same** scorer the edition path uses, and
 * hands back `RetrievedSource[]` so the blended set is numbered, cited and
 * validated by machinery that already exists.
 *
 * ## Everything here is best-effort
 *
 * Modelled on `catalog.ts`: a disabled flag, an unreachable host, a timeout, a
 * non-2xx, a body over the cap, a guard rejection and unparseable XML **all
 * resolve to `[]`**. The answer stream must never break because a newspaper's
 * CDN had a bad minute — the reader still has their own newsletters, and an
 * answer grounded only in those is the pre-existing behaviour, not a failure.
 *
 * ## What it will not do
 *
 * Fetch the article. A feed item's own summary is what gets cited, capped at
 * {@link ITEM_CHARS}. Following `link` to the publisher would mean an extra
 * request per item per turn, and — unlike `article-extract`, which fetches one
 * page a specific reader asked us to carry for them — nobody asked for these
 * particular pages. Feeds are published to be read by machines; article pages
 * are not.
 */
import type { lookup as dnsLookup } from 'node:dns/promises';
import { fetchPublicUrl, readCapped, NetGuardError } from '../../utils/net-guard.js';
import type { Config } from '../../config.js';
import { isAskNewsConfigured } from '../../config.js';
import { parseFeed, type ParsedFeedItem } from '../newsletter-feed.js';
import { rankPassages, tokenize } from './chunk.js';
import {
  DEFAULT_NEWS_FEEDS,
  parseNewsFeedsConfig,
  selectFeeds,
  type NewsFeed,
} from './news-registry.js';
import type { AskWindow } from './window.js';
import type { RetrievedSource } from './types.js';

/** A feed document is text. 2 MB is generous; a news feed is typically ~100 KB. */
const MAX_FEED_BYTES = 2_000_000;

/** How much of one item's summary reaches the prompt. */
const ITEM_CHARS = 600;

/** The snippet shown on the citation chip. */
const SNIPPET_CHARS = 240;

/**
 * How many items to consider per feed before ranking.
 *
 * Feeds are newest-first out of `parseFeed`, so this is "the most recent N",
 * which is what a windowed question wants. Ranking then picks from across all
 * of them.
 */
const ITEMS_PER_FEED = 25;

/**
 * A descriptive agent with a contact URL, matching `hydrate-service.ts`.
 * Publishers who want to say no should be able to identify us and do so.
 */
const USER_AGENT = 'NevarroFeed/1.0 (+https://nevarroapp.com/bot)';

/** Injection seam. A vendor web-search drops in here without touching callers. */
export type NewsSearcher = (params: {
  query: string;
  window: AskWindow | null;
  limit: number;
}) => Promise<RetrievedSource[]>;

export interface NewsRetrievalDeps {
  config: Config;
  /** Override the fetch impl (tests). */
  fetchImpl?: typeof fetch;
  /**
   * Override the DNS resolver the SSRF guard uses (tests).
   *
   * Not optional in practice for a test: `fetchPublicUrl` resolves the host
   * **before** it calls `fetchImpl`, so stubbing fetch alone still performs a
   * real DNS lookup against a real news domain — network-dependent, slow, and
   * silently different in CI. Mirrors `HydrateDeps.lookup`, which exists for
   * exactly this reason.
   */
  lookup?: typeof dnsLookup;
}

/**
 * Decode the entities a news feed actually emits.
 *
 * Numeric entities are the ones that matter and the ones `parseFeed`'s
 * `decodeXmlText` does not cover — it handles a fixed named set, so a real Verge
 * headline arrives as "Does AI need an antitrust exemption so it doesn&#8217;t
 * kill everyone". That lands verbatim on a citation chip and inside the prompt.
 * Seen on live feeds, not in a fixture.
 *
 * Done here rather than in `newsletter-feed.ts` on purpose: that module is
 * shared with newsletter ingestion, where the same text is handed to
 * `sanitizeEmailHtml`, and widening its decoding is a change to a path this
 * feature has no business touching.
 */
function decodeEntities(text: string): string {
  return (
    text
      .replace(/&nbsp;/g, ' ')
      .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      // `&amp;` last, so "&amp;#8217;" does not become an apostrophe — a
      // double-decode is how a feed's literal "&" turns into markup.
      .replace(/&amp;/g, '&')
  );
}

function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** Fetch and parse one feed. Any failure is `[]` — see the module header. */
async function loadFeed(
  deps: NewsRetrievalDeps,
  feed: NewsFeed,
  timeoutMs: number,
): Promise<ParsedFeedItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchPublicUrl(feed.url, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.lookup ? { lookup: deps.lookup } : {}),
      init: {
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/xml' },
      },
    });
    if (!res.ok) return [];
    const body = await readCapped(res, MAX_FEED_BYTES);
    // `readCapped` returns null when the host exceeded the cap. A feed that big
    // is not a feed we want to parse.
    if (!body) return [];
    return parseFeed(body.toString('utf8'));
  } catch (err) {
    // NetGuardError (private host / too many redirects), AbortError, DNS
    // failures, TLS failures — all the same outcome to a caller that must not
    // break the stream. Rethrowing anything here would do exactly that.
    void (err instanceof NetGuardError);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One feed item → a grounding source.
 *
 * `issueId` is empty and `kind` is `'web'`: this is not an edition in the
 * reader's library and there is nothing in Nevarro to open. `AskCitations` only
 * dereferences `issueId` for `kind: 'issue'`; everything else follows `url`.
 */
function itemToSource(item: ParsedFeedItem, feed: NewsFeed, score: number): RetrievedSource {
  const summary = stripHtml(item.contentHtml);
  // The title needs decoding too, and separately — it never passes through
  // `stripHtml`, so a headline carrying `&#8217;` reaches the citation chip raw.
  const title = decodeEntities(item.title).replace(/\s+/g, ' ').trim();
  const content = truncate([title, summary].filter(Boolean).join(' — '), ITEM_CHARS);
  return {
    citation: {
      issueId: '',
      subject: title,
      senderId: feed.url,
      senderName: feed.name,
      snippet: truncate(summary || title, SNIPPET_CHARS),
      kind: 'web',
      ...(item.publishedAt ? { receivedAt: item.publishedAt.toISOString() } : {}),
      ...(item.link ? { url: item.link } : {}),
    },
    content,
    score,
  };
}

/**
 * Items inside the window.
 *
 * An item with **no parseable date is dropped** when a window is in force. That
 * is the conservative direction and the only honest one: the whole point of the
 * window is that the reader asked about a period, and an undated item cannot be
 * shown to be in it. Keeping it would let the model present something of
 * unknown age as this week's news.
 */
function withinWindow(items: ParsedFeedItem[], window: AskWindow | null): ParsedFeedItem[] {
  if (!window) return items;
  const since = window.since.getTime();
  return items.filter((i) => i.publishedAt != null && i.publishedAt.getTime() >= since);
}

/**
 * The default news searcher: public feeds, ranked against the question.
 *
 * Returns `[]` — never throws — when the feature is off, when the question has
 * no searchable terms (the same guard `retrieval.ts` applies, for the same
 * reason: an empty term list used to collapse into "here are the newest items"
 * and get presented as relevant grounding), or when nothing survives.
 */
export function createFeedNewsSearcher(deps: NewsRetrievalDeps): NewsSearcher {
  return async ({ query, window, limit }) => {
    if (!isAskNewsConfigured(deps.config)) return [];
    if (tokenize(query).length === 0) return [];

    const configured = parseNewsFeedsConfig(deps.config.ASK_NEWS_FEEDS);
    const all = configured.length > 0 ? configured : DEFAULT_NEWS_FEEDS;
    const feeds = selectFeeds(all, query, deps.config.ASK_NEWS_MAX_FEEDS);
    if (feeds.length === 0) return [];

    const timeoutMs = deps.config.ASK_NEWS_TIMEOUT_MS;
    // `allSettled`, not `all`: one slow or rejecting feed must not discard the
    // items the others already returned.
    const settled = await Promise.allSettled(feeds.map((f) => loadFeed(deps, f, timeoutMs)));

    // Rank across every feed at once rather than per feed, or a general feed
    // with eight weak matches would crowd out the one specialist feed that
    // actually answered the question.
    const candidates: Array<{ item: ParsedFeedItem; feed: NewsFeed; text: string }> = [];
    settled.forEach((result, i) => {
      if (result.status !== 'fulfilled') return;
      const feed = feeds[i];
      if (!feed) return;
      for (const item of withinWindow(result.value, window).slice(0, ITEMS_PER_FEED)) {
        candidates.push({
          item,
          feed,
          text: `${item.title} ${stripHtml(item.contentHtml)}`.trim(),
        });
      }
    });
    if (candidates.length === 0) return [];

    // `rankPassages` is the scorer the edition path uses, so a news item and an
    // edition are ordered on the same footing inside the blended source list.
    const ranked = rankPassages(
      candidates.map((c, i) => ({ index: i, text: c.text })),
      query,
      limit,
    );

    return ranked.flatMap((p) => {
      const candidate = candidates[p.index];
      return candidate ? [itemToSource(candidate.item, candidate.feed, p.score)] : [];
    });
  };
}

/**
 * Same injection contract as `resolveSearcher` in `retrieval.ts`: an explicit
 * value (including `null`) always wins so tests stay hermetic; `undefined`
 * derives from config.
 */
export function resolveNewsSearcher(
  deps: NewsRetrievalDeps,
  explicit: NewsSearcher | null | undefined,
): NewsSearcher | null {
  if (explicit !== undefined) return explicit;
  return isAskNewsConfigured(deps.config) ? createFeedNewsSearcher(deps) : null;
}
