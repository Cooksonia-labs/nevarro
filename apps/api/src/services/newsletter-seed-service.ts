/**
 * Materializes a discovery subscription into a real, readable inbox feed.
 *
 * Subscribing to a newsletter in the "Add new" tab records catalog *memory* in
 * the search service, but that alone never puts anything in the inbox — the
 * inbox only lists issues for senders the user has a Prisma `Subscription` to
 * (see issues-service). This service closes that gap:
 *
 *   1. Upsert a real `NewsletterSender` + `Subscription` for the user, so the
 *      newsletter shows up in the inbox and cost views immediately.
 *   2. Seed recent readable issues from the newsletter's public RSS/Atom feed,
 *      sanitized + stored exactly like an inbound email, so there's something
 *      to read right away instead of waiting for the first forwarded email.
 *
 * The synthetic sender address keeps these collision-free with real ingested
 * senders; when a forwarded email later arrives from the same newsletter the
 * ingestion path creates its own sender. Merging the two is a reconciliation
 * follow-on, not a correctness issue (the inbox simply shows both).
 */

import { createHash } from 'node:crypto';
import { type PrismaClient, NewsletterIssueKind, IssueBodyState, Prisma } from '@prisma/client';
import type { SignedUrlSigner } from './r2.js';
import { sanitizeEmailHtml } from './email/content-sanitizer.js';
import { storageKeysFor } from './email/storage-service.js';
import { deriveFeedUrls, parseFeed, type ParsedFeedItem } from './newsletter-feed.js';
import { isPublicHttpsUrl, type DnsLookup } from './url-guard.js';
import { guardedFetch } from '../utils/net-guard.js';
import { shouldHydrate } from './capability/service-state.js';

/** Synthetic host for discovery-materialized senders (never a real inbox domain). */
export const DISCOVERY_SENDER_HOST = 'discovered.flimsi.local';
const MAX_SEED_ISSUES = 8;
const FETCH_TIMEOUT_MS = 6_000;
const MAX_FETCH_BYTES = 4_000_000;
/** Bound on redirect hops; each Location is re-validated by the SSRF guard. */
const MAX_REDIRECTS = 3;

export interface NewsletterSeedDeps {
  prisma: PrismaClient;
  signer: SignedUrlSigner;
  /** Override the fetch impl (tests). */
  fetchImpl?: typeof fetch;
  /** Override the DNS resolver used by the SSRF guard (tests). */
  dnsLookup?: DnsLookup;
  /** Absolute base for /proxy/image rewrites; '' keeps them relative. */
  proxyBase?: string;
  /**
   * Fired for an item stored as `PENDING` — the feed gave an excerpt and the
   * full article is still out at `sourceUrl`. The worker entrypoint wires this
   * to the `issue.hydrate` queue.
   *
   * A callback rather than a `Queue` on `deps` for the same reason
   * `clipsRoutes` takes `onIssueCreated`: this module is imported by the API
   * process and by tests, and neither should load bullmq (and transitively
   * ioredis) to seed a feed. Failures are swallowed by the caller — a row that
   * never gets enqueued stays `PENDING`, which renders honestly and is picked
   * up by the next backfill run.
   */
  onThinIssueStored?: (issueId: string) => void | Promise<void>;
}

export interface MaterializeInput {
  newsletterId: string;
  name: string;
  domain: string;
  signupUrl?: string | null | undefined;
  category?: string | null | undefined;
  /** Recorded paid-plan cost, in cents, when the user subscribed to a plan. */
  costCents?: number | null | undefined;
  /** Explicit feed URL; when absent we derive candidates from the domain. */
  feedUrl?: string | null | undefined;
  /**
   * Bind to an existing sender instead of deriving one from `domain`.
   *
   * `ensureSender` keys on `feed+<slug>@discovered.flimsi.local`, so a
   * domain-derived subscribe always lands on the *synthetic discovery* sender.
   * For a caller that already knows which sender it means — a stack item, a
   * recommendation — that silently subscribes them to a different row than the
   * one they pointed at, and any editions already ingested under the real sender
   * stay invisible. Given explicitly, the sender is used as-is.
   */
  senderId?: string | null | undefined;
}

export interface MaterializeResult {
  senderId: string;
  subscriptionId: string;
  issuesSeeded: number;
  /**
   * The feed URL that actually parsed, or null when none did. Worth returning
   * rather than recomputing: `deriveFeedUrls` only guesses the conventional
   * paths, so a publication whose feed lives anywhere else is unpollable unless
   * the winning URL is persisted the one time we find it (see
   * `sources/source-service.ts` `recordResolvedFeed`).
   */
  feedUrl: string | null;
}

