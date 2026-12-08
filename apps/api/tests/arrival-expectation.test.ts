import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CADENCE,
  expectedEditionsHaveArrived,
  isOutstanding,
  senderCadence,
} from '../src/services/digest/arrival-expectation.js';
import { startOfLocalDay } from '../src/services/digest-service.js';

const NOW = new Date('2026-09-04T18:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

/** `count` arrivals ending `endedHoursAgo` before NOW, spaced `gapHours` apart. */
function arrivals(count: number, gapHours: number, endedHoursAgo = 0): Date[] {
  const last = NOW.getTime() - endedHoursAgo * 60 * 60 * 1000;
  return Array.from({ length: count }, (_, i) => new Date(last - i * gapHours * 60 * 60 * 1000));
}

describe('deriving a cadence', () => {
  it('refuses to claim one from too little history', () => {
    // One observation is not a cadence. Guessing from it would hold a reader's
    // digest for mail that was never coming.
    expect(senderCadence('s', arrivals(1, 24), NOW)).toBeNull();
    expect(senderCadence('s', arrivals(3, 24), NOW)).toBeNull();
    expect(senderCadence('s', [], NOW)).toBeNull();
  });

  it('claims one at the minimum sample count, not before', () => {
    expect(senderCadence('s', arrivals(DEFAULT_CADENCE.minArrivals - 1, 24), NOW)).toBeNull();
    expect(senderCadence('s', arrivals(DEFAULT_CADENCE.minArrivals, 24), NOW)).not.toBeNull();
  });

  it('reads a daily publication as a ~24h median gap', () => {
    const c = senderCadence('daily', arrivals(10, 24), NOW)!;
    expect(c.medianGapMs).toBe(DAY);
    expect(c.samples).toBe(10);
  });

  it('reads a weekly publication as a ~168h median gap', () => {
    const c = senderCadence('weekly', arrivals(5, 168), NOW)!;
    expect(c.medianGapMs).toBe(7 * DAY);
  });

  it('uses the median, so one long holiday gap does not redefine the cadence', () => {
    // Daily, with a single two-week break in the middle. A mean would land near
    // 3 days and the sender would look far less frequent than it is.
    const times = [...arrivals(6, 24), new Date(NOW.getTime() - 20 * DAY)];
    const c = senderCadence('daily-with-break', times, NOW)!;
    expect(c.medianGapMs).toBe(DAY);
  });

  it('ignores arrivals outside the history window', () => {
    const old = Array.from({ length: 10 }, (_, i) => new Date(NOW.getTime() - (60 + i) * DAY));
    expect(senderCadence('stale', old, NOW)).toBeNull();
  });

  it('does not care what order the arrivals come in', () => {
    const asc = arrivals(6, 24);
    const shuffled = [asc[3]!, asc[0]!, asc[5]!, asc[1]!, asc[4]!, asc[2]!];
    expect(senderCadence('s', shuffled, NOW)!.medianGapMs).toBe(
      senderCadence('s', asc, NOW)!.medianGapMs,
    );
  });
});

describe('is a sender still owed today', () => {
  it('is satisfied when it arrived within its usual gap', () => {
    const c = senderCadence('daily', arrivals(10, 24, 3), NOW)!; // last arrival 3h ago
    expect(isOutstanding(c, NOW)).toBe(false);
  });

  it('is outstanding once it is past its usual gap', () => {
    const c = senderCadence('daily', arrivals(10, 24, 30), NOW)!; // 30h since last
    expect(isOutstanding(c, NOW)).toBe(true);
  });

  it('does not treat a weekly publication as late on the six days it is not due', () => {
    const c = senderCadence('weekly', arrivals(5, 168, 72), NOW)!; // 3 days since last
    expect(isOutstanding(c, NOW)).toBe(false);
  });

  it('flips exactly at the median gap, not before', () => {
    const justUnder = senderCadence('d', arrivals(10, 24, 23), NOW)!;
    const justOver = senderCadence('d', arrivals(10, 24, 25), NOW)!;
    expect(isOutstanding(justUnder, NOW)).toBe(false);
    expect(isOutstanding(justOver, NOW)).toBe(true);
  });
});

describe('readiness', () => {
  const satisfied = senderCadence('a', arrivals(10, 24, 2), NOW)!;
  const late = senderCadence('b', arrivals(10, 24, 40), NOW)!;

  it('is NOT ready when no sender has an expectation', () => {
    // The important one. "Every expecting sender has arrived" is vacuously true
    // over an empty set, so without this guard a reader with no history would
    // have their digest fire at 00:01 every day.
    const r = expectedEditionsHaveArrived({ cadences: [null, null], arrivedToday: 5 }, NOW);
    expect(r.ready).toBe(false);
    expect(r.reason).toBe('no-expectations');
  });

  it('is NOT ready when nothing has arrived today', () => {
    const r = expectedEditionsHaveArrived({ cadences: [satisfied], arrivedToday: 0 }, NOW);
    expect(r.ready).toBe(false);
    expect(r.reason).toBe('nothing-arrived-today');
  });

  it('is NOT ready while a sender is still outstanding, and names it', () => {
    const r = expectedEditionsHaveArrived({ cadences: [satisfied, late], arrivedToday: 1 }, NOW);
    expect(r.ready).toBe(false);
    expect(r.reason).toBe('awaiting-senders');
    expect(r.outstanding).toEqual(['b']);
  });

  it('is ready when every expecting sender has arrived and there is something to send', () => {
    const r = expectedEditionsHaveArrived({ cadences: [satisfied], arrivedToday: 1 }, NOW);
    expect(r.ready).toBe(true);
    expect(r.reason).toBe('all-arrived');
  });

  it('ignores senders with no expectation rather than counting them as late', () => {
    // A publication with too little history must never hold the digest.
    const r = expectedEditionsHaveArrived({ cadences: [satisfied, null], arrivedToday: 1 }, NOW);
    expect(r.ready).toBe(true);
  });
});

describe('local-day boundaries survive the ICU midnight quirk', () => {
  it('puts the start of a New York day at 04:00Z in September', () => {
    // Regression, and it only ever failed on CI. `hour12: false` asks for a
    // 24-hour clock and ICU disagrees with itself about midnight on one: Node 20
    // formats it "24", Node 24 "00". Feeding 24 to `Date.UTC` rolls a day, so
    // the offset came back 1440 minutes wrong and every WHEN_READY digest
    // decided it had already been sent.
    //
    // Latent until something formatted midnight — every other caller passes a
    // send hour like 08:00. `.nvmrc` pins Node 20, which is why CI saw it and a
    // local Node 24 run did not.
    expect(
      startOfLocalDay(new Date('2026-09-04T13:00:00Z'), 'America/New_York').toISOString(),
    ).toBe('2026-09-04T04:00:00.000Z');
    // Just after local midnight still belongs to the day that just began.
    expect(
      startOfLocalDay(new Date('2026-09-04T04:30:00Z'), 'America/New_York').toISOString(),
    ).toBe('2026-09-04T04:00:00.000Z');
    // ...and just before it belongs to the previous one.
    expect(
      startOfLocalDay(new Date('2026-09-04T03:30:00Z'), 'America/New_York').toISOString(),
    ).toBe('2026-09-03T04:00:00.000Z');
  });

  it('handles a zone east of UTC, where the local day starts before it', () => {
    expect(startOfLocalDay(new Date('2026-09-04T13:00:00Z'), 'Asia/Tokyo').toISOString()).toBe(
      '2026-09-03T15:00:00.000Z',
    );
  });
});
