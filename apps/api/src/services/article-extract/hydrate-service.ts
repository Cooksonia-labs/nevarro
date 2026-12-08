/**
 * Fetch the real article for an edition whose feed only gave us an excerpt.
 *
 * The adapter half of `extract.ts`: this is where Prisma, R2 and the network
 * live. The judgement about whether a fetched page *is* the article stays in
 * the pure module.
 *
 * ## Why this exists
 *
 * `newsletter-feed.ts` `bodyFrom()` takes the first non-empty of
 * `content:encoded` / `content` / `description` / `summary`, and
 * `newsletter-seed-service.ts` stores that as the edition. For a publication
 * that syndicates excerpts, the excerpt therefore *is* the stored edition —
 * `item.link` was recorded to `sourceUrl` and nothing ever fetched it. Readers
 * saw a card advertising "1 min read" and opened two sentences. The read time
 * was correct; the body was never the article.
 *
 * ## What it will not do
 *
 * Fail loudly. Every terminal path writes a `bodyState` — `HYDRATED` or
 * `EXCERPT_ONLY` — and `EXCERPT_ONLY` is a legitimate resting state, not an
 * error. Some publications genuinely only publish links, and the product's job
 * there is to say so, not to pretend or to show a broken page.
 */

import type { lookup as dnsLookup } from 'node:dns/promises';
import type { PrismaClient } from '@prisma/client';
import { IssueBodyState } from '@prisma/client';
import { fetchPublicUrl, readCapped, NetGuardError } from '../../utils/net-guard.js';
import { sanitizeEmailHtml } from '../email/content-sanitizer.js';
import { storageKeysFor } from '../email/storage-service.js';
import { countWords, extractArticle } from './extract.js';
import type { SignedUrlSigner } from '../r2.js';

/** A publisher page is not a download. 3 MB is generous for an article. */
const MAX_ARTICLE_BYTES = 3_000_000;
/** Whole-request budget. Longer than the feed fetch: this is a full page render. */
const FETCH_TIMEOUT_MS = 12_000;

/**
 * A descriptive agent with a contact URL, not a browser string.
 *
 * We are fetching one page that a specific reader asked us to carry for them —
 * the same thing every feed reader does. Publishers who want to say no should
 * be able to identify us and do so, which a spoofed Chrome UA would prevent.
 */
const USER_AGENT = 'NevarroReader/1.0 (+https://nevarroapp.com/about/reader)';

/**
 * The resolver `net-guard.js` takes — Node's own `dns/promises.lookup`.
 *
 * Deliberately *not* `url-guard.ts`'s `DnsLookup`, which is a one-argument
 * `(host) => …`. The repo has two SSRF guards taking two different resolver
 * shapes, and handing one the other's resolver type-checks under `any` and then
 * throws at runtime *inside the SSRF check* — the worst place for a surprise.
 * Aliased to the real type rather than a convenient narrowing so that mismatch
 * is a compile error; a test stub casts to it explicitly.
 */
export type NetGuardLookup = typeof dnsLookup;

export interface HydrateDeps {
  prisma: PrismaClient;
  signer: SignedUrlSigner;
  /** Override the fetch impl (tests). */
  fetchImpl?: typeof fetch;
  /** Override the DNS resolver used by the SSRF guard (tests). */
  lookup?: NetGuardLookup;
  /** Absolute base for /proxy/image rewrites; '' keeps them relative. */
  proxyBase?: string;
}

export type HydrateOutcome =
  | { status: 'hydrated'; issueId: string; wordCount: number; readTimeSeconds: number }
  | { status: 'excerpt-only'; issueId: string; reason: string }
  | { status: 'skipped'; issueId: string; reason: string };

/** Word count of the body we already hold, or null when it can't be read. */
async function storedBodyWordCount(
  deps: HydrateDeps,
  htmlStorageKey: string,
): Promise<number | null> {
  try {
    const html = await deps.signer.getObject(htmlStorageKey);
    const text = html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return countWords(text);
  } catch {
    // Not fatal. Losing the baseline only costs us the "did it actually
    // improve" check; the MIN_ARTICLE_WORDS floor still applies.
    return null;
  }
}

/**
 * A failure the queue should retry rather than a verdict about the edition.
 *
 * Thrown, not settled — and the distinction is load-bearing. Every terminal
 * path here writes `EXCERPT_ONLY` and returns *normally*, which BullMQ reads as
 * success. If a transient 503 or a dropped connection took that path, the
 * queue's `attempts: 2` would never fire and one bad minute on the publisher's
 * side would permanently label a real article as "link only" — a wrong answer
 * that nothing ever revisits.
 *
 * When the retries are also exhausted the row simply stays `PENDING`: no read
 * time is claimed for it, and `scripts/hydrate-thin-issues.ts` picks it up on a
 * later sweep. Degrading to "not yet hydrated" is always safe; degrading to a
 * false verdict is not.
 */
export class TransientHydrationError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'TransientHydrationError';
  }
}

/**
 * Is this status worth asking again about?
 *
 * 429 and 5xx are the publisher having a moment. Everything else in the 4xx
 * range — 401, 403, 404, 410 — is a decision they have made, and repeating the
 * request neither changes it nor is polite.
 */
