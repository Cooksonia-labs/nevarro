import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { sendShareToFriend } from '../src/services/share-direct.js';
import type { EmailMessage } from '../src/services/email-transport.js';

const SESSION_COOKIE = 'flimsi_session';

async function registerAndLogin(
  app: FastifyInstance,
  email: string,
): Promise<{ userId: string; cookie: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'strong-pw-1234' },
  });
  if (res.statusCode !== 201) {
    throw new Error(`register failed for ${email}: ${res.statusCode} ${res.body}`);
  }
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
  if (!cookie) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie };
}

/** Sender + issue + subscription + share owned by `userId`. */
async function seedShare(
  prisma: PrismaClient,
  userId: string,
  overrides?: { expiresAt?: Date; note?: string },
): Promise<{ token: string; issueId: string }> {
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `writer-${Math.random().toString(36).slice(2)}@stratechery.com`,
      fromName: 'Stratechery',
      domain: 'stratechery.com',
      category: 'tech',
    },
  });
  await prisma.subscription.create({
    data: { userId, senderId: sender.id, status: 'ACTIVE' },
  });
  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId: sender.id,
      subject: 'The Aggregation Edition',
      snippet: 'On aggregation theory…',
      htmlStorageKey: `issues/${sender.id}/original.html`,
      readTimeSeconds: 420,
      receivedAt: new Date(),
    },
  });
  const share = await prisma.share.create({
    data: {
      issueId: issue.id,
      createdById: userId,
      token: `tok-${Math.random().toString(36).slice(2)}`,
      expiresAt: overrides?.expiresAt ?? new Date(Date.now() + 7 * 24 * 3600 * 1000),
    },
  });
  return { token: share.token, issueId: issue.id };
}

