import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';
import { createFakeSigner } from './helpers/test-server.js';
import { fixtureToPayload } from './helpers/eml-fixtures.js';

const SESSION_COOKIE = 'flimsi_session';
const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

/** @type {import('@prisma/client').PrismaClient} */
let prisma;
/** @type {import('fastify').FastifyInstance} */
let app;
/** @type {{ jobs: { name: string, data: *, opts: * }[], add: Function }} */
let emailSendQueue;
let unsubCheckQueue;
let playwrightQueue;
/** @type {typeof fetch} */
let tier1Fetch;

function fakeQueue() {
  const jobs = [];
  return {
    jobs,
    add: async (name, data, opts) => {
      jobs.push({ name, data, opts });
    },
  };
}

beforeAll(async () => {
  prisma = await setupTestDb();
});

afterAll(async () => {
  await app?.close();
  await teardownTestDb();
});

beforeEach(async () => {
  await app?.close();
  emailSendQueue = fakeQueue();
  unsubCheckQueue = fakeQueue();
  playwrightQueue = fakeQueue();
  tier1Fetch = vi.fn(async () => new Response('ok', { status: 200 }));
  app = await createTestServer({
    prisma,
    unsubscribe: {
      emailSendQueue,
      unsubCheckQueue,
      playwrightQueue,
      fetchImpl: (...args) => tier1Fetch(...args),
    },
  });
  await prisma.userIssueEvent.deleteMany();
  await prisma.rawInboundEmail.deleteMany();
  await prisma.newsletterIssue.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.newsletterSender.deleteMany();
  await prisma.user.deleteMany();
});

async function freshUser() {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: {
      email: `u-${Math.random().toString(36).slice(2)}@example.com`,
      password: 'strong-pw-1234',
    },
  });
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
  const body = res.json();
  return { cookie: `${SESSION_COOKIE}=${session.value}`, userId: body.user.id };
}

/**
 * @param {string} userId
 * @param {object} [overrides]
 */
async function createSubscription(userId, overrides = {}) {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `letters-${Math.random().toString(36).slice(2)}@sender.com`,
      fromName: 'Sender',
      domain: 'sender.com',
    },
  });
  return prisma.subscription.create({
    data: {
      userId,
      senderId: sender.id,
      status: 'ACTIVE',
      listUnsubscribeHttp: 'https://sender.com/unsub?t=1',
      listUnsubscribeMailto: 'mailto:unsub@sender.com',
      listUnsubscribePost: true,
      ...overrides,
    },
  });
}