function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function settleAsExcerpt(
  deps: HydrateDeps,
  issueId: string,
  reason: string,
): Promise<HydrateOutcome> {
  await deps.prisma.newsletterIssue.update({
    where: { id: issueId },
    data: {
      bodyState: IssueBodyState.EXCERPT_ONLY,
      hydratedAt: new Date(),
      hydrationReason: reason,
    },
  });
  return { status: 'excerpt-only', issueId, reason };
}

/**
 * Hydrate one issue. Idempotent: an issue already resolved is skipped, so a
 * duplicate job or a re-run of the backfill costs one indexed read.
 */
export async function hydrateIssue(deps: HydrateDeps, issueId: string): Promise<HydrateOutcome> {
  const issue = await deps.prisma.newsletterIssue.findUnique({
    where: { id: issueId },
    select: {
      id: true,
      sourceUrl: true,
      bodyState: true,
      readTimeSeconds: true,
      htmlStorageKey: true,
    },
  });
  if (!issue) return { status: 'skipped', issueId, reason: 'not-found' };
  if (issue.bodyState !== IssueBodyState.PENDING) {
    return { status: 'skipped', issueId, reason: `already-${issue.bodyState}` };
  }
  if (!issue.sourceUrl) return settleAsExcerpt(deps, issueId, 'no-source-url');

  // Fetch. `fetchPublicUrl` re-validates the host on every redirect hop, which
  // is the case that matters: `sourceUrl` came out of a third-party feed, so a
  // public URL that 302s to 169.254.169.254 is a realistic input, not a
  // theoretical one.
  let response: Response;
  try {
    response = await fetchPublicUrl(issue.sourceUrl, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.lookup ? { lookup: deps.lookup } : {}),
      init: {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
      },
    });
  } catch (err) {
    // A NetGuard refusal is a *verdict* — this host is not one we will fetch,
    // and asking again in five minutes gives the same answer. Anything else
    // reaching here is a socket error, a DNS blip or the abort timer, all of
    // which are worth one more try.
    if (err instanceof NetGuardError) {
      return settleAsExcerpt(deps, issueId, `blocked-${err.message}`);
    }
    throw new TransientHydrationError('fetch-failed');
  }

  if (!response.ok) {
    if (isTransientStatus(response.status)) {
      throw new TransientHydrationError(`upstream-${response.status}`);
    }
    return settleAsExcerpt(deps, issueId, `blocked-${response.status}`);
  }

  // A publisher serving a PDF or an image at the article URL is not something
  // to feed to an HTML parser.
  const contentType = response.headers.get('content-type') ?? '';
  if (contentType && !/text\/html|application\/xhtml/i.test(contentType)) {
    return settleAsExcerpt(deps, issueId, 'not-html');
  }

  const body = await readCapped(response, MAX_ARTICLE_BYTES);
  if (body === null) return settleAsExcerpt(deps, issueId, 'oversize');

  // Resolve relative links against where the bytes actually came *from*, which
  // after redirects is not necessarily what we asked for.
  const finalUrl = response.url || issue.sourceUrl;
  const baseline = await storedBodyWordCount(deps, issue.htmlStorageKey);

  const result = extractArticle(body.toString('utf-8'), finalUrl, {
    ...(baseline !== null ? { mustBeatWordCount: baseline } : {}),
  });
  if (!result.ok) return settleAsExcerpt(deps, issueId, result.reason);

  // Through the same sanitizer every other edition goes through, so the body,
  // the snippet and the read time are all produced by one writer at one wpm.
  // A second read-time implementation here is exactly how the two surfaces
  // ended up disagreeing before.
  const sanitized = sanitizeEmailHtml(result.article.html, { proxyBase: deps.proxyBase ?? '' });
  const keys = storageKeysFor(issueId);

  // Store the fetched page first, then the body the reader loads. If the second
  // write fails the row stays PENDING and the job retries — never a HYDRATED
  // row pointing at the old excerpt.
  await deps.signer.putObject(keys.article, body.toString('utf-8'), 'text/html; charset=utf-8');
  await deps.signer.putObject(keys.sanitized, sanitized.sanitizedHtml, 'text/html; charset=utf-8');

  const snippetText = result.article.text;
  await deps.prisma.newsletterIssue.update({
    where: { id: issueId },
    data: {
      htmlStorageKey: keys.sanitized,
      snippet: snippetText.length > 200 ? `${snippetText.slice(0, 197)}…` : snippetText,
      readTimeSeconds: sanitized.readTimeSeconds,
      bodyState: IssueBodyState.HYDRATED,
      hydratedAt: new Date(),
      hydrationReason: null,
      // The feed's title stays authoritative — it is what the reader saw on the
      // card they clicked, and Readability's guess is often the site name.
      ...(result.article.byline ? { author: result.article.byline.slice(0, 255) } : {}),
    },
  });

  return {
    status: 'hydrated',
    issueId,
    wordCount: result.article.wordCount,
    readTimeSeconds: sanitized.readTimeSeconds,
  };
}
