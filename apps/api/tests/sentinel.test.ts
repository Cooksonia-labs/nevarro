import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { applySentinel, buildSentinelTokens, escapeHtml } from '../src/services/sentinel.js';
import { createTestServer, createFakeSigner } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

describe('buildSentinelTokens', () => {
  it('returns [] when no first name is configured', () => {
    expect(buildSentinelTokens(undefined, undefined)).toEqual([]);
    expect(buildSentinelTokens('  ', 'Last')).toEqual([]);
  });

  it('returns the first name alone when no last name', () => {
    expect(buildSentinelTokens('Zzsentinel')).toEqual(['Zzsentinel']);
  });

  it('orders full name before the bare names (longest match first)', () => {
    expect(buildSentinelTokens('Zzsentinel', 'Qxplaceholder')).toEqual([
      'Zzsentinel Qxplaceholder',
      'Zzsentinel',
      'Qxplaceholder',
    ]);
  });
});

describe('applySentinel', () => {
  const tokens = buildSentinelTokens('Zzsentinel');

  it('swaps the sentinel for the user name (case-insensitive)', () => {
    expect(applySentinel('Hello Zzsentinel,', tokens, escapeHtml('Sarah'))).toBe('Hello Sarah,');
    expect(applySentinel('Hi ZZSENTINEL!', tokens, escapeHtml('Sarah'))).toBe('Hi Sarah!');
  });

  it('falls back to "there" when the user has no name', () => {
    const name = undefined;
    expect(applySentinel('Hello Zzsentinel', tokens, escapeHtml(name ?? 'there'))).toBe(
      'Hello there',
    );
  });

  it('escapes a hostile name so it cannot inject markup', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const out = applySentinel('<p>Hi Zzsentinel</p>', tokens, escapeHtml(hostile));
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).toBe('<p>Hi &lt;img src=x onerror=alert(1)&gt;</p>');
  });

  it('inserts a name containing $ literally (no regex backreference)', () => {
    expect(applySentinel('Hi Zzsentinel', tokens, escapeHtml('A$&B'))).toBe('Hi A$&amp;B');
  });

  it('is a no-op with no tokens', () => {
    expect(applySentinel('Hello Zzsentinel', [], 'Sarah')).toBe('Hello Zzsentinel');
  });
});

// Integration: prove the /issues/:id/body route fetches the stored body,
// personalizes it, and gates on the viewer's subscription.
describe('GET /issues/:id/body', () => {
  const SESSION_COOKIE = 'flimsi_session';
  /** @type {import('@prisma/client').PrismaClient} */
  let prisma: Awaited<ReturnType<typeof setupTestDb>>;
  let app: FastifyInstance;
  let signer: ReturnType<typeof createFakeSigner>;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await app?.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
    signer = createFakeSigner();
    app = await createTestServer({
      prisma,
      signer,
      config: { SENTINEL_FIRST_NAME: 'Zzsentinel' },
    });
  });

  async function register(email: string, displayName?: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    const userId = (res.json() as { user: { id: string } }).user.id;
    // Email register doesn't take a name, so set the display name directly.
    if (displayName) {
      await prisma.user.update({ where: { id: userId }, data: { displayName } });
    }
    return { userId, cookie };
  }

  async function seedIssue(html: string) {
    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 's@substack.com', fromName: 'S', domain: 'substack.com' },
      select: { id: true },
    });
    const key = `issues/seed-${Date.now()}/sanitized.html`;
    await signer.putObject(key, html, 'text/html; charset=utf-8');
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        kind: 'NEWSLETTER',
        subject: 'Hi Zzsentinel, your digest',
        contentHash: `hash-${Date.now()}-${Math.random()}`,
        htmlStorageKey: key,
        receivedAt: new Date(),
      },
      select: { id: true },
    });
    return { senderId: sender.id, issueId: issue.id };
  }

  it('personalizes the body with the viewer display name', async () => {
    const { cookie, userId } = await register('sarah@example.com', 'Sarah');
    const { senderId, issueId } = await seedIssue('<p>Hello Zzsentinel</p>');
    await prisma.subscription.create({ data: { userId, senderId, status: 'ACTIVE' } });

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${issueId}/body`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toBe('<p>Hello Sarah</p>');
  });

  it('falls back to "there" when the viewer has no display name', async () => {
    const { cookie, userId } = await register('noname@example.com');
    const { senderId, issueId } = await seedIssue('<p>Hello Zzsentinel</p>');
    await prisma.subscription.create({ data: { userId, senderId, status: 'ACTIVE' } });

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${issueId}/body`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });

    expect(res.body).toBe('<p>Hello there</p>');
  });

  it('404s for a non-subscriber (no cross-user body reads)', async () => {
    await register('owner@example.com', 'Owner');
    const { issueId } = await seedIssue('<p>Hello Zzsentinel</p>');
    const intruder = await register('intruder@example.com', 'Nosey');

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${issueId}/body`,
      headers: { cookie: `${SESSION_COOKIE}=${intruder.cookie}` },
    });

    expect(res.statusCode).toBe(404);
  });
});
