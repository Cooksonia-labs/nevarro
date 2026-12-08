import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { processRawInboundEmail, fanOutNewEdition } from '../src/workers/email-ingestion-worker.js';

/**
 * The sealed-box invariant.
 *
 * Each user is a box, not a tunnel: if A subscribes to a publication and B does
 * not, B must never receive, see, search or reach A's content by any path.
 *
 * Under `INGEST_MODE=master` that is enforced by code, not guaranteed by the
 * schema — one `NewsletterIssue` row per edition hangs off a sender, and
 * authorization is "do you hold a subscription to that sender". Which is a
 * **self-service** boundary: anyone may subscribe to any sender by id.
 *
 * That is correct for an edition Nevarro carries for everyone. It is wrong for a
 * copy the publisher addressed to ONE reader through their per-source alias,
 * which carries their name, their referral code, and their unique
 * `List-Unsubscribe` / manage-preferences link — for many ESPs, possession of
 * that link is authority to change their subscription with the publisher. That
 * was F-1 in SECURITY-REVIEW.md, and these tests are what keep it closed.
 *
 * Written to survive a refactor by someone who does not know the invariant
 * exists: each test states the rule it defends, and none of them depend on the
 * mechanism (`deliveredToUserId`) beyond setting it up.
 */

const SESSION_COOKIE = 'flimsi_session';
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

async function register(app, email) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  return {
    userId: res.json().user.id,
    cookie: res.cookies.find((c) => c.name === SESSION_COOKIE).value,
  };
}

