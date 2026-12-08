import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';
const DAY = 24 * 60 * 60 * 1000;

let prisma: PrismaClient;
let app: FastifyInstance;
let tier1Fetch: typeof fetch;

function rand(): string {
  return Math.random().toString(36).slice(2);
}

function fakeQueue() {
  const jobs: Array<{ name: string; data: unknown; opts: unknown }> = [];
  return {
    jobs,
    add: async (name: string, data: unknown, opts: unknown) => {
      jobs.push({ name, data, opts });
    },
  };
}

async function freshUser(): Promise<{ cookie: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email: `u-${rand()}@example.com`, password: 'strong-pw-1234' },
  });
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
  const body = res.json() as { user: { id: string } };
  return { cookie: `${SESSION_COOKIE}=${session!.value}`, userId: body.user.id };
}

async function makeSender(costCents: number | null): Promise<string> {
  const s = await prisma.newsletterSender.create({
    data: {
      fromEmail: `s-${rand()}@x.com`,
      fromName: `Sender ${rand()}`,
      domain: 'x.com',
      costCents,
    },
  });
  return s.id;
}

async function subscribe(
  userId: string,
  senderId: string,
  opts: { createdDaysAgo?: number; unsubscribable?: boolean } = {},
): Promise<string> {
  const sub = await prisma.subscription.create({
    data: {
      userId,
      senderId,
      status: 'ACTIVE',
      ...(opts.createdDaysAgo !== undefined
        ? { createdAt: new Date(Date.now() - opts.createdDaysAgo * DAY) }
        : {}),
      ...(opts.unsubscribable
        ? { listUnsubscribeHttp: 'https://x.com/unsub', listUnsubscribePost: true }
        : {}),
    },
  });
  return sub.id;
}

/** Create `count` issues for a sender received `daysAgo` days ago; return ids. */
async function addIssues(senderId: string, count: number, daysAgo: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId,
        subject: `Issue ${rand()}`,
        htmlStorageKey: `k/${rand()}`,
        receivedAt: new Date(Date.now() - daysAgo * DAY + i * 1000),
      },
    });
    ids.push(issue.id);
  }
  return ids;
}

async function readIssues(userId: string, issueIds: string[], daysAgo: number): Promise<void> {
  for (const issueId of issueIds) {
    await prisma.userIssueEvent.create({
      data: {
        userId,
        issueId,
        eventType: 'READ',
        occurredAt: new Date(Date.now() - daysAgo * DAY),
      },
    });
  }
}

beforeAll(async () => {
  prisma = await setupTestDb();
});

afterAll(async () => {
  await app?.close();
  await teardownTestDb();
});

beforeEach(async () => {
  await app?.close();
  tier1Fetch = vi.fn(async () => new Response('ok', { status: 200 })) as unknown as typeof fetch;
  app = await createTestServer({
    prisma,
    unsubscribe: {
      emailSendQueue: fakeQueue(),
      unsubCheckQueue: fakeQueue(),
      playwrightQueue: fakeQueue(),
      fetchImpl: (...args: Parameters<typeof fetch>) => tier1Fetch(...args),
    },
  });
  await prisma.userSaving.deleteMany();
  await prisma.userIssueEvent.deleteMany();
  await prisma.newsletterIssue.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.newsletterSender.deleteMany();
  await prisma.user.deleteMany();
});

describe('GET /subscriptions/summary', () => {
  it('requires auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/subscriptions/summary' });
    expect(res.statusCode).toBe(401);
  });

  it('returns this/last month totals, counts, and best + worst value', async () => {
    const { cookie, userId } = await freshUser();

    // A: $10/mo, 6 issues, all read -> cpr = round(1000*3/6) = 500 (best value).
    const a = await makeSender(1000);
    await subscribe(userId, a, { createdDaysAgo: 100 });
    const aIssues = await addIssues(a, 6, 20);
    await readIssues(userId, aIssues, 20);

    // B: $20/mo, 6 issues, 2 read -> cpr = round(2000*3/2) = 3000 (worst value).
    const b = await makeSender(2000);
    await subscribe(userId, b, { createdDaysAgo: 100 });
    const bIssues = await addIssues(b, 6, 20);
    await readIssues(userId, bIssues.slice(0, 2), 20);

    // C: free.
    const c = await makeSender(0);
    await subscribe(userId, c, { createdDaysAgo: 100 });
    await addIssues(c, 2, 20);

    const res = await app.inject({
      method: 'GET',
      url: '/subscriptions/summary',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      totalMonthlyCents: 3000,
      lastMonthTotalCents: 3000,
      paidCount: 2,
      freeCount: 1,
      bestValue: { costPerReadCents: 500 },
      worstValue: { costPerReadCents: 3000 },
    });
  });

  it('returns null best/worst value when there are no paid reads', async () => {
    const { cookie, userId } = await freshUser();
    const free = await makeSender(0);
    await subscribe(userId, free, { createdDaysAgo: 100 });

    const res = await app.inject({
      method: 'GET',
      url: '/subscriptions/summary',
      headers: { cookie },
    });
    const body = res.json();
    expect(body.bestValue).toBeNull();
    expect(body.worstValue).toBeNull();
    expect(body.paidCount).toBe(0);
    expect(body.freeCount).toBe(1);
  });
});