describe('POST /subscriptions/:id/unsubscribe', () => {
  it('requires auth', async () => {
    const res = await app.inject({ method: 'POST', url: '/subscriptions/x/unsubscribe' });
    expect(res.statusCode).toBe(401);
  });

  it("404s on another user's subscription", async () => {
    const owner = await freshUser();
    const intruder = await freshUser();
    const subscription = await createSubscription(owner.userId);

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe`,
      headers: { cookie: intruder.cookie },
    });
    expect(res.statusCode).toBe(404);
  });

  it('stops at tier 1 when one-click succeeds', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await createSubscription(userId);

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      tier: 1,
      unsubState: 'UNSUBSCRIBED',
      status: 'UNSUBSCRIBED',
    });
    expect(emailSendQueue.jobs).toHaveLength(0);
    expect(playwrightQueue.jobs).toHaveLength(0);
  });

  it('falls through to tier 2 when one-click fails', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await createSubscription(userId);
    tier1Fetch = vi.fn(async () => new Response('err', { status: 500 }));

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ tier: 2, unsubState: 'EMAIL_SENT' });
    expect(emailSendQueue.jobs).toHaveLength(1);
    expect(unsubCheckQueue.jobs).toHaveLength(1);
    expect(playwrightQueue.jobs).toHaveLength(0);
  });

  // The headline change: this case used to queue a headless browser at the
  // publisher's site on its own. Tier 3 is someone else's website being driven
  // by a bot, and nobody asked for it — so the cascade now stops at tier 2 and
  // waits. `playwrightQueue` staying empty IS the assertion.
  it('does NOT queue a browser attempt when tiers 1 and 2 are unavailable', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await createSubscription(userId, {
      listUnsubscribePost: false,
      listUnsubscribeMailto: null,
    });

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ tier: 2, unsubState: 'MANUAL_REQUIRED' });
    expect(playwrightQueue.jobs).toHaveLength(0);
    // The publisher's page still comes back, so the reader can finish it
    // themselves in one click without us automating anything.
    expect(res.json().listUnsubscribeHttp).toBeTruthy();
  });

  it('marks MANUAL_REQUIRED when no unsubscribe channel exists at all', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await createSubscription(userId, {
      listUnsubscribePost: false,
      listUnsubscribeMailto: null,
      listUnsubscribeHttp: null,
    });

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ tier: 2, unsubState: 'MANUAL_REQUIRED' });
    expect(playwrightQueue.jobs).toHaveLength(0);
  });

  // Whether the publisher accepted (`unsubState`) and whether we still deliver
  // (`status`) are different questions. Every one of these used to answer the
  // second one "yes, still ACTIVE" — and the feed refresh selects on ACTIVE, so
  // the user kept receiving what they had just unsubscribed from.
  describe('stops delivery regardless of what the publisher does', () => {
    const cases = [
      [
        'no channel at all (the RSS case)',
        { listUnsubscribePost: false, listUnsubscribeMailto: null, listUnsubscribeHttp: null },
        'MANUAL_REQUIRED',
      ],
      // Converged with the case above it: the two differed only in whether a
      // browser could be automated, and neither is automated now.
      [
        'http only, waiting on the reader',
        { listUnsubscribePost: false, listUnsubscribeMailto: null },
        'MANUAL_REQUIRED',
      ],
      ['mailto only', { listUnsubscribePost: false, listUnsubscribeHttp: null }, 'EMAIL_SENT'],
    ];

    for (const [label, overrides, expectedUnsubState] of cases) {
      it(`parks the subscription at PAUSED — ${label}`, async () => {
        const { cookie, userId } = await freshUser();
        const subscription = await createSubscription(userId, overrides);

        const res = await app.inject({
          method: 'POST',
          url: `/subscriptions/${subscription.id}/unsubscribe`,
          headers: { cookie },
        });

        expect(res.statusCode).toBe(200);
        expect(res.json()).toMatchObject({ unsubState: expectedUnsubState, status: 'PAUSED' });

        const after = await prisma.subscription.findUniqueOrThrow({
          where: { id: subscription.id },
          select: { status: true, unsubState: true },
        });
        expect(after.status).not.toBe('ACTIVE');
        // PAUSED, not UNSUBSCRIBED: UNSUBSCRIBED asserts the publisher accepted,
        // which is precisely what none of these tiers established.
        expect(after.status).toBe('PAUSED');
        expect(after.unsubState).toBe(expectedUnsubState);
      });
    }

    it('leaves a genuine tier-1 success as UNSUBSCRIBED, not PAUSED', async () => {
      const { cookie, userId } = await freshUser();
      const subscription = await createSubscription(userId);

      const res = await app.inject({
        method: 'POST',
        url: `/subscriptions/${subscription.id}/unsubscribe`,
        headers: { cookie },
      });

      expect(res.json()).toMatchObject({ unsubState: 'UNSUBSCRIBED', status: 'UNSUBSCRIBED' });
    });
  });
});

describe('auto-archive after unsubscribe', () => {
  it('archives a new issue from an UNSUBSCRIBED sender for that user', async () => {
    // user whose inbound address matches the fixture recipient
    const user = await prisma.user.create({
      data: {
        email: 'fixture-owner@example.com',
        account: {
          create: {
            publicId: 'acc_000000000000000000000000000000aa',
            addresses: { create: { address: 'u-Ab3dEf9z@in.flimsi.app', isPrimary: true } },
          },
        },
      },
    });

    // first delivery establishes sender + subscription
    const payload = await fixtureToPayload('substack-newsletter.eml');
    const firstRaw = await prisma.rawInboundEmail.create({
      data: { receivedAt: new Date(), rawPayload: payload, processedAt: null },
    });
    const signer = createFakeSigner();
    const first = await processRawInboundEmail(
      { prisma, signer, logger: silentLogger, ingestMode: 'forwarding' },
      firstRaw.id,
    );
    expect(first.autoArchived).toBe(false);

    // user unsubscribes
    const sender = await prisma.newsletterSender.findUniqueOrThrow({
      where: { fromEmail: 'stratechery@substack.com' },
    });
    await prisma.subscription.update({
      where: { userId_senderId: { userId: user.id, senderId: sender.id } },
      data: { status: 'UNSUBSCRIBED', unsubState: 'UNSUBSCRIBED' },
    });

    // sender mails again anyway
    const secondPayload = {
      ...payload,
      Subject: 'One more newsletter',
      MessageID: 'late-arrival@substack.com',
      Date: new Date().toUTCString(),
    };
    const secondRaw = await prisma.rawInboundEmail.create({
      data: { receivedAt: new Date(), rawPayload: secondPayload, processedAt: null },
    });
    const second = await processRawInboundEmail(
      { prisma, signer, logger: silentLogger, ingestMode: 'forwarding' },
      secondRaw.id,
    );
    expect(second.outcome).toBe('stored');
    expect(second.autoArchived).toBe(true);

    const archive = await prisma.userIssueEvent.findFirst({
      where: { userId: user.id, issueId: second.issueId, eventType: 'ARCHIVED' },
    });
    expect(archive).not.toBeNull();

    // subscription stays unsubscribed — ingestion must not resurrect it
    const subscription = await prisma.subscription.findUniqueOrThrow({
      where: { userId_senderId: { userId: user.id, senderId: sender.id } },
    });
    expect(subscription.status).toBe('UNSUBSCRIBED');
  });
});

/**
 * Tier 3 is reachable only by asking.
 *
 * The cascade used to queue a headless browser at the publisher's own
 * unsubscribe page by itself, from two separate call sites — inline when tiers
 * 1-2 failed, and again 48 hours later from the confirmation sweep. Nobody
 * consented to either, and it is a third party's website being driven by a
 * bot. These cover the single door that replaced them.
 */
describe('POST /subscriptions/:id/unsubscribe/finish', () => {
  /** Walk a subscription to the state the cascade actually leaves behind. */
  async function stalled(userId, cookie) {
    const subscription = await createSubscription(userId, {
      listUnsubscribePost: false,
      listUnsubscribeMailto: null,
    });
    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe`,
      headers: { cookie },
    });
    expect(res.json()).toMatchObject({ unsubState: 'MANUAL_REQUIRED' });
    expect(playwrightQueue.jobs).toHaveLength(0);
    return subscription;
  }

  it('queues the browser attempt when the reader asks', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await stalled(userId, cookie);

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe/finish`,
      headers: { cookie },
    });

    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ tier: 3, unsubState: 'PENDING' });
    expect(playwrightQueue.jobs).toHaveLength(1);
    expect(playwrightQueue.jobs[0].data.subscriptionId).toBe(subscription.id);
  });

  // A double-click, or a replayed request, must not point two browsers at the
  // same publisher. The second call sees PENDING and refuses.
  it('refuses a second attempt while one is already queued', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await stalled(userId, cookie);
    const url = `/subscriptions/${subscription.id}/unsubscribe/finish`;

    expect((await app.inject({ method: 'POST', url, headers: { cookie } })).statusCode).toBe(202);
    const second = await app.inject({ method: 'POST', url, headers: { cookie } });

    expect(second.statusCode).toBe(409);
    expect(playwrightQueue.jobs).toHaveLength(1);
  });

  // Nothing to drive: no publisher page means tier 3 has no target, and the
  // row has to stay where a human can act on it.
  it('409s when the publisher offers no unsubscribe page', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await createSubscription(userId, {
      listUnsubscribePost: false,
      listUnsubscribeMailto: null,
      listUnsubscribeHttp: null,
    });
    await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe`,
      headers: { cookie },
    });

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe/finish`,
      headers: { cookie },
    });

    expect(res.statusCode).toBe(409);
    expect(playwrightQueue.jobs).toHaveLength(0);
  });

  // Asking to finish something that was never attempted is a stale client, and
  // must not be a shortcut past tiers 1-2 straight into a browser.
  it('409s when the cascade was never run', async () => {
    const { cookie, userId } = await freshUser();
    const subscription = await createSubscription(userId, {});

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe/finish`,
      headers: { cookie },
    });

    expect(res.statusCode).toBe(409);
    expect(playwrightQueue.jobs).toHaveLength(0);
  });

  // Same rule as the rest of this file: 404, not 403, so an id cannot be
  // probed for existence — and emphatically no browser run for someone else's
  // subscription.
  it('404s for a subscription belonging to someone else', async () => {
    const owner = await freshUser();
    const subscription = await stalled(owner.userId, owner.cookie);
    const stranger = await freshUser();

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe/finish`,
      headers: { cookie: stranger.cookie },
    });

    expect(res.statusCode).toBe(404);
    expect(playwrightQueue.jobs).toHaveLength(0);
  });

  // The operator's kill switch sits over the consent, not instead of it.
  it('503s when the browser tier is switched off', async () => {
    await app.close();
    app = await createTestServer({
      prisma,
      config: { UNSUB_BROWSER_ENABLED: false },
      unsubscribe: {
        emailSendQueue,
        unsubCheckQueue,
        playwrightQueue,
        fetchImpl: (...args) => tier1Fetch(...args),
      },
    });
    const { cookie, userId } = await freshUser();
    const subscription = await stalled(userId, cookie);

    const res = await app.inject({
      method: 'POST',
      url: `/subscriptions/${subscription.id}/unsubscribe/finish`,
      headers: { cookie },
    });

    expect(res.statusCode).toBe(503);
    expect(playwrightQueue.jobs).toHaveLength(0);
  });
});
