import { describe, expect, it } from 'vitest';
import { listSubscriptionsWithCost } from '../../src/services/subscriptions-service.js';

// Lightweight in-memory shim. Only stubs the Prisma surface that
// listSubscriptionsWithCost touches — anything else throws so the test
// fails loudly if we add a new call.
interface Sub {
  id: string;
  status: 'ACTIVE' | 'PAUSED' | 'UNSUBSCRIBED';
  senderId: string;
  costCentsOverride: number | null;
  createdAt: Date;
  updatedAt: Date;
  sender: {
    id: string;
    fromName: string;
    domain: string;
    category: string | null;
    costCents: number | null;
  };
}

interface Issue {
  id: string;
  senderId: string;
  receivedAt: Date;
}

interface ReadEvent {
  issueId: string;
  senderId: string;
  occurredAt: Date;
}

function fakePrisma(opts: { subs: Sub[]; issues: Issue[]; readEvents: ReadEvent[] }) {
  return {
    subscription: {
      findMany: async (args: {
        where: { userId: string; status: { not: string } };
        orderBy?: unknown;
      }) => {
        return opts.subs.filter((s) => s.status !== args.where.status.not);
      },
    },
    newsletterIssue: {
      groupBy: async (args: {
        where: { senderId: { in: string[] }; receivedAt: { gte: Date } };
      }) => {
        const ids = new Set(args.where.senderId.in);
        const byId = new Map<string, number>();
        for (const iss of opts.issues) {
          if (!ids.has(iss.senderId)) continue;
          if (iss.receivedAt < args.where.receivedAt.gte) continue;
          byId.set(iss.senderId, (byId.get(iss.senderId) ?? 0) + 1);
        }
        return Array.from(byId.entries()).map(([senderId, count]) => ({
          senderId,
          _count: { _all: count },
        }));
      },
      findMany: async (args: {
        where: { senderId: { in: string[] }; receivedAt: { gte: Date } };
      }) => {
        const ids = new Set(args.where.senderId.in);
        return opts.issues
          .filter((i) => ids.has(i.senderId) && i.receivedAt >= args.where.receivedAt.gte)
          .map((i) => ({ id: i.id, senderId: i.senderId }));
      },
    },
    userIssueEvent: {
      findMany: async (args: {
        where: {
          userId: string;
          eventType: string;
          occurredAt?: { gte: Date };
          issueId?: { in: string[] };
          issue?: { senderId: { in: string[] } };
        };
      }) => {
        return opts.readEvents
          .filter((e) => {
            if (args.where.occurredAt && e.occurredAt < args.where.occurredAt.gte) return false;
            if (args.where.issueId && !args.where.issueId.in.includes(e.issueId)) return false;
            if (args.where.issue && !args.where.issue.senderId.in.includes(e.senderId))
              return false;
            return true;
          })
          .map((e) => ({ issueId: e.issueId, issue: { senderId: e.senderId } }));
      },
    },
  } as unknown as Parameters<typeof listSubscriptionsWithCost>[0]['prisma'];
}

