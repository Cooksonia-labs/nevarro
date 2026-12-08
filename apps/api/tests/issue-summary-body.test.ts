import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import type { SignedUrlSigner } from '../src/services/r2.js';

/**
 * The AI-voice routes summarise the stored edition, not the 200-char snippet.
 *
 * `ai-voice` is stubbed to *record what it was handed* — the summary itself is
 * not under test, the input selection is. Before the fix both routes passed
 * `issue.snippet`, so this records ~15 characters instead of the body.
 */
const summaryCalls: { subject: string; text: string }[] = [];

vi.mock('../src/services/ai-voice.js', () => ({
  summarizeText: async (_deps: unknown, input: { subject: string; text: string }) => {
    summaryCalls.push(input);
    return 'canned summary';
  },
  synthesizeSpeech: async () => ({
    audio: Buffer.from('audio'),
    contentType: 'audio/mpeg',
  }),
}));

const SESSION_COOKIE = 'flimsi_session';
const MARKER = 'distinctive-body-marker';
const SNIPPET = 'A short preview';
const STORAGE_KEY = 'issues/summary-body-test/sanitized.html';

/** ~4 KB of prose — an edition, not a preview. */
const BODY_HTML =
  `<h1>The edition</h1><p>${MARKER}</p>` +
  `<p>${'Real newsletter prose that the model should actually receive. '.repeat(60)}</p>`;

describe('AI voice routes summarise the body, not the snippet', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  let signer: SignedUrlSigner;

  beforeAll(async () => {
    prisma = await setupTestDb();
    signer = createFakeSigner();
    app = await createTestServer({
      prisma,
      signer,
      config: { ANTHROPIC_API_KEY: 'test-key', TTS_API_KEY: 'test-tts-key' },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    summaryCalls.length = 0;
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
        snippet: SNIPPET,
        htmlStorageKey: STORAGE_KEY,
        receivedAt: new Date('2026-08-01T10:00:00Z'),
      },
    });

    await signer.putObject(STORAGE_KEY, BODY_HTML, 'text/html; charset=utf-8');
    return { cookie, issueId: issue.id };
  }

  it('hands the stored body to the summariser, not the snippet', async () => {
    const { cookie, issueId } = await seedReadableIssue();

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${issueId}/summary`,
      cookies: { [SESSION_COOKIE]: cookie },
    });

    expect(res.statusCode).toBe(200);
    expect(summaryCalls).toHaveLength(1);

    const { text } = summaryCalls[0]!;
    expect(text).toContain(MARKER);
    expect(text).not.toBe(SNIPPET);
    // The snippet is 15 chars; the body is thousands. Guards the regression
    // directly rather than trusting the marker alone.
    expect(text.length).toBeGreaterThan(1000);
  });

  it('falls back to the snippet when the body cannot be fetched', async () => {
    const { cookie, issueId } = await seedReadableIssue();
    await prisma.newsletterIssue.update({
      where: { id: issueId },
      data: { htmlStorageKey: 'issues/missing/nope.html' },
    });

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${issueId}/summary`,
      cookies: { [SESSION_COOKIE]: cookie },
    });

    expect(res.statusCode).toBe(200);
    expect(summaryCalls[0]!.text).toBe(SNIPPET);
  });

  it('uses the body for the Pro audio route too', async () => {
    const { cookie, issueId } = await seedReadableIssue();

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${issueId}/audio`,
      cookies: { [SESSION_COOKIE]: cookie },
    });

    expect(res.statusCode).toBe(200);
    expect(summaryCalls[0]!.text).toContain(MARKER);
    expect(summaryCalls[0]!.text.length).toBeGreaterThan(1000);
  });
});
