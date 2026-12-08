import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { findDueDigests, savedWeeklySchedule } from '../../src/services/digest-service.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

/**
 * The two runs the feature is specified by: one where the day's expected
 * editions land and the digest fires early, one where a publisher skips and it
 * fires at the deadline instead.
 *
 * The reader is in `America/New_York` rather than UTC on purpose. A
 * UTC-only test cannot tell a correct implementation from one that computes the
 * local day in the server's zone, and the whole feature is about a moment in the
 * *reader's* day.
 */

// 2026-09-04 is a Friday; EDT is UTC-4, so the reader's local day starts 04:00Z.
const TZ = 'America/New_York';
const LOCAL_DAY_START = new Date('2026-09-04T04:00:00Z'); // 00:00 EDT
const MORNING = new Date('2026-09-04T13:00:00Z'); // 09:00 EDT
const AFTER_DEADLINE = new Date('2026-09-05T02:31:00Z'); // 22:31 EDT, same local day
const YESTERDAY_SEND = new Date('2026-09-03T13:00:00Z');
const HOUR = 60 * 60 * 1000;

const LOG = process.env.ORACLE_LOG;
function record(line: string) {
  if (LOG) appendFileSync(LOG, `${line}\n`);
}

describe('digest fires when the mail arrives, or at the deadline', () => {
  let db: PrismaClient;
  let userId: string;
  let senderA: string;
  let senderB: string;

  beforeAll(async () => {
    db = await setupTestDb();
  });
  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await db.userDigestPreference.deleteMany();
    await db.newsletterIssue.deleteMany();
    await db.subscription.deleteMany();
    await db.newsletterSender.deleteMany();
    await db.user.deleteMany();

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const user = await db.user.create({
      data: { email: `reader-${stamp}@example.com`, passwordHash: 'x', timezone: TZ },
      select: { id: true },
    });
    userId = user.id;

    const mk = async (name: string) =>
      (
        await db.newsletterSender.create({
          data: {
            fromEmail: `${name}-${stamp}@example.com`,
            fromName: name,
            domain: 'example.com',
          },
          select: { id: true },
        })
      ).id;
    senderA = await mk('Daily A');
    senderB = await mk('Daily B');

    for (const senderId of [senderA, senderB]) {
      await db.subscription.create({ data: { userId, senderId, status: 'ACTIVE' } });
    }

    await db.userDigestPreference.create({
      data: {
        userId,
        timezone: TZ,
        dailyMode: 'WHEN_READY',
        // Deadline defaults are 22:30; stated here so the test reads on its own.
        dailyDeadlineHour: 22,
        dailyDeadlineMinute: 30,
        lastSentAt: YESTERDAY_SEND,
      },
    });
  });

  /** `count` daily arrivals for a sender, the most recent `lastHoursBefore` before `ref`. */
  async function seedDaily(senderId: string, ref: Date, count: number, lastHoursBefore: number) {
    for (let i = 0; i < count; i++) {
      const at = new Date(ref.getTime() - lastHoursBefore * HOUR - i * 24 * HOUR);
      await db.newsletterIssue.create({
        data: {
          senderId,
          subject: `${senderId.slice(0, 6)} edition ${i}`,
          htmlStorageKey: `seed/${senderId}/${i}`,
          receivedAt: at,
          contentHash: `${senderId}-${i}-${Math.random()}`,
        },
      });
    }
  }

  it('RUN 1 — both publishers land in the morning, so the digest fires early', async () => {
    // Each arrived ~2h ago, well inside a 24h cadence, and inside the local day.
    await seedDaily(senderA, MORNING, 10, 2);
    await seedDaily(senderB, MORNING, 10, 1);

    const due = await findDueDigests(db, MORNING);

    expect(due).toHaveLength(1);
    expect(due[0]!.trigger).toBe('arrived');
    expect(due[0]!.timezone).toBe(TZ);
    // Fired at 09:00 in the reader's zone — 13.5 hours before the 22:30 backstop.
    expect(due[0]!.dueAt.toISOString()).toBe(MORNING.toISOString());

    record(
      `RUN 1 (early)    tz=${due[0]!.timezone}  now=${MORNING.toISOString()} (09:00 EDT)  ` +
        `fired=${due[0]!.dueAt.toISOString()}  trigger=${due[0]!.trigger}`,
    );
  });

  it('RUN 2 — one publisher skips, so nothing fires in the morning', async () => {
    await seedDaily(senderA, MORNING, 10, 2); // arrived
    await seedDaily(senderB, MORNING, 10, 40); // 40h silent — overdue on a 24h cadence

    const due = await findDueDigests(db, MORNING);

    expect(due).toHaveLength(0);
    record(
      `RUN 2a (held)    tz=${TZ}  now=${MORNING.toISOString()} (09:00 EDT)  ` +
        `fired=none  reason=publisher B is 40h silent`,
    );
  });

  it('RUN 2 — and the 22:30 deadline fires it anyway', async () => {
    await seedDaily(senderA, MORNING, 10, 2);
    await seedDaily(senderB, MORNING, 10, 40);

    const due = await findDueDigests(db, AFTER_DEADLINE);

    expect(due).toHaveLength(1);
    expect(due[0]!.trigger).toBe('deadline');
    expect(due[0]!.timezone).toBe(TZ);
    // The slot is 22:30 EDT on the same local day = 02:30Z the next calendar day.
    expect(due[0]!.dueAt.toISOString()).toBe('2026-09-05T02:30:00.000Z');
    expect(due[0]!.dueAt.getTime()).toBeGreaterThan(LOCAL_DAY_START.getTime());

    record(
      `RUN 2b (deadline) tz=${TZ}  now=${AFTER_DEADLINE.toISOString()} (22:31 EDT)  ` +
        `fired=${due[0]!.dueAt.toISOString()} (22:30 EDT)  trigger=${due[0]!.trigger}`,
    );
  });

  it('a skipping publisher can never hold the digest past the deadline', async () => {
    // Both silent for days. The early path stays false forever; the backstop
    // does not care.
    await seedDaily(senderA, MORNING, 10, 96);
    await seedDaily(senderB, MORNING, 10, 96);

    expect(await findDueDigests(db, MORNING)).toHaveLength(0);
    const late = await findDueDigests(db, AFTER_DEADLINE);
    expect(late).toHaveLength(1);
    expect(late[0]!.trigger).toBe('deadline');
  });

  it('does not fire early on a day with no arrivals at all', async () => {
    // Cadence known, but nothing landed today: an early digest would be empty,
    // which is just moving the deadline earlier.
    await seedDaily(senderA, MORNING, 10, 30);
    await seedDaily(senderB, MORNING, 10, 30);
    expect(await findDueDigests(db, MORNING)).toHaveLength(0);
  });

  it('does not fire early twice in one local day', async () => {
    await seedDaily(senderA, MORNING, 10, 2);
    await seedDaily(senderB, MORNING, 10, 1);

    const first = await findDueDigests(db, MORNING);
    expect(first).toHaveLength(1);

    // The worker stamps the watermark after enqueueing; simulate that.
    await db.userDigestPreference.update({
      where: { userId },
      data: { lastSentAt: first[0]!.dueAt },
    });

    expect(await findDueDigests(db, new Date(MORNING.getTime() + 2 * HOUR))).toHaveLength(0);
    // ...and the deadline does not re-fire it either.
    expect(await findDueDigests(db, AFTER_DEADLINE)).toHaveLength(0);
  });

  it('leaves a FIXED reader on their chosen hour, untouched by any of this', async () => {
    await db.userDigestPreference.update({
      where: { userId },
      data: { dailyMode: 'FIXED', sendHour: 8, sendMinute: 0 },
    });
    await seedDaily(senderA, MORNING, 10, 2);
    await seedDaily(senderB, MORNING, 10, 1);

    const due = await findDueDigests(db, MORNING);
    expect(due).toHaveLength(1);
    expect(due[0]!.trigger).toBe('scheduled');
    // 08:00 EDT, their slot — not 09:00, the moment the mail happened to land.
    expect(due[0]!.dueAt.toISOString()).toBe('2026-09-04T12:00:00.000Z');
  });

  it('cannot bring a preference row into existence — the #459 shape', async () => {
    // The bug that shipped a digest eighteen minutes after signup was a row
    // created on *read*. Nothing on this path may create one, whatever else is
    // true about the reader.
    await db.userDigestPreference.deleteMany();
    await seedDaily(senderA, MORNING, 10, 2);
    await seedDaily(senderB, MORNING, 10, 1);

    const due = await findDueDigests(db, MORNING);

    expect(due).toHaveLength(0);
    expect(await db.userDigestPreference.count()).toBe(0);
  });

  it('does not move the weekly saved-issues email', async () => {
    // The weekly reads sendHour/sendMinute/timezone. The deadline lives in its
    // own columns precisely so that projection is unaffected.
    await db.userDigestPreference.update({
      where: { userId },
      data: { sendHour: 8, sendMinute: 15, savedWeeklyEnabled: true, savedWeeklyDay: 0 },
    });
    const prefs = (await db.userDigestPreference.findUnique({ where: { userId } }))!;

    const weekly = savedWeeklySchedule(prefs);
    expect(weekly.sendHour).toBe(8);
    expect(weekly.sendMinute).toBe(15);
    expect(weekly.timezone).toBe(TZ);
    expect(weekly.daysOfWeek).toEqual([0]);
    // Not 22:30 — the deadline must be invisible here.
    expect(weekly.sendHour).not.toBe(prefs.dailyDeadlineHour);
  });
});
