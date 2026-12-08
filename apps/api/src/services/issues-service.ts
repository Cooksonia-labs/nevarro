import {
  NewsletterIssueKind,
  type Prisma,
  type PrismaClient,
  UserIssueEventType,
} from '@prisma/client';
import type {
  IssueBodyState,
  IssueCounts,
  IssueDetail,
  IssueKind,
  IssueListItem,
  IssueState,
  ListIssuesQuery,
  ListIssuesResponse,
  RecentlySavedResponse,
} from '../schemas/issues.js';
import type { SignedUrlSigner } from './r2.js';
import type { Config } from '../config.js';
import { applySentinel, buildSentinelTokens, escapeHtml } from './sentinel.js';
import { listSavedIssueRefs } from './saved-issues.js';
import { latestShareForIssue } from './share-service.js';
import { supersededSendersFor } from './subscriptions/publisher-supersedes.js';

/**
 * The readable-edition predicate. Every query that returns an edition, its body,
 * or its metadata must carry this.
 *
 * `deliveredToUserId` is NULL for editions Nevarro carries for everyone, and set
 * for a copy the publisher addressed to one reader through their per-source
 * alias. Subscription-to-the-sender is the other half of the gate, and it is a
 * *self-service* boundary — anyone may subscribe to any sender by id — so this
 * is what keeps one reader's personalized copy out of another's inbox. F-1 in
 * SECURITY-REVIEW.md.
 *
 * Must be spread **into the `where` of the query**, never applied to results
 * afterwards: a post-fetch filter still loads the row, still paginates against
 * it, and is one refactor away from being dropped.
 */
export function readableEditionWhere(userId: string): Prisma.NewsletterIssueWhereInput {
  return { OR: [{ deliveredToUserId: null }, { deliveredToUserId: userId }] };
}

/**
 * Excludes publisher variants the reader did not ask for — see
 * `services/email/muted-variants.ts` and `NewsletterIssue.mutedVariant`.
 *
 * A **separate predicate, deliberately not folded into `readableEditionWhere`**,
 * for the reason the comment in `listIssues` gives about superseded senders:
 * that one is a security boundary and this is a product preference, and putting
 * a product rule inside a security predicate makes it impossible to reason about
 * either. It also means a bug here leaks nothing — the worst case is an edition
 * the reader can see anyway.
 *
 * Applied to the surfaces that *offer* editions: the inbox list, the states that
 * back its counts, the list serializer, Top pick, and the digest. Deliberately
 * **not** applied to reads by explicit id (`getIssueDetail`, `getIssueBody`,
 * `recordIssueEvent`) — muting hides an edition from the places that suggest
 * things to read, but a reader who holds a link still gets their mail. That is
 * the difference between suppressing and discarding, and the whole point of
 * keeping the row.
 */
export function notMutedWhere(): Prisma.NewsletterIssueWhereInput {
  return { mutedVariant: false };
}

function toIssueKind(kind: NewsletterIssueKind): IssueKind {
  if (kind === NewsletterIssueKind.WEB_CLIP) return 'web_clip';
  if (kind === NewsletterIssueKind.SHARED) return 'shared';
  return 'newsletter';
}

const STATE_BY_EVENT: Record<UserIssueEventType, IssueState | null> = {
  [UserIssueEventType.SAVED]: 'saved',
  [UserIssueEventType.SNOOZED]: 'snoozed',
  [UserIssueEventType.ARCHIVED]: 'archived',
  [UserIssueEventType.UNSUBSCRIBED]: 'unsubscribed',
  [UserIssueEventType.READ]: 'read',
  [UserIssueEventType.OPENED]: 'read',
  [UserIssueEventType.SHARED]: null,
};

export class IssueNotFoundError extends Error {
  constructor() {
    super('Issue not found');
    this.name = 'IssueNotFoundError';
  }
}

export interface IssuesDependencies {
  prisma: PrismaClient;
}

interface Cursor {
  receivedAt: string;
  id: string;
}

