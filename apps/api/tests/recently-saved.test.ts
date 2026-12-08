import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { type PrismaClient, UserIssueEventType } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

/**
 * `GET /issues/recently-saved` — what backs the Recently saved rail on Home.
 *
 * The cases that matter are the ones the existing `filter: 'saved'` list gets
 * wrong, plus the two rules inherited from the weekly saved email: dedupe on a
 * repeated save, and a later archive cancelling a save *by timestamp*.
 */
async function registerAndLogin(
  app: FastifyInstance,
  email: string,
): Promise<{ userId: string; cookie: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!session) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie: session.value };
}

describe('GET /issues/recently-saved', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  let seq = 0;
  /** An edition from a subscribed sender. `receivedAt` is independent of saves. */
  async function seedIssue(
    userId: string,
    opts: { subject: string; receivedAt: Date; subscribe?: boolean; mutedVariant?: boolean },
  ): Promise<string> {
    const suffix = `s${(seq += 1)}`;
    const sender = await prisma.newsletterSender.create({
      data: {
        fromName: `Letter ${suffix}`,
        fromEmail: `editor+${suffix}@saved.test`,
        domain: 'saved.test',
      },
    });
    if (opts.subscribe !== false) {
      await prisma.subscription.create({ data: { userId, senderId: sender.id } });
    }
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: opts.subject,
        htmlStorageKey: 'k',
        receivedAt: opts.receivedAt,
        ...(opts.mutedVariant ? { mutedVariant: true } : {}),
      },
    });
    return issue.id;
  }

  function event(userId: string, issueId: string, type: UserIssueEventType, at: Date) {
    return prisma.userIssueEvent.create({
      data: { userId, issueId, eventType: type, occurredAt: at },
    });
  }

  async function fetchRail(cookie: string, query = '') {
    const res = await app.inject({
      method: 'GET',
      url: `/issues/recently-saved${query}`,
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { items: { subject: string; savedAt: string }[] }).items;
  }

  const T = (iso: string) => new Date(iso);

  it('orders by when it was SAVED, not by when it arrived', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'order@saved.test');
    // "Old" arrived long ago but was saved most recently. Ordered by
    // receivedAt — which is what `filter:'saved'` does — it would come last.
    const old = await seedIssue(userId, { subject: 'Old arrival', receivedAt: T('2026-01-01') });
    const fresh = await seedIssue(userId, {
      subject: 'Fresh arrival',
      receivedAt: T('2026-09-01'),
    });
    await event(userId, fresh, UserIssueEventType.SAVED, T('2026-09-02'));
    await event(userId, old, UserIssueEventType.SAVED, T('2026-09-03'));

    expect((await fetchRail(cookie)).map((i) => i.subject)).toEqual([
      'Old arrival',
      'Fresh arrival',
    ]);
  });

  it('reports when the save happened, which IssueListItem cannot express', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'savedat@saved.test');
    const id = await seedIssue(userId, { subject: 'Kept', receivedAt: T('2026-02-01') });
    await event(userId, id, UserIssueEventType.SAVED, T('2026-09-04T10:30:00Z'));

    const [item] = await fetchRail(cookie);
    expect(item!.savedAt).toBe('2026-09-04T10:30:00.000Z');
  });

  it('lists a repeatedly-saved edition once, at its newest save', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'dedupe@saved.test');
    const twice = await seedIssue(userId, { subject: 'Saved twice', receivedAt: T('2026-03-01') });
    const other = await seedIssue(userId, { subject: 'Saved once', receivedAt: T('2026-03-02') });
    await event(userId, twice, UserIssueEventType.SAVED, T('2026-09-01'));
    await event(userId, other, UserIssueEventType.SAVED, T('2026-09-02'));
    // The append-only log now holds two SAVED rows for the same edition.
    await event(userId, twice, UserIssueEventType.SAVED, T('2026-09-03'));

    const items = await fetchRail(cookie);
    expect(items.map((i) => i.subject)).toEqual(['Saved twice', 'Saved once']);
  });

  it('drops an edition archived after it was saved', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'archived@saved.test');
    const id = await seedIssue(userId, { subject: 'Dealt with', receivedAt: T('2026-04-01') });
    await event(userId, id, UserIssueEventType.SAVED, T('2026-09-01'));
    await event(userId, id, UserIssueEventType.ARCHIVED, T('2026-09-02'));

    expect(await fetchRail(cookie)).toEqual([]);
  });

  it('keeps an edition re-saved after being archived', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'resaved@saved.test');
    const id = await seedIssue(userId, { subject: 'Back again', receivedAt: T('2026-05-01') });
    await event(userId, id, UserIssueEventType.SAVED, T('2026-09-01'));
    await event(userId, id, UserIssueEventType.ARCHIVED, T('2026-09-02'));
    // Compared by timestamp, not by mere presence of an archive event.
    await event(userId, id, UserIssueEventType.SAVED, T('2026-09-03'));

    expect((await fetchRail(cookie)).map((i) => i.subject)).toEqual(['Back again']);
  });

  it('honours the limit, keeping the newest saves', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'limit@saved.test');
    for (let i = 1; i <= 4; i++) {
      const id = await seedIssue(userId, { subject: `Issue ${i}`, receivedAt: T('2026-06-01') });
      await event(userId, id, UserIssueEventType.SAVED, T(`2026-09-0${i}`));
    }
    expect((await fetchRail(cookie, '?limit=2')).map((i) => i.subject)).toEqual([
      'Issue 4',
      'Issue 3',
    ]);
  });

  it('never returns an edition the reader has no subscription to', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'unsub@saved.test');
    const id = await seedIssue(userId, {
      subject: 'Unsubscribed sender',
      receivedAt: T('2026-07-01'),
      subscribe: false,
    });
    await event(userId, id, UserIssueEventType.SAVED, T('2026-09-01'));

    expect(await fetchRail(cookie)).toEqual([]);
  });

  it('excludes a muted publisher variant', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'muted@saved.test');
    const id = await seedIssue(userId, {
      subject: 'Muted variant',
      receivedAt: T('2026-08-01'),
      mutedVariant: true,
    });
    await event(userId, id, UserIssueEventType.SAVED, T('2026-09-01'));

    expect(await fetchRail(cookie)).toEqual([]);
  });

  it("never leaks another reader's save", async () => {
    const mine = await registerAndLogin(app, 'mine@saved.test');
    const theirs = await registerAndLogin(app, 'theirs@saved.test');
    const id = await seedIssue(theirs.userId, {
      subject: 'Their save',
      receivedAt: T('2026-08-02'),
    });
    await event(theirs.userId, id, UserIssueEventType.SAVED, T('2026-09-01'));

    expect(await fetchRail(mine.cookie)).toEqual([]);
    expect((await fetchRail(theirs.cookie)).map((i) => i.subject)).toEqual(['Their save']);
  });

  it('requires a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/issues/recently-saved' });
    expect(res.statusCode).toBe(401);
  });

  it('is not swallowed by the /issues/:id route', async () => {
    const { cookie } = await registerAndLogin(app, 'routing@saved.test');
    // If "recently-saved" were parsed as an issue id this would 404.
    const res = await app.inject({
      method: 'GET',
      url: '/issues/recently-saved',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('items');
  });
});
