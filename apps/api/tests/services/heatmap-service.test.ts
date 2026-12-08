import { describe, expect, it } from 'vitest';
import { getReadingHeatmap } from '../../src/services/heatmap-service.js';

interface FakeEvent {
  occurredAt: Date;
  readingSeconds: number | null;
}

function fakePrisma(events: FakeEvent[]) {
  return {
    userIssueEvent: {
      findMany: async (args: {
        where: { userId: string; eventType: string; occurredAt: { gte: Date } };
      }) => events.filter((e) => e.occurredAt >= args.where.occurredAt.gte),
    },
  } as unknown as Parameters<typeof getReadingHeatmap>[0]['prisma'];
}

const NOW = new Date(Date.UTC(2026, 4, 29, 18, 0, 0)); // Fri 18:00 UTC

describe('getReadingHeatmap', () => {
  it('returns a 7x24 zero matrix when there are no reads', async () => {
    const prisma = fakePrisma([]);
    const res = await getReadingHeatmap({ prisma, now: () => NOW }, 'u1', '30d');
    expect(res.cells).toHaveLength(7);
    expect(res.cells[0]).toHaveLength(24);
    expect(res.cells.flat().every((v) => v === 0)).toBe(true);
    expect(res.totalReadingSeconds).toBe(0);
    expect(res.hottest).toBe(null);
    expect(res.uniqueDaysWithReading).toBe(0);
    expect(res.range).toBe('30d');
  });

  it('buckets events by day-of-week and hour and sums seconds', async () => {
    const events: FakeEvent[] = [
      { occurredAt: new Date(Date.UTC(2026, 4, 25, 9, 0, 0)), readingSeconds: 120 }, // Mon 09h
      { occurredAt: new Date(Date.UTC(2026, 4, 25, 9, 30, 0)), readingSeconds: 60 }, // Mon 09h
      { occurredAt: new Date(Date.UTC(2026, 4, 26, 18, 0, 0)), readingSeconds: 300 }, // Tue 18h
      { occurredAt: new Date(Date.UTC(2026, 4, 28, 9, 0, 0)), readingSeconds: null }, // Thu 09h — null reading time
    ];
    const prisma = fakePrisma(events);
    const res = await getReadingHeatmap({ prisma, now: () => NOW }, 'u1', '30d');
    expect(res.cells[1]![9]).toBe(180); // Mon 09h
    expect(res.cells[2]![18]).toBe(300); // Tue 18h
    expect(res.cells[4]![9]).toBe(0); // Thu 09h null reading seconds
    expect(res.totalReadingSeconds).toBe(480);
    expect(res.uniqueDaysWithReading).toBe(3);
    expect(res.hottest).toEqual({ dayOfWeek: 2, hour: 18, seconds: 300 });
  });

  it('excludes events older than the requested range', async () => {
    const events: FakeEvent[] = [
      { occurredAt: new Date(Date.UTC(2026, 4, 28, 10, 0, 0)), readingSeconds: 90 }, // 1 day ago
      { occurredAt: new Date(Date.UTC(2026, 4, 20, 10, 0, 0)), readingSeconds: 1000 }, // 9 days ago — out of 7d
    ];
    const prisma = fakePrisma(events);
    const res7 = await getReadingHeatmap({ prisma, now: () => NOW }, 'u1', '7d');
    expect(res7.totalReadingSeconds).toBe(90);
    const res30 = await getReadingHeatmap({ prisma, now: () => NOW }, 'u1', '30d');
    expect(res30.totalReadingSeconds).toBe(1090);
  });
});
