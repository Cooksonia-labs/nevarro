import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { ensureWelcomeIssue } from '../src/services/onboarding-service.js';
import { createClip } from '../src/services/clips-service.js';

/**
 * The sealed box around **single-reader editions that carry no recipient**.
 *
 * `SHARED` and `WEB_CLIP` rows are one reader's by construction, but neither
 * writer sets `deliveredToUserId` (`services/share-direct.ts`,
 * `services/clips-service.ts`) — so `readableEditionWhere` sees NULL, reads it
 * as "carried for everyone", and admits them to every user. Their isolation
 * rests entirely on the second half of the rule: you hold no `Subscription` to
 * the per-user synthetic sender (`web-clips+<uid>@…`, `shared+<uid>@…`,
 * `team+<uid>@…`).
 *
 * That makes `POST /subscriptions/subscribe` load-bearing in a way it does not
 * look: it takes a caller-supplied `senderId`, resolves it with a bare
 * `findUnique`, and binds to it. `isSyntheticSender` exists in exactly one file
 * repo-wide and it is not that path.
 *
 * These tests state the invariant the product needs — a reader cannot reach
 * another reader's clips, shared editions or welcome issue — without asserting
 * *which* of the two halves enforces it, so either fix satisfies them.
 */

/**
 * `POST /subscriptions/subscribe` is the attack vector, so these tests drive
 * the real route — and it spends ~15s on feed discovery that cannot resolve
 * here. The 5s default would fail this file in CI while passing locally under
 * a `--testTimeout` flag, which is the worst of both. Set it in the file so the
 * suite is self-contained.
 */
vi.setConfig({ testTimeout: 60_000 });

const SESSION_COOKIE = 'flimsi_session';

async function register(app, email) {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  const cookie = String(res.headers['set-cookie'] ?? '')
    .split(';')[0]
    .split('=')
    .slice(1)
    .join('=');
  return { userId: res.json().user.id, cookie };
}

