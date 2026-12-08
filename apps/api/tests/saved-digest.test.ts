import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { type PrismaClient, UserIssueEventType } from '@prisma/client';
import { createTestServer } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import {
  buildSavedDigestProps,
  findDueSavedDigests,
} from '../src/services/saved-digest-service.js';
import { runSavedDigestSweep } from '../src/workers/digest-worker.js';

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

describe('weekly saved-issues digest', () => {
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

  /** One edition from a real sender, saved by `userId` at `savedAt`. */
  async function seedSavedIssue(
    userId: string,
    opts: { subject: string; savedAt: Date; readTimeSeconds?: number },
  ): Promise<string> {
    const suffix = `${userId.slice(0, 6)}-${opts.subject.replace(/\W/g, '').slice(0, 8)}`;
    const sender = await prisma.newsletterSender.create({
      data: {
        fromName: `Letter ${suffix}`,
        fromEmail: `editor+${suffix}@saved.test`,
        domain: 'saved.test',
      },
    });
    await prisma.subscription.create({ data: { userId, senderId: sender.id } });
    const issue = await prisma.newsletterIssue.create({
      data: {
        senderId: sender.id,
        subject: opts.subject,
        htmlStorageKey: 'k',
        receivedAt: opts.savedAt,
        ...(opts.readTimeSeconds !== undefined ? { readTimeSeconds: opts.readTimeSeconds } : {}),
      },
    });
    await prisma.userIssueEvent.create({
      data: {
        userId,
        issueId: issue.id,
        eventType: UserIssueEventType.SAVED,
        occurredAt: opts.savedAt,
      },
    });
    return issue.id;
  }

  async function enableSavedWeekly(userId: string, day = 0) {
    await prisma.userDigestPreference.upsert({
      where: { userId },
      create: {
        userId,
        savedWeeklyEnabled: true,
        savedWeeklyDay: day,
        sendHour: 8,
        sendMinute: 0,
        timezone: 'UTC',
      },
      update: {
        savedWeeklyEnabled: true,
        savedWeeklyDay: day,
        sendHour: 8,
        sendMinute: 0,
        timezone: 'UTC',
        savedWeeklyLastSentAt: null,
      },
    });
  }

  describe('buildSavedDigestProps', () => {
    const now = new Date('2026-08-30T12:00:00Z');
    const deps = (p: PrismaClient) => ({
      prisma: p,
      webOrigin: 'https://app.test',
      apiOrigin: 'https://api.app.test',
      now: () => now,
    });

    it('carries only what was saved inside the 7-day window', async () => {
      const { userId } = await registerAndLogin(app, 'saved-window@example.com');
      await seedSavedIssue(userId, {
        subject: 'In window',
        savedAt: new Date('2026-08-28T09:00:00Z'),
      });
      await seedSavedIssue(userId, {
        subject: 'Too old',
        savedAt: new Date('2026-08-20T09:00:00Z'),
      });

      const props = await buildSavedDigestProps(deps(prisma), {
        id: userId,
        email: 'saved-window@example.com',
        timezone: 'UTC',
      });

      expect(props.issues.map((i) => i.subject)).toEqual(['In window']);
    });

    /**
     * A save does not pin access. `getIssueBody` requires a **live**
     * subscription and 404s otherwise, so listing an edition the reader has
     * since unsubscribed from means mailing them a dead link — worse than
     * omitting it, because a scheduled send is not something they asked for
     * twice.
     */
    it('drops an edition whose sender the reader has since unsubscribed from', async () => {
      const { userId } = await registerAndLogin(app, 'saved-unsub@example.com');
      await seedSavedIssue(userId, {
        subject: 'Still subscribed',
        savedAt: new Date('2026-08-28T09:00:00Z'),
      });
      const goneId = await seedSavedIssue(userId, {
        subject: 'Unsubscribed since',
        savedAt: new Date('2026-08-28T10:00:00Z'),
      });
      const gone = await prisma.newsletterIssue.findUniqueOrThrow({
        where: { id: goneId },
        select: { senderId: true },
      });
      await prisma.subscription.deleteMany({ where: { userId, senderId: gone.senderId } });

      const props = await buildSavedDigestProps(deps(prisma), {
        id: userId,
        email: 'saved-unsub@example.com',
        timezone: 'UTC',
      });

      expect(props.issues.map((i) => i.subject)).toEqual(['Still subscribed']);
    });

    // The saved list is built from an append-only event log, so saving the same
    // edition twice used to mean listing it twice.
    it('lists an edition once even when it was saved repeatedly', async () => {
      const { userId } = await registerAndLogin(app, 'saved-dupe@example.com');
      const issueId = await seedSavedIssue(userId, {
        subject: 'Saved twice',
        savedAt: new Date('2026-08-26T09:00:00Z'),
      });
      await prisma.userIssueEvent.create({
        data: {
          userId,
          issueId,
          eventType: UserIssueEventType.SAVED,
          occurredAt: new Date('2026-08-28T09:00:00Z'),
        },
      });

      const props = await buildSavedDigestProps(deps(prisma), {
        id: userId,
        email: 'saved-dupe@example.com',
        timezone: 'UTC',
      });

      expect(props.issues).toHaveLength(1);
    });

    // Archiving is how a reader says "done with this". Mailing it back a week
    // later would undo the only signal they gave.
    it('drops an edition archived after it was saved', async () => {
      const { userId } = await registerAndLogin(app, 'saved-archived@example.com');
      const issueId = await seedSavedIssue(userId, {
        subject: 'Saved then archived',
        savedAt: new Date('2026-08-26T09:00:00Z'),
      });
      await prisma.userIssueEvent.create({
        data: {
          userId,
          issueId,
          eventType: UserIssueEventType.ARCHIVED,
          occurredAt: new Date('2026-08-27T09:00:00Z'),
        },
      });

      const props = await buildSavedDigestProps(deps(prisma), {
        id: userId,
        email: 'saved-archived@example.com',
        timezone: 'UTC',
      });

      expect(props.issues).toHaveLength(0);
    });

    // ...but re-saving something previously archived is the reader changing
    // their mind, which is why the two are compared by time and not presence.
    it('keeps an edition re-saved after being archived', async () => {
      const { userId } = await registerAndLogin(app, 'saved-resaved@example.com');
      const issueId = await seedSavedIssue(userId, {
        subject: 'Archived then saved again',
        savedAt: new Date('2026-08-24T09:00:00Z'),
      });
      await prisma.userIssueEvent.create({
        data: {
          userId,
          issueId,
          eventType: UserIssueEventType.ARCHIVED,
          occurredAt: new Date('2026-08-25T09:00:00Z'),
        },
      });
      await prisma.userIssueEvent.create({
        data: {
          userId,
          issueId,
          eventType: UserIssueEventType.SAVED,
          occurredAt: new Date('2026-08-26T09:00:00Z'),
        },
      });

      const props = await buildSavedDigestProps(deps(prisma), {
        id: userId,
        email: 'saved-resaved@example.com',
        timezone: 'UTC',
      });

      expect(props.issues).toHaveLength(1);
    });

    it('totals the reading time of everything saved', async () => {
      const { userId } = await registerAndLogin(app, 'saved-total@example.com');
      await seedSavedIssue(userId, {
        subject: 'Short one',
        savedAt: new Date('2026-08-27T09:00:00Z'),
        readTimeSeconds: 120,
      });
      await seedSavedIssue(userId, {
        subject: 'Long one',
        savedAt: new Date('2026-08-28T09:00:00Z'),
        readTimeSeconds: 600,
      });

      const props = await buildSavedDigestProps(deps(prisma), {
        id: userId,
        email: 'saved-total@example.com',
        timezone: 'UTC',
      });

      expect(props.totalReadSeconds).toBe(720);
    });
  });

  describe('findDueSavedDigests', () => {
    it('ignores a reader who never turned it on', async () => {
      const { userId } = await registerAndLogin(app, 'saved-off@example.com');
      await prisma.userDigestPreference.create({ data: { userId, timezone: 'UTC' } });

      const due = await findDueSavedDigests(prisma, new Date('2026-08-30T08:30:00Z'));
      expect(due.find((d) => d.userId === userId)).toBeUndefined();
    });

    it('is due for the chosen weekday once its send time has passed', async () => {
      const { userId } = await registerAndLogin(app, 'saved-due@example.com');
      await enableSavedWeekly(userId, 0); // Sunday
      // Pretend last Sunday already went out, so only this week's slot is open.
      await prisma.userDigestPreference.update({
        where: { userId },
        data: { savedWeeklyLastSentAt: new Date('2026-08-23T08:00:00Z') },
      });

      // 2026-08-30 is a Sunday. 07:30 is before the 08:00 slot, 08:30 is after.
      const early = await findDueSavedDigests(prisma, new Date('2026-08-30T07:30:00Z'));
      expect(early.find((d) => d.userId === userId)).toBeUndefined();

      const late = await findDueSavedDigests(prisma, new Date('2026-08-30T08:30:00Z'));
      expect(late?.find((d) => d.userId === userId)?.dueAt).toEqual(
        new Date('2026-08-30T08:00:00Z'),
      );
    });

    // The mirror of the daily digest's catch-up rule: a worker that was down
    // over Sunday still delivers when it comes back, rather than skipping the
    // week entirely.
    it('still delivers a missed slot when the sweep runs late', async () => {
      const { userId } = await registerAndLogin(app, 'saved-late@example.com');
      await enableSavedWeekly(userId, 0);
      await prisma.userDigestPreference.update({
        where: { userId },
        data: { savedWeeklyLastSentAt: new Date('2026-08-23T08:00:00Z') },
      });

      // Tuesday — two days after the slot opened and was missed.
      const due = await findDueSavedDigests(prisma, new Date('2026-09-01T09:00:00Z'));
      expect(due.find((d) => d.userId === userId)?.dueAt).toEqual(new Date('2026-08-30T08:00:00Z'));
    });

    // The two emails carry their own watermarks. One shared column would let
    // whichever sent first suppress the other for the rest of the slot.
    it('is unaffected by the daily digest having just been sent', async () => {
      const { userId } = await registerAndLogin(app, 'saved-independent@example.com');
      await enableSavedWeekly(userId, 0);
      await prisma.userDigestPreference.update({
        where: { userId },
        data: { lastSentAt: new Date('2026-08-30T08:00:00Z') },
      });

      const due = await findDueSavedDigests(prisma, new Date('2026-08-30T08:30:00Z'));
      expect(due.find((d) => d.userId === userId)).toBeDefined();
    });
  });

  describe('runSavedDigestSweep', () => {
    function fakeQueue() {
      const added: Array<{ to: string; subject: string; html: string }> = [];
      return {
        added,
        queue: { add: async (_name: string, data: any) => void added.push(data) } as any,
      };
    }

    const silentLogger = { warn: () => {}, info: () => {}, error: () => {} } as any;

    const sendingConfig = {
      WEB_ORIGIN: 'https://app.test',
      POSTMARK_SERVER_TOKEN: 'token',
    } as any;

    // Same reasoning as the daily sweep: the transport stub resolves as if it
    // sent, so sweeping without a token would consume the week silently.
    it('does nothing at all when Postmark is not configured', async () => {
      const { userId } = await registerAndLogin(app, 'saved-nomail@example.com');
      await enableSavedWeekly(userId);
      await seedSavedIssue(userId, {
        subject: 'Worth sending',
        savedAt: new Date('2026-08-28T09:00:00Z'),
      });
      const { queue, added } = fakeQueue();

      const result = await runSavedDigestSweep({
        prisma,
        logger: silentLogger,
        config: { WEB_ORIGIN: 'https://app.test' } as any,
        emailQueue: queue,
        now: () => new Date('2026-08-30T08:30:00Z'),
      });

      expect(result).toEqual({ due: 0, queued: 0, skippedEmpty: 0 });
      expect(added).toHaveLength(0);
      const after = await prisma.userDigestPreference.findUnique({ where: { userId } });
      expect(after?.savedWeeklyLastSentAt).toBeNull();
    });

    it('queues an email naming what was saved', async () => {
      const { userId } = await registerAndLogin(app, 'saved-send@example.com');
      await enableSavedWeekly(userId);
      await seedSavedIssue(userId, {
        subject: 'The one I set aside',
        savedAt: new Date('2026-08-28T09:00:00Z'),
      });
      const { queue, added } = fakeQueue();

      const result = await runSavedDigestSweep({
        prisma,
        logger: silentLogger,
        config: sendingConfig,
        emailQueue: queue,
        now: () => new Date('2026-08-30T08:30:00Z'),
      });

      expect(result.queued).toBe(1);
      const mail = added.find((a) => a.to === 'saved-send@example.com');
      expect(mail).toBeDefined();
      expect(mail!.html).toContain('The one I set aside');
      const after = await prisma.userDigestPreference.findUnique({ where: { userId } });
      expect(after?.savedWeeklyLastSentAt).not.toBeNull();
    });

    it('skips a week with nothing saved but still records it', async () => {
      const { userId } = await registerAndLogin(app, 'saved-quiet@example.com');
      await enableSavedWeekly(userId);
      const { queue, added } = fakeQueue();

      const result = await runSavedDigestSweep({
        prisma,
        logger: silentLogger,
        config: sendingConfig,
        emailQueue: queue,
        now: () => new Date('2026-08-30T08:30:00Z'),
      });

      expect(result.skippedEmpty).toBe(1);
      expect(added).toHaveLength(0);
      const after = await prisma.userDigestPreference.findUnique({ where: { userId } });
      expect(after?.savedWeeklyLastSentAt).not.toBeNull();
    });

    // The watermark is what stops the 5-minute tick mailing the same week over
    // and over for the rest of Sunday.
    it('does not send twice inside the same slot', async () => {
      const { userId } = await registerAndLogin(app, 'saved-once@example.com');
      await enableSavedWeekly(userId);
      await seedSavedIssue(userId, {
        subject: 'Only once',
        savedAt: new Date('2026-08-28T09:00:00Z'),
      });
      const { queue, added } = fakeQueue();
      const deps = {
        prisma,
        logger: silentLogger,
        config: sendingConfig,
        emailQueue: queue,
        now: () => new Date('2026-08-30T08:30:00Z'),
      };

      const first = await runSavedDigestSweep(deps);
      const second = await runSavedDigestSweep(deps);

      expect(first.queued).toBe(1);
      expect(second.queued).toBe(0);
      expect(added).toHaveLength(1);
    });
  });

  describe('routes', () => {
    it('round-trips the weekly preference and reports its next send', async () => {
      const { cookie } = await registerAndLogin(app, 'saved-prefs@example.com');

      const res = await app.inject({
        method: 'PUT',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { savedWeeklyEnabled: true, savedWeeklyDay: 3 },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        savedWeeklyEnabled: boolean;
        savedWeeklyDay: number;
        savedWeeklyNextSendAt: string | null;
      };
      expect(body.savedWeeklyEnabled).toBe(true);
      expect(body.savedWeeklyDay).toBe(3);
      expect(body.savedWeeklyNextSendAt).not.toBeNull();
      // Wednesday, matching the requested day-of-week.
      expect(new Date(body.savedWeeklyNextSendAt!).getUTCDay()).toBe(3);
    });

    // Turning it on must not fire an email minutes later: `mostRecentSendAt`
    // looks back eight days, so a null watermark would make last week's slot
    // instantly due — contradicting the "Next send" the form just showed.
    it('does not send immediately when the reader first enables it', async () => {
      const { cookie } = await registerAndLogin(app, 'saved-optin@example.com');

      await app.inject({
        method: 'PUT',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { savedWeeklyEnabled: true, savedWeeklyDay: 0 },
      });

      const user = await prisma.user.findUniqueOrThrow({
        where: { email: 'saved-optin@example.com' },
      });
      const prefs = await prisma.userDigestPreference.findUniqueOrThrow({
        where: { userId: user.id },
      });
      expect(prefs.savedWeeklyLastSentAt).not.toBeNull();

      const due = await findDueSavedDigests(prisma, new Date());
      expect(due.find((d) => d.userId === user.id)).toBeUndefined();
    });

    it('renders a preview even for a reader who has saved nothing', async () => {
      const { cookie } = await registerAndLogin(app, 'saved-preview@example.com');

      const res = await app.inject({
        method: 'GET',
        url: '/digest/saved/preview',
        cookies: { [SESSION_COOKIE]: cookie },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json() as { html: string; props: { issueCount: number } };
      expect(body.props.issueCount).toBe(0);
      expect(body.html).toContain('Nothing saved this week');
    });

    it('rejects a weekday outside 0–6', async () => {
      const { cookie } = await registerAndLogin(app, 'saved-badday@example.com');

      const res = await app.inject({
        method: 'PUT',
        url: '/settings/digest',
        cookies: { [SESSION_COOKIE]: cookie },
        payload: { savedWeeklyDay: 9 },
      });

      expect(res.statusCode).toBe(400);
    });
  });
});
