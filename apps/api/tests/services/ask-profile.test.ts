import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  buildReaderProfileLines,
  emptyProfile,
  loadReaderProfile,
  loadReaderProfileLines,
  localDateFor,
  ReaderProfileCache,
  type ReaderProfile,
} from '../../src/services/ask/profile.js';

const asPrisma = (p: unknown) => p as unknown as PrismaClient;

function profile(over: Partial<ReaderProfile> = {}): ReaderProfile {
  return { ...emptyProfile(new Date('2026-09-05T12:00:00Z')), subscriptionCount: 3, ...over };
}

describe('localDateFor', () => {
  it('formats the reader’s local date as YYYY-MM-DD', () => {
    expect(localDateFor('UTC', new Date('2026-09-05T12:00:00Z'))).toBe('2026-09-05');
  });

  // Late UTC evening is already tomorrow in Auckland — the whole point of
  // resolving the date in the reader's zone rather than the server's.
  it('uses the reader’s zone, not the server’s', () => {
    const instant = new Date('2026-09-05T23:00:00Z');
    expect(localDateFor('Pacific/Auckland', instant)).toBe('2026-09-06');
    expect(localDateFor('America/Los_Angeles', instant)).toBe('2026-09-05');
  });

  // Intl throws on a bad zone, and a broken profile must never break an answer.
  it('falls back to UTC on an unknown timezone', () => {
    expect(localDateFor('Not/AZone', new Date('2026-09-05T12:00:00Z'))).toBe('2026-09-05');
  });
});

