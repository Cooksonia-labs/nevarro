import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';

/**
 * The confirmation loop, driven through the real ingestion worker.
 *
 * `sealed-box-isolation.test.js` owns the general one-reader-per-edition
 * invariant and is deliberately not touched. This file covers the new question
 * that loop introduces: a message that is *not* an edition can now cause an
 * outbound fetch and a state change, so it must be shown that the fetch happens
 * only for the reader who asked, and never for anyone else.
 */

const SESSION_COOKIE = 'flimsi_session';
const PUBLIC_DNS = async () => [{ address: '93.184.216.34', family: 4 }];

const logger = { info() {}, warn() {}, error() {} };

function confirmationPayload(recipient, href) {
  return {
    MessageID: `msg-${Math.random().toString(36).slice(2)}`,
    From: 'Stratechery <hello@stratechery.com>',
    FromName: 'Stratechery',
    To: recipient,
    OriginalRecipient: recipient,
    Subject: 'Please confirm your subscription',
    TextBody: `Click to confirm your email: ${href}`,
    HtmlBody: `<p>One more step.</p><a href="${href}">Confirm</a>`,
    Date: new Date().toISOString(),
    // Deliberately no List-Unsubscribe and no List-Id: that is what a real
    // confirmation looks like, and it is why these score below the newsletter
    // threshold and used to be discarded.
    Headers: [],
  };
}

