import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { type PrismaClient, UserIssueEventType } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

/**
 * Keeping an edition — the durable half of "saved".
 *
 * The case that gives the feature its reason to exist is the last one here: an
 * edition that is kept and then archived stays kept, where a `SAVED` event
 * would have been silently overwritten by the archive.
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
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE)!;
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie: session.value };
}

describe('library (keep) routes', () => {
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
    await prisma.libraryItem.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  let seq = 0;
  async function seedIssue(
    userId: string,
    opts: { subject: string; subscribe?: boolean } = { subject: 'An edition' },
  ): Promise<string> {
    const suffix = `k${(seq += 1)}`;
    const sender = await prisma.newsletterSender.create({
      data: {
        fromName: `Letter ${suffix}`,
        fromEmail: `editor+${suffix}@keep.test`,
        domain: 'keep.test',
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
        receivedAt: new Date('2026-05-01'),
      },
    });
    return issue.id;
  }

  const keep = (cookie: string, id: string) =>
    app.inject({
      method: 'POST',
      url: `/issues/${id}/library`,
      cookies: { [SESSION_COOKIE]: cookie },
    });
  const unkeep = (cookie: string, id: string) =>
    app.inject({
      method: 'DELETE',
      url: `/issues/${id}/library`,
      cookies: { [SESSION_COOKIE]: cookie },
    });
  const shelf = async (cookie: string) => {
    const res = await app.inject({
      method: 'GET',
      url: '/issues/library',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    return (res.json() as { items: { id: string; subject: string; keptAt: string }[] }).items;
  };

  it('keeps an edition and lists it on the shelf', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'keep@keep.test');
    const id = await seedIssue(userId, { subject: 'Worth keeping' });
    expect((await keep(cookie, id)).statusCode).toBe(200);

    const items = await shelf(cookie);
    expect(items.map((i) => i.subject)).toEqual(['Worth keeping']);
    expect(items[0]!.keptAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('survives an archive, which is the whole point', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'durable@keep.test');
    const id = await seedIssue(userId, { subject: 'Kept then archived' });
    await keep(cookie, id);
    // A SAVED event would be silently overwritten here — `deriveState` returns
    // the newest lifecycle event, so archiving un-saves. Keeping must not care.
    await prisma.userIssueEvent.create({
      data: {
        userId,
        issueId: id,
        eventType: UserIssueEventType.ARCHIVED,
        occurredAt: new Date(),
      },
    });

    expect((await shelf(cookie)).map((i) => i.subject)).toEqual(['Kept then archived']);
  });

  it('is idempotent, and a second keep does not refile it to the top', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'idem@keep.test');
    const first = await seedIssue(userId, { subject: 'First' });
    const second = await seedIssue(userId, { subject: 'Second' });
    await keep(cookie, first);
    await keep(cookie, second);
    const before = await shelf(cookie);

    expect((await keep(cookie, first)).statusCode).toBe(200);
    const after = await shelf(cookie);
    // Re-filing is not a new decision, so the order must not change.
    expect(after.map((i) => i.subject)).toEqual(before.map((i) => i.subject));
    expect(await prisma.libraryItem.count()).toBe(2);
  });

  it('un-keeps, which is what undo calls', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'undo@keep.test');
    const id = await seedIssue(userId);
    await keep(cookie, id);
    const res = await unkeep(cookie, id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ removed: true });
    expect(await shelf(cookie)).toEqual([]);
  });

  it('lets undo run even after the reader unsubscribed', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'unsubundo@keep.test');
    const id = await seedIssue(userId);
    await keep(cookie, id);
    await prisma.subscription.deleteMany({ where: { userId } });
    // Gating the delete on readability would strand the row with no way back.
    expect((await unkeep(cookie, id)).statusCode).toBe(200);
    expect(await prisma.libraryItem.count()).toBe(0);
  });

  it('orders the shelf newest kept first', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'order@keep.test');
    const a = await seedIssue(userId, { subject: 'Filed first' });
    const b = await seedIssue(userId, { subject: 'Filed second' });
    await keep(cookie, a);
    await keep(cookie, b);
    expect((await shelf(cookie)).map((i) => i.subject)).toEqual(['Filed second', 'Filed first']);
  });

  it('404s an edition the reader has no subscription to', async () => {
    const { userId, cookie } = await registerAndLogin(app, 'nosub@keep.test');
    const id = await seedIssue(userId, { subject: 'Not mine', subscribe: false });
    // 404, not 403 — a 403 confirms the edition exists.
    expect((await keep(cookie, id)).statusCode).toBe(404);
    expect(await prisma.libraryItem.count()).toBe(0);
  });

  it('404s an unknown edition', async () => {
    const { cookie } = await registerAndLogin(app, 'ghost@keep.test');
    expect((await keep(cookie, 'does-not-exist')).statusCode).toBe(404);
  });

  it("does not show another reader's kept edition from a publication both read", async () => {
    // The sharp case. When the two readers subscribe to *different* senders,
    // `buildIssueListItems`' subscription check hides a missing `userId` scope
    // on the shelf query, so that test passes even if the scope is dropped.
    // Sharing a sender removes that cover: only `where: { userId }` keeps this
    // from listing someone else's decision.
    const mine = await registerAndLogin(app, 'sharedreader@keep.test');
    const theirs = await registerAndLogin(app, 'sharedwriter@keep.test');
    const sender = await prisma.newsletterSender.create({
      data: { fromName: 'Shared Letter', fromEmail: 'ed@shared.test', domain: 'shared.test' },
    });
    await prisma.subscription.create({ data: { userId: mine.userId, senderId: sender.id } });
    await prisma.subscription.create({ data: { userId: theirs.userId, senderId: sender.id } });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'One edition, two readers',
        htmlStorageKey: 'k',
        receivedAt: new Date('2026-05-02'),
      },
    });

    await keep(theirs.cookie, issue.id);

    expect(await shelf(mine.cookie)).toEqual([]);
    expect((await shelf(theirs.cookie)).map((i) => i.subject)).toEqual([
      'One edition, two readers',
    ]);
  });

  it("never lets one reader keep or read another's", async () => {
    const mine = await registerAndLogin(app, 'a@keep.test');
    const theirs = await registerAndLogin(app, 'b@keep.test');
    const id = await seedIssue(theirs.userId, { subject: 'Theirs' });
    await keep(theirs.cookie, id);

    expect(await shelf(mine.cookie)).toEqual([]);
    // Deleting someone else's row must not touch it.
    expect((await unkeep(mine.cookie, id)).json()).toEqual({ removed: false });
    expect((await shelf(theirs.cookie)).map((i) => i.subject)).toEqual(['Theirs']);
  });

  it('requires a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/issues/library' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/issues/x/library' })).statusCode).toBe(401);
  });

  it('is not swallowed by the /issues/:id route', async () => {
    const { cookie } = await registerAndLogin(app, 'routing@keep.test');
    const res = await app.inject({
      method: 'GET',
      url: '/issues/library',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toHaveProperty('items');
  });
});
