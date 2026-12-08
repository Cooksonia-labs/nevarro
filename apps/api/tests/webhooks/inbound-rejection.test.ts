import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer, testConfig } from '../helpers/test-server.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

/**
 * Every inbound drop point must name itself.
 *
 * The bug these cover: four early returns on the inbound route wrote no row and
 * logged nothing, so a completely closed provider 401'd every message for weeks
 * and the only trace was a status code in a log Railway keeps for an hour.
 *
 * Assertions go through `GET /admin/inbound` rather than log text, so the reason
 * codes are a tested product surface rather than grep-bait.
 */

const CLOUDFLARE_SECRET = 'cloudflare-inbound-shared-secret';
const ENVELOPE_TO = 'u-deadbeef+stratechery@in.nevarroapp.com';

function cloudflareHeaders(over: Record<string, string> = {}) {
  return {
    'content-type': 'message/rfc822',
    'x-nevarro-inbound-token': CLOUDFLARE_SECRET,
    'x-nevarro-envelope-to': ENVELOPE_TO,
    'x-nevarro-envelope-from': 'letters@stratechery.com',
    ...over,
  };
}

describe('inbound rejections leave a trace', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let adminCookie: string;

  async function counters(instance: FastifyInstance = app) {
    const res = await instance.inject({
      method: 'GET',
      url: '/admin/inbound',
      headers: { cookie: `${SESSION_COOKIE}=${adminCookie}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as {
      providers: { provider: string; declared: boolean; configured: boolean }[];
      rejections: { items: { reason: string; count: number }[] };
      deliveries: { recipientToken: string | null; recipientDomain: string | null }[];
    };
  }

  const reasonCount = async (reason: string) =>
    (await counters()).rejections.items.find((entry) => entry.reason === reason)?.count ?? 0;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      config: { CLOUDFLARE_INBOUND_SECRET: CLOUDFLARE_SECRET },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'inbound-admin@example.com', password: 'strong-pw-1234' },
    });
    adminCookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    await prisma.user.update({
      where: { id: (res.json() as { user: { id: string } }).user.id },
      data: { isAdmin: true },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.rawInboundEmail.deleteMany();
  });

  describe('unauthenticated drops are counted but never written', () => {
    it('splits a 401 into the three causes that need three different fixes', async () => {
      const before = {
        unset: await reasonCount('auth_secret_unset'),
        absent: await reasonCount('auth_credential_absent'),
        mismatch: await reasonCount('auth_credential_mismatch'),
      };

      // No secret configured at all — the failure that closed production.
      const closed = await createTestServer({ prisma, config: {} });
      const closedRes = await closed.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload: Buffer.from('From: a@b.com\r\n\r\nhi', 'utf8'),
      });
      expect(closedRes.statusCode).toBe(401);
      await closed.close();

      const absent = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders({ 'x-nevarro-inbound-token': '' }),
        payload: Buffer.from('From: a@b.com\r\n\r\nhi', 'utf8'),
      });
      expect(absent.statusCode).toBe(401);

      const mismatch = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders({ 'x-nevarro-inbound-token': 'wrong-value-entirely' }),
        payload: Buffer.from('From: a@b.com\r\n\r\nhi', 'utf8'),
      });
      expect(mismatch.statusCode).toBe(401);

      // The closed-provider case ran on its own instance with its own counters,
      // so only the two on `app` are visible here. That it 401'd at all is the
      // assertion for the first; the reason split is asserted on these two.
      expect(await reasonCount('auth_credential_absent')).toBe(before.absent + 1);
      expect(await reasonCount('auth_credential_mismatch')).toBe(before.mismatch + 1);
      expect(await reasonCount('auth_secret_unset')).toBe(before.unset);
    });

    it('writes no row for any unauthenticated request', async () => {
      for (const token of ['', 'wrong-value-entirely']) {
        await app.inject({
          method: 'POST',
          url: '/api/email/inbound?provider=cloudflare',
          headers: cloudflareHeaders({ 'x-nevarro-inbound-token': token }),
          payload: Buffer.from('From: a@b.com\r\n\r\nhi', 'utf8'),
        });
      }
      await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=carrier-pigeon',
        headers: cloudflareHeaders(),
        payload: Buffer.from('From: a@b.com\r\n\r\nhi', 'utf8'),
      });

      // The abuse guard. Anyone on the internet can POST this URL; a row per
      // request would be an anonymous unbounded write against a shared Postgres.
      expect(await prisma.rawInboundEmail.count()).toBe(0);
    });

    it('names an unrecognised provider rather than dropping it silently', async () => {
      const before = await reasonCount('provider_unrecognised');
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=carrier-pigeon',
        headers: cloudflareHeaders(),
        payload: Buffer.from('From: a@b.com\r\n\r\nhi', 'utf8'),
      });
      expect(res.statusCode).toBe(400);
      expect(await reasonCount('provider_unrecognised')).toBe(before + 1);
    });
  });

  describe('terminal, authenticated failures are written', () => {
    it('records an empty body as body_not_raw_mime', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload: Buffer.alloc(0),
      });
      expect(res.statusCode).toBe(400);

      const rows = await prisma.rawInboundEmail.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.classification).toBe('rejected');
      expect(rows[0]!.provider).toBe('cloudflare');
      // Terminal on arrival: a null processedAt is what the sweeper picks up,
      // so a marker row must never have one.
      expect(rows[0]!.processedAt).not.toBeNull();
      expect(rows[0]!.detectionSignals).toContain('reason=body_not_raw_mime');
    });

    /**
     * Regression for a 500 this suite found on `main`.
     *
     * `mailparser` does not reject a message containing a NUL byte — it parses
     * it and passes the NUL through into the payload. Postgres then refuses to
     * store it in `jsonb` (22P05, "unsupported Unicode escape sequence"), the
     * create threw, and the route answered **500**. The Cloudflare Worker
     * treats 5xx as transient, so the sending MTA retried the same bytes into
     * the same 500 until it gave up and bounced the edition — a permanently
     * lost newsletter that looked like a retry loop from every angle.
     */
    it('accepts a message carrying a NUL byte instead of 500ing forever', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload: Buffer.from(
          [
            'From: Stratechery <letters@stratechery.com>',
            `To: ${ENVELOPE_TO}`,
            'Subject: An edition with a NUL \u0000 in it',
            'Message-ID: <nul-1@stratechery.com>',
            'Content-Type: text/plain; charset=utf-8',
            '',
            'body with a NUL \u0000 byte in the middle',
            '',
          ].join('\r\n'),
          'utf8',
        ),
      });

      expect(res.statusCode).toBe(200);
      const rows = await prisma.rawInboundEmail.findMany();
      expect(rows).toHaveLength(1);
      // Stored, and the NUL is gone rather than having taken the request down.
      expect(JSON.stringify(rows[0]!.rawPayload)).not.toContain('\\u0000');
    });

    it('does not let a rejection row be picked up as stranded mail', async () => {
      await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload: Buffer.alloc(0),
      });
      // The sweeper only rescues rows with a null processedAt. A marker row
      // carrying one is inert: never enqueued, never ingested.
      const stranded = await prisma.rawInboundEmail.count({ where: { processedAt: null } });
      expect(stranded).toBe(0);
    });

    it('caps how fast one stuck sender can grow the audit trail', async () => {
      const capped = await createTestServer({
        prisma,
        config: {
          CLOUDFLARE_INBOUND_SECRET: CLOUDFLARE_SECRET,
          INBOUND_REJECT_RECORD_PER_MINUTE: 2,
        },
      });
      for (let i = 0; i < 3; i += 1) {
        const res = await capped.inject({
          method: 'POST',
          url: '/api/email/inbound?provider=cloudflare',
          headers: cloudflareHeaders(),
          payload: Buffer.alloc(0),
        });
        expect(res.statusCode).toBe(400);
      }
      await capped.close();

      // Three rejections, three 400s, but only two rows.
      expect(await prisma.rawInboundEmail.count()).toBe(2);
    });
  });

  describe('rate limiting', () => {
    it('counts a 429 without writing a row — the provider will retry', async () => {
      const limited = await createTestServer({
        prisma,
        config: { CLOUDFLARE_INBOUND_SECRET: CLOUDFLARE_SECRET, INBOUND_RATE_PER_MINUTE: 1 },
      });
      const payload = Buffer.from(
        [
          'From: Stratechery <letters@stratechery.com>',
          `To: ${ENVELOPE_TO}`,
          'Subject: An edition',
          'Message-ID: <rl-1@stratechery.com>',
          'Content-Type: text/plain; charset=utf-8',
          '',
          'plain body',
          '',
        ].join('\r\n'),
        'utf8',
      );

      const first = await limited.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload,
      });
      expect(first.statusCode).toBe(200);
      const afterAccepted = await prisma.rawInboundEmail.count();

      const second = await limited.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload,
      });
      expect(second.statusCode).toBe(429);
      await limited.close();

      // Shedding load must not itself write to the database.
      expect(await prisma.rawInboundEmail.count()).toBe(afterAccepted);
    });
  });

  describe('GET /admin/inbound', () => {
    it('refuses anonymous and non-admin callers', async () => {
      const anon = await app.inject({ method: 'GET', url: '/admin/inbound' });
      expect(anon.statusCode).toBe(401);

      const plain = await app.inject({
        method: 'POST',
        url: '/auth/register',
        payload: { email: 'not-admin@example.com', password: 'strong-pw-1234' },
      });
      const cookie = plain.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
      const res = await app.inject({
        method: 'GET',
        url: '/admin/inbound',
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      });
      expect(res.statusCode).toBe(403);
    });

    it('reduces a recipient to its token and domain, never the full address', async () => {
      await prisma.rawInboundEmail.create({
        data: {
          receivedAt: new Date(),
          rawPayload: { From: 'letters@stratechery.com', secretish: ENVELOPE_TO },
          deliveredTo: ENVELOPE_TO,
          provider: 'cloudflare',
        },
      });

      const body = await counters();
      const row = body.deliveries[0]!;
      expect(row.recipientToken).toBe('deadbeef');
      expect(row.recipientDomain).toBe('in.nevarroapp.com');

      // The delivery address is functionally a shared secret — anyone holding
      // it can post mail into that account's inbox. It must not appear anywhere
      // in the response, including inside a `rawPayload` that is never selected.
      const raw = JSON.stringify(body);
      expect(raw).not.toContain('u-deadbeef');
      expect(raw).not.toContain('@in.nevarroapp.com');
    });

    it('reports which providers are open without disclosing any secret', async () => {
      const body = await counters();
      const cloudflare = body.providers.find((p) => p.provider === 'cloudflare')!;
      expect(cloudflare.configured).toBe(true);
      const mailgun = body.providers.find((p) => p.provider === 'mailgun')!;
      expect(mailgun.configured).toBe(false);

      expect(JSON.stringify(body)).not.toContain(CLOUDFLARE_SECRET);
      expect(JSON.stringify(body)).not.toContain(testConfig.POSTMARK_INBOUND_SECRET);
    });
  });
});

/**
 * The quietest failure in the pipeline: an edition that succeeded at every step
 * and reached nobody.
 *
 * Under INGEST_MODE=master routing is by sender, so mail arriving at the shared
 * address from a publication nobody has registered or subscribed to is stored,
 * classified a newsletter, and fanned out to zero readers. Every step reports
 * success. Until this listing existed the only trace was a `0` in the middle of
 * an info line, on roughly an hour of log retention.
 */
describe('GET /admin/inbound — orphaned editions', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let cookie: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, config: {} });
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'orphan-admin@example.com', password: 'strong-pw-1234' },
    });
    cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    await prisma.user.update({
      where: { id: (res.json() as { user: { id: string } }).user.id },
      data: { isAdmin: true },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  const read = async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/admin/inbound',
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(res.statusCode).toBe(200);
    return (
      res.json() as {
        orphanedEditions: {
          scanned: number;
          items: { issueId: string; fromEmail: string; activeSubscribers: number }[];
        };
      }
    ).orphanedEditions;
  };

  it('lists an edition whose sender has no active subscribers', async () => {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'letters@orphan-pub.test',
        fromName: 'Orphan Pub',
        domain: 'orphan-pub.test',
      },
    });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'An edition nobody receives',
        receivedAt: new Date(),
        htmlStorageKey: `issues/orphan-${Date.now()}.html`,
        contentHash: `orphan-${Date.now()}`,
      },
    });

    const orphans = await read();
    const found = orphans.items.find((i) => i.issueId === issue.id);
    expect(found).toBeDefined();
    // The publication's own address — what `POST /admin/senders` needs to fix it.
    expect(found!.fromEmail).toBe('letters@orphan-pub.test');
    expect(found!.activeSubscribers).toBe(0);
  });

  it('drops an edition from the list once someone actively subscribes', async () => {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'letters@carried-pub.test',
        fromName: 'Carried Pub',
        domain: 'carried-pub.test',
      },
    });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'An edition with a reader',
        receivedAt: new Date(),
        htmlStorageKey: `issues/carried-${Date.now()}.html`,
        contentHash: `carried-${Date.now()}`,
      },
    });
    const reader = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `reader-${Date.now()}@example.com`, password: 'strong-pw-1234' },
    });
    const userId = (reader.json() as { user: { id: string } }).user.id;

    expect((await read()).items.some((i) => i.issueId === issue.id)).toBe(true);

    await prisma.subscription.create({ data: { userId, senderId: sender.id, status: 'ACTIVE' } });
    expect((await read()).items.some((i) => i.issueId === issue.id)).toBe(false);
  });

  it('does not count an UNSUBSCRIBED row as a reader', async () => {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'letters@lapsed-pub.test',
        fromName: 'Lapsed Pub',
        domain: 'lapsed-pub.test',
      },
    });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'An edition after everyone left',
        receivedAt: new Date(),
        htmlStorageKey: `issues/lapsed-${Date.now()}.html`,
        contentHash: `lapsed-${Date.now()}`,
      },
    });
    const reader = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `lapsed-${Date.now()}@example.com`, password: 'strong-pw-1234' },
    });
    await prisma.subscription.create({
      data: {
        userId: (reader.json() as { user: { id: string } }).user.id,
        senderId: sender.id,
        status: 'UNSUBSCRIBED',
      },
    });

    // Still orphaned: the fan-out filters on ACTIVE, so an UNSUBSCRIBED row
    // means the edition reaches nobody just as surely as no row at all.
    expect((await read()).items.some((i) => i.issueId === issue.id)).toBe(true);
  });
});

/**
 * The loss the orphan scan cannot see.
 *
 * A message scoring 30–49 is marked `unclassified` and `processedAt` is set, but
 * no `NewsletterIssue` is created — so `findOrphanedEditions`, which scans
 * issues, is structurally blind to it, and every other signal says the delivery
 * was handled. A plain-text edition from a publisher's own domain carrying only
 * `List-Unsubscribe` scores exactly 40 and disappears this way.
 */
describe('GET /admin/inbound — mail dropped before it became an edition', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let cookie: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, config: {} });
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'drop-admin@example.com', password: 'strong-pw-1234' },
    });
    cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    await prisma.user.update({
      where: { id: (res.json() as { user: { id: string } }).user.id },
      data: { isAdmin: true },
    });

    await prisma.rawInboundEmail.createMany({
      data: [
        {
          receivedAt: new Date(),
          processedAt: new Date(),
          provider: 'postmark',
          classification: 'unclassified',
          detectionScore: 40,
          detectionSignals: ['list-unsubscribe:+40'],
          rawPayload: { From: 'hello@plaintext-pub.test' },
        },
        {
          receivedAt: new Date(),
          processedAt: new Date(),
          provider: 'postmark',
          classification: 'unclassified',
          detectionScore: 40,
          detectionSignals: ['list-unsubscribe:+40'],
          rawPayload: { From: 'hello@plaintext-pub.test' },
        },
        {
          receivedAt: new Date(),
          processedAt: new Date(),
          provider: 'postmark',
          classification: 'discard',
          detectionScore: 0,
          detectionSignals: [],
          rawPayload: { From: 'a-colleague@work.test' },
        },
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  const get = async (url: string) => {
    const res = await app.inject({
      method: 'GET',
      url,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as {
      droppedBeforeStorage: {
        unclassified: number;
        discarded: number;
        unclassifiedBySignals: { signals: string[]; score: number | null; count: number }[];
      };
      deliveries: { classification: string | null }[];
    };
  };

  it('counts what was dropped, and separates the near-misses from the noise', async () => {
    const { droppedBeforeStorage } = await get('/admin/inbound');
    expect(droppedBeforeStorage.unclassified).toBe(2);
    expect(droppedBeforeStorage.discarded).toBe(1);
  });

  it('groups the near-misses by the signals that scored them', async () => {
    // `list-unsubscribe:+40` alone, recurring, is the signature of the gap — it
    // points at the classifier rather than at any one publisher, which is the
    // actionable reading.
    const { droppedBeforeStorage } = await get('/admin/inbound');
    expect(droppedBeforeStorage.unclassifiedBySignals).toEqual([
      { signals: ['list-unsubscribe:+40'], score: 40, count: 2 },
    ]);
  });

  it('can list the unclassified rows on their own', async () => {
    // Before this, the only way to reach them was paging `?outcome=processed`
    // and reading `classification` on every row, which is the same as not being
    // able to reach them.
    const { deliveries } = await get('/admin/inbound?outcome=unclassified');
    expect(deliveries).toHaveLength(2);
    expect(deliveries.every((d) => d.classification === 'unclassified')).toBe(true);
  });

  it('still filters the states it always did', async () => {
    expect((await get('/admin/inbound?outcome=discard')).deliveries).toHaveLength(1);
    expect((await get('/admin/inbound?outcome=processed')).deliveries).toHaveLength(3);
    expect((await get('/admin/inbound?outcome=pending')).deliveries).toHaveLength(0);
  });
});