describe('double opt-in confirmation loop', () => {
  let app;
  let prisma;
  let alice;
  let bob;
  let sender;
  let source;
  let fetchCalls;
  let deps;

  async function register(email) {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    return {
      userId: res.json().user.id,
      cookie: res.cookies.find((c) => c.name === SESSION_COOKIE).value,
    };
  }

  async function pendingSubscription(userId, alias) {
    return prisma.subscription.create({
      data: {
        userId,
        senderId: sender.id,
        sourceId: source.id,
        status: 'ACTIVE',
        ingestAddress: alias,
        provisionState: 'VERIFICATION_REQUIRED',
        provisionUpdatedAt: new Date(),
      },
    });
  }

  async function deliver(recipient, href) {
    const raw = await prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        rawPayload: confirmationPayload(recipient, href),
        provider: 'cloudflare',
        deliveredTo: recipient,
        authVerdict: 'pass',
      },
    });
    return processRawInboundEmail(deps, raw.id);
  }

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.rawInboundEmail.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.user.deleteMany();

    alice = await register('alice@example.com');
    bob = await register('bob@example.com');

    sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'hello@stratechery.com',
        fromName: 'Stratechery',
        domain: 'stratechery.com',
      },
    });
    source = await prisma.newsletterSource.create({
      data: { domain: 'stratechery.com', name: 'Stratechery' },
    });

    fetchCalls = [];
    deps = {
      prisma,
      signer: createFakeSigner(),
      logger,
      ingestMode: 'master',
      dnsLookup: PUBLIC_DNS,
      fetchImpl: async (url) => {
        fetchCalls.push(String(url));
        return new Response('Subscription confirmed. Thank you!', { status: 200 });
      },
    };
  });

  it('follows the link and promotes the subscription to ACTIVE / PUBLISHER', async () => {
    const sub = await pendingSubscription(alice.userId, 'u-alice001+stratechery@in.nevarroapp.com');

    await deliver(sub.ingestAddress, 'https://stratechery.com/confirm?t=abc123');

    expect(fetchCalls).toEqual(['https://stratechery.com/confirm?t=abc123']);

    const after = await prisma.subscription.findUnique({
      where: { id: sub.id },
      select: { provisionState: true, deliverySource: true, deliverySourceInferred: true },
    });
    expect(after).toMatchObject({
      provisionState: 'ACTIVE',
      deliverySource: 'PUBLISHER',
      deliverySourceInferred: false,
    });
  });

  // The confirmation reader used to run only when the message scored *below*
  // the newsletter threshold, which made the loop depend on a heuristic never
  // designed to carry it. A publisher whose confirmation carries list headers —
  // an ESP domain plus `Precedence: bulk` clears 50 on its own; a measured
  // Buttondown confirmation reminder scores 60 — had its confirmation filed as
  // an edition and never read.
  it('reads a confirmation that scores as a newsletter', async () => {
    const sub = await pendingSubscription(alice.userId, 'u-alice004+stratechery@in.nevarroapp.com');
    const href = 'https://stratechery.com/confirm?t=scored-high';

    const raw = await prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        rawPayload: {
          ...confirmationPayload(sub.ingestAddress, href),
          // Enough list furniture to clear the threshold, which real
          // confirmations from list-native platforms genuinely carry.
          Headers: [
            { Name: 'List-Unsubscribe', Value: '<https://stratechery.com/unsub>' },
            { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
            { Name: 'Precedence', Value: 'bulk' },
          ],
        },
        provider: 'cloudflare',
        deliveredTo: sub.ingestAddress,
        authVerdict: 'pass',
      },
    });
    const result = await processRawInboundEmail(deps, raw.id);

    // It really did score as a newsletter — otherwise this test proves nothing.
    expect(result.outcome).toBe('stored');
    // And the confirmation was still read and followed.
    expect(fetchCalls).toEqual([href]);
  });

  // The other half of the same change: running the reader on every delivery
  // must not make it follow links in ordinary editions. Its own gates are what
  // stop that, rather than the order it happens to be called in.
  it('follows nothing in an ordinary edition, even with a signup in flight', async () => {
    const sub = await pendingSubscription(alice.userId, 'u-alice005+stratechery@in.nevarroapp.com');

    const raw = await prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        rawPayload: {
          MessageID: `msg-${Math.random().toString(36).slice(2)}`,
          From: 'Stratechery <hello@stratechery.com>',
          FromName: 'Stratechery',
          To: sub.ingestAddress,
          OriginalRecipient: sub.ingestAddress,
          Subject: 'Capital intensity is back',
          TextBody: 'A long essay about the shape of the industry.',
          HtmlBody:
            '<p>A long essay.</p>' +
            Array.from(
              { length: 9 },
              (_, i) => `<a href="https://stratechery.com/story-${i}">Story ${i}</a>`,
            ).join(''),
          Date: new Date().toISOString(),
          Headers: [
            { Name: 'List-Unsubscribe', Value: '<https://stratechery.com/unsub>' },
            { Name: 'List-Id', Value: 'stratechery.stratechery.com' },
          ],
        },
        provider: 'cloudflare',
        deliveredTo: sub.ingestAddress,
        authVerdict: 'pass',
      },
    });
    const result = await processRawInboundEmail(deps, raw.id);

    expect(result.outcome).toBe('stored');
    expect(fetchCalls).toEqual([]);
  });

  it('never writes ACTIVE on a confirmation click — only a delivered edition does', async () => {
    // A followed link proves the publisher accepted us. It does not prove they
    // will ever send anything, and ACTIVE in the subscribe machine means "an
    // edition arrived". Writing it here would rebuild the Substack handler's
    // bug — calling a 2xx success, never once observed delivering.
    //
    // This test caught a real defect in its own fix: `tryTransition` to
    // VERIFYING from a REQUESTED row is ILLEGAL, so it silently wrote nothing,
    // and swapping VERIFYING for ACTIVE changed no result because neither was
    // ever written. `advanceTo` walks the legal path instead.
    const sub = await pendingSubscription(alice.userId, 'u-alice001+stratechery@in.nevarroapp.com');

    await deliver(sub.ingestAddress, 'https://stratechery.com/confirm?t=abc123');

    const after = await prisma.subscription.findUniqueOrThrow({
      where: { id: sub.id },
      select: { subscribeState: true },
    });
    expect(after.subscribeState).toBe('VERIFYING');
    expect(after.subscribeState).not.toBe('ACTIVE');

    // And the trail says how it got there rather than teleporting.
    const events = await prisma.subscriptionEvent.findMany({
      where: { subscriptionId: sub.id },
      orderBy: { at: 'asc' },
      select: { toState: true },
    });
    expect(events.map((e) => e.toState)).toContain('VERIFYING');
  });

  it('SEALED BOX: confirming Alice never touches Bob, on the same publication', async () => {
    const aliceSub = await pendingSubscription(
      alice.userId,
      'u-alice001+stratechery@in.nevarroapp.com',
    );
    const bobSub = await pendingSubscription(
      bob.userId,
      'u-bob00001+stratechery@in.nevarroapp.com',
    );

    await deliver(aliceSub.ingestAddress, 'https://stratechery.com/confirm?t=abc123');

    const bobAfter = await prisma.subscription.findUnique({
      where: { id: bobSub.id },
      select: { provisionState: true, deliverySource: true },
    });
    // Bob asked for his own signup and has not confirmed it. Alice's
    // confirmation is not evidence about Bob's.
    expect(bobAfter).toMatchObject({
      provisionState: 'VERIFICATION_REQUIRED',
      deliverySource: 'UNKNOWN',
    });
  });

  it('THE PHISHING GATE: a link to another host is never fetched', async () => {
    const sub = await pendingSubscription(alice.userId, 'u-alice001+stratechery@in.nevarroapp.com');

    await deliver(sub.ingestAddress, 'https://attacker.example/steal');

    expect(fetchCalls).toEqual([]);
    const after = await prisma.subscription.findUnique({
      where: { id: sub.id },
      select: { provisionState: true, deliverySource: true },
    });
    expect(after).toMatchObject({
      provisionState: 'VERIFICATION_REQUIRED',
      deliverySource: 'UNKNOWN',
    });
  });

  it('never fetches for a subscription the reader did not just request', async () => {
    // "Did not just request" is now expressed as a TERMINAL subscribeState,
    // which is the field gate 1 reads. It used to be expressed as
    // `provisionState: ACTIVE`, and that is precisely the conflation this
    // change removes: the RSS short-circuit sets provisionState ACTIVE the
    // moment a feed parses, so the old spelling also refused every genuine
    // confirmation for a feed-parsing publication.
    //
    // Note the fixture must set this explicitly — the column defaults to
    // REQUESTED, which is in-flight, so omitting it would silently test the
    // opposite of what the name says.
    const sub = await prisma.subscription.create({
      data: {
        userId: alice.userId,
        senderId: sender.id,
        sourceId: source.id,
        status: 'ACTIVE',
        ingestAddress: 'u-alice001+stratechery@in.nevarroapp.com',
        provisionState: 'ACTIVE',
        subscribeState: 'ACTIVE',
        provisionUpdatedAt: new Date(),
      },
    });

    await deliver(sub.ingestAddress, 'https://stratechery.com/confirm?t=abc123');

    expect(fetchCalls).toEqual([]);
  });

  it('still records the raw message rather than losing it', async () => {
    const sub = await pendingSubscription(alice.userId, 'u-alice001+stratechery@in.nevarroapp.com');

    await deliver(sub.ingestAddress, 'https://stratechery.com/confirm?t=abc123');

    const raw = await prisma.rawInboundEmail.findFirst({
      where: { subscriptionId: sub.id },
      select: { processedAt: true, classification: true, detectionScore: true },
    });
    expect(raw.processedAt).not.toBeNull();
    // A confirmation is not an edition, and we do not pretend otherwise.
    expect(raw.classification).not.toBe('newsletter');
    expect(typeof raw.detectionScore).toBe('number');
  });

  it('creates no edition and no cross-reader read path', async () => {
    const sub = await pendingSubscription(alice.userId, 'u-alice001+stratechery@in.nevarroapp.com');

    await deliver(sub.ingestAddress, 'https://stratechery.com/confirm?t=abc123');

    const issues = await prisma.newsletterIssue.findMany({ select: { id: true } });
    expect(issues).toEqual([]);
  });
});