function encodeCursor(c: Cursor): string {
  return Buffer.from(JSON.stringify(c), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): Cursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Cursor;
    if (typeof parsed.receivedAt !== 'string' || typeof parsed.id !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

function deriveState(events: { eventType: UserIssueEventType }[]): IssueState {
  for (const ev of events) {
    if (
      ev.eventType === UserIssueEventType.ARCHIVED ||
      ev.eventType === UserIssueEventType.SNOOZED ||
      ev.eventType === UserIssueEventType.SAVED ||
      ev.eventType === UserIssueEventType.UNSUBSCRIBED
    ) {
      return STATE_BY_EVENT[ev.eventType] as IssueState;
    }
  }
  for (const ev of events) {
    if (ev.eventType === UserIssueEventType.READ || ev.eventType === UserIssueEventType.OPENED) {
      return 'read';
    }
  }
  return 'unread';
}

/** Raw issue columns every `IssueListItem` is built from. */
export interface RawIssueForItem {
  id: string;
  subject: string;
  snippet: string | null;
  receivedAt: Date;
  readTimeSeconds: number | null;
  senderId: string;
  kind: NewsletterIssueKind;
  sourceUrl: string | null;
  author: string | null;
  publishedAt: Date | null;
  bodyState: IssueBodyState;
}

/** The subscription row (with sender) an issue's item enrichment reads from. */
export interface SubscriptionForItem {
  senderId: string;
  folder: string | null;
  tags: string[];
  costCentsOverride: number | null;
  sender: {
    id: string;
    fromName: string;
    fromEmail: string;
    domain: string;
    category: string | null;
    costCents: number | null;
  };
}

/** The `SELECT` that feeds {@link SubscriptionForItem}. Shared so the list and
 *  suggestions paths load identical shapes. */
export const SUBSCRIPTION_FOR_ITEM_SELECT = {
  senderId: true,
  folder: true,
  tags: true,
  costCentsOverride: true,
  sender: {
    select: {
      id: true,
      fromName: true,
      fromEmail: true,
      domain: true,
      category: true,
      costCents: true,
    },
  },
} as const;

/** The `SELECT` that feeds {@link RawIssueForItem}. */
export const RAW_ISSUE_FOR_ITEM_SELECT = {
  id: true,
  subject: true,
  snippet: true,
  receivedAt: true,
  readTimeSeconds: true,
  senderId: true,
  kind: true,
  sourceUrl: true,
  author: true,
  publishedAt: true,
  bodyState: true,
} as const;

interface IssueItemInputs {
  sub: SubscriptionForItem | undefined;
  events: { eventType: UserIssueEventType }[];
  /** Distinct issues opened this month from this sender — drives cost-per-read. */
  openCountForSender: number;
}

/**
 * The single source of truth for an `IssueListItem`'s shape. Pure — the caller
 * loads the subscription / events / open-count context and hands it in, so both
 * the paginated inbox list and the taste suggestions list serialize identically.
 */
function toIssueListItem(issue: RawIssueForItem, inputs: IssueItemInputs): IssueListItem {
  const { sub, events, openCountForSender } = inputs;
  const monthlyCents = sub?.costCentsOverride ?? sub?.sender.costCents ?? null;
  const costPerRead =
    monthlyCents != null && monthlyCents > 0 && openCountForSender >= 3
      ? monthlyCents / 100 / openCountForSender
      : null;
  return {
    id: issue.id,
    subject: issue.subject,
    snippet: issue.snippet,
    receivedAt: issue.receivedAt.toISOString(),
    state: deriveState(events),
    kind: toIssueKind(issue.kind),
    sourceUrl: issue.sourceUrl,
    author: issue.author,
    publishedAt: issue.publishedAt ? issue.publishedAt.toISOString() : null,
    folder: sub?.folder ?? null,
    tags: sub?.tags ?? [],
    costCents: sub?.costCentsOverride ?? sub?.sender.costCents ?? null,
    costPerRead,
    readTimeSeconds: issue.readTimeSeconds,
    // Whether `readTimeSeconds` may be *shown*, which is a separate question
    // from whether it is correct. For an excerpt it is a correct measurement of
    // the wrong text, and the card has no other way to tell.
    bodyState: issue.bodyState,
    sender: {
      id: sub?.sender.id ?? issue.senderId,
      fromName: sub?.sender.fromName ?? '',
      fromEmail: sub?.sender.fromEmail ?? '',
      domain: sub?.sender.domain ?? '',
      category: sub?.sender.category ?? null,
    },
  };
}

/** First-of-month UTC boundary — the window for cost-per-read open counts. */
function startOfMonthUtc(): Date {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

/** Distinct issues opened this month per sender, for the given senders. */
async function loadOpensThisMonth(
  prisma: PrismaClient,
  userId: string,
  senderIds: string[],
): Promise<Map<string, Set<string>>> {
  const bySender = new Map<string, Set<string>>();
  if (senderIds.length === 0) return bySender;
  const opens = await prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: UserIssueEventType.OPENED,
      occurredAt: { gte: startOfMonthUtc() },
      issue: { senderId: { in: senderIds } },
    },
    select: { issueId: true, issue: { select: { senderId: true } } },
  });
  for (const o of opens) {
    const set = bySender.get(o.issue.senderId) ?? new Set<string>();
    set.add(o.issueId);
    bySender.set(o.issue.senderId, set);
  }
  return bySender;
}