describe('GET /subscriptions/cancel-candidates', () => {
  it('surfaces only paid, established, barely-read subs (worst first, max 3)', async () => {
    const { cookie, userId } = await freshUser();

    // X: paid, 90d old, 4 issues in 30d, 0 reads -> openRate 0 (candidate, cpr null).
    const x = await makeSender(1500);
    await subscribe(userId, x, { createdDaysAgo: 90 });
    await addIssues(x, 4, 10);

    // Y: paid, 90d old, 5 issues in 30d, 1 read -> openRate 0.2 (candidate, cpr 500).
    const y = await makeSender(500);
    await subscribe(userId, y, { createdDaysAgo: 90 });
    const yIssues = await addIssues(y, 5, 10);
    await readIssues(userId, yIssues.slice(0, 1), 10);

    // Z1: too new (30d < 60d tenure).
    const z1 = await makeSender(800);
    await subscribe(userId, z1, { createdDaysAgo: 30 });
    await addIssues(z1, 4, 10);

    // Z2: well-read (open rate 100%).
    const z2 = await makeSender(900);
    await subscribe(userId, z2, { createdDaysAgo: 90 });
    const z2Issues = await addIssues(z2, 4, 10);
    await readIssues(userId, z2Issues, 10);

    // Z3: free.
    const z3 = await makeSender(0);
    await subscribe(userId, z3, { createdDaysAgo: 90 });
    await addIssues(z3, 4, 10);

    // Z4: paid but nothing delivered in the last 30 days.
    const z4 = await makeSender(700);
    await subscribe(userId, z4, { createdDaysAgo: 90 });
    await addIssues(z4, 3, 45);

    const res = await app.inject({
      method: 'GET',
      url: '/subscriptions/cancel-candidates',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    const { candidates } = res.json();
    expect(candidates.map((c: { senderId: string }) => c.senderId)).toEqual([x, y]);
    expect(candidates[0]).toMatchObject({
      senderId: x,
      monthlyPriceCents: 1500,
      openRate: 0,
      costPerReadCents: null,
      issuesReceivedLast30Days: 4,
    });
    expect(candidates[1]).toMatchObject({
      senderId: y,
      monthlyPriceCents: 500,
      openRate: 0.2,
      costPerReadCents: 500,
    });
  });
});

describe('GET /subscriptions/savings + cancellation ledger', () => {
  it('starts at zero, records paid cancellations, ignores free ones, and is idempotent', async () => {
    const { cookie, userId } = await freshUser();
    const paid = await makeSender(1200);
    const paidSub = await subscribe(userId, paid, { unsubscribable: true });
    const free = await makeSender(0);
    const freeSub = await subscribe(userId, free, { unsubscribable: true });

    const zero = await app.inject({
      method: 'GET',
      url: '/subscriptions/savings',
      headers: { cookie },
    });
    expect(zero.json()).toEqual({ totalSavedCents: 0, cancelCount: 0 });

    // Cancel the paid sub -> tier 1 success, ledger records $12.
    const unsub = await app.inject({
      method: 'POST',
      url: `/subscriptions/${paidSub}/unsubscribe`,
      headers: { cookie },
    });
    expect(unsub.statusCode).toBe(200);
    const afterPaid = await app.inject({
      method: 'GET',
      url: '/subscriptions/savings',
      headers: { cookie },
    });
    expect(afterPaid.json()).toEqual({ totalSavedCents: 1200, cancelCount: 1 });

    // Cancelling a free sub adds nothing.
    await app.inject({
      method: 'POST',
      url: `/subscriptions/${freeSub}/unsubscribe`,
      headers: { cookie },
    });
    const afterFree = await app.inject({
      method: 'GET',
      url: '/subscriptions/savings',
      headers: { cookie },
    });
    expect(afterFree.json()).toEqual({ totalSavedCents: 1200, cancelCount: 1 });

    // Re-firing the cascade for the same sender must not double-count.
    await app.inject({
      method: 'POST',
      url: `/subscriptions/${paidSub}/unsubscribe`,
      headers: { cookie },
    });
    const afterRepeat = await app.inject({
      method: 'GET',
      url: '/subscriptions/savings',
      headers: { cookie },
    });
    expect(afterRepeat.json()).toEqual({ totalSavedCents: 1200, cancelCount: 1 });
  });
});
