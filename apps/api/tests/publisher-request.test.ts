import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createCapturingEmailTransport, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { PUBLISHER_MESSAGE_MAX } from '../src/schemas/publisher-request.js';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * `POST /publisher-requests` is the only unauthenticated WRITE in this API, and
 * it exists to make one promise real: a publisher whose newsletter we list can
 * have that page corrected or taken down.
 *
 * Two things therefore have to be true at once, and they pull against each
 * other. It must be reachable by someone with no account — a publisher who has
 * just found a page about their business and has no reason to sign up. And it
 * must not be a free write endpoint for anyone on the internet.
 */
describe('publisher requests', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  const body = {
    publication: 'stratechery',
    kind: 'CORRECTION' as const,
    email: 'editor@example.com',
    message: 'The founding year is wrong.',
  };

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  /**
   * A FRESH server per test, not a shared one.
   *
   * The rate limiter is created once when the route is registered, so a shared
   * app carries its window across tests — and that is not merely awkward, it
   * silently weakened an assertion. With the limiter already exhausted by
   * earlier tests, the "rejects a body that is not a request" case was passing
   * on 429s: it asserts `>= 400`, and 429 satisfies that. It would have passed
   * with the Zod validation deleted.
   */
  beforeEach(async () => {
    if (app) await app.close();
    await prisma.publisherRequest.deleteMany();
    app = await createTestServer({ prisma });
  });

  afterEach(async () => {
    await app.close();
  });

  it('accepts a request with no account and no session', async () => {
    const res = await app.inject({ method: 'POST', url: '/publisher-requests', payload: body });

    expect(res.statusCode).toBe(202);
    const rows = await prisma.publisherRequest.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      publication: 'stratechery',
      kind: 'CORRECTION',
      email: 'editor@example.com',
      handled: false,
    });
  });

  it('accepts a removal without asking the publisher to justify it', async () => {
    // Deliberate product decision, not an oversight: the cost of honouring a
    // fraudulent removal is one missing directory page; the cost of refusing a
    // real one is a publisher telling people we would not delist them.
    const res = await app.inject({
      method: 'POST',
      url: '/publisher-requests',
      payload: { ...body, kind: 'REMOVAL', message: 'Please remove us.' },
    });

    expect(res.statusCode).toBe(202);
    const row = await prisma.publisherRequest.findFirst();
    expect(row?.kind).toBe('REMOVAL');
  });

  it.each([
    ['a path instead of a slug', { publication: '../../etc/passwd' }],
    ['a slug with spaces and capitals', { publication: 'Not A Slug' }],
    ['a malformed email', { email: 'not-an-email' }],
    ['an empty message', { message: '' }],
    ['an oversized message', { message: 'x'.repeat(PUBLISHER_MESSAGE_MAX + 1) }],
    ['an unknown kind', { kind: 'DELETE_EVERYTHING' }],
  ])('rejects %s', async (_label, patch) => {
    const res = await app.inject({
      method: 'POST',
      url: '/publisher-requests',
      payload: { ...body, ...patch },
    });
    // 400, specifically — NOT `>= 400`. A rate-limited 429 also satisfies
    // `>= 400`, which is exactly how this assertion went vacuous when the
    // limiter was shared across the file and already exhausted.
    expect(res.statusCode).toBe(400);
    expect(await prisma.publisherRequest.count()).toBe(0);
  });

  it('rate-limits by IP, and says so rather than failing silently', async () => {
    // 5 an hour. The honest case files one request once; the limit exists
    // because this is the one write an abuser needs no account to reach.
    const results: number[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await app.inject({ method: 'POST', url: '/publisher-requests', payload: body });
      results.push(res.statusCode);
    }

    expect(results.filter((s) => s === 202)).toHaveLength(5);
    expect(results.filter((s) => s === 429)).toHaveLength(2);
    // Over-limit calls must not have written anything.
    expect(await prisma.publisherRequest.count()).toBe(5);
  });

  it('forwards to the private inbox with Reply-To set to the publisher', async () => {
    const transport = createCapturingEmailTransport();
    const withInbox = await createTestServer({
      prisma,
      emailTransport: transport,
      config: { FEEDBACK_INBOX_ADDRESS: 'inbox@example.com' },
    });
    try {
      await withInbox.inject({ method: 'POST', url: '/publisher-requests', payload: body });

      expect(transport.sent).toHaveLength(1);
      const mail = transport.sent[0]!;
      expect(mail.to).toBe('inbox@example.com');
      // Answering the notification has to reach the publisher, or the process
      // needs someone to copy an address out of an admin page.
      expect(mail.replyTo).toBe('editor@example.com');
      expect(mail.subject).toContain('stratechery');
      expect(mail.text).toContain('The founding year is wrong.');
    } finally {
      await withInbox.close();
    }
  });

  it('stores the request even when mail is dead', async () => {
    // The row is the source of truth. A dead or unconfigured mail path must
    // never turn a stored request into a 500 — the publisher would retry and we
    // would collect duplicates of something we already have.
    const exploding = {
      send: async () => {
        throw new Error('smtp is down');
      },
      delivers: true,
    };
    const withBadMail = await createTestServer({
      prisma,
      emailTransport: exploding,
      config: { FEEDBACK_INBOX_ADDRESS: 'inbox@example.com' },
    });
    try {
      const res = await withBadMail.inject({
        method: 'POST',
        url: '/publisher-requests',
        payload: body,
      });
      expect(res.statusCode).toBe(202);
      expect(await prisma.publisherRequest.count()).toBe(1);
    } finally {
      await withBadMail.close();
    }
  });

  it('has no read side', async () => {
    // Same reasoning as product feedback: a public status tracker turns "we
    // will look at this" into a queue with an SLA nobody promised.
    const res = await app.inject({ method: 'GET', url: '/publisher-requests' });
    expect(res.statusCode).toBe(404);
  });
});