/**
 * Serialize a specific, already-chosen set of issues to full `IssueListItem`s,
 * preserving the order of `issueIds`. Loads the same enrichment the paginated
 * list does (subscription, events, cost-per-read) but scoped to just these
 * issues — the taste suggestions surface uses it so its rows match the inbox.
 * Issues the user has no live subscription to are dropped.
 */
export async function buildIssueListItems(
  deps: IssuesDependencies,
  userId: string,
  issueIds: string[],
): Promise<IssueListItem[]> {
  if (issueIds.length === 0) return [];
  const { prisma } = deps;

  // Readable-edition + not-muted go in the `where`, never post-applied. The
  // subscription check that completes the docstring's promise happens after the
  // subscription rows load, below — it was missing until the Recently saved
  // rail became the second caller and its test caught an unsubscribed edition
  // coming back.
  const issues = (await prisma.newsletterIssue.findMany({
    where: { id: { in: issueIds }, ...readableEditionWhere(userId), ...notMutedWhere() },
    select: RAW_ISSUE_FOR_ITEM_SELECT,
  })) as RawIssueForItem[];
  if (issues.length === 0) return [];

  const senderIds = [...new Set(issues.map((i) => i.senderId))];
  const subscriptions = (await prisma.subscription.findMany({
    where: { userId, senderId: { in: senderIds } },
    select: SUBSCRIPTION_FOR_ITEM_SELECT,
  })) as SubscriptionForItem[];
  const subBySenderId = new Map(subscriptions.map((s) => [s.senderId, s]));

  const userEvents = await prisma.userIssueEvent.findMany({
    where: { userId, issueId: { in: issues.map((i) => i.id) } },
    orderBy: { occurredAt: 'desc' },
    select: { issueId: true, eventType: true },
  });
  const eventsByIssue = new Map<string, { eventType: UserIssueEventType }[]>();
  for (const ev of userEvents) {
    const arr = eventsByIssue.get(ev.issueId) ?? [];
    arr.push({ eventType: ev.eventType });
    eventsByIssue.set(ev.issueId, arr);
  }

  const opensBySender = await loadOpensThisMonth(prisma, userId, senderIds);

  const byId = new Map(issues.map((i) => [i.id, i]));
  return (
    issueIds
      .map((id) => byId.get(id))
      .filter((issue): issue is RawIssueForItem => issue !== undefined)
      // The docstring's promise, finally kept. `toIssueListItem` degrades a
      // missing subscription *gracefully* — real subject and snippet, blank
      // sender — so without this an edition from a sender the reader has since
      // unsubscribed from comes back looking merely unstyled rather than absent,
      // and disagrees with `getIssueDetail`, which 404s a non-subscriber.
      .filter((issue) => subBySenderId.has(issue.senderId))
      .map((issue) =>
        toIssueListItem(issue, {
          sub: subBySenderId.get(issue.senderId),
          events: eventsByIssue.get(issue.id) ?? [],
          openCountForSender: opensBySender.get(issue.senderId)?.size ?? 0,
        }),
      )
  );
}

