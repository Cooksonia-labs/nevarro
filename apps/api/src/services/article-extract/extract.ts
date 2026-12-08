/**
 * Turn a fetched publisher page into the article it contains.
 *
 * **Pure: no Prisma, no fetch, no clock.** Same shape and same reason as
 * `capability/service-state.ts` — the interesting part here is a set of
 * judgement calls about what counts as "we actually got the article", and that
 * is worth being able to test as a table rather than through a network mock.
 *
 * Context: a feed item's body is whatever `newsletter-feed.ts` `bodyFrom()`
 * found first among `content:encoded` / `content` / `description` / `summary`.
 * For a publication that syndicates excerpts, that IS the stored edition — the
 * full text only ever existed at `item.link`, which nothing fetched. This
 * module is the extraction half of closing that; `hydrate-service.ts` is the
 * adapter that fetches and persists.
 */

import { Readability, isProbablyReaderable } from '@mozilla/readability';
import { JSDOM } from 'jsdom';

/**
 * Below this, an "article" is a cookie wall, a paywall interstitial, or a
 * navigation shell — not a read. Deliberately generous: the decision this
 * feeds is "did hydration improve on the excerpt", and `mustBeatWordCount`
 * already covers the case where extraction succeeded but gained us nothing.
 */
const MIN_ARTICLE_WORDS = 120;

/**
 * Hydration has to be a strict improvement to be worth taking. A publisher
 * page whose extract merely reproduces the excerpt (common — the excerpt is
 * often the page's own `<meta description>` rendered into the body) would
 * otherwise churn storage and reset read time to the same number.
 *
 * 1.5× rather than "any gain": extraction routinely picks up a byline, a date
 * line and a share caption that the feed body omitted, which inflates the
 * count by a few words without adding an article.
 */
const IMPROVEMENT_RATIO = 1.5;

export interface ExtractedArticle {
  /** Article HTML, still unsanitized — the caller runs `sanitizeEmailHtml`. */
  html: string;
  /** Plain text, used for the word count and for the caller's logging. */
  text: string;
  wordCount: number;
  /** Readability's title, when it found one. Never overwrites the feed title. */
  title: string | null;
  byline: string | null;
}

export interface ExtractOptions {
  /**
   * Word count of the body we already have. Extraction must beat it by
   * `IMPROVEMENT_RATIO` to be accepted. Omit to accept any article clearing
   * `MIN_ARTICLE_WORDS`.
   */
  mustBeatWordCount?: number;
}

/** Reason an extraction attempt produced nothing usable. */
export type ExtractFailure = 'not-readerable' | 'no-extract' | 'too-short' | 'no-improvement';

export type ExtractResult =
  | { ok: true; article: ExtractedArticle }
  | { ok: false; reason: ExtractFailure; wordCount: number };

/** Word count over plain text, matching `content-sanitizer.js`'s rule exactly. */
export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/**
 * Extract the readable article from a full page of HTML.
 *
 * `url` matters: Readability resolves relative links and images against it, so
 * passing the wrong one silently produces an article whose every link is
 * broken. It is the URL the bytes were finally fetched from — after redirects,
 * not the one we asked for.
 */
export function extractArticle(
  html: string,
  url: string,
  opts: ExtractOptions = {},
): ExtractResult {
  // `url` is handed to JSDOM rather than only to Readability so that relative
  // hrefs resolve during parsing. JSDOM rejects a malformed URL outright, and
  // a hostile page is a normal input here, so this cannot be allowed to throw.
  let dom: JSDOM;
  try {
    dom = new JSDOM(html, { url });
  } catch {
    return { ok: false, reason: 'no-extract', wordCount: 0 };
  }

  // Cheap structural pre-check. Readability will happily return the chrome of
  // a page that has no article on it at all, and that output is expensive to
  // tell apart from a real one after the fact.
  if (!isProbablyReaderable(dom.window.document)) {
    return { ok: false, reason: 'not-readerable', wordCount: 0 };
  }

  let parsed: ReturnType<Readability['parse']>;
  try {
    parsed = new Readability(dom.window.document).parse();
  } catch {
    return { ok: false, reason: 'no-extract', wordCount: 0 };
  }
  if (!parsed?.content) return { ok: false, reason: 'no-extract', wordCount: 0 };

  const text = (parsed.textContent ?? '').replace(/\s+/g, ' ').trim();
  const wordCount = countWords(text);

  if (wordCount < MIN_ARTICLE_WORDS) return { ok: false, reason: 'too-short', wordCount };

  const floor = opts.mustBeatWordCount;
  if (typeof floor === 'number' && wordCount < floor * IMPROVEMENT_RATIO) {
    return { ok: false, reason: 'no-improvement', wordCount };
  }

  return {
    ok: true,
    article: {
      html: parsed.content,
      text,
      wordCount,
      title: parsed.title?.trim() || null,
      byline: parsed.byline?.trim() || null,
    },
  };
}

export { MIN_ARTICLE_WORDS, IMPROVEMENT_RATIO };
