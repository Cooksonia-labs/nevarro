import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';
const URL = '/admin/delivery-metrics';

let prisma: Awaited<ReturnType<typeof setupTestDb>>;
let app: FastifyInstance;

beforeAll(async () => {
  prisma = await setupTestDb();
  app = await createTestServer({ prisma });
});

afterAll(async () => {
  await app.close();
  await teardownTestDb();
});

beforeEach(async () => {
  await prisma.newsletterIssue.deleteMany();
  await prisma.newsletterSender.deleteMany();
  await prisma.user.deleteMany();
});

async function register(email: string, admin = false) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
  const userId = (res.json() as { user: { id: string } }).user.id;
  if (admin) await prisma.user.update({ where: { id: userId }, data: { isAdmin: true } });
  return { userId, cookie };
}

async function senderId(fromEmail: string, fromName = 'A Publication') {
  const s = await prisma.newsletterSender.create({
    data: { fromEmail, fromName, domain: fromEmail.split('@')[1]! },
  });
  return s.id;
}

async function edition(opts: {
  senderId: string;
  deliveredToUserId: string | null;
  kind: 'NEWSLETTER' | 'WEB_CLIP' | 'SHARED';
  receivedAt: Date;
}) {
  await prisma.newsletterIssue.create({
    data: {
      senderId: opts.senderId,
      kind: opts.kind,
      subject: `s-${Math.random().toString(36).slice(2, 8)}`,
      htmlStorageKey: `issues/${Math.random().toString(36).slice(2)}.html`,
      receivedAt: opts.receivedAt,
      deliveredToUserId: opts.deliveredToUserId,
    },
  });
}

/**
 * Seeds exactly one row from each of the four writers of `deliveredToUserId`,
 * plus a global (NULL) edition. This is the fixture the whole suite turns on:
 * if the publisher predicate is loosened, `editionsDeliveredByPublisher` stops
 * being 1 and the assertions below fail.
 */
async function seedOneOfEachWriter(userId: string) {
  const publisher = await senderId('crew@realpublisher.com', 'Real Publication');
  const welcome = await senderId(`team+${userId}@welcome.flimsi.local`, 'The Nevarro Team');
  const clips = await senderId(`web-clips+${userId}@web-clips.flimsi.local`, 'Web clips');
  const shared = await senderId(`share+${userId}@shared.flimsi.local`, 'Shared');

  // email-ingestion-worker.js:462 — the only one that means a publisher delivered.
  await edition({
    senderId: publisher,
    deliveredToUserId: userId,
    kind: 'NEWSLETTER',
    receivedAt: new Date('2026-09-13T10:04:23Z'),
  });
  // onboarding-service.ts:161 — NEWSLETTER too; only the domain separates it.
  await edition({
    senderId: welcome,
    deliveredToUserId: userId,
    kind: 'NEWSLETTER',
    receivedAt: new Date('2026-09-12T00:00:00Z'),
  });
  // clips-service.ts:125
  await edition({
    senderId: clips,
    deliveredToUserId: userId,
    kind: 'WEB_CLIP',
    receivedAt: new Date('2026-09-11T00:00:00Z'),
  });
  // share-direct.ts:166
  await edition({
    senderId: shared,
    deliveredToUserId: userId,
    kind: 'SHARED',
    receivedAt: new Date('2026-09-10T00:00:00Z'),
  });
  // A global edition — carried for everyone, not delivered to one reader.
  await edition({
    senderId: publisher,
    deliveredToUserId: null,
    kind: 'NEWSLETTER',
    receivedAt: new Date('2026-09-09T00:00:00Z'),
  });

  return { publisher };
}

