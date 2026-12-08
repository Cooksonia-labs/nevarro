import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { AddStackItemBody } from '../src/schemas/stacks.js';

/**
 * Pinning one edition into a stack.
 *
 * A stack was newsletters only, keyed `@@unique([stackId, domain])`. Editions
 * break that key — several editions of one publication share a domain — so the
 * identity moved to `itemKey`, and these cases pin both halves: that a second
 * edition of the same publication is accepted, and that pinning is authorized
 * rather than taken on the client's word.
 */

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  if (Array.isArray(raw)) return raw.join('; ');
  if (typeof raw === 'string') return raw;
  return '';
}

interface Item {
  id: string;
  kind: 'NEWSLETTER' | 'EDITION';
  domain: string;
  name: string;
  title: string | null;
  url: string | null;
  issueId: string | null;
}

describe('stack editions', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let cookie: string;
  let userId: string;
  let senderId: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.stackItem.deleteMany();
    await prisma.stack.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();

    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `editions-${Date.now()}@example.com`, password: 'strong-pw-1234' },
    });
    cookie = cookieHeader(res);
    userId = (res.json() as { user: { id: string } }).user.id;

    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 'news@thediff.co', fromName: 'The Diff', domain: 'thediff.co' },
    });
    senderId = sender.id;
    await prisma.subscription.create({ data: { userId, senderId, status: 'ACTIVE' } });
  });

  async function makeIssue(subject: string, sourceUrl: string | null = null, over = {}) {
    return prisma.newsletterIssue.create({
      data: {
        senderId,
        subject,
        snippet: null,
        htmlStorageKey: `issues/${subject.replace(/\W/g, '')}.html`,
        receivedAt: new Date(),
        sourceUrl,
        ...over,
      },
    });
  }

  async function newStack(): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie },
      payload: { title: 'Morning reads' },
    });
    return (res.json() as { id: string }).id;
  }

  function addItem(stackId: string, payload: Record<string, unknown>) {
    return app.inject({
      method: 'POST',
      url: `/stacks/${stackId}/items`,
      headers: { cookie },
      payload,
    });
  }

  it('pins an edition, taking its subject and URL from the issue', async () => {
    const stackId = await newStack();
    const issue = await makeIssue('Untangling Guggenheim', 'https://thediff.co/p/guggenheim');

    const res = await addItem(stackId, {
      domain: 'thediff.co',
      name: 'The Diff',
      issueId: issue.id,
      // Deliberately hostile. These never reach the service at all — see the
      // schema-level case below for where that is actually enforced.
      title: 'Something else entirely',
      url: 'https://evil.example.com',
    });

    expect(res.statusCode).toBe(201);
    const items = (res.json() as { items: Item[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: 'EDITION',
      issueId: issue.id,
      title: 'Untangling Guggenheim',
      url: 'https://thediff.co/p/guggenheim',
      name: 'The Diff',
      domain: 'thediff.co',
    });
  });

  it('strips a client-supplied title and url at the schema boundary', () => {
    // Where the "the server reads them off the issue" guarantee actually lives.
    // The route case above passes even with the service trusting `body.title`,
    // because zod drops the keys first — measured by mutating the service and
    // watching that test stay green. This is the assertion that bites.
    const parsed = AddStackItemBody.parse({
      domain: 'thediff.co',
      name: 'The Diff',
      issueId: 'iss_1',
      title: 'Something else entirely',
      url: 'https://evil.example.com',
    });
    expect(parsed).not.toHaveProperty('title');
    expect(parsed).not.toHaveProperty('url');
    expect(parsed.issueId).toBe('iss_1');
  });

  it('accepts two editions of the same publication', async () => {
    // The whole reason the identity key moved off `domain`: under the old
    // `@@unique([stackId, domain])` the second of these overwrote the first.
    const stackId = await newStack();
    const a = await makeIssue('Great Scott');
    const b = await makeIssue('Leopold’s Fall');

    await addItem(stackId, { domain: 'thediff.co', name: 'The Diff', issueId: a.id });
    const res = await addItem(stackId, { domain: 'thediff.co', name: 'The Diff', issueId: b.id });

    const items = (res.json() as { items: Item[] }).items;
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.title).sort()).toEqual(['Great Scott', 'Leopold’s Fall']);
  });

  it('keeps the publication and one of its editions as separate rows', async () => {
    const stackId = await newStack();
    const issue = await makeIssue('Great Scott');

    await addItem(stackId, { domain: 'thediff.co', name: 'The Diff' });
    const res = await addItem(stackId, {
      domain: 'thediff.co',
      name: 'The Diff',
      issueId: issue.id,
    });

    const items = (res.json() as { items: Item[] }).items;
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.kind).sort()).toEqual(['EDITION', 'NEWSLETTER']);
  });

  it('re-pinning the same edition updates in place rather than duplicating', async () => {
    const stackId = await newStack();
    const issue = await makeIssue('Great Scott');

    await addItem(stackId, { domain: 'thediff.co', name: 'The Diff', issueId: issue.id });
    const res = await addItem(stackId, {
      domain: 'thediff.co',
      name: 'The Diff',
      issueId: issue.id,
      note: 'the one that explains it',
    });

    const items = (res.json() as { items: (Item & { note: string | null })[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0]?.note).toBe('the one that explains it');
  });

  it('refuses an edition from a sender the caller does not subscribe to', async () => {
    // Otherwise any id could be pinned and the subject line of someone else's
    // edition would come straight back in your own stack.
    const stackId = await newStack();
    const other = await prisma.newsletterSender.create({
      data: { fromEmail: 'n@stratechery.com', fromName: 'Stratechery', domain: 'stratechery.com' },
    });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: other.id,
        subject: 'Not yours',
        htmlStorageKey: 'issues/x.html',
        receivedAt: new Date(),
      },
    });

    const res = await addItem(stackId, {
      domain: 'stratechery.com',
      name: 'Stratechery',
      issueId: issue.id,
    });

    // 404, not 403 — the endpoint must not confirm the id exists.
    expect(res.statusCode).toBe(404);
    expect(await prisma.stackItem.count({ where: { stackId } })).toBe(0);
  });

  it('refuses another reader’s personalized edition even from a subscribed sender', async () => {
    const stackId = await newStack();
    const stranger = await prisma.user.create({
      data: { email: `stranger-${Date.now()}@example.com`, passwordHash: 'x' },
    });
    const issue = await makeIssue('Personalized', null, { deliveredToUserId: stranger.id });

    const res = await addItem(stackId, {
      domain: 'thediff.co',
      name: 'The Diff',
      issueId: issue.id,
    });

    expect(res.statusCode).toBe(404);
    expect(await prisma.stackItem.count({ where: { stackId } })).toBe(0);
  });

  it('never sends an issue id to a public viewer', async () => {
    const stackId = await newStack();
    const issue = await makeIssue('Great Scott', 'https://thediff.co/p/scott');
    await addItem(stackId, { domain: 'thediff.co', name: 'The Diff', issueId: issue.id });
    await app.inject({
      method: 'PATCH',
      url: `/stacks/${stackId}`,
      headers: { cookie },
      payload: { visibility: 'PUBLIC' },
    });
    const detail = await app
      .inject({ method: 'GET', url: `/stacks/${stackId}`, headers: { cookie } })
      .then((r) => r.json() as { token: string });

    // No cookie: a stranger following the share link.
    const publicRes = await app.inject({ method: 'GET', url: `/stack/${detail.token}` });
    expect(publicRes.statusCode).toBe(200);

    const body = publicRes.body;
    expect(body).not.toContain(issue.id);
    expect(body).not.toContain('issueId');
    const item = (publicRes.json() as { items: Array<Record<string, unknown>> }).items[0];
    // They do get what the publisher already publishes.
    expect(item).toMatchObject({
      kind: 'EDITION',
      title: 'Great Scott',
      url: 'https://thediff.co/p/scott',
    });
    expect(item).not.toHaveProperty('issueId');
  });

  it('keeps the row readable after the edition itself is deleted', async () => {
    // `SetNull`, not Cascade: the title and URL are denormalized, so the row
    // still reads and still links out — it just stops opening in the reader.
    const stackId = await newStack();
    const issue = await makeIssue('Great Scott', 'https://thediff.co/p/scott');
    await addItem(stackId, { domain: 'thediff.co', name: 'The Diff', issueId: issue.id });

    await prisma.newsletterIssue.delete({ where: { id: issue.id } });

    const res = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}`,
      headers: { cookie },
    });
    const items = (res.json() as { items: Item[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'EDITION', title: 'Great Scott', issueId: null });
  });
});
