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
      fromEmail: `stack-${suffix}@example.com`,
      fromName: `Sender ${suffix}`,
      domain: `${suffix}.example.com`,
    },
  });
  return sender.id;
}

interface StackDetail {
  id: string;
  title: string;
  description: string | null;
  itemCount: number;
  token: string;
  items: Array<{
    id: string;
    domain: string;
    name: string;
    position: number;
    senderId: string | null;
    note: string | null;
  }>;
}

describe('stacks routes', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let cookie: string;
  let userId: string;
  let senderA: string;
  let senderB: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
    // A fake signer + inert feed fetch keep "Subscribe to all" fully wired
    // without touching R2 or the network.
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      seedFetch: async () => new Response('', { status: 404 }),
      seedDnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });

    cookie = await registerUser(app, 'stack-owner@example.com');
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'stack-owner@example.com' },
    });
    userId = user.id;

    senderA = await seedSender(prisma, 'a');
    senderB = await seedSender(prisma, 'b');
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  async function createStack(title = 'My AI stack'): Promise<StackDetail> {
    const res = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie },
      payload: { title },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as StackDetail;
  }

  it('requires authentication', async () => {
    const res = await app.inject({ method: 'GET', url: '/stacks' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an empty title', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie },
      payload: { title: '' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('creates, lists, and gets a stack', async () => {
    const created = await createStack('Best investing newsletters');
    expect(created.itemCount).toBe(0);
    expect(created.token).toBeTruthy();

    const list = await app.inject({ method: 'GET', url: '/stacks', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    const { stacks } = list.json() as { stacks: Array<{ id: string; title: string }> };
    expect(stacks.some((s) => s.id === created.id)).toBe(true);

    const detail = await app.inject({
      method: 'GET',
      url: `/stacks/${created.id}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect((detail.json() as StackDetail).items).toHaveLength(0);
  });

  it('adds items, dedupes by domain, and tracks itemCount', async () => {
    const stack = await createStack();

    const first = await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'stratechery.com', name: 'Stratechery' },
    });
    expect(first.statusCode).toBe(201);
    expect((first.json() as StackDetail).itemCount).toBe(1);

    // Re-adding the same domain updates in place — still one item.
    const dupe = await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'stratechery.com', name: 'Stratechery (updated)', note: 'a favourite' },
    });
    expect((dupe.json() as StackDetail).itemCount).toBe(1);

    const second = await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'platformer.news', name: 'Platformer' },
    });
    const detail = second.json() as StackDetail;
    expect(detail.itemCount).toBe(2);
    expect(detail.items.map((i) => i.domain)).toEqual(['stratechery.com', 'platformer.news']);
    expect(detail.items[0]!.note).toBe('a favourite');
  });

  it('reorders items', async () => {
    const stack = await createStack();
    await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'one.com', name: 'One' },
    });
    const twoRes = await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'two.com', name: 'Two' },
    });
    const items = (twoRes.json() as StackDetail).items;
    const reversed = [items[1]!.id, items[0]!.id];

    const res = await app.inject({
      method: 'PATCH',
      url: `/stacks/${stack.id}/items/reorder`,
      headers: { cookie },
      payload: { itemIds: reversed },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as StackDetail).items.map((i) => i.domain)).toEqual(['two.com', 'one.com']);
  });

  it('removes an item', async () => {
    const stack = await createStack();
    const added = await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'remove-me.com', name: 'Remove me' },
    });
    const itemId = (added.json() as StackDetail).items[0]!.id;

    const res = await app.inject({
      method: 'DELETE',
      url: `/stacks/${stack.id}/items/${itemId}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as StackDetail).itemCount).toBe(0);
  });

  it('updates and deletes a stack', async () => {
    const stack = await createStack('Temp');
    const patched = await app.inject({
      method: 'PATCH',
      url: `/stacks/${stack.id}`,
      headers: { cookie },
      payload: { title: 'Renamed', description: 'now with a description' },
    });
    expect((patched.json() as StackDetail).title).toBe('Renamed');
    expect((patched.json() as StackDetail).description).toBe('now with a description');

    const del = await app.inject({
      method: 'DELETE',
      url: `/stacks/${stack.id}`,
      headers: { cookie },
    });
    expect(del.statusCode).toBe(204);

    const after = await app.inject({
      method: 'GET',
      url: `/stacks/${stack.id}`,
      headers: { cookie },
    });
    expect(after.statusCode).toBe(404);
  });

  it('scopes every operation to the owner (404, no IDOR)', async () => {
    const otherCookie = await registerUser(app, 'stack-intruder@example.com');
    const victim = await createStack('Private stack');

    for (const req of [
      { method: 'GET' as const, url: `/stacks/${victim.id}` },
      { method: 'PATCH' as const, url: `/stacks/${victim.id}`, payload: { title: 'hijacked' } },
      { method: 'DELETE' as const, url: `/stacks/${victim.id}` },
      {
        method: 'POST' as const,
        url: `/stacks/${victim.id}/items`,
        payload: { domain: 'x.com', name: 'X' },
      },
    ]) {
      const res = await app.inject({ ...req, headers: { cookie: otherCookie } });
      expect(res.statusCode).toBe(404);
    }

    // The victim stack is untouched.
    const stillThere = await app.inject({
      method: 'GET',
      url: `/stacks/${victim.id}`,
      headers: { cookie },
    });
    expect(stillThere.statusCode).toBe(200);
    expect((stillThere.json() as StackDetail).title).toBe('Private stack');
  });

  it('subscribes the user to every newsletter in the stack', async () => {
    const stack = await createStack('Subscribe me');
    await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'a.example.com', name: 'A', senderId: senderA },
    });
    await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/items`,
      headers: { cookie },
      payload: { domain: 'b.example.com', name: 'B', senderId: senderB },
    });

    const res = await app.inject({
      method: 'POST',
      url: `/stacks/${stack.id}/subscribe`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ subscribed: 2, total: 2 });

    for (const senderId of [senderA, senderB]) {
      const sub = await prisma.subscription.findUnique({
        where: { userId_senderId: { userId, senderId } },
      });
      expect(sub?.status).toBe('ACTIVE');
    }
  });
});
