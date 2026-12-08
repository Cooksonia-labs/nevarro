import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createTestServer } from './helpers/test-server.js';
import { listIntelligence, getInsightForIssue } from '../src/services/insights/feed-service.js';
import { retrieveThisIssue, retrieveLibrary } from '../src/services/ask/retrieval.js';

/**
 * The sealed-box invariant on the surfaces built *after* F-1 closed it.
 *
 * `sealed-box-isolation.test.js` pins `/issues/:id`, the body, the inbox list,
 * fan-out and sharing. `sealed-box-read-paths.test.js` added the digest,
 * notifications, the Stack corpus and the subscriptions overview.
 * Both are enumerations of paths known at the time, so by construction neither
 * catches the next one — and four more arrived:
 *
 *   - `GET /intelligence`        another reader's insight: headline, summary,
 *                                key points, entities, action items, subject
 *   - `GET /issues/:id/insight`  the same, targeted by id
 *   - Ask `this_issue`           the **body**, chunked into the model's prompt
 *   - Ask `library`              the same, over the whole subscribed set
 *
 * Every one of them gates on "do you hold a subscription to this sender" —
 * which is the **pre-F-1** rule, correct for a carried edition and wrong for a
 * personalized one. Two of the four carry comments asserting they mirror
 * `getIssueDetail`; `getIssueDetail` gained `readableEditionWhere` and they did
 * not.
 *
 * Same shape as its siblings on purpose — two readers, one shared real sender,
 * one personalized edition and one carried one — so the assertion is always
 * "B sees the carried edition and **not** A's". A filter that hid everything
 * would pass a "B sees nothing" test; it fails this one.
 */

async function register(app, email) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  const body = res.json();
  const cookie = String(res.headers['set-cookie'] ?? '')
    .split(';')[0]
    .split('=')
    .slice(1)
    .join('=');
  return { userId: body.user.id, cookie };
}

