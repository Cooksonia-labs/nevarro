import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import type { SignedUrlSigner } from '../src/services/r2.js';
import { AIError, type AIErrorCode } from '../src/services/ai/errors.js';

/**
 * What `GET /issues/:id/summary` answers when the model call fails.
 *
 * `summarizeText` throws rather than returning null — deliberate, because this
 * route backs something the reader explicitly asked for. But `AIError` carried
 * no `statusCode`, so the error handler's `?? 500` flattened a rejected
 * credential, a 429 and a timeout into one indistinguishable 500, and the web
 * client (which only special-cased 503) called all of them "Couldn't generate a
 * summary right now". That sentence invites a retry, so a wrong-vendor
 * `GEMINI_API_KEY` looked exactly like a flaky backend — and sat in
 * `apps/api/.env` doing so.
 *
 * The mock throws whatever the current test asks for, so these assertions are
 * about the *route's* translation and nothing else.
 */
const { nextFailure } = vi.hoisted(() => ({
  nextFailure: { code: null as AIErrorCode | null },
}));

vi.mock('../src/services/ai-voice.js', () => ({
  summarizeText: async () => {
    if (nextFailure.code) {
      throw new AIError(nextFailure.code, 'upstream said no', { status: 401 });
    }
    return 'canned summary';
  },
  synthesizeSpeech: async () => ({ audio: Buffer.from('audio'), contentType: 'audio/mpeg' }),
}));

const SESSION_COOKIE = 'flimsi_session';
const STORAGE_KEY = 'issues/ai-failure-test/sanitized.html';

describe('summary route translates AI failures honestly', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let signer: SignedUrlSigner;

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
    app = await createTestServer({
      prisma,
      signer,
      // A credential is present, so the route gets past its own 503 gate and
      // reaches the model call — which is the only way to exercise this path.
      config: { ANTHROPIC_API_KEY: 'test-key', TTS_API_KEY: 'test-tts-key' },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    nextFailure.code = null;
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function seedReadableIssue(): Promise<{ cookie: string; issueId: string }> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'reader@example.com', password: 'strong-pw-1234' },
    });
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;
    const userId = (res.json() as { user: { id: string } }).user.id;

    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 'news@example.com', fromName: 'News Daily', domain: 'example.com' },
    });
    await prisma.subscription.create({ data: { userId, senderId: sender.id } });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'A full edition',
        snippet: 'A short preview',
        htmlStorageKey: STORAGE_KEY,
        receivedAt: new Date('2026-08-01T10:00:00Z'),
      },
    });
    await signer.putObject(STORAGE_KEY, '<p>body</p>', 'text/html; charset=utf-8');
    return { cookie, issueId: issue.id };
  }

  async function summarize(code: AIErrorCode | null) {
    const { cookie, issueId } = await seedReadableIssue();
    nextFailure.code = code;
    return app.inject({
      method: 'GET',
      url: `/issues/${issueId}/summary`,
      cookies: { [SESSION_COOKIE]: cookie },
    });
  }

  it('still answers 200 when nothing fails', async () => {
    const res = await summarize(null);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ summary: 'canned summary' });
  });

  it('reports a rejected credential as 503 CredentialRejected, not 500', async () => {
    const res = await summarize('authentication');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: 'CredentialRejected' });
  });

  it('reports throttling as 429', async () => {
    const res = await summarize('rate_limit');
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: 'RateLimited' });
  });

  it('reports our own deadline as 504', async () => {
    const res = await summarize('timeout');
    expect(res.statusCode).toBe(504);
    expect(res.json()).toMatchObject({ error: 'Timeout' });
  });

  it('reports an unusable model response as 502', async () => {
    const res = await summarize('malformed_response');
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'BadUpstreamResponse' });
  });

  /**
   * The provider error message routinely quotes the request body back, and the
   * request body is the reader's own newsletter. None of it may reach the wire.
   */
  it('leaks neither the upstream message nor a vendor name', async () => {
    const res = await summarize('authentication');
    const body = res.payload.toLowerCase();
    expect(body).not.toContain('upstream said no');
    for (const vendor of ['gemini', 'anthropic', 'claude', 'openai', 'google']) {
      expect(body).not.toContain(vendor);
    }
  });

  it('keeps a genuinely absent credential on the existing NotConfigured path', async () => {
    const bare = await createTestServer({ prisma, signer, config: {} });
    try {
      const { cookie, issueId } = await seedReadableIssue();
      const res = await bare.inject({
        method: 'GET',
        url: `/issues/${issueId}/summary`,
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: 'NotConfigured' });
    } finally {
      await bare.close();
    }
  });
});