const NOW = new Date('2026-05-29T00:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

describe('listSubscriptionsWithCost', () => {
  it('returns an empty payload when the user has no subscriptions', async () => {
    const prisma = fakePrisma({ subs: [], issues: [], readEvents: [] });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    expect(res.subscriptions).toEqual([]);
    expect(res.totalMonthlyCostCents).toBe(0);
    expect(res.paidCount).toBe(0);
    expect(res.freeCount).toBe(0);
    expect(res.monthlySpendHistory).toHaveLength(12);
    expect(res.categories).toEqual([]);
  });

  it('computes cost-per-read normalised to a monthly figure', async () => {
    const sub: Sub = {
      id: 'sub1',
      status: 'ACTIVE',
      senderId: 'sender1',
      costCentsOverride: null,
      createdAt: daysAgo(180),
      updatedAt: daysAgo(180),
      sender: {
        id: 'sender1',
        fromName: 'Daily Word',
        domain: 'dw.com',
        category: 'news',
        costCents: 1500,
      },
    };
    // Received 20 issues in last 90 days, read 5 of them.
    const issues: Issue[] = Array.from({ length: 20 }, (_, i) => ({
      id: `iss${i}`,
      senderId: 'sender1',
      receivedAt: daysAgo(10 + i * 2),
    }));
    const readEvents: ReadEvent[] = issues.slice(0, 5).map((iss) => ({
      issueId: iss.id,
      senderId: 'sender1',
      occurredAt: iss.receivedAt,
    }));
    const prisma = fakePrisma({ subs: [sub], issues, readEvents });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    const row = res.subscriptions[0];
    expect(row?.issuesReceivedLast90Days).toBe(20);
    expect(row?.issuesReadLast90Days).toBe(5);
    expect(row?.readRate).toBeCloseTo(0.25, 5);
    // 1500 cents/mo × (90/30) months in window / 5 reads = 900 cents/read
    expect(row?.costPerReadCents).toBe(900);
  });

  it('treats free subs as zero cost and null cost-per-read', async () => {
    const sub: Sub = {
      id: 'sub2',
      status: 'ACTIVE',
      senderId: 'free1',
      costCentsOverride: null,
      createdAt: daysAgo(60),
      updatedAt: daysAgo(60),
      sender: {
        id: 'free1',
        fromName: 'Free Weekly',
        domain: 'fw.com',
        category: 'tech',
        costCents: null,
      },
    };
    const prisma = fakePrisma({ subs: [sub], issues: [], readEvents: [] });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    expect(res.subscriptions[0]?.monthlyCostCents).toBe(0);
    expect(res.subscriptions[0]?.costPerReadCents).toBe(null);
    expect(res.freeCount).toBe(1);
    expect(res.paidCount).toBe(0);
    expect(res.totalMonthlyCostCents).toBe(0);
  });

  it('honours costCentsOverride over sender default', async () => {
    const sub: Sub = {
      id: 'sub3',
      status: 'ACTIVE',
      senderId: 'override1',
      costCentsOverride: 2999,
      createdAt: daysAgo(45),
      updatedAt: daysAgo(45),
      sender: {
        id: 'override1',
        fromName: 'Heavy',
        domain: 'h.com',
        category: 'finance',
        costCents: 999,
      },
    };
    const prisma = fakePrisma({ subs: [sub], issues: [], readEvents: [] });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    expect(res.subscriptions[0]?.monthlyCostCents).toBe(2999);
    expect(res.totalMonthlyCostCents).toBe(2999);
  });

  it('counts unread last 30 days from issues received but not read in that window', async () => {
    const sub: Sub = {
      id: 'sub4',
      status: 'ACTIVE',
      senderId: 'recent1',
      costCentsOverride: null,
      createdAt: daysAgo(120),
      updatedAt: daysAgo(120),
      sender: {
        id: 'recent1',
        fromName: 'Weekly',
        domain: 'w.com',
        category: 'news',
        costCents: 500,
      },
    };
    const issues: Issue[] = [
      { id: 'a', senderId: 'recent1', receivedAt: daysAgo(5) },
      { id: 'b', senderId: 'recent1', receivedAt: daysAgo(10) },
      { id: 'c', senderId: 'recent1', receivedAt: daysAgo(15) },
      { id: 'd', senderId: 'recent1', receivedAt: daysAgo(40) }, // outside 30d
    ];
    const readEvents: ReadEvent[] = [{ issueId: 'a', senderId: 'recent1', occurredAt: daysAgo(4) }];
    const prisma = fakePrisma({ subs: [sub], issues, readEvents });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    expect(res.subscriptions[0]?.issuesUnreadLast30Days).toBe(2);
  });

  it('returns 12 months of spend history with the current month last', async () => {
    const sub: Sub = {
      id: 'long',
      status: 'ACTIVE',
      senderId: 'long1',
      costCentsOverride: null,
      createdAt: new Date(Date.UTC(2025, 0, 15)),
      updatedAt: new Date(Date.UTC(2025, 0, 15)),
      sender: {
        id: 'long1',
        fromName: 'Long Runner',
        domain: 'l.com',
        category: 'news',
        costCents: 1000,
      },
    };
    const prisma = fakePrisma({ subs: [sub], issues: [], readEvents: [] });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    expect(res.monthlySpendHistory).toHaveLength(12);
    expect(res.monthlySpendHistory[11]?.monthIso).toBe('2026-05');
    expect(res.monthlySpendHistory[0]?.monthIso).toBe('2025-06');
    expect(res.monthlySpendHistory[11]?.totalCents).toBe(1000);
  });

  it('excludes unsubscribed subscriptions from the list', async () => {
    const subs: Sub[] = [
      {
        id: 'live',
        status: 'ACTIVE',
        senderId: 's1',
        costCentsOverride: null,
        createdAt: daysAgo(30),
        updatedAt: daysAgo(30),
        sender: {
          id: 's1',
          fromName: 'Alive',
          domain: 'a.com',
          category: 'news',
          costCents: 700,
        },
      },
      {
        id: 'dead',
        status: 'UNSUBSCRIBED',
        senderId: 's2',
        costCentsOverride: null,
        createdAt: daysAgo(30),
        updatedAt: daysAgo(30),
        sender: {
          id: 's2',
          fromName: 'Dead',
          domain: 'd.com',
          category: 'news',
          costCents: 700,
        },
      },
    ];
    const prisma = fakePrisma({ subs, issues: [], readEvents: [] });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    expect(res.subscriptions.map((s) => s.id)).toEqual(['live']);
  });

  it('returns a sorted, unique list of categories', async () => {
    const subs: Sub[] = [
      {
        id: 'a',
        status: 'ACTIVE',
        senderId: 'sa',
        costCentsOverride: null,
        createdAt: daysAgo(30),
        updatedAt: daysAgo(30),
        sender: {
          id: 'sa',
          fromName: 'A',
          domain: 'a.com',
          category: 'news',
          costCents: null,
        },
      },
      {
        id: 'b',
        status: 'ACTIVE',
        senderId: 'sb',
        costCentsOverride: null,
        createdAt: daysAgo(30),
        updatedAt: daysAgo(30),
        sender: {
          id: 'sb',
          fromName: 'B',
          domain: 'b.com',
          category: 'finance',
          costCents: null,
        },
      },
      {
        id: 'c',
        status: 'ACTIVE',
        senderId: 'sc',
        costCentsOverride: null,
        createdAt: daysAgo(30),
        updatedAt: daysAgo(30),
        sender: {
          id: 'sc',
          fromName: 'C',
          domain: 'c.com',
          category: 'news',
          costCents: null,
        },
      },
    ];
    const prisma = fakePrisma({ subs, issues: [], readEvents: [] });
    const res = await listSubscriptionsWithCost({ prisma, now: () => NOW }, 'u1');
    expect(res.categories).toEqual(['finance', 'news']);
  });
});