describe('sealed box — per-user synthetic senders', () => {
  let prisma;
  let app;
  let alice;
  let mallory;

  /**
   * Registered once, not per test. `registerLimiter` is 20/hour keyed on IP and
   * its store is in-memory, so it persists for the whole vitest process — two
   * registrations in `beforeEach` crossed the ceiling partway through the file
   * and later tests started getting 401s from an empty session cookie. The
   * limiter was doing its job; the suite was the abuser.
   */
  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, config: {} });
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    alice = await register(app, `alice-${stamp}@example.com`);
    mallory = await register(app, `mallory-${stamp}@example.com`);
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    // Users survive; only the content between them is reset.
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
  });

  const as = (who) => ({ cookie: `${SESSION_COOKIE}=${who.cookie}` });

  /** A private edition of `kind` on a per-user synthetic sender, as the real writers make it. */
  async function privateEdition(owner, kind, localPart, subject, secret) {
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: `${localPart}+${owner.userId}@${localPart}.flimsi.local`,
        fromName: kind,
        domain: `${localPart}.flimsi.local`,
      },
    });
    await prisma.subscription.create({
      data: { userId: owner.userId, senderId: sender.id, status: 'ACTIVE' },
    });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        kind,
        subject,
        snippet: secret,
        htmlStorageKey: `issues/${Math.random()}.html`,
        contentHash: `h-${Date.now()}-${Math.random()}`,
        receivedAt: new Date(),
        // The shape the writers produce **after** F-24. Before it, all three
        // wrote NULL here, and with NULL every assertion below fails — which is
        // how the finding was demonstrated. The writers are pinned separately
        // in `describe('the writers mark ownership')`, so this fixture agreeing
        // with them is checked rather than assumed.
        deliveredToUserId: owner.userId,
      },
    });
    return { sender, issue };
  }

  /**
   * Mallory tries to attach herself to a sender she was never given, through
   * the real endpoint. This is the vector, so at least one test must use it —
   * but it spends ~13s on feed discovery that cannot resolve here, so the
   * remaining cases use `grantSubscription` instead and the route is exercised
   * by the web-clip case and the control.
   */
  const trySubscribe = (senderId) =>
    app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      headers: as(mallory),
      payload: { senderId },
    });

  /** The same end state the route produces, without the slow discovery leg. */
  const grantSubscription = (senderId) =>
    prisma.subscription.create({
      data: { userId: mallory.userId, senderId, status: 'ACTIVE' },
    });

  const mallorysInbox = async () => {
    const res = await app.inject({ method: 'GET', url: '/issues', headers: as(mallory) });
    return res.statusCode === 200 ? res.json() : { items: [] };
  };

  it("a reader cannot reach another reader's web clips", async () => {
    const { sender, issue } = await privateEdition(
      alice,
      'WEB_CLIP',
      'web-clips',
      'Alice private clip',
      'CLIP-SECRET-ALICE',
    );

    await trySubscribe(sender.id);

    const inbox = await mallorysInbox();
    const body = await app.inject({
      method: 'GET',
      url: `/issues/${issue.id}`,
      headers: as(mallory),
    });

    expect(JSON.stringify(inbox)).not.toContain('CLIP-SECRET-ALICE');
    expect(JSON.stringify(inbox)).not.toContain('Alice private clip');
    expect(body.statusCode).toBe(404);
  });

  it("a reader cannot reach an edition shared into another reader's inbox", async () => {
    const { sender, issue } = await privateEdition(
      alice,
      'SHARED',
      'shared',
      'Shared with Alice only',
      'SHARE-SECRET-ALICE',
    );

    await grantSubscription(sender.id);

    const inbox = await mallorysInbox();
    const body = await app.inject({
      method: 'GET',
      url: `/issues/${issue.id}`,
      headers: as(mallory),
    });

    expect(JSON.stringify(inbox)).not.toContain('SHARE-SECRET-ALICE');
    expect(body.statusCode).toBe(404);
  });

  it("a reader cannot reach another reader's welcome issue", async () => {
    const { sender, issue } = await privateEdition(
      alice,
      'NEWSLETTER',
      'team',
      'Welcome to Nevarro',
      'WELCOME-SECRET-ALICE',
    );

    await grantSubscription(sender.id);

    const body = await app.inject({
      method: 'GET',
      url: `/issues/${issue.id}`,
      headers: as(mallory),
    });
    expect(body.statusCode).toBe(404);
  });

  /**
   * The id is a cuid, so the three tests above assume the attacker somehow
   * learned it. This one does not: it asks whether the **domain** arm of the
   * same endpoint reaches a synthetic sender, which would need no secret at
   * all — every per-user clips sender shares the domain `web-clips.flimsi.local`,
   * so a lookup by domain could match any reader's row.
   */
  it('cannot be reached by subscribing to the synthetic DOMAIN', async () => {
    const { issue } = await privateEdition(
      alice,
      'WEB_CLIP',
      'web-clips',
      'Alice private clip',
      'DOMAIN-SECRET-ALICE',
    );

    await app.inject({
      method: 'POST',
      url: '/subscriptions/subscribe',
      headers: as(mallory),
      payload: {
        newsletterId: 'web-clips-local',
        name: 'Web clips',
        domain: 'web-clips.flimsi.local',
      },
    });

    const inbox = await mallorysInbox();
    const body = await app.inject({
      method: 'GET',
      url: `/issues/${issue.id}`,
      headers: as(mallory),
    });
    expect(JSON.stringify(inbox)).not.toContain('DOMAIN-SECRET-ALICE');
    expect(body.statusCode).toBe(404);
  });

  /**
   * The other half. The tests above guard the READ side against a row shaped
   * the way the writers now shape it; these pin the WRITERS, so the fixture
   * above cannot quietly drift into agreeing with itself.
   *
   * Before F-24 all three wrote NULL, which `readableEditionWhere` reads as
   * "carried for everyone".
   */
  describe('the writers mark ownership', () => {
    it('a directly-shared edition records its recipient', async () => {
      const sender = await prisma.newsletterSender.create({
        data: {
          fromEmail: `writer-${Math.random().toString(36).slice(2)}@stratechery.com`,
          fromName: 'Stratechery',
          domain: 'stratechery.com',
        },
      });
      await prisma.subscription.create({
        data: { userId: alice.userId, senderId: sender.id, status: 'ACTIVE' },
      });
      const original = await prisma.newsletterIssue.create({
        data: {
          senderId: sender.id,
          subject: 'The Aggregation Edition',
          snippet: 'On aggregation theory…',
          htmlStorageKey: `issues/${sender.id}/original.html`,
          receivedAt: new Date(),
        },
      });
      const share = await prisma.share.create({
        data: {
          issueId: original.id,
          createdById: alice.userId,
          token: `tok-${Math.random().toString(36).slice(2)}`,
          expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        },
      });

      // The recipient must already be a Nevarro user, or the send emails a
      // link instead of creating the in-app copy this test is about.
      const recipientEmail = `recv-${Math.random().toString(36).slice(2)}@example.com`;
      const recipient = await register(app, recipientEmail);

      const res = await app.inject({
        method: 'POST',
        url: `/shares/${share.token}/send`,
        headers: as(alice),
        payload: { recipientEmail },
      });
      expect(res.statusCode).toBe(202);

      const copy = await prisma.newsletterIssue.findFirst({ where: { kind: 'SHARED' } });
      expect(copy).not.toBeNull();
      expect(copy.deliveredToUserId).toBe(recipient.userId);
    });

    // Direct call for the same reason as the welcome case: `POST /clips` needs
    // a storage signer, and going through the route made this assertion depend
    // on harness plumbing rather than on the writer.
    it('a web clip records the reader who saved it', async () => {
      const signer = createFakeSigner();
      const clipped = await createClip({ prisma, signer }, alice.userId, {
        url: 'https://example.com/an-article',
        title: 'An article',
        html: '<p>Body text for the clip.</p>',
      });

      const clip = await prisma.newsletterIssue.findUnique({ where: { id: clipped.id } });
      expect(clip).not.toBeNull();
      expect(clip.deliveredToUserId).toBe(alice.userId);
    });

    /**
     * Calls the writer directly rather than going through
     * `PATCH /auth/onboarding`. Seeding needs a working storage signer and the
     * shared test server's throws, so the route path swallows the failure and
     * seeds nothing — an `if (welcome)` guard around the assertion made this
     * test pass while asserting nothing at all. Caught by a bite-check: the
     * mutation that removed this writer's line reddened a *different* test.
     */
    it('the welcome issue records the reader it was seeded for', async () => {
      const signer = createFakeSigner();
      const { issueId } = await ensureWelcomeIssue({ prisma, signer }, alice.userId);

      const welcome = await prisma.newsletterIssue.findUnique({ where: { id: issueId } });
      expect(welcome).not.toBeNull();
      expect(welcome.deliveredToUserId).toBe(alice.userId);
    });
  });

  /**
   * The control. Without this, "refuse every subscribe" would pass the three
   * above, and the endpoint has an ordinary job to do.
   */
  it('still subscribes a reader to an ordinary publication by senderId', async () => {
    const real = await prisma.newsletterSender.create({
      data: {
        fromEmail: `crew-${Math.random().toString(36).slice(2)}@morningbrew.com`,
        fromName: 'Morning Brew',
        domain: 'morningbrew.com',
      },
    });

    const res = await trySubscribe(real.id);
    expect([200, 201]).toContain(res.statusCode);

    const sub = await prisma.subscription.findUnique({
      where: { userId_senderId: { userId: mallory.userId, senderId: real.id } },
    });
    expect(sub).not.toBeNull();
  });
});