describe('GET /admin/delivery-metrics', () => {
  it('rejects an anonymous request', async () => {
    const res = await app.inject({ method: 'GET', url: URL });
    expect(res.statusCode).toBe(401);
  });

  it('rejects a signed-in non-admin with 403', async () => {
    const { cookie } = await register('reader@example.com');
    const res = await app.inject({
      method: 'GET',
      url: URL,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(res.statusCode).toBe(403);
    // The body must not leak the numbers to a non-admin.
    expect(res.body).not.toContain('editionsDeliveredByPublisher');
  });

  it('counts only the ingestion-worker rows as publisher deliveries', async () => {
    const { userId, cookie } = await register('admin@example.com', true);
    await seedOneOfEachWriter(userId);

    const res = await app.inject({
      method: 'GET',
      url: URL,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(res.statusCode).toBe(200);

    // 4 writers set the column; only 1 of them is a publisher delivery. If these
    // two numbers are ever equal on this fixture, the discriminator is gone.
    expect(res.json()).toEqual({
      editionsDeliveredByPublisher: 1,
      editionsDeliveredTotal: 4,
      lastPublisherDeliveryAt: '2026-09-13T10:04:23.000Z',
      distinctPublishersDelivered: 1,
    });
  });

  it('counts publications, not editions, as distinct publishers', async () => {
    const { userId, cookie } = await register('admin@example.com', true);
    const a = await senderId('crew@alpha.com', 'Alpha');
    const b = await senderId('crew@beta.com', 'Beta');
    for (const s of [a, a, a, b]) {
      await edition({
        senderId: s,
        deliveredToUserId: userId,
        kind: 'NEWSLETTER',
        receivedAt: new Date('2026-09-01T00:00:00Z'),
      });
    }

    const res = await app.inject({
      method: 'GET',
      url: URL,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(res.json()).toMatchObject({
      editionsDeliveredByPublisher: 4,
      distinctPublishersDelivered: 2,
    });
  });

  /**
   * The two halves of the predicate defend different things, and with today's
   * writers the domain test alone would be enough: clips and direct shares both
   * hang off synthetic per-user senders (`web-clips.flimsi.local`,
   * `shared.flimsi.local` via `ensureSharedEditionsSender`), so the domain filter
   * already excludes them and `kind` never bites.
   *
   * Verified by mutation: deleting `kind: 'NEWSLETTER'` left the rest of this
   * suite green. That makes it untested defence — so this case constructs the
   * arrangement `kind` actually exists for, a non-NEWSLETTER row hanging off a
   * **real publisher** sender. No writer produces that today; one added later
   * would be counted as a publisher delivery without this.
   */
  it('does not count a non-NEWSLETTER row even on a real publisher sender', async () => {
    const { userId, cookie } = await register('admin@example.com', true);
    const publisher = await senderId('crew@realpublisher.com', 'Real Publication');
    await edition({
      senderId: publisher,
      deliveredToUserId: userId,
      kind: 'WEB_CLIP',
      receivedAt: new Date('2026-09-13T00:00:00Z'),
    });
    await edition({
      senderId: publisher,
      deliveredToUserId: userId,
      kind: 'SHARED',
      receivedAt: new Date('2026-09-13T00:00:00Z'),
    });

    const res = await app.inject({
      method: 'GET',
      url: URL,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(res.json()).toEqual({
      editionsDeliveredByPublisher: 0,
      editionsDeliveredTotal: 2,
      lastPublisherDeliveryAt: null,
      distinctPublishersDelivered: 0,
    });
  });

  it('reports zero and a null timestamp when nothing has been delivered', async () => {
    const { cookie } = await register('admin@example.com', true);
    const res = await app.inject({
      method: 'GET',
      url: URL,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(res.json()).toEqual({
      editionsDeliveredByPublisher: 0,
      editionsDeliveredTotal: 0,
      lastPublisherDeliveryAt: null,
      distinctPublishersDelivered: 0,
    });
  });

  it('exposes counts and a timestamp only — no subject, sender or address', async () => {
    const { userId, cookie } = await register('admin@example.com', true);
    await seedOneOfEachWriter(userId);

    const res = await app.inject({
      method: 'GET',
      url: URL,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });

    // Exactly these four keys, nothing else — a field added later that carries a
    // name or an address fails here rather than in production.
    expect(Object.keys(res.json() as object).sort()).toEqual([
      'distinctPublishersDelivered',
      'editionsDeliveredByPublisher',
      'editionsDeliveredTotal',
      'lastPublisherDeliveryAt',
    ]);
    for (const leak of ['realpublisher.com', 'crew@', 'flimsi.local', 'Nevarro Team', userId]) {
      expect(res.body).not.toContain(leak);
    }
  });
});