describe('sealed-box isolation', () => {
  let prisma;
  let app;
  let alice;
  let bob;
  let sender;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, config: {} });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.rawInboundEmail.deleteMany();

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    alice = await register(app, `alice-${stamp}@example.com`);
    bob = await register(app, `bob-${stamp}@example.com`);

    // One real publisher. Both readers end up subscribed to this same row —
    // which is exactly the situation the invariant has to survive.
    sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `letters-${stamp}@paidpub.test`,
        fromName: 'Paid Pub',
        domain: 'paidpub.test',
      },
    });
  });

  /** An edition the publisher addressed to Alice personally. */
  async function personalizedEditionForAlice(over = {}) {
    return prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: "Alice's personalized edition",
        snippet: 'Personalized: manage your preferences at /u/alice-secret-token',
        htmlStorageKey: `issues/personalized-${Date.now()}-${Math.random()}.html`,
        contentHash: `personalized-${Date.now()}-${Math.random()}`,
        receivedAt: new Date(),
        deliveredToUserId: alice.userId,
        ...over,
      },
    });
  }

  /** An edition Nevarro carries for everyone (master-address delivery). */
  async function carriedEdition() {
    return prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: 'A carried edition',
        snippet: 'The same content for every subscriber.',
        htmlStorageKey: `issues/carried-${Date.now()}-${Math.random()}.html`,
        contentHash: `carried-${Date.now()}-${Math.random()}`,
        receivedAt: new Date(),
      },
    });
  }

  /** Bob does the ordinary, supported thing: subscribes to that sender. */
  async function bobSubscribes(status = 'ACTIVE') {
    return prisma.subscription.create({
      data: { userId: bob.userId, senderId: sender.id, status },
    });
  }

  const get = (url, who) =>
    app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${who.cookie}` } });

  describe('an in-app subscribe grants no access to another reader’s editions', () => {
    it('B cannot fetch A’s personalized edition by id', async () => {
      const issue = await personalizedEditionForAlice();
      await bobSubscribes();

      const res = await get(`/issues/${issue.id}`, bob);
      // 404, not 403 — indistinguishable from a non-existent id, so it is not an
      // existence oracle either. Matches the house convention.
      expect(res.statusCode).toBe(404);
    });

    it('B cannot fetch the body — the endpoint that returns the sanitized HTML', async () => {
      const issue = await personalizedEditionForAlice();
      await bobSubscribes();

      expect((await get(`/issues/${issue.id}/body`, bob)).statusCode).toBe(404);
    });

    it('B’s inbox list does not contain it, even with an ACTIVE subscription', async () => {
      const personalized = await personalizedEditionForAlice();
      const carried = await carriedEdition();
      await bobSubscribes();

      const items = (await get('/issues', bob)).json().items;
      const ids = items.map((i) => i.id);
      expect(ids).not.toContain(personalized.id);
      // The carried edition still arrives — this is a scalpel, not a wall. If
      // this half ever fails, the fix has broken the product it protects.
      expect(ids).toContain(carried.id);
    });

    it('B does not inherit the back catalogue by subscribing later', async () => {
      // listIssues has no date floor: subscribing exposes a sender's whole
      // archive. That is intended for carried editions and must never be for
      // personalized ones.
      const old = await personalizedEditionForAlice({
        receivedAt: new Date(Date.now() - 90 * 24 * 3600 * 1000),
      });
      await bobSubscribes();

      const ids = (await get('/issues', bob)).json().items.map((i) => i.id);
      expect(ids).not.toContain(old.id);
    });

    it('A can still read her own edition', async () => {
      const issue = await personalizedEditionForAlice();
      await prisma.subscription.create({
        data: { userId: alice.userId, senderId: sender.id, status: 'ACTIVE' },
      });

      expect((await get(`/issues/${issue.id}`, alice)).statusCode).toBe(200);
      const ids = (await get('/issues', alice)).json().items.map((i) => i.id);
      expect(ids).toContain(issue.id);
    });
  });

  describe('an RSS-sourced subscription receives no email editions', () => {
    it('does not surface an edition delivered to another reader’s alias', async () => {
      const issue = await personalizedEditionForAlice();
      // Exactly what an in-app domain-form subscribe produces.
      await prisma.subscription.create({
        data: {
          userId: bob.userId,
          senderId: sender.id,
          status: 'ACTIVE',
          deliverySource: 'RSS',
          provisionState: 'ACTIVE',
        },
      });

      expect((await get(`/issues/${issue.id}`, bob)).statusCode).toBe(404);
      const ids = (await get('/issues', bob)).json().items.map((i) => i.id);
      expect(ids).not.toContain(issue.id);
    });
  });

  describe('fan-out', () => {
    it('announces a personalized edition only to its recipient', async () => {
      // The side-channel this guards: unsubscribing releases the ingest alias,
      // so a straggler edition arriving afterwards no longer matches Tier 0 and
      // falls through to master-mode fan-out — where every ACTIVE subscriber
      // would otherwise be notified of one reader's personal copy.
      const issue = await personalizedEditionForAlice();
      await prisma.subscription.create({
        data: { userId: alice.userId, senderId: sender.id, status: 'ACTIVE' },
      });
      await bobSubscribes();

      const notified = [];
      const count = await fanOutNewEdition(
        { prisma, logger, onIssueCreated: (userId) => notified.push(userId) },
        sender.id,
        issue.id,
      );

      expect(notified).toEqual([alice.userId]);
      expect(count).toBe(1);
    });

    it('still fans a carried edition out to everyone', async () => {
      const issue = await carriedEdition();
      await prisma.subscription.create({
        data: { userId: alice.userId, senderId: sender.id, status: 'ACTIVE' },
      });
      await bobSubscribes();

      const notified = [];
      await fanOutNewEdition(
        { prisma, logger, onIssueCreated: (userId) => notified.push(userId) },
        sender.id,
        issue.id,
      );

      expect(notified.sort()).toEqual([alice.userId, bob.userId].sort());
    });
  });

  describe('sharing', () => {
    it('A cannot share an edition she may not read', async () => {
      // Carol's personalized copy, and Alice merely subscribes to the sender.
      const carol = await register(app, `carol-${Date.now()}@example.com`);
      const issue = await prisma.newsletterIssue.create({
        data: {
          senderId: sender.id,
          subject: "Carol's edition",
          htmlStorageKey: `issues/carol-${Date.now()}.html`,
          contentHash: `carol-${Date.now()}`,
          receivedAt: new Date(),
          deliveredToUserId: carol.userId,
        },
      });
      await prisma.subscription.create({
        data: { userId: alice.userId, senderId: sender.id, status: 'ACTIVE' },
      });

      // A share token renders the full body to anyone unauthenticated, so this
      // would turn one reader's personalized copy into a public URL.
      const res = await app.inject({
        method: 'POST',
        url: '/shares',
        headers: { cookie: `${SESSION_COOKIE}=${alice.cookie}` },
        payload: { issueId: issue.id },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  describe('the write path records the recipient', () => {
    it('an alias delivery is marked, a master delivery is not', async () => {
      const deps = { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' };

      const subscription = await prisma.subscription.create({
        data: {
          userId: alice.userId,
          senderId: sender.id,
          status: 'ACTIVE',
          ingestAddress: `u-alias123+paidpub@in.nevarroapp.com`,
        },
      });

      const payload = (recipient, subject) => ({
        MessageID: `msg-${Math.random().toString(36).slice(2)}`,
        From: `Paid Pub <${sender.fromEmail}>`,
        FromName: 'Paid Pub',
        To: recipient,
        OriginalRecipient: recipient,
        Subject: subject,
        TextBody: 'A readable essay long enough to look like a real edition.',
        HtmlBody: '<p>A readable essay long enough to look like a real edition.</p>',
        Date: new Date().toISOString(),
        Headers: [
          { Name: 'List-Unsubscribe', Value: '<https://paidpub.test/unsub>' },
          { Name: 'List-Id', Value: 'paidpub.paidpub.test' },
        ],
      });

      // Addressed to Alice's alias -> hers alone.
      const aliasRaw = await prisma.rawInboundEmail.create({
        data: {
          receivedAt: new Date(),
          rawPayload: payload(subscription.ingestAddress, 'Alias edition'),
          provider: 'cloudflare',
          deliveredTo: subscription.ingestAddress,
        },
      });
      await processRawInboundEmail(deps, aliasRaw.id);

      const aliasIssue = await prisma.newsletterIssue.findFirst({
        where: { subject: 'Alias edition' },
        select: { deliveredToUserId: true },
      });
      expect(aliasIssue?.deliveredToUserId).toBe(alice.userId);

      // Addressed to the shared master address -> carried for everyone.
      const masterRaw = await prisma.rawInboundEmail.create({
        data: {
          receivedAt: new Date(),
          rawPayload: payload('newsletters@in.nevarroapp.com', 'Master edition'),
          provider: 'cloudflare',
          deliveredTo: 'newsletters@in.nevarroapp.com',
        },
      });
      await processRawInboundEmail(deps, masterRaw.id);

      const masterIssue = await prisma.newsletterIssue.findFirst({
        where: { subject: 'Master edition' },
        select: { deliveredToUserId: true },
      });
      expect(masterIssue?.deliveredToUserId).toBeNull();
    });
  });
});
