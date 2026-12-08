import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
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

/** A model response in the shape the parser expects. */
function anthropicReply(payload: unknown): Response {
  return new Response(JSON.stringify({ content: [{ text: JSON.stringify(payload) }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const GOOD_REVIEW = {
  topics: [{ label: 'on-device AI', trend: 'rising', sourceIndices: [1] }],
  narrative: 'Both newsletters framed local inference as a platform shift.',
};

describe('stack review routes', () => {
  let prisma: PrismaClient;
  /** Anthropic calls made by the server under test. */
  let calls: string[];
  let modelFetch: typeof fetch;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(() => {
    calls = [];
  });

  /** A server with the key configured, so the routes are live. */
  async function configuredServer(reply: () => Response = () => anthropicReply(GOOD_REVIEW)) {
    modelFetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return reply();
    }) as unknown as typeof fetch;
    return createTestServer({
      prisma,
      config: { ANTHROPIC_API_KEY: 'test-key' },
      stackReviewFetch: modelFetch,
      // `null` would be ideal to force-skip the catalog tier, but the route owns
      // that dep; Typesense is unconfigured in tests so it resolves to null anyway.
    });
  }

  /** A stack owned by `cookie`'s user, holding one subscribed newsletter with an
   *  in-window edition — the minimum for a review to have anything to say. */
  async function seedStackWithEdition(
    app: FastifyInstance,
    cookie: string,
    suffix: string,
  ): Promise<{ stackId: string; senderId: string }> {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `review-${suffix}@example.com`,
        fromName: `Sender ${suffix}`,
        domain: `${suffix}.example.com`,
      },
    });
    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } });
    const userId = (me.json() as { id: string }).id;

    await prisma.subscription.create({ data: { userId, senderId: sender.id } });
    await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'Local inference gets cheap',
        snippet: 'On-device models are now good enough to ship.',
        receivedAt: new Date(),
        // No signer is wired in these tests, so the body is never fetched and
        // reviews ground on the snippet. The key just has to exist.
        htmlStorageKey: `bodies/${suffix}.html`,
      },
    });

    const created = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie },
      payload: { title: `Stack ${suffix}` },
    });
    const stackId = (created.json() as { id: string }).id;

    await app.inject({
      method: 'POST',
      url: `/stacks/${stackId}/items`,
      headers: { cookie },
      payload: {
        domain: `${suffix}.example.com`,
        name: `Sender ${suffix}`,
        senderId: sender.id,
      },
    });
    return { stackId, senderId: sender.id };
  }

  it('503s both endpoints while ANTHROPIC_API_KEY is unset', async () => {
    // This is what keeps the panel hidden in production today.
    const app = await createTestServer({ prisma, config: { ANTHROPIC_API_KEY: undefined } });
    const cookie = await registerUser(app, 'review-unconfigured@example.com');

    const rollup = await app.inject({
      method: 'GET',
      url: '/stacks/review/rollup',
      headers: { cookie },
    });
    expect(rollup.statusCode).toBe(503);

    const single = await app.inject({
      method: 'GET',
      url: '/stacks/anything/review',
      headers: { cookie },
    });
    expect(single.statusCode).toBe(503);
    await app.close();
  });

  // The kill switch: a deploy that holds a credential but wants AI off entirely
  // must behave exactly as an uncredentialled one, and must not spend a request
  // finding out.
  it('503s both endpoints when AI_ENABLED is false despite a credential', async () => {
    const app = await createTestServer({
      prisma,
      config: { ANTHROPIC_API_KEY: 'test-key', AI_ENABLED: false },
      stackReviewFetch: (async () => {
        calls.push('should-never-happen');
        return anthropicReply(GOOD_REVIEW);
      }) as unknown as typeof fetch,
    });
    const cookie = await registerUser(app, 'review-ai-disabled@example.com');

    const rollup = await app.inject({
      method: 'GET',
      url: '/stacks/review/rollup',
      headers: { cookie },
    });
    const single = await app.inject({
      method: 'GET',
      url: '/stacks/anything/review',
      headers: { cookie },
    });

    expect(rollup.statusCode).toBe(503);
    expect(single.statusCode).toBe(503);
    expect(calls).toEqual([]);
    await app.close();
  });

  // The same kill switch, on the Gemini provider. `isAiEnabled` short-circuits
  // before `hasProviderCredential`, so this should hold for any provider — but
  // "should" is why the Anthropic case above exists too. A fully credentialled
  // Gemini deploy with AI_ENABLED=false must reach no vendor at all.
  it('503s both endpoints when AI_ENABLED is false on a credentialled gemini deploy', async () => {
    const app = await createTestServer({
      prisma,
      config: {
        AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'g-test-key',
        ANTHROPIC_API_KEY: undefined,
        AI_ENABLED: false,
      },
    });
    const cookie = await registerUser(app, 'review-gemini-disabled@example.com');

    const rollup = await app.inject({
      method: 'GET',
      url: '/stacks/review/rollup',
      headers: { cookie },
    });
    const single = await app.inject({
      method: 'GET',
      url: '/stacks/anything/review',
      headers: { cookie },
    });

    expect(rollup.statusCode).toBe(503);
    expect(single.statusCode).toBe(503);
    await app.close();
  });

  it('requires auth', async () => {
    const app = await configuredServer();
    const res = await app.inject({ method: 'GET', url: '/stacks/review/rollup' });
    expect(res.statusCode).toBe(401);
    await app.close();
  });

  it('generates a review on first view and serves the cache after', async () => {
    const app = await configuredServer();
    const cookie = await registerUser(app, 'review-cache@example.com');
    const { stackId } = await seedStackWithEdition(app, cookie, 'cache');

    const first = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie },
    });
    expect(first.statusCode).toBe(200);
    const body = first.json() as {
      topics: { label: string; mentions: number }[];
      narrative: string;
    };
    expect(body.topics[0]?.label).toBe('on-device AI');
    expect(body.narrative).toContain('platform shift');
    expect(calls).toHaveLength(1);

    // Second view must not call the model again — that's the whole caching point.
    const second = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie },
    });
    expect(second.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    await app.close();
  });

  it('404s a stack owned by someone else, without revealing it exists', async () => {
    const app = await configuredServer();
    const ownerCookie = await registerUser(app, 'review-owner@example.com');
    const otherCookie = await registerUser(app, 'review-other@example.com');
    const { stackId } = await seedStackWithEdition(app, ownerCookie, 'owned');

    const res = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie: otherCookie },
    });
    expect(res.statusCode).toBe(404);
    // And it must not have burned a model call on someone else's stack.
    expect(calls).toHaveLength(0);
    await app.close();
  });

  it('returns an empty review without calling the model when there are no editions', async () => {
    const app = await configuredServer();
    const cookie = await registerUser(app, 'review-empty@example.com');
    const created = await app.inject({
      method: 'POST',
      url: '/stacks',
      headers: { cookie },
      payload: { title: 'Aspirational' },
    });
    const stackId = (created.json() as { id: string }).id;
    // An item with no senderId and no catalog → nothing to ground on.
    await app.inject({
      method: 'POST',
      url: `/stacks/${stackId}/items`,
      headers: { cookie },
      payload: { domain: 'unknown.example.com', name: 'Unknown' },
    });

    const res = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { topics: unknown[] }).topics).toEqual([]);
    expect(calls).toHaveLength(0);
    await app.close();
  });

  it('does not cache a failed generation, so the next view retries', async () => {
    const app = await configuredServer(() => new Response('nope', { status: 500 }));
    const cookie = await registerUser(app, 'review-retry@example.com');
    const { stackId } = await seedStackWithEdition(app, cookie, 'retry');

    const first = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie },
    });
    expect(first.statusCode).toBe(200);
    expect((first.json() as { topics: unknown[] }).topics).toEqual([]);
    expect(calls).toHaveLength(1);

    // A week-long cache of a transient 500 would be the bad outcome here.
    await app.inject({ method: 'GET', url: `/stacks/${stackId}/review`, headers: { cookie } });
    expect(calls).toHaveLength(2);
    await app.close();
  });

  it('drops a topic whose citations do not resolve, rather than trusting the model', async () => {
    const app = await configuredServer(() =>
      anthropicReply({
        topics: [
          { label: 'hallucinated', trend: 'rising', sourceIndices: [99] },
          { label: 'real', trend: 'new', sourceIndices: [1] },
        ],
        narrative: 'Mixed output.',
      }),
    );
    const cookie = await registerUser(app, 'review-hallucination@example.com');
    const { stackId } = await seedStackWithEdition(app, cookie, 'hallu');

    const res = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie },
    });
    const topics = (res.json() as { topics: { label: string }[] }).topics;
    expect(topics.map((t) => t.label)).toEqual(['real']);
    await app.close();
  });

  it('rolls up across stacks and reuses their cached reviews', async () => {
    const app = await configuredServer();
    const cookie = await registerUser(app, 'review-rollup@example.com');
    await seedStackWithEdition(app, cookie, 'rollupa');
    await seedStackWithEdition(app, cookie, 'rollupb');

    const first = await app.inject({
      method: 'GET',
      url: '/stacks/review/rollup',
      headers: { cookie },
    });
    expect(first.statusCode).toBe(200);
    const body = first.json() as {
      topics: { label: string; stackCount: number }[];
      stackCount: number;
    };
    expect(body.stackCount).toBe(2);
    expect(body.topics[0]?.label).toBe('on-device AI');
    // The same topic in both stacks merges into one chip spanning two stacks.
    expect(body.topics[0]?.stackCount).toBe(2);
    // One generation per stack, and no extra call for the rollup itself.
    expect(calls).toHaveLength(2);

    const second = await app.inject({
      method: 'GET',
      url: '/stacks/review/rollup',
      headers: { cookie },
    });
    expect(second.statusCode).toBe(200);
    expect(calls).toHaveLength(2);
    await app.close();
  });

  it('excludes editions from a newsletter the user unsubscribed from', async () => {
    const app = await configuredServer();
    const cookie = await registerUser(app, 'review-unsubbed@example.com');
    const { stackId, senderId } = await seedStackWithEdition(app, cookie, 'unsub');

    const me = await app.inject({ method: 'GET', url: '/auth/me', headers: { cookie } });
    const userId = (me.json() as { id: string }).id;
    await prisma.subscription.updateMany({
      where: { userId, senderId },
      data: { status: 'UNSUBSCRIBED' },
    });

    const res = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie },
    });
    // No live subscription and no catalog → no grounding, so no model call.
    expect((res.json() as { topics: unknown[] }).topics).toEqual([]);
    expect(calls).toHaveLength(0);
    await app.close();
  });

  it('never serves a review on the public share token', async () => {
    // A review is grounded on the owner's own editions, so no token route exists.
    const app = await configuredServer();
    const cookie = await registerUser(app, 'review-public@example.com');
    const { stackId } = await seedStackWithEdition(app, cookie, 'public');
    const detail = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}`,
      headers: { cookie },
    });
    const token = (detail.json() as { token: string }).token;

    const res = await app.inject({ method: 'GET', url: `/stack/${token}/review` });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  /**
   * The point of the provider abstraction, proved end to end.
   *
   * Every other case here fakes the *Anthropic HTTP call* and so still exercises
   * the Anthropic provider. This one selects a different provider entirely and
   * asserts a real review comes out of the real route — retrieval, grounding,
   * generation, parsing, count recomputation and persistence — with no
   * credential, no network seam, and nothing Anthropic-shaped anywhere.
   *
   * If swapping `AI_PROVIDER` ever stops working, this is what catches it.
   */
  it('serves a real review from a non-Anthropic provider with no credential', async () => {
    const app = await createTestServer({
      prisma,
      config: { AI_PROVIDER: 'fake', ANTHROPIC_API_KEY: undefined },
      // Deliberately no stackReviewFetch: a fetch reaching the network would
      // throw, so passing this proves no HTTP call was attempted at all.
    });
    const cookie = await registerUser(app, 'review-fake-provider@example.com');
    const { stackId } = await seedStackWithEdition(app, cookie, 'fakeprov');

    const res = await app.inject({
      method: 'GET',
      url: `/stacks/${stackId}/review`,
      headers: { cookie },
    });

    expect(res.statusCode).toBe(200);
    const review = res.json() as {
      topics: { label: string; mentions: number; newsletterCount: number }[];
      narrative: string;
      citations: unknown[];
      editionCount: number;
    };
    expect(review.topics.length).toBeGreaterThan(0);
    expect(review.narrative).toContain('fake AI provider');
    expect(review.editionCount).toBeGreaterThan(0);
    // Counts are still server-recomputed from surviving citations, whichever
    // provider produced them — the security property must not be provider-specific.
    expect(review.topics[0]!.mentions).toBeGreaterThan(0);
    expect(review.topics[0]!.newsletterCount).toBeGreaterThan(0);

    // And it persisted, so the cache path works for any provider too.
    const cached = await prisma.stackReview.findFirst({ where: { stackId } });
    expect(cached).not.toBeNull();

    await app.close();
  });
});