function domainSlug(domain: string): string {
  return domain
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function discoverySenderEmail(domain: string): string {
  return `feed+${domainSlug(domain)}@${DISCOVERY_SENDER_HOST}`;
}

function snippetFrom(html: string): string | null {
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.length > 200 ? `${text.slice(0, 197)}…` : text;
}

async function ensureSender(prisma: PrismaClient, input: MaterializeInput): Promise<string> {
  // An explicit sender wins: see `MaterializeInput.senderId`. Verified to exist
  // so a stale id falls back to the domain rather than dangling the FK.
  if (input.senderId) {
    const existing = await prisma.newsletterSender.findUnique({
      where: { id: input.senderId },
      select: { id: true },
    });
    if (existing) return existing.id;
  }
  const fromEmail = discoverySenderEmail(input.domain);
  const sender = await prisma.newsletterSender.upsert({
    where: { fromEmail },
    update: {
      fromName: input.name,
      category: input.category ?? null,
      ...(typeof input.costCents === 'number' ? { costCents: input.costCents } : {}),
    },
    create: {
      fromEmail,
      fromName: input.name,
      domain: input.domain,
      category: input.category ?? null,
      costCents: input.costCents ?? 0,
    },
    select: { id: true },
  });
  return sender.id;
}

async function ensureSubscription(
  prisma: PrismaClient,
  userId: string,
  senderId: string,
  costCents?: number | null,
): Promise<string> {
  const costOverride = typeof costCents === 'number' && costCents > 0 ? costCents : null;
  const sub = await prisma.subscription.upsert({
    where: { userId_senderId: { userId, senderId } },
    update: {},
    create: {
      userId,
      senderId,
      status: 'ACTIVE',
      ...(costOverride !== null ? { costCentsOverride: costOverride } : {}),
    },
    select: { id: true },
  });
  return sub.id;
}

/** One guarded, timeout-bounded GET that does not follow redirects. */
async function guardedGet(deps: NewsletterSeedDeps, url: string): Promise<Response | null> {
  // SSRF guard: https + resolve host + reject loopback/link-local/private IPs.
  if (!(await isPublicHttpsUrl(url, deps.dnsLookup))) return null;
  // The guarded fetch re-checks the address at connect time, so a feed host
  // that re-resolves to a private address after `isPublicHttpsUrl` is refused.
  const fetchImpl = deps.fetchImpl ?? guardedFetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'NevarroFeed/1.0 (+https://nevarroapp.com)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
      // Don't auto-follow: each redirect target must clear the SSRF guard too.
      redirect: 'manual',
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFeed(deps: NewsletterSeedDeps, url: string): Promise<string | null> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await guardedGet(deps, current);
    if (!res) return null;
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return null;
      try {
        current = new URL(location, current).toString();
      } catch {
        return null;
      }
      continue; // re-validated by guardedGet on the next iteration
    }
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_FETCH_BYTES) return null;
    return new TextDecoder('utf-8').decode(buf);
  }
  return null;
}

async function persistSeedIssue(
  deps: NewsletterSeedDeps,
  senderId: string,
  item: ParsedFeedItem,
): Promise<string | null> {
  const { prisma, signer } = deps;

  // A feed item with no body is not an edition. This used to substitute
  // `<p>{title}</p>` and persist it, which is worse than skipping in a way that
  // is invisible from every direction: the row counts toward `deliverableIssues`,
  // so rule 1 of `decideProvisioning` reports the subscription ACTIVE, while
  // every "edition" the reader opens is its own headline and nothing else.
  //
  // TLDR is the worked example — its feed carries systematically zero-byte item
  // bodies, and it is one of three cards a new account sees on first run.
  //
  // Skipping is what makes the honest state reachable. With nothing seeded,
  // `deliverableIssues` is 0 and the policy falls through to the signup-URL
  // branch: VERIFICATION_REQUIRED, pointed at the publisher, which is exactly
  // true — we cannot deliver this from the feed and a human has to finish it.
  if (item.contentHtml.trim().length === 0) return null;

  const contentHash = createHash('sha256').update(`${senderId}:${item.guid}`).digest('hex');

  const existing = await prisma.newsletterIssue.findUnique({
    where: { contentHash },
    select: { id: true },
  });
  if (existing) return null;

  const sourceHtml = item.contentHtml;
  const sanitized = sanitizeEmailHtml(sourceHtml, { proxyBase: deps.proxyBase ?? '' });
  const receivedAt = item.publishedAt ?? new Date();

  // Is this item the edition, or a trailer for it?
  //
  // `bodyFrom()` upstream takes the first non-empty of content:encoded /
  // content / description / summary, so for a publication that syndicates
  // excerpts the `<description>` blurb *is* what lands here. Recording which
  // one we got is what lets the reader surfaces stop advertising a read time
  // over a two-sentence stub — see `IssueBodyState`.
  const thin = shouldHydrate({
    readTimeSeconds: sanitized.readTimeSeconds,
    sourceUrl: item.link,
    kind: NewsletterIssueKind.NEWSLETTER,
  });

  let issueId: string;
  try {
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId,
        kind: NewsletterIssueKind.NEWSLETTER,
        subject: item.title.slice(0, 512) || '(untitled)',
        snippet: snippetFrom(sanitized.sanitizedHtml),
        contentHash,
        htmlStorageKey: 'pending',
        sourceUrl: item.link,
        publishedAt: item.publishedAt,
        readTimeSeconds: sanitized.readTimeSeconds,
        bodyState: thin ? IssueBodyState.PENDING : IssueBodyState.FEED_FULL,
        receivedAt,
      },
      select: { id: true },
    });
    issueId = issue.id;
  } catch (err) {
    // Another concurrent materialize won the unique content_hash race.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return null;
    }
    throw err;
  }

  const keys = storageKeysFor(issueId);
  try {
    await signer.putObject(keys.raw, sourceHtml, 'text/html; charset=utf-8');
    await signer.putObject(keys.sanitized, sanitized.sanitizedHtml, 'text/html; charset=utf-8');
    await prisma.newsletterIssue.update({
      where: { id: issueId },
      data: { htmlStorageKey: keys.sanitized, rawStorageKey: keys.raw },
    });
  } catch (err) {
    // Compensate: a row stuck at htmlStorageKey='pending' can never load in
    // the reader (and 500s public shares). Drop it so the next poll retries
    // cleanly — the unique content_hash row is gone.
    await prisma.newsletterIssue.delete({ where: { id: issueId } }).catch(() => {});
    throw err;
  }

  // Only after the body is durably stored. Enqueueing before the R2 write means
  // the hydrator can win the race, fetch the article, write `sanitized.html`,
  // and then have the compensating `delete` above drop the row it just filled.
  if (thin && deps.onThinIssueStored) {
    try {
      await deps.onThinIssueStored(issueId);
    } catch {
      // The row stays PENDING, which renders honestly (no read time claimed)
      // and is exactly what the backfill sweep looks for. Never fail the seed
      // over a queue hiccup.
    }
  }
  return issueId;
}

