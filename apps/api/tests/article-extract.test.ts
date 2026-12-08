import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  countWords,
  extractArticle,
  IMPROVEMENT_RATIO,
  MIN_ARTICLE_WORDS,
} from '../src/services/article-extract/extract.js';

/**
 * The pure half of article hydration.
 *
 * These exist because the interesting content of `extract.ts` is a set of
 * judgement calls — is this page an article, is it long enough to be one, did
 * fetching it actually gain us anything over the excerpt we already had — and
 * each of those can fail in a way that looks like success. A run that quietly
 * decides "no improvement" for every publisher on earth is indistinguishable
 * from a run that found nothing to improve, unless something asserts both
 * directions.
 *
 * The fixture is shaped like a real publisher page (nav, subscribe promo,
 * related links, footer) rather than a bare article, so Readability's actual
 * job — finding the post among the chrome — is exercised.
 */

const PUBLISHER_PAGE = readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'article',
    'publisher-page.html',
  ),
  'utf8',
);

/**
 * The body the feed gave us: sidebar.io's `<description>`, verbatim. This is
 * the whole stored "edition" that shipped as "1 min read".
 */
const FEED_EXCERPT =
  'Customers still like your product and keep renewing. Meanwhile, their ' +
  "expectations may be changing in ways your usual signals won't reveal.";

const URL_ = 'https://sidebar.io/posts/your-product-didnt-get-worse';

describe('extractArticle', () => {
  it('recovers body text that exists only in the full page, not in the excerpt', () => {
    const result = extractArticle(PUBLISHER_PAGE, URL_, {
      mustBeatWordCount: countWords(FEED_EXCERPT),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // The marker is the point of the fixture: it is present in the publisher
    // page and absent from the excerpt, so an assertion on it cannot pass by
    // accident if hydration silently returns the input.
    expect(result.article.text).toContain('DISTINCTIVE-BODY-MARKER');
    expect(FEED_EXCERPT).not.toContain('DISTINCTIVE-BODY-MARKER');

    // And it is meaningfully longer, which is what turns "1 min read" into a
    // number worth showing.
    expect(result.article.wordCount).toBeGreaterThan(countWords(FEED_EXCERPT) * 4);
  });

  it('drops the page chrome rather than counting it as article', () => {
    const result = extractArticle(PUBLISHER_PAGE, URL_);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Nav, subscribe promo and footer are all longer than the excerpt. If they
    // survived, the word count would "improve" on any excerpt whatsoever and
    // every publication on earth would look hydratable.
    expect(result.article.text).not.toContain('All rights reserved');
    expect(result.article.text).not.toContain('The 5 best design links, every day');
  });

  it('carries the byline through', () => {
    const result = extractArticle(PUBLISHER_PAGE, URL_);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.article.byline).toMatch(/Sacha Greif/);
  });

  describe('refusals', () => {
    it('rejects a page that is only the excerpt again', () => {
      // The common real case: the publisher page renders its own meta
      // description as the body. Extraction "succeeds" and gains nothing, and
      // taking it would churn storage and re-assert the same read time.
      const echoPage = `<!doctype html><html><body><article><h1>Your product didn't get worse</h1><p>${FEED_EXCERPT}</p></article></body></html>`;
      const result = extractArticle(echoPage, URL_, {
        mustBeatWordCount: countWords(FEED_EXCERPT),
      });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      // Either refusal is correct here and which one fires depends on
      // Readability's structural heuristics, but it must be one of them.
      expect(['too-short', 'no-improvement', 'not-readerable']).toContain(result.reason);
    });

    it('rejects a paywall interstitial', () => {
      const paywall =
        '<!doctype html><html><body><article><h1>Members only</h1>' +
        '<p>Subscribe to keep reading. This post is for paying subscribers only.</p>' +
        '</article></body></html>';
      const result = extractArticle(paywall, URL_);
      expect(result.ok).toBe(false);
    });

    it('does not throw on a malformed url', () => {
      // A hostile or broken `sourceUrl` out of a third-party feed is a normal
      // input, not an exceptional one.
      expect(() => extractArticle(PUBLISHER_PAGE, 'not-a-url')).not.toThrow();
      expect(extractArticle(PUBLISHER_PAGE, 'not-a-url').ok).toBe(false);
    });

    it('does not throw on empty input', () => {
      expect(() => extractArticle('', URL_)).not.toThrow();
      expect(extractArticle('', URL_).ok).toBe(false);
    });
  });

  describe('the improvement gate bites in both directions', () => {
    // A guard that only ever refuses, or only ever accepts, is not a guard.
    // These pin the boundary from each side against the same fixture.
    const unbounded = extractArticle(PUBLISHER_PAGE, URL_);
    const articleWords = unbounded.ok ? unbounded.article.wordCount : 0;

    it('accepts when the article clears the ratio', () => {
      const baseline = Math.floor(articleWords / IMPROVEMENT_RATIO) - 5;
      expect(extractArticle(PUBLISHER_PAGE, URL_, { mustBeatWordCount: baseline }).ok).toBe(true);
    });

    it('refuses when the body we already hold is nearly as long', () => {
      const baseline = Math.ceil(articleWords / IMPROVEMENT_RATIO) + 5;
      const result = extractArticle(PUBLISHER_PAGE, URL_, { mustBeatWordCount: baseline });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toBe('no-improvement');
    });

    it('has a fixture long enough for the floor to not be what is passing', () => {
      // Guards the guard: if the fixture ever shrank below MIN_ARTICLE_WORDS,
      // every "accepts" case above would start failing for an unrelated reason
      // and the ratio would no longer be under test at all.
      expect(articleWords).toBeGreaterThan(MIN_ARTICLE_WORDS);
    });
  });
});
