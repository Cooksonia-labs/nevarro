import { readableEditionWhere } from './issues-service.js';
import {
  type DeliverySource,
  type PrismaClient,
  SubscriptionStatus,
  type UnsubState,
  UserIssueEventType,
} from '@prisma/client';

/**
 * Which unsubscribe state to show when one publication is reached by two rows.
 *
 * Only the row carrying the publisher's `List-Unsubscribe` headers ever runs
 * the cascade, so its sibling sits at `NONE` forever. Reading the state off
 * `best` — chosen for delivery route, not for unsubscribe progress — would
 * therefore report "nothing happening" for an unsubscribe that is genuinely
 * stuck waiting on the reader.
 *
 * Ordered by how much it wants attention rather than by progress: the states
 * that need the reader come first, then the terminal ones, then "never tried".
 */
const UNSUB_STATE_PRIORITY: readonly UnsubState[] = [
  'MANUAL_REQUIRED',
  'PENDING',
  'EMAIL_SENT',
  'BROWSER_ATTEMPTED',
  'UNSUBSCRIBED',
  'NONE',
];

function unsubStateForGroup(group: ReadonlyArray<{ unsubState: UnsubState }>): UnsubState {
  for (const state of UNSUB_STATE_PRIORITY) {
    if (group.some((s) => s.unsubState === state)) return state;
  }
  return 'NONE';
}

const READ_WINDOW_DAYS = 90;
const UNREAD_WINDOW_DAYS = 30;
// OPENED and READ both mark an issue as read (see issues-service EVENT_TO_STATE);
// the web reader only emits OPENED.
const READ_EVENT_TYPES = [UserIssueEventType.READ, UserIssueEventType.OPENED];
const SPEND_HISTORY_MONTHS = 12;

// Cancel-candidate thresholds (Task 6.2): a paid sub the user has held long
// enough to judge, but barely reads.
const CANCEL_OPEN_RATE_WINDOW_DAYS = 30;
const CANCEL_OPEN_RATE_MAX = 0.25;
const CANCEL_MIN_TENURE_DAYS = 60;
const CANCEL_CANDIDATE_LIMIT = 3;

/**
 * Which delivery route to show when one publication is reached by two.
 *
 * PUBLISHER wins: the publisher is mailing this reader directly and sends the
 * whole edition, where RSS is a feed we poll on their behalf that the publisher
 * has never heard of and which — measured across the seed catalog — carries
 * summaries for a third of publications. Presenting the weaker of the two, or
 * whichever row happened to sort first, would tell the reader their subscription
 * is worse than it is.
 */
const DELIVERY_RANK: Record<DeliverySource, number> = { PUBLISHER: 2, RSS: 1, UNKNOWN: 0 };

/**
 * Group a reader's subscription rows into the publications they actually follow.
 *
 * **Every surface that lists or scores subscriptions must go through this.** A
 * reader who subscribes by domain binds to the synthetic
 * `feed+<slug>@discovered…` sender; when the publisher later mails their alias,
 * `processAliasedDelivery` adds a second subscription on the sender the
 * publisher actually mails from. Both rows are correct and both are load
 * bearing — the feed editions hang off one, the mailed ones off the other — but
 * the reader followed *one* publication, and any surface that counts rows
 * instead of publications will double it.
 *
 * Grouped on `sourceId`, the catalogue key both rows share. **Never on the
 * `From:` domain:** `upsertSender` derives that from the sending address, so
 * every Substack publication carries `substack.com` and a domain-keyed grouping
 * would fold the whole platform into one publication and mix unrelated readers'
 * newsletters together. Rows with no `sourceId` (ingestion-born, where only a
 * sending identity is known) group alone and are left exactly as they were.
 */
