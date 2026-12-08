import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

async function registerAndLogin(
  app: FastifyInstance,
  email: string,
): Promise<{ userId: string; cookie: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) {
    throw new Error(`register failed for ${email}: ${res.statusCode} ${res.body}`);
  }
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!cookie) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie };
}

interface SenderArgs {
  fromName: string;
  category: string | null;
  costCents: number | null;
  avgReadSeconds: number | null;
}

async function createSender(prisma: PrismaClient, args: SenderArgs): Promise<string> {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `${args.fromName.toLowerCase().replace(/\s+/g, '-')}@example.com`,
      fromName: args.fromName,
      domain: 'example.com',
      category: args.category,
      costCents: args.costCents,
      avgReadSeconds: args.avgReadSeconds,
    },
  });
  return sender.id;
}

async function subscribe(prisma: PrismaClient, userId: string, senderId: string): Promise<void> {
  await prisma.subscription.create({
    data: { userId, senderId, status: 'ACTIVE' },
  });
}

describe('alternatives routes', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.alternativeSwapEvent.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('GET /alternatives', () => {
    it('returns same-category senders that are free-or-cheaper and meet the read-time floor', async () => {
      const { cookie } = await registerAndLogin(app, 'alice@example.com');

      const fromSenderId = await createSender(prisma, {
        fromName: 'Paid Tech',
        category: 'tech',
        costCents: 1500,
        avgReadSeconds: 600,
      });
      const goodA = await createSender(prisma, {
        fromName: 'Free Tech A',
        category: 'tech',
        costCents: 0,
        avgReadSeconds: 500,
      });
      const goodB = await createSender(prisma, {
        fromName: 'Cheaper Tech B',
        category: 'tech',
        costCents: 500,
        avgReadSeconds: 700,
      });

      await createSender(prisma, {
        fromName: 'Wrong Category',
        category: 'sports',
        costCents: 0,
        avgReadSeconds: 600,
      });
      await createSender(prisma, {
        fromName: 'Too Expensive Tech',
        category: 'tech',
        costCents: 2000,
        avgReadSeconds: 600,
      });
      await createSender(prisma, {
        fromName: 'Too Short Tech',
        category: 'tech',
        costCents: 0,
        avgReadSeconds: 100,
      });

      const res = await app.inject({
        method: 'GET',
        url: `/alternatives?fromSenderId=${fromSenderId}`,
        cookies: { [SESSION_COOKIE]: cookie },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        fromSender: { id: string; hasEmbedding: boolean };
        alternatives: { id: string; fromName: string }[];
      };
      expect(body.fromSender.id).toBe(fromSenderId);
      expect(body.fromSender.hasEmbedding).toBe(false);
      const ids = body.alternatives.map((a) => a.id).sort();
      expect(ids).toEqual([goodA, goodB].sort());
    });

    it('excludes senders the user already subscribes to', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'bob@example.com');

      const fromSenderId = await createSender(prisma, {
        fromName: 'Paid Tech',
        category: 'tech',
        costCents: 1500,
        avgReadSeconds: 600,
      });
      const alreadySubbed = await createSender(prisma, {
        fromName: 'Already Subbed',
        category: 'tech',
        costCents: 0,
        avgReadSeconds: 600,
      });
      const open = await createSender(prisma, {
        fromName: 'Open Slot',
        category: 'tech',
        costCents: 0,
        avgReadSeconds: 600,
      });
      await subscribe(prisma, userId, alreadySubbed);

      const res = await app.inject({
        method: 'GET',
        url: `/alternatives?fromSenderId=${fromSenderId}`,
        cookies: { [SESSION_COOKIE]: cookie },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as { alternatives: { id: string }[] };
      expect(body.alternatives.map((a) => a.id)).toEqual([open]);
    });

    it('caps results at the limit (default 3)', async () => {
      const { cookie } = await registerAndLogin(app, 'carol@example.com');
      const fromSenderId = await createSender(prisma, {
        fromName: 'Paid Tech',
        category: 'tech',
        costCents: 1000,
        avgReadSeconds: 600,
      });
      for (let i = 0; i < 5; i++) {
        await createSender(prisma, {
          fromName: `Free Tech ${i}`,
          category: 'tech',
          costCents: 0,
          avgReadSeconds: 500 + i,
        });
      }

      const res = await app.inject({
        method: 'GET',
        url: `/alternatives?fromSenderId=${fromSenderId}`,
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { alternatives: unknown[] };
      expect(body.alternatives).toHaveLength(3);
    });

    it('returns 404 when the from-sender does not exist', async () => {
      const { cookie } = await registerAndLogin(app, 'dave@example.com');
      const res = await app.inject({
        method: 'GET',
        url: '/alternatives?fromSenderId=does-not-exist',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('POST /alternatives/swap', () => {
    it('atomically unsubs from the source, subs to the target, and logs SWAPPED', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'erin@example.com');
      const fromSenderId = await createSender(prisma, {
        fromName: 'Paid Tech',
        category: 'tech',
        costCents: 1500,
        avgReadSeconds: 600,
      });
      const toSenderId = await createSender(prisma, {
        fromName: 'Free Tech',
        category: 'tech',
        costCents: 0,
        avgReadSeconds: 600,
      });
      await subscribe(prisma, userId, fromSenderId);

      const res = await app.inject({
        method: 'POST',
        url: '/alternatives/swap',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { fromSenderId, toSenderId },
      });
      expect(res.statusCode).toBe(200);

      const subs = await prisma.subscription.findMany({
        where: { userId },
        orderBy: { senderId: 'asc' },
      });
      const fromSub = subs.find((s) => s.senderId === fromSenderId)!;
      const toSub = subs.find((s) => s.senderId === toSenderId)!;
      expect(fromSub.status).toBe('UNSUBSCRIBED');
      expect(toSub.status).toBe('ACTIVE');

      const events = await prisma.alternativeSwapEvent.findMany({ where: { userId } });
      expect(events).toHaveLength(1);
      expect(events[0]?.outcome).toBe('SWAPPED');
      expect(events[0]?.fromSenderId).toBe(fromSenderId);
      expect(events[0]?.toSenderId).toBe(toSenderId);
    });

    it('returns 409 when the user has no active subscription to swap from', async () => {
      const { cookie } = await registerAndLogin(app, 'frank@example.com');
      const fromSenderId = await createSender(prisma, {
        fromName: 'A',
        category: 'tech',
        costCents: null,
        avgReadSeconds: null,
      });
      const toSenderId = await createSender(prisma, {
        fromName: 'B',
        category: 'tech',
        costCents: null,
        avgReadSeconds: null,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/alternatives/swap',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { fromSenderId, toSenderId },
      });
      expect(res.statusCode).toBe(409);
    });

    it('rejects swaps where from and to are the same', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'gina@example.com');
      const senderId = await createSender(prisma, {
        fromName: 'Same',
        category: 'tech',
        costCents: null,
        avgReadSeconds: null,
      });
      await subscribe(prisma, userId, senderId);
      const res = await app.inject({
        method: 'POST',
        url: '/alternatives/swap',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { fromSenderId: senderId, toSenderId: senderId },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('POST /alternatives/outcome', () => {
    it('records DISMISSED with null to-sender', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'hugh@example.com');
      const fromSenderId = await createSender(prisma, {
        fromName: 'X',
        category: 'tech',
        costCents: null,
        avgReadSeconds: null,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/alternatives/outcome',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { fromSenderId, outcome: 'DISMISSED' },
      });
      expect(res.statusCode).toBe(204);
      const events = await prisma.alternativeSwapEvent.findMany({ where: { userId } });
      expect(events).toHaveLength(1);
      expect(events[0]?.outcome).toBe('DISMISSED');
      expect(events[0]?.toSenderId).toBeNull();
    });

    it('records UNSUBSCRIBED for unsub-without-swap exits', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'iris@example.com');
      const fromSenderId = await createSender(prisma, {
        fromName: 'Y',
        category: 'tech',
        costCents: null,
        avgReadSeconds: null,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/alternatives/outcome',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { fromSenderId, outcome: 'UNSUBSCRIBED' },
      });
      expect(res.statusCode).toBe(204);
      const events = await prisma.alternativeSwapEvent.findMany({ where: { userId } });
      expect(events[0]?.outcome).toBe('UNSUBSCRIBED');
    });
  });
});
