/**
 * The source registry — the Postgres record of publications a Nevarro user can
 * subscribe to.
 *
 * This is deliberately **not** a second discovery catalog. Search, crawling and
 * the entity graph stay in the Python search service; what that service can't do
 * is take part in a Prisma transaction, which is exactly what the subscription
 * machinery needs. So a `NewsletterSource` row is created lazily, the first time
 * a user actually subscribes to a publication (or by the backfill script for the
 * ones they already follow), carrying the provisioning facts the state machine
 * and the feed poller need: where to sign up, which feed URL really parsed, and
 * which platform it runs on.
 *
 * Keyed on `domain` — the same key `StackItem` and the catalog use — so a source,
 * a stack item and a catalog hit line up without a translation table.
 */

import type { Prisma, PrismaClient, SourceStatus } from '@prisma/client';

export interface SourceServiceDeps {
  prisma: PrismaClient;
}

/** Everything a caller may set when registering or refreshing a source. */
export interface UpsertSourceInput {
  domain: string;
  name: string;
  description?: string | null | undefined;
  category?: string | null | undefined;
  website?: string | null | undefined;
  signupUrl?: string | null | undefined;
  rssUrl?: string | null | undefined;
  platform?: string | null | undefined;
  apiAvailable?: boolean | undefined;
  /**
   * The publication charges money. Publication-level, never per-reader — see
   * the schema comment on `NewsletterSource.paid`.
   *
   * Only ever set to `true` here. `false` is the column default and the safe
   * unknown, and the fill-in-don't-erase rule below means a later caller
   * without the fact cannot clear one that has it.
   */
  paid?: boolean | undefined;
  status?: SourceStatus | undefined;
  senderId?: string | null | undefined;
}

