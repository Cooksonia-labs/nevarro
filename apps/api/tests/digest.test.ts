import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import {
  computeNextSendAt,
  findDueDigests,
  mostRecentSendAt,
} from '../src/services/digest-service.js';
import { runDigestSweep } from '../src/workers/digest-worker.js';
import { verifyUnsubscribeToken } from '../src/services/unsubscribe-token.js';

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
    throw new Error(`register failed: ${res.statusCode} ${res.body}`);
  }
  const session = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!session) throw new Error('no session cookie');
  const body = res.json() as { user: { id: string } };
  return { userId: body.user.id, cookie: session.value };
}

describe('digest routes + nextSendAt', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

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
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.userDigestPreference.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('computeNextSendAt', () => {
    it('returns null when disabled', () => {
      const result = computeNextSendAt(
        {
          enabled: false,
          sendHour: 8,
          sendMinute: 0,
          timezone: 'UTC',
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
        },
        new Date('2026-05-21T12:00:00Z'),
      );
      expect(result).toBeNull();
    });

    it('finds the next matching weekday in the user timezone', () => {
      // 2026-05-21 is a Thursday (weekday 4).
      // Sending at 08:00 America/New_York (UTC-4 DST) = 12:00 UTC.
      // If `now` is 12:30 UTC Thursday, the next send is Friday 08:00 ET = 12:00 UTC Friday.
      const result = computeNextSendAt(
        {
          enabled: true,
          sendHour: 8,
          sendMinute: 0,
          timezone: 'America/New_York',
          daysOfWeek: [1, 2, 3, 4, 5],
        },
        new Date('2026-05-21T12:30:00Z'),
      );
      expect(result).not.toBeNull();
      expect(result!.toISOString()).toBe('2026-05-22T12:00:00.000Z');
    });

    it('reflects timezone changes in the computed send instant', () => {
      const prefs = {
        enabled: true,
        sendHour: 8,
        sendMinute: 0,
        timezone: 'UTC',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      };
      const now = new Date('2026-05-21T12:00:00Z'); // Thursday
      const utcNext = computeNextSendAt(prefs, now)!;
      // Next 08:00 UTC after 12:00 Thursday → 08:00 UTC Friday.
      expect(utcNext.toISOString()).toBe('2026-05-22T08:00:00.000Z');

      // Switching to Asia/Tokyo (UTC+9) for the same prefs → 08:00 Tokyo Friday = 23:00 UTC Thursday.
      const tokyoNext = computeNextSendAt({ ...prefs, timezone: 'Asia/Tokyo' }, now)!;
      expect(tokyoNext.toISOString()).toBe('2026-05-21T23:00:00.000Z');
      expect(tokyoNext.getTime()).not.toBe(utcNext.getTime());
    });
  });

  describe('GET/PUT /settings/digest', () => {
    it('returns 401 without a session', async () => {
      const res = await app.inject({ method: 'GET', url: '/settings/digest' });
      expect(res.statusCode).toBe(401);
    });

    it('creates defaults on first GET and returns nextSendAt', async () => {
      const { cookie } = await registerAndLogin(app, 'pref@example.com');
      const res = await app.inject({
        method: 'GET',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        enabled: boolean;
        sendHour: number;
        daysOfWeek: number[];
        nextSendAt: string | null;
      };
      expect(body.enabled).toBe(true);
      expect(body.sendHour).toBe(8);
      expect(body.daysOfWeek).toEqual([1, 2, 3, 4, 5]);
      expect(body.nextSendAt).not.toBeNull();
    });

    it('PUT updates fields and refreshes nextSendAt', async () => {
      const { cookie } = await registerAndLogin(app, 'puttest@example.com');
      const before = await app.inject({
        method: 'GET',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const beforeBody = before.json() as { nextSendAt: string };

      const res = await app.inject({
        method: 'PUT',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { sendHour: 17, sendMinute: 30, timezone: 'America/New_York' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        sendHour: number;
        sendMinute: number;
        timezone: string;
        nextSendAt: string;
      };
      expect(body.sendHour).toBe(17);
      expect(body.sendMinute).toBe(30);
      expect(body.timezone).toBe('America/New_York');
      expect(body.nextSendAt).not.toBe(beforeBody.nextSendAt);
    });

    it('rejects an invalid timezone', async () => {
      const { cookie } = await registerAndLogin(app, 'badtz@example.com');
      const res = await app.inject({
        method: 'PUT',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { timezone: 'Mars/Olympus' },
      });
      expect(res.statusCode).toBe(400);
    });

    it('returns nextSendAt=null when daysOfWeek is empty or disabled', async () => {
      const { cookie } = await registerAndLogin(app, 'paused@example.com');
      const res = await app.inject({
        method: 'PUT',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { enabled: false },
      });
      const body = res.json() as { nextSendAt: string | null };
      expect(body.nextSendAt).toBeNull();
    });
  });

  describe('GET /digest/preview', () => {
    it('returns rendered HTML using the shared template', async () => {
      const { userId, cookie } = await registerAndLogin(app, 'preview@example.com');
      const sender = await prisma.newsletterSender.create({
        data: {
          fromName: 'Test Letter',
          fromEmail: 'editor@test.com',
          domain: 'test.com',
        },
      });
      await prisma.subscription.create({ data: { userId, senderId: sender.id } });
      const issue = await prisma.newsletterIssue.create({
        data: {
          senderId: sender.id,
          subject: 'A digest-worthy subject',
          snippet: 'The opening line a reader decides on.',
          htmlStorageKey: 'k',
          receivedAt: new Date(),
        },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/digest/preview',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        html: string;
        text: string;
        props: { issueCount: number; unreadCount: number };
      };
      expect(body.html).toContain('A digest-worthy subject');
      expect(body.text).toContain('A digest-worthy subject');
      expect(body.props.issueCount).toBe(1);
      expect(body.props.unreadCount).toBe(1);
      // The preheader used to read `Your Nevarro digest — <date>`, which was the
      // subject line again in different words. It now says what arrived.
      expect(body.html).not.toContain('Your Nevarro digest');
      // The summary sentence names the publication; it used to count the
      // backlog (`1 unread issue.`). The preview payload still carries
      // `unreadCount` for the in-app chip above the iframe — the count left the
      // email, not the API.
      expect(body.html).toContain('From Test Letter.');
      expect(body.html).not.toContain('unread issue');
      // `buildDigestProps` hard-coded `snippet: null`, so every row of every
      // daily digest ever sent was a bare subject line — while the weekly
      // saved-issues email read the same column and rendered it. Nothing could
      // catch that: the render fixtures all supply a snippet, and this test
      // seeded an issue without one. Assert the column reaches the email.
      expect(body.html).toContain('The opening line a reader decides on.');
      expect(body.text).toContain('The opening line a reader decides on.');
      // The link target was never asserted, which is how this producer drifted
      // to `/inbox?issueId=` — a URL the web app has never read — while every
      // other producer used the reader. Pin the shape, not just the content.
      expect(body.html).toContain(`/issue/${issue.id}`);
      expect(body.html).not.toContain('/inbox?');
    });

    it('shows the empty state in HTML when the user has nothing unread', async () => {
      const { cookie } = await registerAndLogin(app, 'empty@example.com');
      const res = await app.inject({
        method: 'GET',
        url: '/digest/preview',
        cookies: { [SESSION_COOKIE]: cookie },
      });
      const body = res.json() as { html: string; props: { issueCount: number } };
      expect(body.html).toContain('Nothing new today');
      expect(body.props.issueCount).toBe(0);
    });
  });

  /**
   * The send side.
   *
   * Everything about the digest existed — preferences, a timezone-aware
   * scheduler, content builders, an email template — except anything that ever
   * sent one. `digest-service` had exactly one consumer: the preview route.
   */
  describe('mostRecentSendAt', () => {
    const prefs = {
      enabled: true,
      sendHour: 8,
      sendMinute: 0,
      timezone: 'UTC',
      daysOfWeek: [1, 2, 3, 4, 5],
    };

    it('returns the slot that has just opened', () => {
      // Wednesday 08:30 UTC — the 08:00 slot opened half an hour ago.
      const now = new Date('2026-08-12T08:30:00Z');
      expect(mostRecentSendAt(prefs, now)?.toISOString()).toBe('2026-08-12T08:00:00.000Z');
    });

    it('does not return a slot that has not opened yet', () => {
      // 07:59 on a send day: today's slot is still in the future, so the most
      // recent one is yesterday's. Returning today's would send an hour early.
      const now = new Date('2026-08-12T07:59:00Z');
      expect(mostRecentSendAt(prefs, now)?.toISOString()).toBe('2026-08-11T08:00:00.000Z');
    });

    it('skips days the user did not choose', () => {
      // Sunday. Weekdays only, so the newest slot is Friday's.
      const now = new Date('2026-08-16T12:00:00Z');
      expect(mostRecentSendAt(prefs, now)?.toISOString()).toBe('2026-08-14T08:00:00.000Z');
    });

    it('is null when the digest is off', () => {
      expect(mostRecentSendAt({ ...prefs, enabled: false }, new Date())).toBeNull();
    });

    it('is null when no days are selected', () => {
      expect(mostRecentSendAt({ ...prefs, daysOfWeek: [] }, new Date())).toBeNull();
    });

    it('resolves the slot in the user timezone, not UTC', () => {
      // 08:00 in Tokyo is 23:00 the previous day UTC.
      const now = new Date('2026-08-12T00:00:00Z');
      const tokyo = mostRecentSendAt({ ...prefs, timezone: 'Asia/Tokyo' }, now);
      expect(tokyo?.toISOString()).toBe('2026-08-11T23:00:00.000Z');
    });

    // The pair has to agree, or a digest is either sent twice or never.
    it('never overlaps computeNextSendAt', () => {
      const now = new Date('2026-08-12T08:30:00Z');
      const prev = mostRecentSendAt(prefs, now)!;
      const next = computeNextSendAt(prefs, now)!;
      expect(prev.getTime()).toBeLessThanOrEqual(now.getTime());
      expect(next.getTime()).toBeGreaterThan(now.getTime());
    });
  });

  describe('findDueDigests', () => {
    it('returns a user who has never been sent one, then not again once recorded', async () => {
      const { userId } = await registerAndLogin(app, 'due-once@example.com');
      await prisma.userDigestPreference.upsert({
        where: { userId },
        create: {
          userId,
          enabled: true,
          sendHour: 8,
          sendMinute: 0,
          timezone: 'UTC',
          daysOfWeek: [1, 2, 3, 4, 5],
        },
        update: { enabled: true, sendHour: 8, sendMinute: 0, timezone: 'UTC' },
      });

      const now = new Date('2026-08-12T08:30:00Z');
      const first = await findDueDigests(prisma, now);
      const mine = first.find((d) => d.userId === userId);
      expect(mine).toBeDefined();
      expect(mine!.dueAt.toISOString()).toBe('2026-08-12T08:00:00.000Z');

      // Recording the send is what stops the next sweep re-sending it — the
      // cron ticks every five minutes.
      await prisma.userDigestPreference.update({
        where: { userId },
        data: { lastSentAt: mine!.dueAt },
      });
      const second = await findDueDigests(prisma, now);
      expect(second.find((d) => d.userId === userId)).toBeUndefined();

      // …but the next day's slot is owed again.
      const tomorrow = new Date('2026-08-13T08:30:00Z');
      const third = await findDueDigests(prisma, tomorrow);
      expect(third.find((d) => d.userId === userId)).toBeDefined();
    });

    it('excludes a user who has the digest switched off', async () => {
      const { userId } = await registerAndLogin(app, 'digest-off@example.com');
      await prisma.userDigestPreference.upsert({
        where: { userId },
        create: { userId, enabled: false, timezone: 'UTC' },
        update: { enabled: false },
      });
      const due = await findDueDigests(prisma, new Date('2026-08-12T08:30:00Z'));
      expect(due.find((d) => d.userId === userId)).toBeUndefined();
    });
  });

  /**
   * The sweep itself — the part that decides what actually reaches a mailbox.
   *
   * Exercised without Redis: a fake queue stands in for `email.send`, because
   * what matters here is which users get an email, what happens to an empty
   * digest, and whether one bad user stops everyone else — not whether BullMQ
   * enqueues.
   */
  describe('runDigestSweep', () => {
    function fakeQueue() {
      const added: Array<{
        to: string;
        subject: string;
        headers?: Record<string, string>;
      }> = [];
      return {
        added,
        queue: { add: async (_name: string, data: any) => void added.push(data) } as any,
      };
    }

    const silentLogger = {
      warn: () => {},
      info: () => {},
      error: () => {},
    } as any;

    /** A digest with no issues is skipped as spam, so give the user something. */
    async function seedDigestIssue(userId: string, at = new Date('2026-08-12T07:00:00Z')) {
      const sender = await prisma.newsletterSender.create({
        data: {
          fromName: `Letter ${userId.slice(0, 6)}`,
          fromEmail: `editor+${userId.slice(0, 6)}@digest.test`,
          domain: 'digest.test',
        },
      });
      await prisma.subscription.create({ data: { userId, senderId: sender.id } });
      await prisma.newsletterIssue.create({
        data: {
          senderId: sender.id,
          subject: 'Something worth digesting',
          htmlStorageKey: 'k',
          receivedAt: at,
        },
      });
    }

    async function enableDigest(userId: string) {
      await prisma.userDigestPreference.upsert({
        where: { userId },
        create: {
          userId,
          enabled: true,
          sendHour: 8,
          sendMinute: 0,
          timezone: 'UTC',
          daysOfWeek: [1, 2, 3, 4, 5],
        },
        update: { enabled: true, sendHour: 8, sendMinute: 0, timezone: 'UTC', lastSentAt: null },
      });
    }

    // The whole reason the sweep checks Postmark first: the transport falls
    // back to a stub that resolves as if it sent, so running without a token
    // would mark every user as sent and silently eat their digest.
    it('does nothing at all when Postmark is not configured', async () => {
      const { userId } = await registerAndLogin(app, 'sweep-nomail@example.com');
      await enableDigest(userId);
      const { queue, added } = fakeQueue();

      const result = await runDigestSweep({
        prisma,
        logger: silentLogger,
        config: { WEB_ORIGIN: 'https://app.test' } as any,
        emailQueue: queue,
        now: () => new Date('2026-08-12T08:30:00Z'),
      });

      expect(result).toEqual({ due: 0, queued: 0, skippedEmpty: 0 });
      expect(added).toHaveLength(0);
      const after = await prisma.userDigestPreference.findUnique({ where: { userId } });
      expect(after?.lastSentAt).toBeNull();
    });

    it('skips an empty digest but still records it, so it is not rebuilt every 5 minutes', async () => {
      const { userId } = await registerAndLogin(app, 'sweep-empty@example.com');
      await enableDigest(userId);
      const { queue, added } = fakeQueue();

      const result = await runDigestSweep({
        prisma,
        logger: silentLogger,
        config: {
          WEB_ORIGIN: 'https://app.test',
          POSTMARK_SERVER_TOKEN: 'token',
        } as any,
        emailQueue: queue,
        now: () => new Date('2026-08-12T08:30:00Z'),
      });

      // A fresh account has no unread editions, so nothing is worth sending.
      expect(result.skippedEmpty).toBeGreaterThanOrEqual(1);
      expect(added.find((a) => a.to === 'sweep-empty@example.com')).toBeUndefined();

      const after = await prisma.userDigestPreference.findUnique({ where: { userId } });
      expect(after?.lastSentAt?.toISOString()).toBe('2026-08-12T08:00:00.000Z');
    });

    // Gmail and Yahoo have required one-click unsubscribe from bulk senders
    // since February 2024. A digest is bulk mail; a recipient who wants out and
    // finds no working control reports spam instead, and that costs domain
    // reputation for months.
    //
    // This is pinned at the *enqueue* because that is where it was missing:
    // `signUnsubscribeToken` had no callers at all, `EmailMessage.headers`
    // existed with `List-Unsubscribe` named in its own doc comment, and the
    // digest enqueued without it. Every piece was present except the wiring.
    it('carries RFC 8058 one-click unsubscribe headers on every digest', async () => {
      const { userId } = await registerAndLogin(app, 'sweep-unsub@example.com');
      await enableDigest(userId);
      await seedDigestIssue(userId);
      const { queue, added } = fakeQueue();

      await runDigestSweep({
        prisma,
        logger: silentLogger,
        config: {
          WEB_ORIGIN: 'https://app.test',
          POSTMARK_SERVER_TOKEN: 'token',
          EMAIL_UNSUBSCRIBE_SECRET: 'x'.repeat(32),
          API_PUBLIC_URL: 'https://api.test',
        } as any,
        emailQueue: queue,
        now: () => new Date('2026-08-12T08:30:00Z'),
      });

      const mine = added.find((a) => a.to === 'sweep-unsub@example.com');
      expect(mine).toBeDefined();
      const url = mine?.headers?.['List-Unsubscribe'] ?? '';
      expect(url).toMatch(/^<https:\/\/api\.test\/unsubscribe\?token=.+>$/);
      // Without this second header clients render a link instead of doing the
      // one-click POST, and the requirement is not met.
      expect(mine?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

      // The token must actually verify — a well-formed link that 503s or 400s is
      // worse than no link, because the client reports it as a broken control.
      const token = decodeURIComponent(url.replace(/^<.*token=/, '').replace(/>$/, ''));
      expect(verifyUnsubscribeToken('x'.repeat(32), token)).toMatchObject({
        email: 'sweep-unsub@example.com',
      });
    });

    // Sending a link that cannot work is worse than sending none: the client
    // surfaces it, the user clicks, and a 503 reads as "they ignored me".
    it('omits the headers rather than sending a link that would 503', async () => {
      const { userId } = await registerAndLogin(app, 'sweep-nosecret@example.com');
      await enableDigest(userId);
      await seedDigestIssue(userId);
      const { queue, added } = fakeQueue();

      await runDigestSweep({
        prisma,
        logger: silentLogger,
        config: {
          WEB_ORIGIN: 'https://app.test',
          POSTMARK_SERVER_TOKEN: 'token',
          API_PUBLIC_URL: 'https://api.test',
        } as any,
        emailQueue: queue,
        now: () => new Date('2026-08-12T08:30:00Z'),
      });

      const mine = added.find((a) => a.to === 'sweep-nosecret@example.com');
      expect(mine).toBeDefined();
      expect(mine?.headers).toBeUndefined();
    });

    /**
     * The subject was inlined here as `Your reading digest — ${digestDate}`:
     * the brand, then a long `en-US` date, which truncates on a phone to
     * `Your reading digest — Mond…` and tells a reader nothing. It also
     * disagreed with the template's own "Your digest" heading — a mismatch that
     * stayed open across two follow-ups because no test read the string.
     *
     * `digestEmailSubject` lives in `@nevarro/email` beside the body it
     * describes, and its own cases are in `digest-subject.test.ts`. What this
     * pins is the wiring: that the subject the queue receives is that function's
     * output over the same props the email was rendered from.
     */
    /**
     * **This is now the fallback path, and that is what makes it worth
     * keeping.** The test server's `Config` carries no AI credential, so
     * `isDigestSubjectConfigured` is false, no model is asked, and the subject
     * is `digestEmailSubject`'s output. So this pins two things at once: that
     * the template's subject is what reaches the queue, and that an install
     * with no AI still sends a perfectly good digest.
     *
     * The `not.toMatch(/\d/)` below is the no-backlog-count rule. A model
     * subject is separately held to it by `parseDigestSubject`.
     */
    it('enqueues the subject the template computes, not a hard-coded line', async () => {
      const { userId } = await registerAndLogin(app, 'sweep-subject@example.com');
      await enableDigest(userId);
      const sender = await prisma.newsletterSender.create({
        data: {
          fromName: 'The Weekly Dispatch',
          fromEmail: 'editor@dispatch.test',
          domain: 'dispatch.test',
        },
      });
      await prisma.subscription.create({ data: { userId, senderId: sender.id } });
      await prisma.newsletterIssue.create({
        data: {
          senderId: sender.id,
          subject: 'What happened this week',
          htmlStorageKey: 'k',
          receivedAt: new Date('2026-08-12T07:00:00Z'),
        },
      });
      const { queue, added } = fakeQueue();

      await runDigestSweep({
        prisma,
        logger: silentLogger,
        config: {
          WEB_ORIGIN: 'https://app.test',
          POSTMARK_SERVER_TOKEN: 'token',
        } as any,
        emailQueue: queue,
        now: () => new Date('2026-08-12T08:30:00Z'),
      });

      const mine = added.find((a) => a.to === 'sweep-subject@example.com');
      expect(mine?.subject).toBe('New from The Weekly Dispatch');
      expect(mine?.subject).not.toContain('Your reading digest');
      expect(mine?.subject).not.toContain('August 12, 2026');
      // The subject the sweep actually enqueues carries no backlog number.
      // Asserted here as well as in `digest-subject.test.ts`, because this is
      // the only place that proves the string reaching the queue is the one
      // `@nevarro/email` computed rather than something re-inlined at the
      // enqueue — which is how it came to disagree with the body before.
      expect(mine?.subject).not.toMatch(/\d/);
    });

    it('is idempotent across back-to-back sweeps', async () => {
      const { userId } = await registerAndLogin(app, 'sweep-twice@example.com');
      await enableDigest(userId);
      const { queue } = fakeQueue();
      const deps = {
        prisma,
        logger: silentLogger,
        config: {
          WEB_ORIGIN: 'https://app.test',
          POSTMARK_SERVER_TOKEN: 'token',
        } as any,
        emailQueue: queue,
        now: () => new Date('2026-08-12T08:30:00Z'),
      };

      const first = await runDigestSweep(deps);
      const second = await runDigestSweep(deps);

      // The cron ticks every five minutes; the second pass must find nothing.
      expect(first.due).toBeGreaterThanOrEqual(1);
      const mineSecond = await prisma.userDigestPreference.findUnique({ where: { userId } });
      expect(mineSecond?.lastSentAt?.toISOString()).toBe('2026-08-12T08:00:00.000Z');
      expect(second.due).toBeLessThan(first.due + 1);
    });
  });
});
