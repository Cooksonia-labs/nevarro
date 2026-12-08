import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createTestServer } from './helpers/test-server.js';
import { buildDigestProps } from '../src/services/digest-service.js';
import { gatherCorpus } from '../src/services/stack-review/corpus.js';
import { listSubscriptionsWithCost } from '../src/services/subscriptions-service.js';

/**
 * The sealed-box invariant, on the read paths `sealed-box-isolation.test.js`
 * does not reach.
 *
 * That suite pins `/issues/:id`, `/issues/:id/body`, the inbox list, fan-out and
 * sharing. It is deliberately left alone — this file sits alongside it and adds
 * the paths that were reading editions **without** `readableEditionWhere`:
 *
 *   - the weekly digest email  (subject lines, and they leave the system)
 *   - `GET /notifications/latest`  (subject + sender)
 *   - the Stack review corpus  (edition **bodies**, fed to a summarizer)
 *   - the subscriptions overview  (counts, which are still an inference channel)
 *
 * Each was found by reading, not by a failing test, which is the argument for
 * these existing: the now-deleted highlights route carried a comment claiming
 * it enforced "the same gate `getIssueDetail` enforces" while enforcing half of
 * it. That route is gone with the highlight feature; the rest of this file is
 * untouched and still pins the paths that remain.
 *
 * Shape mirrors the original suite on purpose — two readers, one shared real
 * sender, one personalized edition and one carried one — so that the assertion
 * is always "B sees the carried edition and not A's". A scalpel, not a wall:
 * a test that only checked "B sees nothing" would pass against a broken filter
 * that hid everything.
 */

const SESSION_COOKIE = 'flimsi_session';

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

describe('sealed box: the read paths outside issues-service', () => {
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
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.rawInboundEmail.deleteMany();

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    alice = await register(app, `alice-${stamp}@example.com`);
    bob = await register(app, `bob-${stamp}@example.com`);

    sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `letters-${stamp}@paidpub.test`,
        fromName: 'Paid Pub',
        domain: 'paidpub.test',
      },
    });
  });

  const PERSONALIZED_SUBJECT = "Alice's personalized edition";
  const CARRIED_SUBJECT = 'A carried edition';

  async function personalizedEditionForAlice(over = {}) {
    return prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: PERSONALIZED_SUBJECT,
        snippet: 'Personalized: manage your preferences at /u/alice-secret-token',
        htmlStorageKey: `issues/personalized-${Date.now()}-${Math.random()}.html`,
        contentHash: `personalized-${Date.now()}-${Math.random()}`,
        receivedAt: new Date(),
        deliveredToUserId: alice.userId,
        ...over,
      },
    });
  }

  async function carriedEdition(over = {}) {
    return prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: CARRIED_SUBJECT,
        snippet: 'The same content for every subscriber.',
        htmlStorageKey: `issues/carried-${Date.now()}-${Math.random()}.html`,
        contentHash: `carried-${Date.now()}-${Math.random()}`,
        receivedAt: new Date(),
        ...over,
      },
    });
  }

  async function bobSubscribes(status = 'ACTIVE') {
    return prisma.subscription.create({
      data: { userId: bob.userId, senderId: sender.id, status },
    });
  }

  const get = (url, who) =>
    app.inject({ method: 'GET', url, headers: { cookie: `${SESSION_COOKIE}=${who.cookie}` } });

  // ── The digest email ─────────────────────────────────────────────────────
  describe('the weekly digest', () => {
    it("does not carry another reader's personalized subject line", async () => {
      await personalizedEditionForAlice();
      await carriedEdition();
      await bobSubscribes();

      const props = await buildDigestProps(
        { prisma, webOrigin: 'https://nevarroapp.test', apiOrigin: 'https://api.nevarroapp.test' },
        { id: bob.userId, email: 'bob@example.com', timezone: 'UTC' },
      );

      const subjects = props.issues.map((i) => i.subject);
      expect(subjects).toContain(CARRIED_SUBJECT);
      expect(subjects).not.toContain(PERSONALIZED_SUBJECT);
    });

    it('does not inflate the unread count with it', async () => {
      await personalizedEditionForAlice();
      await carriedEdition();
      await bobSubscribes();

      const props = await buildDigestProps(
        { prisma, webOrigin: 'https://nevarroapp.test', apiOrigin: 'https://api.nevarroapp.test' },
        { id: bob.userId, email: 'bob@example.com', timezone: 'UTC' },
      );

      // Exactly the one edition Nevarro carries for everyone.
      expect(props.unreadCount).toBe(1);
    });

    it('still carries the reader their own personalized edition', async () => {
      const own = await prisma.newsletterIssue.create({
        data: {
          senderId: sender.id,
          subject: "Bob's own personalized edition",
          htmlStorageKey: `issues/bob-${Date.now()}.html`,
          contentHash: `bob-${Date.now()}`,
          receivedAt: new Date(),
          deliveredToUserId: bob.userId,
        },
      });
      await bobSubscribes();

      const props = await buildDigestProps(
        { prisma, webOrigin: 'https://nevarroapp.test', apiOrigin: 'https://api.nevarroapp.test' },
        { id: bob.userId, email: 'bob@example.com', timezone: 'UTC' },
      );

      expect(props.issues.map((i) => i.id)).toContain(own.id);
    });
  });

  // ── GET /notifications/latest ────────────────────────────────────────────
  describe('GET /notifications/latest', () => {
    it("never surfaces another reader's personalized edition", async () => {
      await carriedEdition({ receivedAt: new Date(Date.now() - 60_000) });
      // Newest, so it wins the `orderBy receivedAt desc` unless filtered out.
      await personalizedEditionForAlice({ receivedAt: new Date() });
      await bobSubscribes();

      const res = await get('/notifications/latest', bob);

      expect(res.statusCode).toBe(200);
      expect(res.json().issue?.subject).toBe(CARRIED_SUBJECT);
    });
  });

  // ── The Stack review corpus ──────────────────────────────────────────────
  describe('the Stack review corpus', () => {
    it("does not ground a review in another reader's edition body", async () => {
      await personalizedEditionForAlice();
      await carriedEdition();
      await bobSubscribes();

      const corpus = await gatherCorpus(
        { prisma, config: {}, searchEditions: null },
        {
          userId: bob.userId,
          items: [{ senderId: sender.id, domain: 'paidpub.test' }],
          windowStart: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        },
      );

      const subjects = corpus.map((e) => e.citation.subject);
      expect(subjects).toContain(CARRIED_SUBJECT);
      expect(subjects).not.toContain(PERSONALIZED_SUBJECT);
    });
  });

  // ── The subscriptions overview ───────────────────────────────────────────
  describe('the subscriptions overview', () => {
    it("does not count another reader's editions as received", async () => {
      await personalizedEditionForAlice();
      await carriedEdition();
      await bobSubscribes();

      const overview = await listSubscriptionsWithCost({ prisma }, bob.userId);
      const row = overview.subscriptions.find((s) => s.senderId === sender.id);

      expect(row).toBeDefined();
      // Only the carried edition. Alice's copy is not Bob's to count.
      expect(row.issuesReceivedLast90Days).toBe(1);
    });
  });
});