/** The public shape of a source. Mirrored as `NewsletterSourceDto` on the client. */
export interface SourceRecord {
  id: string;
  domain: string;
  name: string;
  description: string | null;
  category: string | null;
  website: string | null;
  signupUrl: string | null;
  rssUrl: string | null;
  platform: string | null;
  apiAvailable: boolean;
  /** The publication charges money — see the schema comment. */
  paid: boolean;
  status: SourceStatus;
  senderId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListSourcesQuery {
  q?: string | undefined;
  category?: string | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

export interface ListSourcesResult {
  items: SourceRecord[];
  nextCursor: string | null;
}

export class SourceNotFoundError extends Error {
  constructor(message = 'Source not found') {
    super(message);
    this.name = 'SourceNotFoundError';
  }
}

const DEFAULT_LIMIT = 24;
const MAX_LIMIT = 50;

/**
 * Explicit select: `Subscription` and `NewsletterSource` both grow columns that
 * must never reach a client (the per-source ingest alias lands on the former in
 * the next phase), so nothing in this module returns a bare Prisma row.
 */
const SOURCE_SELECT = {
  id: true,
  domain: true,
  name: true,
  description: true,
  category: true,
  website: true,
  signupUrl: true,
  rssUrl: true,
  platform: true,
  apiAvailable: true,
  paid: true,
  status: true,
  senderId: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.NewsletterSourceSelect;

type SelectedSource = Prisma.NewsletterSourceGetPayload<{ select: typeof SOURCE_SELECT }>;

function toRecord(row: SelectedSource): SourceRecord {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Normalize whatever the caller passed as a "domain" into the bare registrable
 * host we key on: strips scheme, credentials, path, port and a leading `www.`.
 * Returns '' when there's nothing usable, so callers can reject before writing.
 */
export function normalizeDomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  const withoutScheme = trimmed.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  const host = withoutScheme
    .replace(/^[^/@]*@/, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^www\./, '')
    .replace(/\.$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : '';
}

/**
 * Register a publication, or refresh the facts we hold about one.
 *
 * Update semantics are "fill in, don't erase": a caller that knows only the name
 * must not blank out a `rssUrl` an earlier subscribe discovered. Only fields the
 * caller actually supplied (not `undefined`) are written, and the nullable URL
 * fields additionally skip explicit nulls — the one way to clear them is an
 * admin/backfill path that passes a new value.
 */
export async function upsertSource(
  deps: SourceServiceDeps,
  input: UpsertSourceInput,
): Promise<SourceRecord> {
  const domain = normalizeDomain(input.domain);
  if (!domain) throw new SourceNotFoundError('Invalid source domain');

  const enrichable = {
    ...(input.description != null ? { description: input.description } : {}),
    ...(input.category != null ? { category: input.category } : {}),
    ...(input.website != null ? { website: input.website } : {}),
    ...(input.signupUrl != null ? { signupUrl: input.signupUrl } : {}),
    ...(input.rssUrl != null ? { rssUrl: input.rssUrl } : {}),
    ...(input.platform != null ? { platform: input.platform } : {}),
    ...(input.apiAvailable !== undefined ? { apiAvailable: input.apiAvailable } : {}),
    // Only ever raises the flag. A caller that does not know whether the
    // publication is paid passes nothing and leaves the stored answer alone;
    // passing `false` would let a subscribe from a surface without the catalog
    // silently un-gate a paywall we already knew about.
    ...(input.paid === true ? { paid: true } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.senderId != null ? { senderId: input.senderId } : {}),
  };

  const row = await deps.prisma.newsletterSource.upsert({
    where: { domain },
    update: { name: input.name, ...enrichable },
    create: { domain, name: input.name, ...enrichable },
    select: SOURCE_SELECT,
  });
  return toRecord(row);
}

/**
 * Record the feed URL that actually parsed, so the 6h refresh worker can poll it
 * directly instead of re-deriving candidates from the domain every run. Silently
 * no-ops when the source is gone — this is always a best-effort side effect of a
 * subscribe, never the point of one.
 */
export async function recordResolvedFeed(
  deps: SourceServiceDeps,
  sourceId: string,
  feedUrl: string | null,
  checkedAt: Date = new Date(),
): Promise<void> {
  await deps.prisma.newsletterSource
    .update({
      where: { id: sourceId },
      data: { feedCheckedAt: checkedAt, ...(feedUrl ? { rssUrl: feedUrl } : {}) },
      select: { id: true },
    })
    .catch(() => undefined);
}

export async function getSource(
  deps: SourceServiceDeps,
  sourceId: string,
): Promise<SourceRecord | null> {
  const row = await deps.prisma.newsletterSource.findUnique({
    where: { id: sourceId },
    select: SOURCE_SELECT,
  });
  return row ? toRecord(row) : null;
}

export async function getSourceByDomain(
  deps: SourceServiceDeps,
  domain: string,
): Promise<SourceRecord | null> {
  const normalized = normalizeDomain(domain);
  if (!normalized) return null;
  const row = await deps.prisma.newsletterSource.findUnique({
    where: { domain: normalized },
    select: SOURCE_SELECT,
  });
  return row ? toRecord(row) : null;
}

/**
 * Page the registry. Ordering is `(name, id)` so it's stable and human-sensible;
 * the cursor is the last id of the previous page, which Prisma turns into a
 * keyset seek rather than an offset scan.
 */
export async function listSources(
  deps: SourceServiceDeps,
  query: ListSourcesQuery = {},
  opts: { excludeSubscribedForUserId?: string } = {},
): Promise<ListSourcesResult> {
  const limit = Math.min(Math.max(query.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);

  const where: Prisma.NewsletterSourceWhereInput = {
    status: { not: 'BLOCKED' },
    ...(query.category ? { category: query.category } : {}),
    ...(query.q
      ? {
          OR: [
            { name: { contains: query.q, mode: 'insensitive' } },
            { domain: { contains: query.q, mode: 'insensitive' } },
            { description: { contains: query.q, mode: 'insensitive' } },
          ],
        }
      : {}),
    // Exclusion lives in the `where`, not in a post-fetch filter: the cursor is
    // a keyset seek over this page, so dropping rows afterwards would return
    // short pages and a `nextCursor` that skips whatever was filtered out.
    // Expressed as `NOT` rather than a second top-level `OR`, which `q` owns.
    ...(opts.excludeSubscribedForUserId
      ? { NOT: subscribedByUser(opts.excludeSubscribedForUserId) }
      : {}),
  };

  const rows = await deps.prisma.newsletterSource.findMany({
    where,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    select: SOURCE_SELECT,
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    items: page.map(toRecord),
    nextCursor: hasMore && last ? last.id : null,
  };
}

/**
 * "This user already follows this source" — as a `NewsletterSource` predicate.
 *
 * Both legs are load-bearing. `Subscription.sourceId` is nullable and only set
 * when the subscription was created through the registry, so a user who
 * subscribed to the same publication from the "For you" board (a plain sender
 * subscribe) has a row pointing at the sender and at no source. Matching only
 * on `sourceId` therefore reported them as un-subscribed and offered them the
 * Subscribe button for something already in their inbox. `NewsletterSource.senderId`
 * is `@unique` — 1:1 with the sender — so the second leg closes that without
 * risking a wider match.
 */
function subscribedByUser(userId: string): Prisma.NewsletterSourceWhereInput {
  const mine = { some: { userId, status: { not: 'UNSUBSCRIBED' as const } } };
  return { OR: [{ subscriptions: mine }, { sender: { subscriptions: mine } }] };
}

/**
 * Which of these sources the given user already follows. Returned as a set of
 * source ids so the caller can decorate a listing without a per-row query, and
 * without ever loading a `Subscription` row wholesale.
 */
export async function subscribedSourceIds(
  deps: SourceServiceDeps,
  userId: string,
  sourceIds: string[],
): Promise<Set<string>> {
  if (sourceIds.length === 0) return new Set();
  const rows = await deps.prisma.newsletterSource.findMany({
    where: { id: { in: sourceIds }, ...subscribedByUser(userId) },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}