describe('POST /shares/:token/send (share with a friend)', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, signer: createFakeSigner() });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.share.deleteMany();
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  it('rejects unauthenticated requests', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shares/some-token/send',
      payload: { recipientEmail: 'friend@example.com' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('GET /s/:token degrades to 404 (not 500) when the stored body is unreachable', async () => {
    const { userId } = await registerAndLogin(app, 'owner-degrade@example.com');
    // The fake signer points at https://r2.test/… which no fetch can reach,
    // so the body fetch fails — exactly the stranded-upload case.
    const { token } = await seedShare(prisma, userId);
    const res = await app.inject({ method: 'GET', url: `/s/${token}` });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ message: 'This shared issue is no longer available' });
  });

  it('delivers in-app to an existing Nevarro user: SHARED issue, synthetic sender, note preserved', async () => {
    const sharer = await registerAndLogin(app, 'sharer@example.com');
    const friend = await registerAndLogin(app, 'friend@example.com');
    const { token } = await seedShare(prisma, sharer.userId);

    const res = await app.inject({
      method: 'POST',
      url: `/shares/${token}/send`,
      cookies: { [SESSION_COOKIE]: sharer.cookie },
      payload: { recipientEmail: 'friend@example.com', personalNote: 'you will love this' },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ queued: true });

    const copy = await prisma.newsletterIssue.findFirst({
      where: { kind: 'SHARED' },
      include: { sender: true },
    });
    expect(copy).not.toBeNull();
    expect(copy?.subject).toBe('The Aggregation Edition');
    expect(copy?.sharedByUserId).toBe(sharer.userId);
    expect(copy?.sharedNote).toBe('you will love this');
    expect(copy?.sender.fromEmail).toBe(`shared+${friend.userId}@shared.flimsi.local`);
    expect(copy?.sender.fromName).toBe('Shared with you');
    // author carries the sharer's display name for the inbox badge
    expect(copy?.author).toBe('Sharer');

    const sub = await prisma.subscription.findUnique({
      where: { userId_senderId: { userId: friend.userId, senderId: copy!.senderId } },
    });
    expect(sub?.status).toBe('ACTIVE');
  });

  /**
   * F-14 bounded this endpoint at 30 sends/hour per user, because it writes a
   * row directly into another account's inbox and the dedupe only blocks the
   * *same* edition to the *same* person — so one token could otherwise be
   * fanned to unlimited addresses.
   *
   * The limiter had no test. A 2026-09-04 bite-check raised the ceiling to
   * 1,000,000 and this file stayed green; `rate-limits.test.ts` has no share
   * coverage either. A rate limit that stops working is silent by nature, which
   * is exactly why it needs a test rather than a reading. See F-22.
   */
  it('stops a token being fanned out: the 31st send in an hour is refused', async () => {
    const sharer = await registerAndLogin(app, 'fanout@example.com');
    const { token } = await seedShare(prisma, sharer.userId);

    const send = (recipient: string) =>
      app.inject({
        method: 'POST',
        url: `/shares/${token}/send`,
        cookies: { [SESSION_COOKIE]: sharer.cookie },
        payload: { recipientEmail: recipient },
      });

    // Distinct recipients throughout, so the per-recipient dedupe is never what
    // refuses — only the limiter can.
    const accepted: number[] = [];
    for (let i = 0; i < 30; i++) accepted.push((await send(`friend-${i}@example.com`)).statusCode);
    expect(accepted.every((code) => code === 202)).toBe(true);

    const refused = await send('friend-30@example.com');
    expect(refused.statusCode).toBe(429);
  });

  it('re-sending the same edition to the same friend does not duplicate it', async () => {
    const sharer = await registerAndLogin(app, 'sharer@example.com');
    await registerAndLogin(app, 'friend@example.com');
    const { token } = await seedShare(prisma, sharer.userId);

    for (let i = 0; i < 2; i++) {
      const res = await app.inject({
        method: 'POST',
        url: `/shares/${token}/send`,
        cookies: { [SESSION_COOKIE]: sharer.cookie },
        payload: { recipientEmail: 'friend@example.com' },
      });
      expect(res.statusCode).toBe(202);
    }
    expect(await prisma.newsletterIssue.count({ where: { kind: 'SHARED' } })).toBe(1);
  });

  it('responds 202 with the identical body for a non-user email (no account probing)', async () => {
    const sharer = await registerAndLogin(app, 'sharer@example.com');
    const { token } = await seedShare(prisma, sharer.userId);

    const res = await app.inject({
      method: 'POST',
      url: `/shares/${token}/send`,
      cookies: { [SESSION_COOKIE]: sharer.cookie },
      payload: { recipientEmail: 'not-a-user@example.com' },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ queued: true });
    expect(await prisma.newsletterIssue.count({ where: { kind: 'SHARED' } })).toBe(0);
  });

  it('404s a token owned by someone else and an unknown token', async () => {
    const sharer = await registerAndLogin(app, 'sharer@example.com');
    const other = await registerAndLogin(app, 'other@example.com');
    const { token } = await seedShare(prisma, sharer.userId);

    const foreign = await app.inject({
      method: 'POST',
      url: `/shares/${token}/send`,
      cookies: { [SESSION_COOKIE]: other.cookie },
      payload: { recipientEmail: 'friend@example.com' },
    });
    expect(foreign.statusCode).toBe(404);

    const unknown = await app.inject({
      method: 'POST',
      url: '/shares/tok-does-not-exist/send',
      cookies: { [SESSION_COOKIE]: sharer.cookie },
      payload: { recipientEmail: 'friend@example.com' },
    });
    expect(unknown.statusCode).toBe(404);
  });

  it('410s an expired share', async () => {
    const sharer = await registerAndLogin(app, 'sharer@example.com');
    const { token } = await seedShare(prisma, sharer.userId, {
      expiresAt: new Date(Date.now() - 1000),
    });

    const res = await app.inject({
      method: 'POST',
      url: `/shares/${token}/send`,
      cookies: { [SESSION_COOKIE]: sharer.cookie },
      payload: { recipientEmail: 'friend@example.com' },
    });
    expect(res.statusCode).toBe(410);
  });

  it('falls back to the share email for a non-user (service-level, fake transport)', async () => {
    const sharer = await registerAndLogin(app, 'sharer@example.com');
    const { token } = await seedShare(prisma, sharer.userId);

    const sent: EmailMessage[] = [];
    const delivery = await sendShareToFriend(
      {
        prisma,
        transport: {
          async send(message) {
            sent.push(message);
          },
          delivers: true,
        },
        webOrigin: 'http://localhost:5173',
        fromAddress: 'shares@nevarroapp.com',
      },
      {
        token,
        senderUserId: sharer.userId,
        recipientEmail: 'stranger@example.com',
        personalNote: 'check this out',
      },
    );

    expect(delivery).toBe('email');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe('stranger@example.com');
  });

  it('delivers in-app and reports it (service-level) without touching the transport', async () => {
    const sharer = await registerAndLogin(app, 'sharer@example.com');
    const friend = await registerAndLogin(app, 'friend@example.com');
    const { token } = await seedShare(prisma, sharer.userId);

    const sent: EmailMessage[] = [];
    const notified: Array<{ userId: string; issueId: string }> = [];
    const delivery = await sendShareToFriend(
      {
        prisma,
        transport: {
          async send(message) {
            sent.push(message);
          },
          delivers: true,
        },
        webOrigin: 'http://localhost:5173',
        fromAddress: 'shares@nevarroapp.com',
        onIssueCreated: (userId, issueId) => {
          notified.push({ userId, issueId });
        },
      },
      { token, senderUserId: sharer.userId, recipientEmail: 'friend@example.com' },
    );

    expect(delivery).toBe('inbox');
    expect(sent).toHaveLength(0);
    expect(notified).toHaveLength(1);
    expect(notified[0]?.userId).toBe(friend.userId);
  });
});