/**
 * The reader's most recently *saved* editions, newest save first.
 *
 * Deliberately not `listIssues({filter:'saved'})`. That path orders by
 * `receivedAt` and applies `applyFilter` **after** the page is fetched and
 * sliced, so it answers "which of the most recently *received* editions happen
 * to be saved" — an edition saved today but received in March simply is not in
 * it, and nothing in the payload records when the save happened.
 *
 * Ordering, dedupe and the archive-cancels-a-save rule come from
 * `saved-issues.ts`, shared with the weekly saved-issues email so the two
 * surfaces cannot disagree about what "saved" means. Serialization goes through
 * `buildIssueListItems`, which carries `readableEditionWhere` + `notMutedWhere`
 * in its `where` and drops editions the reader has no live subscription to.
 */
export async function listRecentlySaved(
  deps: IssuesDependencies,
  userId: string,
  limit: number,
): Promise<RecentlySavedResponse> {
  const refs = await listSavedIssueRefs(deps.prisma, userId, { limit });
  if (refs.length === 0) return { items: [] };

  const items = await buildIssueListItems(
    deps,
    userId,
    refs.map((r) => r.issueId),
  );
  const savedAtById = new Map(refs.map((r) => [r.issueId, r.savedAt]));

  // Which of these the reader has already filed, so the card's Keep control
  // shows its real state instead of offering to file something already filed.
  const keptRows = await deps.prisma.libraryItem.findMany({
    where: { userId, issueId: { in: items.map((i) => i.id) } },
    select: { issueId: true },
  });
  const kept = new Set(keptRows.map((r) => r.issueId));

  // `buildIssueListItems` preserves the order it was given and drops anything
  // unreadable, so this stays newest-save-first without re-sorting.
  return {
    items: items.map((item) => ({
      ...item,
      savedAt: (savedAtById.get(item.id) ?? new Date(0)).toISOString(),
      kept: kept.has(item.id),
    })),
  };
}

