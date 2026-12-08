import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.join('; ');
  if (typeof raw === 'string') return raw;
  return '';
}

async function registerUser(app: FastifyInstance, email: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  return cookieHeader(res);
}

async function seedSender(prisma: PrismaClient, suffix: string): Promise<string> {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `pub-${suffix}@example.com`,
      fromName: `Sender ${suffix}`,
      domain: `${suffix}.example.com`,
    },
  });
  return sender.id;
}

interface StackDetail {
  id: string;
  token: string;
  itemCount: number;
}

describe('public stacks routes', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let ownerCookie: string;
  let recipientCookie: string;
  let recipientId: string;
  let senderA: string;
  let senderB: string;
  let stack: StackDetail;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: async () => new Response('', { status: 404 }),
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });

    ownerCookie = await registerUser(app, 'pub-owner@example.com');
    recipientCookie = await registerUser(app, 'pub-recipient@example.com');
    recipientId = (
      await prisma.user.findUniqueOrThrow({ where: { email: 'pub-recipient@example.com' } })
    ).id;

    senderA = await seedSender(prisma, 'a');
    senderB = await seedSender(prisma, 'b');

    const created = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie: ownerCookie },
      payload: { title: 'Shared AI stack' },
    });
    stack = created.json() as StackDetail;
    for (const [domain, senderId] of [
      ['a.example.com', senderA],
      ['b.example.com', senderB],
    ] as const) {
      await app.inject({
        method: 'POST',
        url: `/stacks/${stack.id}/items`,
        headers: { cookie: ownerCookie },
        payload: { domain, name: domain, senderId },
      });
    }
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('404s a private stack by token (never reveals it)', async () => {
    const res = await app.inject({ method: 'GET', url: `/stack/${stack.token}` });
    expect(res.statusCode).toBe(404);
  });

  it('serves a stack once shared, and counts the view', async () => {
    const patch = await app.inject({
      method: 'PATCH',
      url: `/stacks/${stack.id}`,
      headers: { cookie: ownerCookie },
      payload: { visibility: 'UNLISTED' },
    });
    expect(patch.statusCode).toBe(200);

    const first = await app.inject({ method: 'GET', url: `/stack/${stack.token}` });
    expect(first.statusCode).toBe(200);
    const body = first.json() as { itemCount: number; viewCount: number; items: unknown[] };
    expect(body.itemCount).toBe(2);
    expect(body.items).toHaveLength(2);
    expect(body.viewCount).toBe(1);

    const second = await app.inject({ method: 'GET', url: `/stack/${stack.token}` });
    expect((second.json() as { viewCount: number }).viewCount).toBe(2);
  });

  it('serves an OG svg for a shared stack', async () => {
    const res = await app.inject({ method: 'GET', url: `/stack/${stack.token}/og.svg` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('image/svg+xml');
    expect(res.body).toContain('<svg');
  });

  it('requires auth to subscribe to a shared stack', async () => {
    const res = await app.inject({ method: 'POST', url: `/stack/${stack.token}/subscribe` });
    expect(res.statusCode).toBe(401);
  });

  it('lets a non-owner subscribe to every newsletter in the shared stack', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/stack/${stack.token}/subscribe`,
      headers: { cookie: recipientCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ subscribed: 2, total: 2 });

    for (const senderId of [senderA, senderB]) {
      const sub = await prisma.subscription.findUnique({
        where: { userId_senderId: { userId: recipientId, senderId } },
      });
      expect(sub?.status).toBe('ACTIVE');
    }
  });
});
