import { describe, expect, it } from 'vitest';
import type { PrismaClient, UserDigestPreference } from '@prisma/client';
import { findDueDigests, getDigestPreference } from '../src/services/digest-service.js';

/**
 * A brand-new reader must not be emailed a digest minutes after signing up.
 *
 * `UserDigestPreference` is created lazily on the first *read* of the
 * preference — so merely opening Settings creates it. With a null `lastSentAt`,
 * `findDueDigests` treats today's already-passed slot as owed and the next
 * five-minute sweep sends. That happened to a real account in production: signed
 * up 15:37, digest at 15:55, on a schedule it never chose.
 *
 * These tests run against the real `findDueDigests` decision with Prisma stubbed
 * at the boundary — the logic under test is not mocked, only the database is.
 */

const HOUR = 60 * 60 * 1000;

/** Minimal Prisma double: enough for create-then-list, nothing more. */
function stubPrisma(now: Date) {
  const rows: UserDigestPreference[] = [];
  const prisma = {
    userDigestPreference: {
      findUnique: async ({ where }: { where: { userId: string } }) =>
        rows.find((r) => r.userId === where.userId) ?? null,
      create: async ({ data }: { data: Partial<UserDigestPreference> }) => {
        const row = {
          id: `pref_${rows.length}`,
          userId: data.userId!,
          enabled: true,
          sendHour: 8,
          sendMinute: 0,
          timezone: data.timezone ?? 'UTC',
          daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
          topFiveOnly: true,
          includeReadingTime: true,
          includeRecommendations: true,
          lastSentAt: data.lastSentAt ?? null,
          savedWeeklyEnabled: false,
          savedWeeklyDay: 0,
          savedWeeklyLastSentAt: null,
          createdAt: now,
          updatedAt: now,
        } as UserDigestPreference;
        rows.push(row);
        return row;
      },
      findMany: async () =>
        rows.map((r) => ({ ...r, user: { id: r.userId, email: 'a@b.co', timezone: r.timezone } })),
    },
  } as unknown as PrismaClient;
  return { prisma, rows };
}

// 14:00 UTC — deliberately *after* the 08:00 default slot, which is the case
// that used to fire immediately.
const AFTERNOON = new Date('2026-09-01T14:00:00.000Z');

describe('a newly created digest preference', () => {
  it('stamps lastSentAt at creation rather than leaving it null', async () => {
    const { prisma, rows } = stubPrisma(AFTERNOON);
    await getDigestPreference(
      {
        prisma,
        webOrigin: 'https://nevarroapp.com',
        apiOrigin: 'https://api.nevarroapp.com',
        now: () => AFTERNOON,
      },
      { id: 'u1', timezone: 'UTC' },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.lastSentAt).toEqual(AFTERNOON);
  });

  it('is NOT owed a digest on the sweep that follows signup', async () => {
    const { prisma } = stubPrisma(AFTERNOON);
    await getDigestPreference(
      {
        prisma,
        webOrigin: 'https://nevarroapp.com',
        apiOrigin: 'https://api.nevarroapp.com',
        now: () => AFTERNOON,
      },
      { id: 'u1', timezone: 'UTC' },
    );
    // The very next five-minute sweep.
    const due = await findDueDigests(prisma, new Date(AFTERNOON.getTime() + 5 * 60 * 1000));
    expect(due).toEqual([]);
  });

  it('IS owed one once the next scheduled slot has actually passed', async () => {
    const { prisma } = stubPrisma(AFTERNOON);
    await getDigestPreference(
      {
        prisma,
        webOrigin: 'https://nevarroapp.com',
        apiOrigin: 'https://api.nevarroapp.com',
        now: () => AFTERNOON,
      },
      { id: 'u1', timezone: 'UTC' },
    );
    // Next day, just past 08:00 UTC.
    const due = await findDueDigests(prisma, new Date(AFTERNOON.getTime() + 19 * HOUR));
    expect(due.map((d) => d.userId)).toEqual(['u1']);
  });

  it('respects the reader timezone, so the stamp is not a UTC-only fix', async () => {
    const { prisma, rows } = stubPrisma(AFTERNOON);
    await getDigestPreference(
      {
        prisma,
        webOrigin: 'https://nevarroapp.com',
        apiOrigin: 'https://api.nevarroapp.com',
        now: () => AFTERNOON,
      },
      { id: 'u1', timezone: 'America/New_York' },
    );
    expect(rows[0]!.timezone).toBe('America/New_York');
    const due = await findDueDigests(prisma, new Date(AFTERNOON.getTime() + 5 * 60 * 1000));
    expect(due).toEqual([]);
  });
});