/**
 * Best-effort: fetch the newsletter's feed and seed recent issues. Any failure
 * (no feed, fetch error, unparseable body) yields 0 seeded — the subscription
 * itself still stands, so the newsletter is present in the inbox and fills in
 * as real issues arrive.
 */
async function seedIssuesFromFeed(
  deps: NewsletterSeedDeps,
  senderId: string,
  input: MaterializeInput,
): Promise<{ seeded: number; feedUrl: string | null }> {
  const candidates = deriveFeedUrls(input.domain, input.feedUrl ?? input.signupUrl ?? null);
  for (const url of candidates) {
    const xml = await fetchFeed(deps, url);
    if (!xml) continue;
    const items = parseFeed(xml);
    if (items.length === 0) continue;

    let seeded = 0;
    for (const item of items.slice(0, MAX_SEED_ISSUES)) {
      try {
        if (await persistSeedIssue(deps, senderId, item)) seeded += 1;
      } catch {
        // One bad item shouldn't sink the rest of the batch.
      }
    }
    // Report the winner even when every item deduped: the URL parsed, which is
    // exactly what the poller needs to know.
    return { seeded, feedUrl: url };
  }
  return { seeded: 0, feedUrl: null };
}

export interface FeedRefreshInput {
  senderId: string;
  domain: string;
  /** Explicit feed URL when known; otherwise candidates derive from the domain. */
  feedUrl?: string | null;
}

/**
 * Re-poll a discovery sender's feed and persist any items not seen before —
 * the ongoing-delivery half of `materializeSubscription`. Same fetch /
 * sanitize / dedupe path as subscribe-time seeding; the content hash
 * (senderId:guid) makes re-runs create only genuinely new editions.
 * Returns the created issue ids so the caller can notify subscribers.
 * Best-effort: any failure yields [].
 */
export async function refreshFeedForSender(
  deps: NewsletterSeedDeps,
  input: FeedRefreshInput,
): Promise<string[]> {
  const candidates = deriveFeedUrls(input.domain, input.feedUrl ?? null);
  for (const url of candidates) {
    const xml = await fetchFeed(deps, url);
    if (!xml) continue;
    const items = parseFeed(xml);
    if (items.length === 0) continue;

    const created: string[] = [];
    for (const item of items.slice(0, MAX_SEED_ISSUES)) {
      try {
        const issueId = await persistSeedIssue(deps, input.senderId, item);
        if (issueId) created.push(issueId);
      } catch {
        // One bad item shouldn't sink the rest of the batch.
      }
    }
    return created;
  }
  return [];
}

export async function materializeSubscription(
  deps: NewsletterSeedDeps,
  userId: string,
  input: MaterializeInput,
): Promise<MaterializeResult> {
  const senderId = await ensureSender(deps.prisma, input);
  const subscriptionId = await ensureSubscription(deps.prisma, userId, senderId, input.costCents);
  const { seeded: issuesSeeded, feedUrl } = await seedIssuesFromFeed(deps, senderId, input);

  if (issuesSeeded > 0) {
    const newest = await deps.prisma.newsletterIssue.findFirst({
      where: { senderId },
      orderBy: { receivedAt: 'desc' },
      select: { receivedAt: true },
    });
    if (newest) {
      await deps.prisma.subscription.update({
        where: { id: subscriptionId },
        data: { lastIssueAt: newest.receivedAt },
      });
    }
  }

  return { senderId, subscriptionId, issuesSeeded, feedUrl };
}