export async function listIssues(
  deps: IssuesDependencies,
  userId: string,
  query: ListIssuesQuery,
): Promise<ListIssuesResponse> {
  const { prisma } = deps;

  const subscriptions = await prisma.subscription.findMany({
    where: {
      userId,
      ...(query.folder ? { folder: query.folder } : {}),
      ...(query.tag ? { tags: { has: query.tag } } : {}),
    },
    select: SUBSCRIPTION_FOR_ITEM_SELECT,
  });

  if (subscriptions.length === 0) {
    return { items: [], nextCursor: null };
  }

  const subBySenderId = new Map<string, SubscriptionForItem>(
    subscriptions.map((s) => [s.senderId, s]),
  );
  let senderIds = query.senderId
    ? subscriptions.map((s) => s.senderId).filter((id) => id === query.senderId)
    : subscriptions.map((s) => s.senderId);

  // Category facet: restrict to senders in the chosen newsletter category. Done
  // by sender (not post-fetch) so pagination stays correct across the window.
  if (query.category) {
    const inCategory = new Set(
      subscriptions.filter((s) => s.sender.category === query.category).map((s) => s.senderId),
    );
    senderIds = senderIds.filter((id) => inCategory.has(id));
  }

  // Once the publisher mails this reader directly, stop showing them the RSS
  // copy of the same publication. The two copies are separate rows under
  // separate senders, so this is a per-reader filter over their own
  // subscriptions — nothing shared is touched and no other reader is affected.
  //
  // Deliberately *not* folded into `readableEditionWhere`: that predicate is the
  // sealed-box invariant and means "may this reader see this row at all". This
  // is a preference about which of two copies to show, and conflating the two
  // would put a product rule inside a security boundary.
  const superseded = await supersededSendersFor({ prisma }, userId);

  if (senderIds.length === 0) {
    return { items: [], nextCursor: null };
  }

  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  // Oldest-first flips both the ordering and the keyset-cursor comparison.
  const asc = query.sort === 'oldest';
  const dir: Prisma.SortOrder = asc ? 'asc' : 'desc';

  // Search and cursor each contribute an OR group; they must be combined
  // under AND — spreading both onto the same object would let the cursor's
  // `OR` key silently overwrite the search's, dropping the search filter on
  // every page after the first.
  const andClauses: Prisma.NewsletterIssueWhereInput[] = [];

  // Hide the feed copy of a publication the publisher now mails this reader —
  // but only from the moment that became true. Everything older is the back
  // catalogue, which is the only thing in the inbox until the first email lands;
  // dropping it is the `inbox 8 → 1` regression that
  // `alias-handed-to-owner.test.ts` pins.
  if (superseded.length > 0) {
    andClauses.push({
      NOT: {
        OR: superseded.map((s) => ({ senderId: s.senderId, receivedAt: { gte: s.since } })),
      },
    });
  }
  if (query.search) {
    andClauses.push({
      OR: [
        { subject: { contains: query.search, mode: 'insensitive' } },
        { snippet: { contains: query.search, mode: 'insensitive' } },
      ],
    });
  }
  if (cursor) {
    andClauses.push({
      OR: [
        {
          receivedAt: asc
            ? { gt: new Date(cursor.receivedAt) }
            : { lt: new Date(cursor.receivedAt) },
        },
        {
          AND: [
            { receivedAt: new Date(cursor.receivedAt) },
            { id: asc ? { gt: cursor.id } : { lt: cursor.id } },
          ],
        },
      ],
    });
  }

  const where: Prisma.NewsletterIssueWhereInput = {
    senderId: { in: senderIds },
    ...readableEditionWhere(userId),
    ...notMutedWhere(),
    ...(andClauses.length > 0 ? { AND: andClauses } : {}),
  };

  const rawIssues = (await prisma.newsletterIssue.findMany({
    where,
    orderBy: [{ receivedAt: dir }, { id: dir }],
    take: query.limit + 1,
    select: RAW_ISSUE_FOR_ITEM_SELECT,
  })) as RawIssueForItem[];

  const hasMore = rawIssues.length > query.limit;
  const pageIssues = hasMore ? rawIssues.slice(0, query.limit) : rawIssues;

  let userEvents: { issueId: string; eventType: UserIssueEventType; occurredAt: Date }[] = [];
  if (pageIssues.length > 0) {
    userEvents = await prisma.userIssueEvent.findMany({
      where: {
        userId,
        issueId: { in: pageIssues.map((i) => i.id) },
      },
      orderBy: { occurredAt: 'desc' },
      select: { issueId: true, eventType: true, occurredAt: true },
    });
  }

  const eventsByIssue = new Map<string, { eventType: UserIssueEventType }[]>();
  for (const ev of userEvents) {
    const arr = eventsByIssue.get(ev.issueId) ?? [];
    arr.push({ eventType: ev.eventType });
    eventsByIssue.set(ev.issueId, arr);
  }

  // Cost-per-read: monthly price ÷ issues opened this month, per sender. Only
  // surfaced for a paid sub with ≥3 opens this month so a single open can't
  // show a misleadingly large number. Scoped to the senders on this page.
  const pageSenderIds = [...new Set(pageIssues.map((i) => i.senderId))];
  const openedThisMonthBySender = await loadOpensThisMonth(prisma, userId, pageSenderIds);

  let items: IssueListItem[] = pageIssues.map((issue) =>
    toIssueListItem(issue, {
      sub: subBySenderId.get(issue.senderId),
      events: eventsByIssue.get(issue.id) ?? [],
      openCountForSender: openedThisMonthBySender.get(issue.senderId)?.size ?? 0,
    }),
  );

  items = applyFilter(items, query.filter);

  const last = pageIssues[pageIssues.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({ receivedAt: last.receivedAt.toISOString(), id: last.id })
      : null;

  return { items, nextCursor };
}

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function applyFilter(items: IssueListItem[], filter: ListIssuesQuery['filter']): IssueListItem[] {
  switch (filter) {
    case 'all':
      return items;
    case 'unread':
      return items.filter((i) => i.state === 'unread');
    case 'today':
      // Today's inbox arrivals (exclude archived/snoozed/unsubscribed noise).
      return items.filter((i) => inInbox(i.state) && isToday(i.receivedAt));
    case 'saved':
      return items.filter((i) => i.state === 'saved');
    case 'snoozed':
      return items.filter((i) => i.state === 'snoozed');
    case 'archived':
      return items.filter((i) => i.state === 'archived');
    case 'inbox':
    default:
      return items.filter(
        (i) => i.state !== 'archived' && i.state !== 'snoozed' && i.state !== 'unsubscribed',
      );
  }
}

function inInbox(state: IssueState): boolean {
  return state !== 'archived' && state !== 'snoozed' && state !== 'unsubscribed';
}

/**
 * Per-issue derived state for every issue across the user's subscriptions —
 * the shared basis for folder counts and "mark all read". Two queries (issues +
 * the user's events) tallied in memory, so it stays correct against the same
 * event model the list view uses.
 */
async function loadIssueStates(
  prisma: PrismaClient,
  userId: string,
): Promise<{ id: string; state: IssueState }[]> {
  const subscriptions = await prisma.subscription.findMany({
    where: { userId },
    select: { senderId: true },
  });
  const senderIds = subscriptions.map((s) => s.senderId);
  if (senderIds.length === 0) return [];

  const issues = await prisma.newsletterIssue.findMany({
    where: { senderId: { in: senderIds }, ...readableEditionWhere(userId), ...notMutedWhere() },
    select: { id: true },
  });
  if (issues.length === 0) return [];

  const events = await prisma.userIssueEvent.findMany({
    where: { userId, issueId: { in: issues.map((i) => i.id) } },
    orderBy: { occurredAt: 'desc' },
    select: { issueId: true, eventType: true },
  });
  const byIssue = new Map<string, { eventType: UserIssueEventType }[]>();
  for (const ev of events) {
    const arr = byIssue.get(ev.issueId) ?? [];
    arr.push({ eventType: ev.eventType });
    byIssue.set(ev.issueId, arr);
  }
  return issues.map((i) => ({ id: i.id, state: deriveState(byIssue.get(i.id) ?? []) }));
}

/** Folder counts for the inbox tabs. */
export async function countIssues(deps: IssuesDependencies, userId: string): Promise<IssueCounts> {
  const states = await loadIssueStates(deps.prisma, userId);
  const counts: IssueCounts = { inbox: 0, saved: 0, snoozed: 0, archived: 0, all: 0, unread: 0 };
  for (const { state } of states) {
    counts.all += 1;
    if (state === 'saved') counts.saved += 1;
    if (state === 'snoozed') counts.snoozed += 1;
    if (state === 'archived') counts.archived += 1;
    if (inInbox(state)) counts.inbox += 1;
    if (state === 'unread') counts.unread += 1;
  }
  return counts;
}

/**
 * Mark every currently-unread inbox issue as read (inbox-zero). Idempotent in
 * effect: only unread issues get a READ event, so re-running is a no-op.
 */
export async function markAllRead(
  deps: IssuesDependencies,
  userId: string,
): Promise<{ marked: number }> {
  const states = await loadIssueStates(deps.prisma, userId);
  const unreadIds = states.filter((s) => s.state === 'unread').map((s) => s.id);
  if (unreadIds.length === 0) return { marked: 0 };

  const now = new Date();
  await deps.prisma.userIssueEvent.createMany({
    data: unreadIds.map((issueId) => ({
      userId,
      issueId,
      eventType: UserIssueEventType.READ,
      occurredAt: now,
    })),
  });
  return { marked: unreadIds.length };
}

export async function recordIssueEvent(
  deps: IssuesDependencies,
  userId: string,
  issueId: string,
  input: { type: UserIssueEventType; readingSeconds?: number },
): Promise<{ id: string; issueId: string; eventType: UserIssueEventType; occurredAt: string }> {
  const { prisma } = deps;

  const issue = await prisma.newsletterIssue.findFirst({
    where: { id: issueId, ...readableEditionWhere(userId) },
    select: { id: true, senderId: true },
  });
  if (!issue) throw new IssueNotFoundError();

  const subscription = await prisma.subscription.findUnique({
    where: { userId_senderId: { userId, senderId: issue.senderId } },
    select: { id: true },
  });
  if (!subscription) throw new IssueNotFoundError();

  const now = new Date();
  const event = await prisma.userIssueEvent.create({
    data: {
      userId,
      issueId,
      eventType: input.type,
      occurredAt: now,
      ...(input.readingSeconds !== undefined ? { readingSeconds: input.readingSeconds } : {}),
    },
    select: { id: true, issueId: true, eventType: true, occurredAt: true },
  });

  if (input.type === UserIssueEventType.UNSUBSCRIBED) {
    // PAUSED, not UNSUBSCRIBED. This event never contacts the publisher — it is
    // fired by the mobile action sheet and, alongside the cascade, by the web
    // inbox dialog — so writing UNSUBSCRIBED asserted that the publisher had
    // accepted, which nothing here established. It is the exact mirror of a
    // subscription reporting ACTIVE when the publisher has never heard of the
    // user, and it was reached before the cascade's result was even known.
    //
    // PAUSED still stops delivery (the feed refresh selects on ACTIVE), so the
    // user-visible promise — no new issues from this sender — holds either way.
    // Only a tier that a publisher actually answered promotes it to
    // UNSUBSCRIBED, and `updateMany` is deliberate: it must not demote a
    // subscription the cascade has already confirmed.
    await prisma.subscription.updateMany({
      where: { userId, senderId: issue.senderId, status: 'ACTIVE' },
      data: { status: 'PAUSED' },
    });
  }

  return {
    id: event.id,
    issueId: event.issueId,
    eventType: event.eventType,
    occurredAt: event.occurredAt.toISOString(),
  };
}

export interface IssueDetailDependencies extends IssuesDependencies {
  signer: SignedUrlSigner;
  htmlUrlTtlSeconds: number;
  webOrigin: string;
  // Optional so callers/tests without config keep today's behavior (no swap).
  config?: Config;
}

export interface IssueBodyDependencies extends IssuesDependencies {
  signer: SignedUrlSigner;
  config?: Config;
}

export async function getIssueDetail(
  deps: IssueDetailDependencies,
  userId: string,
  issueId: string,
): Promise<IssueDetail> {
  const { prisma, signer, htmlUrlTtlSeconds } = deps;

  // findFirst, not findUnique: the readable predicate is an OR, so it cannot ride
  // on a unique-key lookup. Keeping it in the query means a personalized copy is
  // never loaded for the wrong reader in the first place.
  const issue = await prisma.newsletterIssue.findFirst({
    where: { id: issueId, ...readableEditionWhere(userId) },
    select: {
      id: true,
      subject: true,
      snippet: true,
      receivedAt: true,
      readTimeSeconds: true,
      bodyState: true,
      htmlStorageKey: true,
      senderId: true,
      kind: true,
      sourceUrl: true,
      author: true,
      publishedAt: true,
      sharedNote: true,
      sender: {
        select: {
          id: true,
          fromName: true,
          fromEmail: true,
          domain: true,
          category: true,
          costCents: true,
        },
      },
    },
  });
  if (!issue) throw new IssueNotFoundError();

  const subscription = await prisma.subscription.findUnique({
    where: { userId_senderId: { userId, senderId: issue.senderId } },
    select: { folder: true, tags: true, costCentsOverride: true },
  });
  if (!subscription) throw new IssueNotFoundError();

  const events = await prisma.userIssueEvent.findMany({
    where: { userId, issueId },
    orderBy: { occurredAt: 'desc' },
    select: { eventType: true },
  });
  const state = deriveState(events);

  const signed = await signer.signGet(issue.htmlStorageKey, htmlUrlTtlSeconds);
  const share = await latestShareForIssue({ prisma }, userId, issue.id, deps.webOrigin);

  // Swap the sentinel name in the subject for the viewer's display name. Only
  // touches the DB for the viewer when a sentinel is actually configured.
  const subjectTokens = buildSentinelTokens(
    deps.config?.SENTINEL_FIRST_NAME,
    deps.config?.SENTINEL_LAST_NAME,
  );
  let subject = issue.subject;
  if (subjectTokens.length > 0) {
    const viewer = await prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true },
    });
    subject = applySentinel(issue.subject, subjectTokens, viewer?.displayName ?? 'there');
  }

  return {
    id: issue.id,
    subject,
    snippet: issue.snippet,
    receivedAt: issue.receivedAt.toISOString(),
    state,
    kind: toIssueKind(issue.kind),
    sourceUrl: issue.sourceUrl,
    author: issue.author,
    publishedAt: issue.publishedAt ? issue.publishedAt.toISOString() : null,
    sharedNote: issue.sharedNote,
    folder: subscription.folder,
    tags: subscription.tags,
    costCents: subscription.costCentsOverride ?? issue.sender.costCents ?? null,
    // Cost-per-read is an inbox-row affordance (needs the month's open counts
    // across the page); the single-issue detail view doesn't surface it.
    costPerRead: null,
    readTimeSeconds: issue.readTimeSeconds,
    // Whether `readTimeSeconds` may be *shown*, which is a separate question
    // from whether it is correct. For an excerpt it is a correct measurement of
    // the wrong text, and the card has no other way to tell.
    bodyState: issue.bodyState,
    sender: {
      id: issue.sender.id,
      fromName: issue.sender.fromName,
      fromEmail: issue.sender.fromEmail,
      domain: issue.sender.domain,
      category: issue.sender.category,
    },
    htmlUrl: signed.url,
    htmlUrlExpiresAt: signed.expiresAt.toISOString(),
    share,
  };
}

