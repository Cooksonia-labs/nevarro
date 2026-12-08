import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

/**
 * A share link is a **capability**: 144 bits of token that render a full
 * newsletter body to anyone holding it, for up to a year. Before revocation
 * existed a mis-sent link could not be pulled back at all.
 *
 * The thing these tests actually guard is that revocation reaches **every**
 * read path. The share surface has five separate lookups — `fetchPublicShare`
 * (reader), `fetchShareMetadata` (og.svg + preview), `findShareForToken`
 * (image proxy), and one apiece inside `share-email` and `share-direct` — each
 * with its own copy of the expiry check. Three of them did not consult
 * revocation when the column was first added, which is exactly the failure a
 * feature like this ships with: the body 410s while its images, its OG preview,
 * and the "email this link" button all keep working.
 */

let counter = 0;
function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}-${Math.random().toString(36).slice(2)}`;
}

interface Seeded {
  token: string;
  userId: string;
  cookie: string;
  issueId: string;
}

async function register(
  app: FastifyInstance,
  email: string,
): Promise<{ cookie: string; userId: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: { email, password: 'correct-horse-battery-staple' },
  });
  expect(res.statusCode).toBe(201);
  const cookie = res.headers['set-cookie'];
  const raw = Array.isArray(cookie) ? cookie[0] : cookie;
  return { cookie: String(raw).split(';')[0]!, userId: res.json().user.id };
}

async function seedShare(
  app: FastifyInstance,
  prisma: PrismaClient,
  email = unique('sharer') + '@example.com',
): Promise<Seeded> {
  const { cookie, userId } = await register(app, email);
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `${unique('writer')}@stratechery.com`,
      fromName: 'Stratechery',
      domain: 'stratechery.com',
    },
    select: { id: true },
  });
  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId: sender.id,
      subject: 'The Aggregation Edition',
      htmlStorageKey: `issues/${sender.id}/original.html`,
      receivedAt: new Date(),
    },
    select: { id: true },
  });
  const share = await prisma.share.create({
    data: {
      issueId: issue.id,
      createdById: userId,
      token: unique('tok'),
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
    },
    select: { token: true },
  });
  return { token: share.token, userId, cookie, issueId: issue.id };
}

describe('share revocation', () => {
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

  beforeEach(() => {
    counter += 1;
  });

  it('lists the owner’s shares, including dead ones', async () => {
    const { cookie, token } = await seedShare(app, prisma);

    const before = await app.inject({ method: 'GET', url: '/shares', headers: { cookie } });
    expect(before.statusCode).toBe(200);
    const listed = before.json().shares.find((s: { token: string }) => s.token === token);
    expect(listed).toBeDefined();
    expect(listed.status).toBe('active');
    expect(listed.revokedAt).toBeNull();

    await app.inject({ method: 'DELETE', url: `/shares/${token}`, headers: { cookie } });

    // Still listed after revocation — hiding it would leave no way to tell a
    // link you revoked from one that never existed.
    const after = await app.inject({ method: 'GET', url: '/shares', headers: { cookie } });
    const revoked = after.json().shares.find((s: { token: string }) => s.token === token);
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).not.toBeNull();
  });

  it('takes down EVERY public read path, not just the reader', async () => {
    const { cookie, token } = await seedShare(app, prisma);

    // All live beforehand — otherwise the assertions below prove nothing.
    expect((await app.inject({ method: 'GET', url: `/s/${token}` })).statusCode).not.toBe(410);
    expect((await app.inject({ method: 'GET', url: `/shares/${token}/og.svg` })).statusCode).toBe(
      200,
    );
    expect((await app.inject({ method: 'GET', url: `/shares/${token}/preview` })).statusCode).toBe(
      200,
    );

    const revoked = await app.inject({
      method: 'DELETE',
      url: `/shares/${token}`,
      headers: { cookie },
    });
    expect(revoked.statusCode).toBe(200);

    // The reader.
    expect((await app.inject({ method: 'GET', url: `/s/${token}` })).statusCode).toBe(410);
    // The OG image and the crawler preview — these leak subject + sender.
    expect((await app.inject({ method: 'GET', url: `/shares/${token}/og.svg` })).statusCode).toBe(
      410,
    );
    expect((await app.inject({ method: 'GET', url: `/shares/${token}/preview` })).statusCode).toBe(
      410,
    );
    // The image proxy — a revoked body whose pictures still load is not revoked.
    const target = Buffer.from('https://cdn.example.com/a.png', 'utf8').toString('base64url');
    expect(
      (await app.inject({ method: 'GET', url: `/s/${token}/images?u=${target}` })).statusCode,
    ).toBe(410);
  });

  it('refuses to re-send a revoked link', async () => {
    const { cookie, token } = await seedShare(app, prisma);
    await app.inject({ method: 'DELETE', url: `/shares/${token}`, headers: { cookie } });

    for (const path of ['email', 'send']) {
      const res = await app.inject({
        method: 'POST',
        url: `/shares/${token}/${path}`,
        headers: { cookie },
        payload: { recipientEmail: 'friend@example.com' },
      });
      expect(res.statusCode, `${path} must refuse a revoked link`).toBe(410);
    }
  });

  it('cannot revoke another user’s share, and does not reveal that it exists', async () => {
    const owner = await seedShare(app, prisma);
    const { cookie: attackerCookie } = await register(app, unique('attacker') + '@example.com');

    const res = await app.inject({
      method: 'DELETE',
      url: `/shares/${owner.token}`,
      headers: { cookie: attackerCookie },
    });
    // 404, identical to a token that does not exist — so this cannot be used to
    // probe whether a token is real.
    expect(res.statusCode).toBe(404);
    const missing = await app.inject({
      method: 'DELETE',
      url: '/shares/definitely-not-a-real-token',
      headers: { cookie: attackerCookie },
    });
    expect(missing.statusCode).toBe(404);
    expect(res.json()).toEqual(missing.json());

    // And the share is genuinely untouched.
    expect((await app.inject({ method: 'GET', url: `/s/${owner.token}` })).statusCode).not.toBe(
      410,
    );
  });

  it('does not list another user’s shares', async () => {
    const owner = await seedShare(app, prisma);
    const { cookie: otherCookie } = await register(app, unique('other') + '@example.com');

    const res = await app.inject({
      method: 'GET',
      url: '/shares',
      headers: { cookie: otherCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().shares.map((s: { token: string }) => s.token)).not.toContain(owner.token);
  });

  it('is idempotent — a second revoke does not move the timestamp', async () => {
    const { cookie, token } = await seedShare(app, prisma);

    const first = await app.inject({
      method: 'DELETE',
      url: `/shares/${token}`,
      headers: { cookie },
    });
    const second = await app.inject({
      method: 'DELETE',
      url: `/shares/${token}`,
      headers: { cookie },
    });

    expect(second.statusCode).toBe(200);
    // "When did I pull this back" must not drift because someone clicked twice.
    expect(second.json().revokedAt).toBe(first.json().revokedAt);
  });

  // F-7, the half the link alone does not cover: `/send` to another Nevarro
  // reader writes a copy into their inbox. Revoking has to take that back too.
  describe('copies already delivered in-app', () => {
    async function sendTo(cookie: string, token: string, recipientEmail: string) {
      const res = await app.inject({
        method: 'POST',
        url: `/shares/${token}/send`,
        headers: { cookie },
        payload: { recipientEmail },
      });
      expect(res.statusCode).toBe(202);
    }

    const copiesFor = (userId: string) =>
      prisma.newsletterIssue.findMany({
        where: { kind: 'SHARED', deliveredToUserId: userId },
        select: { id: true, viaShareId: true },
      });

    it('removes the recipient’s copy when the link is revoked', async () => {
      const sharer = await seedShare(app, prisma);
      const friendEmail = unique('friend') + '@example.com';
      const friend = await register(app, friendEmail);

      await sendTo(sharer.cookie, sharer.token, friendEmail);
      const before = await copiesFor(friend.userId);
      expect(before).toHaveLength(1);
      expect(before[0]!.viaShareId).toBeTruthy();

      const res = await app.inject({
        method: 'DELETE',
        url: `/shares/${sharer.token}`,
        headers: { cookie: sharer.cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().retractedCopies).toBe(1);

      expect(await copiesFor(friend.userId)).toHaveLength(0);
      // The friend can no longer open it either.
      const read = await app.inject({
        method: 'GET',
        url: `/issues/${before[0]!.id}`,
        headers: { cookie: friend.cookie },
      });
      expect(read.statusCode).toBe(404);
    });

    it('leaves the sharer’s own edition and unrelated copies alone', async () => {
      const first = await seedShare(app, prisma);
      const friendEmail = unique('friend') + '@example.com';
      const friend = await register(app, friendEmail);
      await sendTo(first.cookie, first.token, friendEmail);

      // A second share by someone else, of a different edition, to the same friend.
      const other = await seedShare(app, prisma);
      await sendTo(other.cookie, other.token, friendEmail);
      expect(await copiesFor(friend.userId)).toHaveLength(2);

      await app.inject({
        method: 'DELETE',
        url: `/shares/${first.token}`,
        headers: { cookie: first.cookie },
      });

      const left = await copiesFor(friend.userId);
      expect(left).toHaveLength(1);
      expect(
        await prisma.newsletterIssue.findUnique({ where: { id: first.issueId } }),
      ).not.toBeNull();
    });

    it('a send racing the revoke does not leave a copy behind', async () => {
      const { sendShareToFriend } = await import('../src/services/share-direct.js');
      const sharer = await seedShare(app, prisma);
      const friendEmail = unique('friend') + '@example.com';
      const friend = await register(app, friendEmail);

      // Revoke lands between the copy being written and the send finishing —
      // after the revoke's own sweep could have seen it.
      const racing = new Proxy(prisma, {
        get(target, prop, receiver) {
          if (prop !== 'newsletterIssue') return Reflect.get(target, prop, receiver);
          const delegate = target.newsletterIssue;
          return new Proxy(delegate, {
            get(d, p, r) {
              if (p !== 'create') return Reflect.get(d, p, r);
              return async (args: Parameters<typeof delegate.create>[0]) => {
                const created = await delegate.create(args);
                await target.share.update({
                  where: { token: sharer.token },
                  data: { revokedAt: new Date() },
                });
                return created;
              };
            },
          });
        },
      }) as PrismaClient;

      await expect(
        sendShareToFriend(
          {
            prisma: racing,
            transport: { send: async () => undefined } as never,
            webOrigin: 'http://localhost:5173',
            fromAddress: 'test@example.com',
          },
          { token: sharer.token, senderUserId: sharer.userId, recipientEmail: friendEmail },
        ),
      ).rejects.toThrow();
      expect(await copiesFor(friend.userId)).toHaveLength(0);
    });
  });
});
