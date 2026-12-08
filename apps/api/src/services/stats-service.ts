import { type PrismaClient, SubscriptionStatus, UserIssueEventType } from '@prisma/client';
import type { ReadingHabits, SpendOverview, StatsResponse, TopSender } from '../schemas/stats.js';

const SPARKLINE_WEEKS = 12;

// The app treats both OPENED and READ as evidence an issue was read (the
// inbox derives state 'read' from either — see issues-service EVENT_TO_STATE).
// The web reader only emits OPENED, so aggregations must accept both.
const READ_EVENT_TYPES = [UserIssueEventType.READ, UserIssueEventType.OPENED];

export interface StatsDependencies {
  prisma: PrismaClient;
  now?: () => Date;
}

function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

function startOfDayUTC(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

async function computeSpend(prisma: PrismaClient, userId: string): Promise<SpendOverview> {
  const subs = await prisma.subscription.findMany({
    where: { userId, status: SubscriptionStatus.ACTIVE },
    select: {
      senderId: true,
      costCentsOverride: true,
      sender: { select: { fromName: true, costCents: true } },
    },
  });

  let paidMonthlyCostCents = 0;
  let paidCount = 0;
  let freeCount = 0;
  const breakdown: SpendOverview['breakdown'] = [];

  for (const sub of subs) {
    const cost = sub.costCentsOverride ?? sub.sender.costCents ?? 0;
    if (cost > 0) {
      paidCount += 1;
      paidMonthlyCostCents += cost;
      breakdown.push({
        senderId: sub.senderId,
        senderName: sub.sender.fromName,
        monthlyCostCents: cost,
      });
    } else {
      freeCount += 1;
    }
  }

  breakdown.sort((a, b) => b.monthlyCostCents - a.monthlyCostCents);

  return {
    totalMonthlyCostCents: paidMonthlyCostCents,
    paidMonthlyCostCents,
    paidCount,
    freeCount,
    breakdown,
  };
}

async function computeReading(
  prisma: PrismaClient,
  userId: string,
  now: Date,
): Promise<ReadingHabits> {
  const monthStart = startOfMonth(now);

  const monthEvents = await prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: { in: READ_EVENT_TYPES },
      occurredAt: { gte: monthStart },
    },
    select: { issueId: true, readingSeconds: true },
  });

  const issuesReadThisMonth = new Set(monthEvents.map((e) => e.issueId)).size;
  const totals = monthEvents.reduce(
    (acc, e) => {
      if (typeof e.readingSeconds === 'number') {
        acc.sum += e.readingSeconds;
        acc.count += 1;
      }
      return acc;
    },
    { sum: 0, count: 0 },
  );
  const averageReadTimeSeconds = totals.count > 0 ? Math.round(totals.sum / totals.count) : null;

  // Streaks: pull last 90 days of read events.
  const since = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const readEvents = await prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: { in: READ_EVENT_TYPES },
      occurredAt: { gte: since },
    },
    select: { occurredAt: true },
  });

  const daySet = new Set<number>();
  for (const e of readEvents) {
    daySet.add(startOfDayUTC(e.occurredAt).getTime());
  }
  const sortedDays = [...daySet].sort((a, b) => a - b);

  let longest = 0;
  let run = 0;
  let prev: number | null = null;
  for (const day of sortedDays) {
    if (prev !== null && day - prev === 24 * 60 * 60 * 1000) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longest) longest = run;
    prev = day;
  }

  const today = startOfDayUTC(now).getTime();
  let current = 0;
  for (let d = today; ; d -= 24 * 60 * 60 * 1000) {
    if (daySet.has(d)) {
      current += 1;
    } else {
      // allow today to be missing if streak runs to yesterday
      if (d === today && current === 0) continue;
      break;
    }
  }

  return {
    issuesReadThisMonth,
    averageReadTimeSeconds,
    longestStreakDays: longest,
    currentStreakDays: current,
  };
}

async function computeTopSenders(
  prisma: PrismaClient,
  userId: string,
  now: Date,
  limit: number,
): Promise<TopSender[]> {
  // Window for sparkline: last SPARKLINE_WEEKS weeks ending today.
  const sparkStart = new Date(now.getTime() - SPARKLINE_WEEKS * 7 * 24 * 60 * 60 * 1000);

  const events = await prisma.userIssueEvent.findMany({
    where: {
      userId,
      eventType: { in: READ_EVENT_TYPES },
      occurredAt: { gte: sparkStart },
    },
    orderBy: { occurredAt: 'asc' },
    select: {
      issueId: true,
      occurredAt: true,
      readingSeconds: true,
      issue: {
        select: { senderId: true, sender: { select: { fromName: true, fromEmail: true } } },
      },
    },
  });

  interface Agg {
    senderId: string;
    senderName: string;
    fromEmail: string;
    totalReadingSeconds: number;
    issues: Set<string>;
    weeks: number[];
  }
  const bySender = new Map<string, Agg>();

  for (const e of events) {
    const senderId = e.issue.senderId;
    let agg = bySender.get(senderId);
    if (!agg) {
      agg = {
        senderId,
        senderName: e.issue.sender.fromName,
        fromEmail: e.issue.sender.fromEmail,
        totalReadingSeconds: 0,
        issues: new Set(),
        weeks: Array(SPARKLINE_WEEKS).fill(0),
      };
      bySender.set(senderId, agg);
    }
    agg.totalReadingSeconds += e.readingSeconds ?? 0;
    // An issue can carry several read events (OPENED on open, READ on close);
    // count it once, at its earliest event (events are ordered ascending).
    if (!agg.issues.has(e.issueId)) {
      agg.issues.add(e.issueId);
      const weekIdx = Math.min(
        SPARKLINE_WEEKS - 1,
        Math.max(
          0,
          Math.floor((e.occurredAt.getTime() - sparkStart.getTime()) / (7 * 24 * 60 * 60 * 1000)),
        ),
      );
      agg.weeks[weekIdx]! += 1;
    }
  }

  const ranked = [...bySender.values()]
    .sort((a, b) => b.totalReadingSeconds - a.totalReadingSeconds)
    .slice(0, limit);

  return ranked.map((agg) => ({
    senderId: agg.senderId,
    senderName: agg.senderName,
    fromEmail: agg.fromEmail,
    totalReadingSeconds: agg.totalReadingSeconds,
    issuesRead: agg.issues.size,
    sparkline: agg.weeks,
  }));
}

export async function getStats(deps: StatsDependencies, userId: string): Promise<StatsResponse> {
  const now = (deps.now ?? (() => new Date()))();
  const [spend, reading, topSenders] = await Promise.all([
    computeSpend(deps.prisma, userId),
    computeReading(deps.prisma, userId, now),
    computeTopSenders(deps.prisma, userId, now, 10),
  ]);
  const hasAnyData =
    spend.paidCount + spend.freeCount > 0 ||
    reading.issuesReadThisMonth > 0 ||
    topSenders.length > 0;
  return { spend, reading, topSenders, hasAnyData };
}
