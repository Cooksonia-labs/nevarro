import { NewsletterIssueKind } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { EXCERPT_READ_SECONDS, shouldHydrate } from '../src/services/capability/service-state.js';

/**
 * Only a syndicated edition can be an excerpt of something else.
 *
 * This guards a regression that reached production. The first version tested
 * `sourceUrl != null && readTimeSeconds < 90`, which is also true of a WEB_CLIP
 * — whose stored body is *already* the article, because Readability ran in the
 * user's browser at clip time. Hydration re-fetched that URL, got roughly the
 * same text back, scored it `no-improvement`, and settled the row at
 * EXCERPT_ONLY — at which point the card stopped showing the clip's perfectly
 * correct read time and rendered "Link" instead.
 *
 * Measured on production before the fix: 21 of 28 swept rows returned
 * `no-improvement`, which is the signature of re-extracting something already
 * extracted.
 */

const THIN = EXCERPT_READ_SECONDS - 1;
const URL_ = 'https://example.com/post';

describe('shouldHydrate — kind', () => {
  it('hydrates a thin syndicated edition', () => {
    expect(
      shouldHydrate({
        readTimeSeconds: THIN,
        sourceUrl: URL_,
        kind: NewsletterIssueKind.NEWSLETTER,
      }),
    ).toBe(true);
  });

  it.each([NewsletterIssueKind.WEB_CLIP, NewsletterIssueKind.SHARED])(
    'refuses %s even when it looks thin and has a source url',
    (kind) => {
      // Same inputs as the passing case above, one axis changed. If this ever
      // flips back to true, a short web clip loses its read time again.
      expect(shouldHydrate({ readTimeSeconds: THIN, sourceUrl: URL_, kind })).toBe(false);
    },
  );

  it('still refuses a newsletter with nothing to fetch', () => {
    expect(
      shouldHydrate({
        readTimeSeconds: THIN,
        sourceUrl: null,
        kind: NewsletterIssueKind.NEWSLETTER,
      }),
    ).toBe(false);
  });

  it('still refuses a newsletter that is already long enough', () => {
    expect(
      shouldHydrate({
        readTimeSeconds: EXCERPT_READ_SECONDS,
        sourceUrl: URL_,
        kind: NewsletterIssueKind.NEWSLETTER,
      }),
    ).toBe(false);
  });

  it('treats an unmeasured read time as not-thin', () => {
    // Null means "never measured", which is not evidence of thinness.
    expect(
      shouldHydrate({
        readTimeSeconds: null,
        sourceUrl: URL_,
        kind: NewsletterIssueKind.NEWSLETTER,
      }),
    ).toBe(false);
  });
});