/**
 * Serve one issue's sanitized HTML body, personalized for the viewer.
 *
 * Access is gated the same way as {@link getIssueDetail}: the caller must have
 * a Subscription to the issue's sender, else it 404s (no cross-user reads).
 * The body is fetched from storage and every sentinel-name occurrence is
 * swapped for the viewer's display name (HTML-escaped; falls back to "there").
 * With no sentinel configured the stored body is returned unchanged.
 */
export async function getIssueBody(
  deps: IssueBodyDependencies,
  userId: string,
  issueId: string,
): Promise<string> {
  const { prisma, signer } = deps;

  const issue = await prisma.newsletterIssue.findFirst({
    where: { id: issueId, ...readableEditionWhere(userId) },
    select: { htmlStorageKey: true, senderId: true },
  });
  if (!issue) throw new IssueNotFoundError();

  const subscription = await prisma.subscription.findUnique({
    where: { userId_senderId: { userId, senderId: issue.senderId } },
    select: { userId: true },
  });
  if (!subscription) throw new IssueNotFoundError();

  const raw = await signer.getObject(issue.htmlStorageKey);

  const tokens = buildSentinelTokens(
    deps.config?.SENTINEL_FIRST_NAME,
    deps.config?.SENTINEL_LAST_NAME,
  );
  if (tokens.length === 0) return raw;

  const viewer = await prisma.user.findUnique({
    where: { id: userId },
    select: { displayName: true },
  });
  return applySentinel(raw, tokens, escapeHtml(viewer?.displayName ?? 'there'));
}
