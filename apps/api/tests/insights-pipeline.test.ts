import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer, testConfig } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { generateInsightForIssue } from '../src/services/insights/insights-service.js';
import type { Config } from '../src/config.js';

const SESSION_COOKIE = 'flimsi_session';
const logger = { info: vi.fn(), warn: vi.fn() };

const MODEL_JSON = JSON.stringify({
  headline: 'Boeing moves 737 fuselage work to a second supplier',
  summary:
    'Boeing is shifting part of its 737 fuselage production to a second supplier after two quarters of delivery misses.',
  importance_score: 8,
  category: 'business',
  key_points: ['Roughly 15% of output moves in Q3'],
  entities: ['Boeing'],
  action_items: [],
});

/** A fake Anthropic that counts calls, so "did we pay twice?" is assertable. */
function fakeAnthropic(body: string = MODEL_JSON) {
  const calls: unknown[] = [];
  const impl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    calls.push(init?.body);
    return new Response(JSON.stringify({ content: [{ text: body }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function insightsConfig(over: Partial<Config> = {}): Config {
  return {
    ...testConfig,
    ANTHROPIC_API_KEY: 'test-key',
    ANTHROPIC_MODEL: 'claude-haiku-4-5-20251001',
    INSIGHTS_ENABLED: true,
    INSIGHTS_DAILY_LIMIT: 2000,
    INSIGHTS_MIN_BODY_CHARS: 400,
    ...over,
  } as Config;
}

const LONG_BODY = `Boeing announced a shift of 737 fuselage production. ${'Detail sentence about the supply chain. '.repeat(30)}`;

describe('insight generation', () => {
  let prisma: PrismaClient;
  let senderId: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.issueInsight.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.newsletterSender.deleteMany();
    logger.info.mockClear();
    const sender = await prisma.newsletterSender.create({
      data: { fromEmail: 'letters@avweek.com', fromName: 'Aviation Week', domain: 'avweek.com' },
    });
    senderId = sender.id;
  });

  async function seedIssue(snippet = LONG_BODY) {
    return prisma.newsletterIssue.create({
      data: {
        senderId,
        subject: 'Supplier update',
        snippet,
        contentHash: `hash-${Math.random()}`,
        htmlStorageKey: 'issues/x/sanitized.html',
        receivedAt: new Date(),
      },
      select: { id: true },
    });
  }

  it('generates, stores and mirrors an insight', async () => {
    const issue = await seedIssue();
    const anthropic = fakeAnthropic();
    const onEnriched = vi.fn();

    const result = await generateInsightForIssue(
      { prisma, config: insightsConfig(), logger, fetchImpl: anthropic.impl, onEnriched },
      issue.id,
    );

    expect(result.outcome).toBe('generated');
    const row = await prisma.issueInsight.findUniqueOrThrow({ where: { issueId: issue.id } });
    expect(row.status).toBe('READY');
    expect(row.importanceScore).toBe(8);
    expect(row.category).toBe('business');
    expect(row.keyPoints).toEqual(['Roughly 15% of output moves in Q3']);
    expect(row.model).toBe('claude-haiku-4-5-20251001');
    expect(row.generatedAt).not.toBeNull();
    expect(onEnriched).toHaveBeenCalledOnce();
  });

  it('never pays twice for the same edition', async () => {
    const issue = await seedIssue();
    const anthropic = fakeAnthropic();
    const deps = { prisma, config: insightsConfig(), logger, fetchImpl: anthropic.impl };

    await generateInsightForIssue(deps, issue.id);
    const second = await generateInsightForIssue(deps, issue.id);

    expect(second.outcome).toBe('already-generated');
    expect(anthropic.calls).toHaveLength(1);
  });

  it('has already stored the insight at the moment the mirror runs', async () => {
    // `insights-service.ts` documents an ordering invariant in its own comment:
    // "Postgres first: it's the source of truth the feed reads, so a
    // search-index outage can never lose a generation we paid for."
    //
    // That was prose, and prose is a claim nobody tests. The existing
    // failing-mirror test below does NOT pin it: move `onEnriched` above the
    // upsert and that test still passes, because the throw is caught and the
    // upsert then runs anyway. It asserts the row exists *afterwards*, which is
    // true either way.
    //
    // This asserts ordering rather than presence — the row has to be readable
    // from inside the mirror callback, which is only possible if the write
    // already happened. That is the difference between "we stored it" and "we
    // stored it before spending the mirror's failure budget".
    const issue = await seedIssue();
    const anthropic = fakeAnthropic();
    let statusAtMirrorTime: string | null | undefined;

    await generateInsightForIssue(
      {
        prisma,
        config: insightsConfig(),
        logger,
        fetchImpl: anthropic.impl,
        onEnriched: async () => {
          const row = await prisma.issueInsight.findUnique({ where: { issueId: issue.id } });
          statusAtMirrorTime = row?.status ?? null;
        },
      },
      issue.id,
    );

    // `undefined` would mean the mirror never ran; `null` would mean it ran
    // before the row existed. Both are failures, and they are different ones.
    expect(statusAtMirrorTime).toBe('READY');
  });

  it('does not block a generation on a failing search-index mirror', async () => {
    const issue = await seedIssue();
    const anthropic = fakeAnthropic();
    const result = await generateInsightForIssue(
      {
        prisma,
        config: insightsConfig(),
        logger,
        fetchImpl: anthropic.impl,
        onEnriched: () => {
          throw new Error('typesense down');
        },
      },
      issue.id,
    );

    // Postgres is the source of truth; an index outage must not lose a
    // generation we already paid for.
    expect(result.outcome).toBe('generated');
    const row = await prisma.issueInsight.findUniqueOrThrow({ where: { issueId: issue.id } });
    expect(row.status).toBe('READY');
  });

  it('records a FAILED row when the model returns nothing usable', async () => {
    const issue = await seedIssue();
    const anthropic = fakeAnthropic('I could not read that newsletter.');

    const result = await generateInsightForIssue(
      { prisma, config: insightsConfig(), logger, fetchImpl: anthropic.impl },
      issue.id,
    );

    expect(result.outcome).toBe('failed');
    const row = await prisma.issueInsight.findUniqueOrThrow({ where: { issueId: issue.id } });
    expect(row.status).toBe('FAILED');
    expect(row.attempts).toBe(1);
    // A FAILED row is retryable — the input hash must not short-circuit it.
    const retry = await generateInsightForIssue(
      { prisma, config: insightsConfig(), logger, fetchImpl: fakeAnthropic().impl },
      issue.id,
    );
    expect(retry.outcome).toBe('generated');
  });

  it('skips an edition with too little to say, without calling the model', async () => {
    const issue = await seedIssue('See you next week.');
    const anthropic = fakeAnthropic();

    const result = await generateInsightForIssue(
      { prisma, config: insightsConfig(), logger, fetchImpl: anthropic.impl },
      issue.id,
    );

    expect(result.outcome).toBe('skipped-short');
    expect(anthropic.calls).toHaveLength(0);
    const row = await prisma.issueInsight.findUniqueOrThrow({ where: { issueId: issue.id } });
    expect(row.status).toBe('SKIPPED');
  });

  it('stops at the daily cap rather than spending without limit', async () => {
    const anthropic = fakeAnthropic();
    const config = insightsConfig({ INSIGHTS_DAILY_LIMIT: 1 });

    const first = await seedIssue();
    await generateInsightForIssue({ prisma, config, logger, fetchImpl: anthropic.impl }, first.id);
    expect(anthropic.calls).toHaveLength(1);

    const second = await seedIssue();
    const result = await generateInsightForIssue(
      { prisma, config, logger, fetchImpl: anthropic.impl },
      second.id,
    );

    expect(result.outcome).toBe('skipped-daily-cap');
    expect(anthropic.calls).toHaveLength(1);
  });

  it('does nothing at all when the pipeline is switched off', async () => {
    const issue = await seedIssue();
    const anthropic = fakeAnthropic();

    for (const config of [
      insightsConfig({ INSIGHTS_ENABLED: false }),
      // A key on its own must not start spending on every ingested edition.
      insightsConfig({ ANTHROPIC_API_KEY: undefined }),
    ]) {
      const result = await generateInsightForIssue(
        { prisma, config, logger, fetchImpl: anthropic.impl },
        issue.id,
      );
      expect(result.outcome).toBe('skipped-disabled');
    }
    expect(anthropic.calls).toHaveLength(0);
    expect(await prisma.issueInsight.count()).toBe(0);
  });

  it('sends Haiku and the anchored prompt', async () => {
    const issue = await seedIssue();
    const anthropic = fakeAnthropic();
    await generateInsightForIssue(
      { prisma, config: insightsConfig(), logger, fetchImpl: anthropic.impl },
      issue.id,
    );

    const body = JSON.parse(String(anthropic.calls[0])) as {
      model: string;
      system: string;
      messages: { content: string }[];
    };
    expect(body.model).toBe('claude-haiku-4-5-20251001');
    expect(body.system).toContain('Most editions are 3-5. Do not inflate.');
    expect(body.messages[0]!.content).toContain('Aviation Week');
  });
});

describe('GET /intelligence and /issues/:id/insight', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  async function registerAndLogin(email: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
    return { userId: (res.json() as { user: { id: string } }).user.id, cookie: cookie! };
  }

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      signer: createFakeSigner(),
      config: { ANTHROPIC_API_KEY: 'test-key', INSIGHTS_ENABLED: true },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.issueInsight.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function seedInsight(opts: { subscribeUserId?: string; importance?: number } = {}) {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `letters-${Math.random()}@avweek.com`,
        fromName: 'Aviation Week',
        domain: 'avweek.com',
      },
    });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'Supplier update',
        contentHash: `hash-${Math.random()}`,
        htmlStorageKey: 'k',
        receivedAt: new Date(),
      },
    });
    await prisma.issueInsight.create({
      data: {
        issueId: issue.id,
        status: 'READY',
        headline: 'Boeing moves fuselage work',
        summary: 'Boeing shifted production.',
        keyPoints: ['A specific point'],
        entities: ['Boeing'],
        actionItems: [],
        category: 'business',
        importanceScore: opts.importance ?? 8,
        generatedAt: new Date(),
      },
    });
    if (opts.subscribeUserId) {
      await prisma.subscription.create({
        data: { userId: opts.subscribeUserId, senderId: sender.id, status: 'ACTIVE' },
      });
    }
    return { senderId: sender.id, issueId: issue.id };
  }

  it('requires a session', async () => {
    expect((await app.inject({ method: 'GET', url: '/intelligence' })).statusCode).toBe(401);
  });

  it('returns only insights for editions the caller subscribes to', async () => {
    const alice = await registerAndLogin('intel-alice@example.com');
    const bob = await registerAndLogin('intel-bob@example.com');

    const mine = await seedInsight({ subscribeUserId: alice.userId });
    await seedInsight({ subscribeUserId: bob.userId });

    const res = await app.inject({
      method: 'GET',
      url: '/intelligence',
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: { issueId: string }[]; configured: boolean };
    expect(body.configured).toBe(true);
    expect(body.items.map((i) => i.issueId)).toEqual([mine.issueId]);
  });

  it('orders by importance, and honours a minimum', async () => {
    const alice = await registerAndLogin('intel-order@example.com');
    await seedInsight({ subscribeUserId: alice.userId, importance: 3 });
    const high = await seedInsight({ subscribeUserId: alice.userId, importance: 9 });

    const res = await app.inject({
      method: 'GET',
      url: '/intelligence',
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });
    const items = (res.json() as { items: { issueId: string }[] }).items;
    expect(items[0]!.issueId).toBe(high.issueId);

    const filtered = await app.inject({
      method: 'GET',
      url: '/intelligence?minImportance=7',
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });
    expect((filtered.json() as { items: unknown[] }).items).toHaveLength(1);
  });

  it('404s an insight for an edition the caller does not subscribe to', async () => {
    const alice = await registerAndLogin('intel-gate@example.com');
    const bob = await registerAndLogin('intel-gate2@example.com');
    const theirs = await seedInsight({ subscribeUserId: bob.userId });

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${theirs.issueId}/insight`,
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });
    // Same 404 as a non-existent edition — the distinction isn't theirs to see.
    expect(res.statusCode).toBe(404);

    const missing = await app.inject({
      method: 'GET',
      url: '/issues/does-not-exist/insight',
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });
    expect(missing.statusCode).toBe(404);
  });

  it('serves an insight for an edition the caller does subscribe to', async () => {
    const alice = await registerAndLogin('intel-ok@example.com');
    const mine = await seedInsight({ subscribeUserId: alice.userId });

    const res = await app.inject({
      method: 'GET',
      url: `/issues/${mine.issueId}/insight`,
      cookies: { [SESSION_COOKIE]: alice.cookie },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { headline: string }).headline).toBe('Boeing moves fuselage work');
  });
});

describe('insights switched off', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  it('serves an empty feed with configured:false rather than a 503', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'intel-off@example.com', password: 'strong-pw-1234' },
    });
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)!.value;

    const feed = await app.inject({
      method: 'GET',
      url: '/intelligence',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    // This backs a whole rail space — a 503 would render as a broken page.
    expect(feed.statusCode).toBe(200);
    // `windowHours` rides along even when the pipeline is off, so the empty
    // state can name the real rule instead of hardcoding a number.
    // `items` is kept beside `stories` so a web bundle from before grouping
    // keeps working through a deploy rollover.
    expect(feed.json()).toEqual({ stories: [], items: [], configured: false, windowHours: 36 });

    // The per-issue detail does 503, matching its sibling /issues/:id/summary.
    const detail = await app.inject({
      method: 'GET',
      url: '/issues/whatever/insight',
      cookies: { [SESSION_COOKIE]: cookie },
    });
    expect(detail.statusCode).toBe(503);
  });
});