describe('buildReaderProfileLines', () => {
  it('omits the name line when there is no display name', () => {
    expect(buildReaderProfileLines(profile()).join('\n')).not.toContain('They go by');
    expect(buildReaderProfileLines(profile({ displayName: 'Priya' })).join('\n')).toContain(
      'They go by Priya.',
    );
  });

  it('omits the topics line when no interests were picked', () => {
    expect(buildReaderProfileLines(profile()).join('\n')).not.toContain('Topics they picked');
    expect(
      buildReaderProfileLines(profile({ interests: ['tech', 'finance'] })).join('\n'),
    ).toContain('Topics they picked: tech, finance.');
  });

  /**
   * The reported bug's cold-start case. A brand-new account has only the
   * seeded welcome issue, which is excluded from the count as a synthetic
   * sender — so the assistant should say the library is empty rather than
   * refuse in a way that reads as a malfunction.
   */
  it('tells the model the library is empty rather than implying a search failed', () => {
    const lines = buildReaderProfileLines(profile({ subscriptionCount: 0 })).join('\n');
    expect(lines).toContain('have not added any newsletters yet');
    expect(lines).toContain('Add new');
    expect(lines).not.toContain('They subscribe to');
  });

  it('names the recent senders when there are any', () => {
    const lines = buildReaderProfileLines(
      profile({ subscriptionCount: 14, topSenders: ['Stratechery', 'The Diff'] }),
    ).join('\n');
    expect(lines).toContain('They subscribe to 14 newsletters.');
    expect(lines).toContain('Recent ones include Stratechery, The Diff.');
  });

  it('carries a date but never a time of day', () => {
    const lines = buildReaderProfileLines(profile({ timezone: 'Europe/London' })).join('\n');
    expect(lines).toContain('Europe/London');
    expect(lines).toContain('2026-09-05');
    // The exact failure being prevented: handed an hour, the model greets with it.
    expect(lines).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('tells the model not to recite the profile back', () => {
    expect(buildReaderProfileLines(profile()).join('\n')).toContain('Do not recite it back');
  });
});

describe('loadReaderProfile', () => {
  function prismaWith(user: unknown, senders: string[], count: number) {
    return {
      prisma: asPrisma({
        user: { findUnique: vi.fn().mockResolvedValue(user) },
        subscription: {
          findMany: vi
            .fn()
            .mockResolvedValue(senders.map((fromName) => ({ sender: { fromName } }))),
          count: vi.fn().mockResolvedValue(count),
        },
      }),
    };
  }

  it('reads the reader’s own fields and their senders', async () => {
    const { prisma } = prismaWith(
      { displayName: 'Priya', timezone: 'Europe/London', interests: ['tech'] },
      ['Stratechery'],
      7,
    );
    const p = await loadReaderProfile(prisma, 'u1', new Date('2026-09-05T12:00:00Z'));
    expect(p).toEqual({
      displayName: 'Priya',
      timezone: 'Europe/London',
      interests: ['tech'],
      subscriptionCount: 7,
      topSenders: ['Stratechery'],
      localDate: '2026-09-05',
    });
  });

  /**
   * A model provider is a client. The schema says `Subscription.ingestAddress`
   * is never serialized to one, and the same goes for the login identifiers —
   * so both queries must use an explicit `select`, or a column added later
   * rides along into the prompt by default.
   */
  it('selects explicitly and never asks for identifiers or the ingest address', async () => {
    const { prisma } = prismaWith({ displayName: null, timezone: 'UTC', interests: [] }, [], 0);
    await loadReaderProfile(prisma, 'u1');

    const userSelect = vi.mocked(prisma.user.findUnique).mock.calls[0]?.[0]?.select;
    expect(userSelect).toEqual({ displayName: true, timezone: true, interests: true });

    const subArgs = vi.mocked(prisma.subscription.findMany).mock.calls[0]?.[0];
    expect(subArgs?.select).toEqual({ sender: { select: { fromName: true } } });
    expect(JSON.stringify(subArgs?.select)).not.toContain('ingestAddress');
  });

  // Synthetic senders (welcome, web clips, imports) are not newsletters the
  // reader chose. Counting them tells a brand-new account it has a library.
  it('excludes synthetic internal senders from both the list and the count', async () => {
    const { prisma } = prismaWith({ displayName: null, timezone: 'UTC', interests: [] }, [], 0);
    await loadReaderProfile(prisma, 'u1');

    for (const call of [
      vi.mocked(prisma.subscription.findMany).mock.calls[0]?.[0],
      vi.mocked(prisma.subscription.count).mock.calls[0]?.[0],
    ]) {
      expect(call?.where?.sender).toEqual({ domain: { not: { endsWith: 'flimsi.local' } } });
    }
  });

  it('degrades to sane defaults for a user row that vanished', async () => {
    const { prisma } = prismaWith(null, [], 0);
    const p = await loadReaderProfile(prisma, 'gone');
    expect(p.displayName).toBeNull();
    expect(p.timezone).toBe('UTC');
    expect(p.interests).toEqual([]);
  });
});

describe('ReaderProfileCache', () => {
  it('serves a hit inside the TTL and reloads after it', () => {
    let now = 1_000;
    const cache = new ReaderProfileCache(100, 10, () => now);
    cache.set('u1', profile({ displayName: 'A' }));
    expect(cache.get('u1')?.displayName).toBe('A');
    now += 101;
    expect(cache.get('u1')).toBeUndefined();
  });

  it('evicts the least recently set entry past the cap', () => {
    const cache = new ReaderProfileCache(10_000, 2);
    cache.set('u1', profile());
    cache.set('u2', profile());
    cache.set('u3', profile());
    expect(cache.get('u1')).toBeUndefined();
    expect(cache.get('u3')).toBeDefined();
  });

  it('drops one reader on demand so a new fact lands next turn', () => {
    const cache = new ReaderProfileCache();
    cache.set('u1', profile());
    cache.delete('u1');
    expect(cache.get('u1')).toBeUndefined();
  });
});

describe('loadReaderProfileLines', () => {
  it('queries once and serves the second call from cache', async () => {
    const findUnique = vi
      .fn()
      .mockResolvedValue({ displayName: 'Priya', timezone: 'UTC', interests: [] });
    const prisma = asPrisma({
      user: { findUnique },
      subscription: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(2),
      },
    });
    const cache = new ReaderProfileCache();
    await loadReaderProfileLines(prisma, cache, 'u1');
    await loadReaderProfileLines(prisma, cache, 'u1');
    expect(findUnique).toHaveBeenCalledTimes(1);
  });

  /**
   * A profile is an enhancement. A failed load must degrade to "we know
   * nothing", never to a 500 on an answer the reader is waiting for.
   */
  it('returns no lines and reports the error when the load fails', async () => {
    const prisma = asPrisma({
      user: { findUnique: vi.fn().mockRejectedValue(new Error('db down')) },
      subscription: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    });
    const onError = vi.fn();
    expect(await loadReaderProfileLines(prisma, new ReaderProfileCache(), 'u1', onError)).toEqual(
      [],
    );
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