export function groupByPublication<T extends { id: string; sourceId: string | null }>(
  rows: T[],
): T[][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    // `src:`/`sub:` prefixed so a null-source row can never collide with a real
    // source id, and so the grouping key is readable in a debugger.
    const key = row.sourceId ? `src:${row.sourceId}` : `sub:${row.id}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

/**
 * The row in a group whose delivery route is the best, per `DELIVERY_RANK`.
 *
 * Its identity is what an entry keys on — `subscriptionId`, `senderId` — so a
 * cancel or unsubscribe action lands on the row the publisher would recognise.
 * `reduce` keeps the first row on a tie, so a single-row group is returned
 * unchanged and every caller behaves exactly as it did before grouping existed.
 */
export function bestByDelivery<T extends { deliverySource: DeliverySource }>(group: T[]): T {
  return group.reduce((a, b) =>
    DELIVERY_RANK[b.deliverySource] > DELIVERY_RANK[a.deliverySource] ? b : a,
  );
}

/** The reader pays once for a publication, however many senders reach them. */
export function maxMonthlyCostCents(
  group: { costCentsOverride: number | null; sender: { costCents: number | null } }[],
): number {
  return group.reduce((max, s) => Math.max(max, s.costCentsOverride ?? s.sender.costCents ?? 0), 0);
}

export interface SubscriptionsListDependencies {
  prisma: PrismaClient;
  now?: () => Date;
}

export interface SubscriptionListItem {
  id: string;
  senderId: string;
  senderName: string;
  senderDomain: string;
  category: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'UNSUBSCRIBED';
  /**
   * How editions actually reach this row. `status` says whether it is running;
   * this says by what route, and they are different questions — an ACTIVE
   * subscription may be one the publisher has never heard of.
   */
  deliverySource: DeliverySource;
  /** True when the source was assumed by the backfill rather than observed. */
  deliverySourceInferred: boolean;
  /** The publisher's signup page, when known. Offered on RSS rows only. */
  publisherSignupUrl: string | null;
  monthlyCostCents: number;
  issuesReceivedLast90Days: number;
  issuesReadLast90Days: number;
  issuesUnreadLast30Days: number;
  readRate: number | null;
  costPerReadCents: number | null;
  /** Where the unsubscribe engine left this publication. See the merge below. */
  unsubState: UnsubState;
  /** The publisher's own unsubscribe page, when they advertised one. */
  listUnsubscribeHttp: string | null;
}

export interface MonthSpendPoint {
  monthIso: string;
  totalCents: number;
}

export interface SubscriptionsListResponse {
  totalMonthlyCostCents: number;
  paidCount: number;
  freeCount: number;
  monthlySpendHistory: MonthSpendPoint[];
  subscriptions: SubscriptionListItem[];
  categories: string[];
}

function startOfMonthUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function endOfMonthUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
}

function monthIso(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function listSubscriptionsWithCost(
  deps: SubscriptionsListDependencies,
  userId: string,
): Promise<SubscriptionsListResponse> {
  const { prisma } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const readWindowStart = new Date(now.getTime() - READ_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const unreadWindowStart = new Date(now.getTime() - UNREAD_WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const subs = await prisma.subscription.findMany({
    where: { userId, status: { not: SubscriptionStatus.UNSUBSCRIBED } },
    select: {
      id: true,
      status: true,
      senderId: true,
      // The publication these rows belong to, and the grouping key for the
      // merge below. Nullable: an ingestion-born subscription knows only a
      // sending identity, and those never merge with anything.
      sourceId: true,
      costCentsOverride: true,
      createdAt: true,
      updatedAt: true,
      deliverySource: true,
      deliverySourceInferred: true,
      // Surfaced on the list because `MANUAL_REQUIRED` is now reachable with
      // nobody watching: the 48-hour tier-2 confirmation sweep lands there
      // when a publisher keeps sending, long after the reader closed the
      // dialog. Previously that case escalated to a headless browser on its
      // own, so there was nothing for the reader to do and nothing to show.
      unsubState: true,
      listUnsubscribeHttp: true,
      // The publisher's own signup page, so an RSS-fed row can offer a route to
      // the better channel. Nullable twice over: a subscription may have no
      // catalogued source at all (inbound ingestion knows only a sender), and a
      // source may have no signup URL.
      // `name`/`domain` as well as the signup URL: when a publication is reached
      // by two senders the catalogue entry is the one identity that is right for
      // both. The publisher's real sender carries `domain = substack.com`
      // (derived from its From: address), so showing that would put Substack's
      // name and logo on every Substack publication.
      source: { select: { id: true, name: true, domain: true, signupUrl: true } },
      sender: {
        select: {
          id: true,
          fromName: true,
          domain: true,
          category: true,
          costCents: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const senderIds = subs.map((s) => s.senderId);

  // Issues received per sender within read window
  const receivedRows = senderIds.length
    ? await prisma.newsletterIssue.groupBy({
        by: ['senderId'],
        // Counts only, but a count is still an inference channel: without this
        // a reader's "issues received" is inflated by editions delivered to
        // other readers' aliases. F-1 in SECURITY-REVIEW.md.
        where: {
          senderId: { in: senderIds },
          receivedAt: { gte: readWindowStart },
          ...readableEditionWhere(userId),
        },
        _count: { _all: true },
      })
    : [];
  const receivedBySender = new Map<string, number>(
    receivedRows.map((r) => [r.senderId, r._count._all]),
  );

  // Read events per sender within read window, joined via issue.senderId
  const readEvents = senderIds.length
    ? await prisma.userIssueEvent.findMany({
        where: {
          userId,
          eventType: { in: READ_EVENT_TYPES },
          occurredAt: { gte: readWindowStart },
          issue: { senderId: { in: senderIds } },
        },
        select: { issueId: true, issue: { select: { senderId: true } } },
      })
    : [];
  const readBySender = new Map<string, Set<string>>();
  for (const ev of readEvents) {
    const sid = ev.issue.senderId;
    let set = readBySender.get(sid);
    if (!set) {
      set = new Set<string>();
      readBySender.set(sid, set);
    }
    set.add(ev.issueId);
  }

  // Unread = received in last 30d minus read in last 30d (READ events occurring in that window).
  const recentIssues = senderIds.length
    ? await prisma.newsletterIssue.findMany({
        where: {
          senderId: { in: senderIds },
          receivedAt: { gte: unreadWindowStart },
          ...readableEditionWhere(userId),
        },
        select: { id: true, senderId: true },
      })
    : [];
  const recentBySender = new Map<string, string[]>();
  for (const iss of recentIssues) {
    const arr = recentBySender.get(iss.senderId) ?? [];
    arr.push(iss.id);
    recentBySender.set(iss.senderId, arr);
  }
  const recentIssueIds = recentIssues.map((i) => i.id);
  const recentReadEvents = recentIssueIds.length
    ? await prisma.userIssueEvent.findMany({
        where: {
          userId,
          eventType: { in: READ_EVENT_TYPES },
          issueId: { in: recentIssueIds },
        },
        select: { issueId: true },
      })
    : [];
  const recentReadIds = new Set(recentReadEvents.map((e) => e.issueId));

  // One entry per publication, not one per sender. See `groupByPublication`.
  const groups = groupByPublication(subs);

  const subscriptions: SubscriptionListItem[] = groups.map((group) => {
    const best = bestByDelivery(group);
    const source = group.find((s) => s.source)?.source ?? null;

    // Counts sum: the reader's history with this publication spans both senders,
    // and reporting only the winner's would say "1 edition received" for someone
    // holding eight feed editions and one email.
    let issuesReceived = 0;
    let issuesRead = 0;
    let unread = 0;
    const monthlyCost = maxMonthlyCostCents(group);
    for (const s of group) {
      issuesReceived += receivedBySender.get(s.senderId) ?? 0;
      issuesRead += readBySender.get(s.senderId)?.size ?? 0;
      const recentIds = recentBySender.get(s.senderId) ?? [];
      unread += Math.max(
        0,
        recentIds.length - recentIds.filter((id) => recentReadIds.has(id)).length,
      );
    }

    const readRate = issuesReceived > 0 ? issuesRead / issuesReceived : null;
    // Cost-per-read normalises the 90-day window to a monthly $ cost.
    const costPerRead =
      monthlyCost > 0 && issuesRead > 0
        ? Math.round((monthlyCost * (READ_WINDOW_DAYS / 30)) / issuesRead)
        : null;

    return {
      id: best.id,
      senderId: best.senderId,
      // Catalogue identity when there is one: it is the publication's own name
      // and domain, which is what the logo and the "following" list key on.
      senderName: source?.name ?? best.sender.fromName,
      senderDomain: source?.domain ?? best.sender.domain,
      category:
        best.sender.category ?? group.find((s) => s.sender.category)?.sender.category ?? null,
      // Running if any row is running. The reader has not stopped following a
      // publication because one of its two routes is paused.
      status: group.some((s) => s.status === SubscriptionStatus.ACTIVE)
        ? SubscriptionStatus.ACTIVE
        : best.status,
      deliverySource: best.deliverySource,
      deliverySourceInferred: best.deliverySourceInferred,
      // Only where there is something better to move to. A PUBLISHER row is
      // already on the best channel and an UNKNOWN row is not delivering at all,
      // so offering "subscribe directly" on either would be noise at best and
      // misleading at worst. After the merge this also means the offer
      // disappears once the publisher starts mailing — which is exactly when
      // there is no longer anything to move to.
      publisherSignupUrl: best.deliverySource === 'RSS' ? (source?.signupUrl ?? null) : null,
      monthlyCostCents: monthlyCost,
      issuesReceivedLast90Days: issuesReceived,
      issuesReadLast90Days: issuesRead,
      issuesUnreadLast30Days: unread,
      readRate,
      costPerReadCents: costPerRead,
      // Reduced across the group, not taken from `best`. A publication reached
      // by two senders holds two rows, and only the one carrying the
      // publisher's List-Unsubscribe headers ever runs the cascade — so
      // reading the state off the wrong row of the pair would report NONE for
      // an unsubscribe that is genuinely stuck. Prefer whichever row is asking
      // for attention.
      unsubState: unsubStateForGroup(group),
      listUnsubscribeHttp: group.find((s) => s.listUnsubscribeHttp)?.listUnsubscribeHttp ?? null,
    };
  });

  const totalMonthlyCostCents = subscriptions
    .filter((s) => s.status === 'ACTIVE')
    .reduce((sum, s) => sum + s.monthlyCostCents, 0);
  const paidCount = subscriptions.filter(
    (s) => s.monthlyCostCents > 0 && s.status === 'ACTIVE',
  ).length;
  const freeCount = subscriptions.filter(
    (s) => s.monthlyCostCents === 0 && s.status === 'ACTIVE',
  ).length;

  // 12-month spend history: include publications whose earliest row was created
  // by monthEnd and which were still active during that month (status=ACTIVE
  // today, or updatedAt > monthEnd suggesting they were still active then).
  //
  // Iterates the **groups**, not the rows, and takes the max cost within each —
  // the same rule the list above uses. Over rows this would double-count the day
  // a paid publication gained its second sender, and the chart and the total
  // beside it would disagree with no way to tell which was wrong. It cannot
  // happen today (an alias-added row carries no cost of its own), which is
  // exactly why it is worth closing now rather than after it does.
  const history: MonthSpendPoint[] = [];
  const firstMonth = startOfMonthUTC(now);
  for (let i = SPEND_HISTORY_MONTHS - 1; i >= 0; i -= 1) {
    const monthDate = new Date(
      Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() - i, 1),
    );
    const monthEnd = endOfMonthUTC(monthDate);
    let totalCents = 0;
    for (const group of groups) {
      const cost = maxMonthlyCostCents(group);
      if (cost <= 0) continue;
      // Earliest row: when the reader started following this publication.
      if (group.every((s) => s.createdAt > monthEnd)) continue;
      const wasActive = group.some(
        (s) => s.status === SubscriptionStatus.ACTIVE || s.updatedAt > monthEnd,
      );
      if (!wasActive) continue;
      totalCents += cost;
    }
    history.push({ monthIso: monthIso(monthDate), totalCents });
  }

  const categories = Array.from(
    new Set(subscriptions.map((s) => s.category).filter((c): c is string => typeof c === 'string')),
  ).sort();

  return {
    totalMonthlyCostCents,
    paidCount,
    freeCount,
    monthlySpendHistory: history,
    subscriptions,
    categories,
  };
}

export interface SubscriptionSummaryValue {
  senderName: string;
  senderDomain: string;
  costPerReadCents: number;
}

export interface SubscriptionSummary {
  totalMonthlyCents: number;
  lastMonthTotalCents: number;
  paidCount: number;
  freeCount: number;
  /** Lowest cost-per-read paid sub (most reads per dollar), or null. */
  bestValue: SubscriptionSummaryValue | null;
  /** Highest cost-per-read paid sub (fewest reads per dollar), or null. */
  worstValue: SubscriptionSummaryValue | null;
}

/**
 * Spend hero-card summary (Task 6.1). Reuses the full cost aggregation so the
 * this-month total, paid/free split, and per-sender cost-per-read all match the
 * subscription list exactly. Last-month total comes from the 12-month history's
 * second-to-last point (the same source the delta already uses).
 */
export async function getSubscriptionSummary(
  deps: SubscriptionsListDependencies,
  userId: string,
): Promise<SubscriptionSummary> {
  const list = await listSubscriptionsWithCost(deps, userId);
  const { monthlySpendHistory: history } = list;
  const lastMonthTotalCents = history.length >= 2 ? history[history.length - 2]!.totalCents : 0;

  let bestValue: SubscriptionSummaryValue | null = null;
  let worstValue: SubscriptionSummaryValue | null = null;
  for (const s of list.subscriptions) {
    if (s.status !== 'ACTIVE' || s.monthlyCostCents <= 0 || s.costPerReadCents === null) {
      continue;
    }
    const value: SubscriptionSummaryValue = {
      senderName: s.senderName,
      senderDomain: s.senderDomain,
      costPerReadCents: s.costPerReadCents,
    };
    if (bestValue === null || value.costPerReadCents < bestValue.costPerReadCents) {
      bestValue = value;
    }
    if (worstValue === null || value.costPerReadCents > worstValue.costPerReadCents) {
      worstValue = value;
    }
  }

  return {
    totalMonthlyCents: list.totalMonthlyCostCents,
    lastMonthTotalCents,
    paidCount: list.paidCount,
    freeCount: list.freeCount,
    bestValue,
    worstValue,
  };
}

export interface CancelCandidate {
  subscriptionId: string;
  senderId: string;
  senderName: string;
  monthlyPriceCents: number;
  /** Reads ÷ received over the last 30 days (0..1). */
  openRate: number;
  costPerReadCents: number | null;
  issuesReceivedLast30Days: number;
}

/**
 * "Consider cancelling" (Task 6.2): paid subs the user has held > 60 days that
 * delivered at least one issue in the last 30 days but were opened < 25% of the
 * time. Requiring a delivered issue keeps the open-rate honest (no "0% of zero")
 * and avoids flagging quiet-but-new subs. Worst engagement first, then priciest;
 * capped at 3.
 */
export async function getCancelCandidates(
  deps: SubscriptionsListDependencies,
  userId: string,
): Promise<CancelCandidate[]> {
  const { prisma } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const windowStart = new Date(now.getTime() - CANCEL_OPEN_RATE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const tenureCutoff = new Date(now.getTime() - CANCEL_MIN_TENURE_DAYS * 24 * 60 * 60 * 1000);

  // Every row, then group — **not** filtered to paid-and-tenured in the query.
  //
  // Both filters have to be applied per *publication*, and applying them per row
  // silently deleted the evidence they need. A reader who subscribed by domain
  // and later received email holds two rows: the feed row carries the price, and
  // the publisher row — younger, and costing nothing of its own — carries the
  // emailed editions. Filtering rows first dropped that second row on both
  // counts, so the open rate was computed over the feed editions alone. Someone
  // reading every emailed edition and ignoring the feed looked like their worst
  // subscription. That is a wrong answer on the surface that recommends
  // cancelling, not merely a duplicate row.
  const subs = await prisma.subscription.findMany({
    where: { userId, status: { not: SubscriptionStatus.UNSUBSCRIBED } },
    select: {
      id: true,
      senderId: true,
      sourceId: true,
      status: true,
      createdAt: true,
      deliverySource: true,
      costCentsOverride: true,
      // Identity from the catalogue entry: the publisher's own sender carries
      // `domain = substack.com`, so its `fromName` is the least reliable name in
      // the group. Same rule as the subscriptions list.
      source: { select: { name: true } },
      sender: { select: { fromName: true, costCents: true } },
    },
  });

  const paid = groupByPublication(subs)
    .map((group) => {
      const best = bestByDelivery(group);
      return {
        group,
        id: best.id,
        senderId: best.senderId,
        senderName: group.find((s) => s.source)?.source?.name ?? best.sender.fromName,
        monthlyPriceCents: maxMonthlyCostCents(group),
      };
    })
    // Running, held long enough to judge, and paid for. Tenure is the *earliest*
    // row: it asks how long the reader has followed the publication, and the
    // second row is created the day the first email lands, which would otherwise
    // reset the clock on a subscription they have had for a year.
    .filter(
      (p) =>
        p.monthlyPriceCents > 0 &&
        p.group.some((s) => s.status === SubscriptionStatus.ACTIVE) &&
        p.group.some((s) => s.createdAt <= tenureCutoff),
    );
  if (paid.length === 0) return [];

  const senderIds = paid.flatMap((p) => p.group.map((s) => s.senderId));
  const receivedRows = await prisma.newsletterIssue.groupBy({
    by: ['senderId'],
    where: {
      senderId: { in: senderIds },
      receivedAt: { gte: windowStart },
      ...readableEditionWhere(userId),
    },
    _count: { _all: true },
  });
  const receivedBySender = new Map<string, number>(
    receivedRows.map((r) => [r.senderId, r._count._all]),
  );

  const readEvents = await prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: { in: READ_EVENT_TYPES },
      occurredAt: { gte: windowStart },
      issue: { senderId: { in: senderIds } },
    },
    select: { issueId: true, issue: { select: { senderId: true } } },
  });
  const readBySender = new Map<string, Set<string>>();
  for (const ev of readEvents) {
    const set = readBySender.get(ev.issue.senderId) ?? new Set<string>();
    set.add(ev.issueId);
    readBySender.set(ev.issue.senderId, set);
  }

  return paid
    .map((s): CancelCandidate => {
      // Summed across every sender that reaches this publication — the reader's
      // engagement is with the publication, not with one of its two routes.
      let received = 0;
      let read = 0;
      for (const row of s.group) {
        received += receivedBySender.get(row.senderId) ?? 0;
        read += readBySender.get(row.senderId)?.size ?? 0;
      }
      const openRate = received > 0 ? read / received : 0;
      const costPerReadCents = read > 0 ? Math.round(s.monthlyPriceCents / read) : null;
      return {
        subscriptionId: s.id,
        senderId: s.senderId,
        senderName: s.senderName,
        monthlyPriceCents: s.monthlyPriceCents,
        openRate,
        costPerReadCents,
        issuesReceivedLast30Days: received,
      };
    })
    .filter((c) => c.issuesReceivedLast30Days > 0 && c.openRate < CANCEL_OPEN_RATE_MAX)
    .sort((a, b) => a.openRate - b.openRate || b.monthlyPriceCents - a.monthlyPriceCents)
    .slice(0, CANCEL_CANDIDATE_LIMIT);
}

export interface SavingsSummary {
  totalSavedCents: number;
  cancelCount: number;
}

/** Cumulative savings from cancelling paid subs (Task 6.3). */
export async function getSavings(
  deps: SubscriptionsListDependencies,
  userId: string,
): Promise<SavingsSummary> {
  const agg = await deps.prisma.userSaving.aggregate({
    where: { userId },
    _sum: { monthlyPriceCents: true },
    _count: { _all: true },
  });
  return {
    totalSavedCents: agg._sum.monthlyPriceCents ?? 0,
    cancelCount: agg._count._all,
  };
}

/**
 * Record a cumulative saving when a user cancels a *paid* subscription (Task
 * 6.3). Called from the unsubscribe cascade. Idempotent per (userId, senderId)
 * — re-firing the cascade for the same sender never double-counts, and the
 * first-recorded price is kept. No-op for free subs or a foreign subscription.
 */
export async function recordSubscriptionCancellationSaving(
  deps: SubscriptionsListDependencies,
  userId: string,
  subscriptionId: string,
): Promise<void> {
  const sub = await deps.prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: {
      userId: true,
      senderId: true,
      costCentsOverride: true,
      sender: { select: { costCents: true } },
    },
  });
  if (!sub || sub.userId !== userId) return;
  const monthlyPriceCents = sub.costCentsOverride ?? sub.sender.costCents ?? 0;
  if (monthlyPriceCents <= 0) return;

  await deps.prisma.userSaving.upsert({
    where: { userId_senderId: { userId, senderId: sub.senderId } },
    create: { userId, senderId: sub.senderId, monthlyPriceCents },
    update: {},
  });
}