describe('sealed box — insights and Ask', () => {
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
    await prisma.issueInsight.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSource.deleteMany();
    await prisma.newsletterSender.deleteMany();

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
  /** The string that must never reach Bob. Distinctive so a match is unambiguous. */
  const ALICE_SECRET = 'manage-your-preferences-token-alice-only';

  async function edition(over) {
    return prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: CARRIED_SUBJECT,
        snippet: 'The same content for every subscriber.',
        htmlStorageKey: `issues/${Math.random()}.html`,
        contentHash: `hash-${Date.now()}-${Math.random()}`,
        receivedAt: new Date(),
        ...over,
      },
    });
  }

  const personalizedForAlice = () =>
    edition({
      subject: PERSONALIZED_SUBJECT,
      snippet: `Personalized: ${ALICE_SECRET}`,
      deliveredToUserId: alice.userId,
    });

  const carried = () => edition({});

  const insightFor = (issue, headline) =>
    prisma.issueInsight.create({
      data: {
        issueId: issue.id,
        status: 'READY',
        headline,
        summary: `Summary of ${headline}`,
        keyPoints: [headline],
        importanceScore: 8,
        generatedAt: new Date(),
      },
    });

  const bobSubscribes = () =>
    prisma.subscription.create({
      data: { userId: bob.userId, senderId: sender.id, status: 'ACTIVE' },
    });

  const askDeps = () => ({
    prisma,
    config: app.config ?? {},
    // null forces the Postgres fallback, which is the path with no Typesense.
    searchEditions: null,
    bodyLoader: async () => `<p>${ALICE_SECRET}</p>`,
  });

  // ── GET /intelligence ─────────────────────────────────────────────────────
  describe('the intelligence feed', () => {
    it("does not surface an insight generated from another reader's edition", async () => {
      const mine = await carried();
      const hers = await personalizedForAlice();
      await insightFor(mine, 'A carried headline');
      await insightFor(hers, "Alice's private headline");
      await bobSubscribes();

      const items = await listIntelligence({ prisma }, bob.userId);

      // The scalpel: Bob keeps the carried one.
      expect(items.map((i) => i.issueId)).toContain(mine.id);
      expect(items.map((i) => i.issueId)).not.toContain(hers.id);
      expect(JSON.stringify(items)).not.toContain("Alice's private headline");
      expect(JSON.stringify(items)).not.toContain(PERSONALIZED_SUBJECT);
    });
  });

  // ── GET /issues/:id/insight ───────────────────────────────────────────────
  describe('a single edition insight', () => {
    it("refuses another reader's personalized edition by id", async () => {
      const hers = await personalizedForAlice();
      await insightFor(hers, "Alice's private headline");
      await bobSubscribes();

      await expect(getInsightForIssue({ prisma }, bob.userId, hers.id)).rejects.toThrow();
    });

    it('still serves a carried edition, so the guard is not a wall', async () => {
      const mine = await carried();
      await insightFor(mine, 'A carried headline');
      await bobSubscribes();

      const item = await getInsightForIssue({ prisma }, bob.userId, mine.id);
      expect(item.headline).toBe('A carried headline');
    });
  });

  // ── Ask · this_issue ──────────────────────────────────────────────────────
  describe('Ask, bound to one edition', () => {
    it("returns nothing for another reader's personalized edition", async () => {
      const hers = await personalizedForAlice();
      await bobSubscribes();

      const sources = await retrieveThisIssue(askDeps(), {
        issueId: hers.id,
        userId: bob.userId,
        query: 'what does it say',
      });

      expect(sources).toEqual([]);
    });

    it('still answers about a carried edition', async () => {
      const mine = await carried();
      await bobSubscribes();

      const sources = await retrieveThisIssue(askDeps(), {
        issueId: mine.id,
        userId: bob.userId,
        query: 'what does it say',
      });

      expect(sources.length).toBeGreaterThan(0);
    });
  });

  // ── Ask · library ─────────────────────────────────────────────────────────
  describe('Ask, over the library', () => {
    it("does not retrieve another reader's personalized edition", async () => {
      const mine = await carried();
      await personalizedForAlice();
      await bobSubscribes();

      const sources = await retrieveLibrary(askDeps(), {
        userId: bob.userId,
        query: 'edition',
      });

      const ids = sources.map((s) => s.citation.issueId);
      expect(ids).toContain(mine.id);
      expect(JSON.stringify(sources)).not.toContain(ALICE_SECRET);
      expect(JSON.stringify(sources)).not.toContain(PERSONALIZED_SUBJECT);
    });

    /**
     * The path that actually runs in production. The index filter is
     * `(sender_id:[…]) || (owner_user_id:=me)`, and the `||` means a
     * personalized edition — which carries the real publisher's `sender_id` —
     * matches for every subscriber. So the searcher here returns it, exactly as
     * a live Typesense would, and the assertion is that Postgres still refuses
     * it downstream.
     *
     * F-9's lesson, applied: the Postgres fallback being safe says nothing
     * about the index path, and the index path is the one deployed.
     */
    it('drops an index hit the reader may not read, even when the index returns it', async () => {
      const mine = await carried();
      const hers = await personalizedForAlice();
      await bobSubscribes();

      const seen = [];
      const searchEditions = async ({ filterBy }) => {
        seen.push(filterBy);
        // A hostile-but-realistic index: it hands back both.
        return [mine, hers].map((issue, i) => ({
          issueId: issue.id,
          subject: issue.subject,
          senderId: issue.senderId,
          senderName: 'Paid Pub',
          snippet: issue.snippet ?? '',
          score: 1 - i * 0.1,
        }));
      };

      const sources = await retrieveLibrary(
        { prisma, config: app.config ?? {}, searchEditions },
        { userId: bob.userId, query: 'edition' },
      );

      const ids = sources.map((s) => s.citation.issueId);
      expect(ids).toContain(mine.id); // scalpel, not wall
      expect(ids).not.toContain(hers.id);
      expect(JSON.stringify(sources)).not.toContain(PERSONALIZED_SUBJECT);
      // The searcher really was used — otherwise this proves nothing about the
      // index path and we would only have re-tested the fallback.
      expect(seen).toHaveLength(1);
    });
  });
});
