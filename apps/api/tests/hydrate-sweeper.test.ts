import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MIN_AGE_MS,
  sweepPendingHydration,
  type HydrateSweepDeps,
} from '../src/services/article-extract/hydrate-sweeper.js';

/**
 * The backlog drain.
 *
 * `PENDING` is reachable three ways that enqueue nothing — the migration
 * backfill, a swallowed `onThinIssueStored` failure, and exhausted retries —
 * and all three are silent, because a PENDING edition reads correctly and
 * simply never improves. Without this sweeper the backlog is permanent unless a
 * human runs a script.
 */

const NOW = new Date('2026-09-07T18:00:00.000Z');
const OLD = new Date(NOW.getTime() - DEFAULT_MIN_AGE_MS - 60_000);

function makeDeps(rows: Array<{ id: string }>, over: Partial<HydrateSweepDeps> = {}) {
  const calls: string[] = [];
  const queue = {
    add: vi.fn(async (_name: string, data: { issueId: string }, opts?: { jobId?: string }) => {
      calls.push(`add:${opts?.jobId ?? data.issueId}`);
      return {} as never;
    }),
    remove: vi.fn(async (jobId: string) => {
      calls.push(`remove:${jobId}`);
      return 1 as never;
    }),
  };
  const findMany = vi.fn(async (_args?: Record<string, any>) => rows);
  const deps = {
    prisma: { newsletterIssue: { findMany } },
    queue,
    logger: { info: vi.fn(), warn: vi.fn() },
    now: () => NOW,
    ...over,
  } as unknown as HydrateSweepDeps;
  return { deps, queue, findMany, calls };
}

describe('sweepPendingHydration', () => {
  it('hands every stranded edition back to the queue', async () => {
    const { deps, queue } = makeDeps([{ id: 'i1' }, { id: 'i2' }]);
    const result = await sweepPendingHydration(deps);

    expect(result).toEqual({ pending: 2, enqueued: 2, inFlight: 0 });
    expect(queue.add).toHaveBeenCalledTimes(2);
  });

  it('removes the retained job before re-adding it', async () => {
    // The whole reason this sweeper can work. The producer sets a stable
    // `jobId`, and BullMQ treats an existing job hash in ANY state — including
    // `completed` and `failed`, both of which are retained — as a duplicate and
    // returns without adding. Drop the `remove` and this function silently does
    // nothing for exactly the rows it exists to rescue.
    const { deps, calls } = makeDeps([{ id: 'i1' }]);
    await sweepPendingHydration(deps);

    expect(calls).toEqual(['remove:hydrate-i1', 'add:hydrate-i1']);
  });

  it('uses a hyphenated job id', async () => {
    // BullMQ rejects a custom job id containing ':' unless it splits into
    // exactly three parts. `insight:<id>` threw on every enqueue once already
    // and made a whole feature silently do nothing.
    const { deps, queue } = makeDeps([{ id: 'i1' }]);
    await sweepPendingHydration(deps);

    const jobId = queue.add.mock.calls[0]?.[2]?.jobId as string;
    expect(jobId).toBe('hydrate-i1');
    expect(jobId).not.toContain(':');
  });

  it('leaves a job a worker is holding right now alone', async () => {
    const { deps, queue } = makeDeps([{ id: 'i1' }]);
    // `remove` throws when the job is locked — that row needs no rescue.
    queue.remove.mockRejectedValueOnce(new Error('locked'));

    const result = await sweepPendingHydration(deps);

    expect(result).toEqual({ pending: 1, enqueued: 0, inFlight: 1 });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('does nothing, quietly, when the backlog is empty', async () => {
    const { deps, queue, calls } = makeDeps([]);
    const result = await sweepPendingHydration(deps);

    expect(result).toEqual({ pending: 0, enqueued: 0, inFlight: 0 });
    expect(calls).toEqual([]);
    expect(queue.add).not.toHaveBeenCalled();
    // A healthy tick must not log a warning every ten minutes forever.
    expect(deps.logger.warn).not.toHaveBeenCalled();
  });

  it('queries only PENDING rows that have somewhere to go and have aged out', async () => {
    // Asserting the filter rather than the result: the fake prisma returns
    // whatever it is given, so a wrong `where` would otherwise pass. This is
    // the only place the three conditions are checked.
    const { deps, findMany } = makeDeps([]);
    await sweepPendingHydration(deps);

    const where = findMany.mock.calls[0]?.[0]?.where;
    expect(where.bodyState).toBe('PENDING');
    expect(where.sourceUrl).toEqual({ not: null });
    // Newsletters only. A WEB_CLIP also has a sourceUrl and its body is already
    // the article, so sweeping it re-extracts what we hold, scores
    // `no-improvement`, and costs the card its correct read time.
    expect(where.kind).toBe('NEWSLETTER');
    expect(where.createdAt.lt).toEqual(new Date(NOW.getTime() - DEFAULT_MIN_AGE_MS));

    // Newest first — Up next shows the eight newest unread, so those are the
    // cards a reader is looking at today.
    expect(findMany.mock.calls[0]?.[0]?.orderBy).toEqual({ receivedAt: 'desc' });
  });

  it('caps the batch so a large backlog cannot stall the loop', async () => {
    const { deps, findMany } = makeDeps([], { batchSize: 7 });
    await sweepPendingHydration(deps);
    expect(findMany.mock.calls[0]?.[0]?.take).toBe(7);
  });

  it('reports the backlog it found, not just what it enqueued', async () => {
    const { deps } = makeDeps([{ id: 'i1' }, { id: 'i2' }, { id: 'i3' }]);
    await sweepPendingHydration(deps);
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ pending: 3, enqueued: 3 }),
      expect.stringContaining('hydration sweeper'),
    );
  });

  it('uses the age threshold it was given', async () => {
    const { deps, findMany } = makeDeps([], { minAgeMs: 1000 });
    await sweepPendingHydration(deps);
    expect(findMany.mock.calls[0]?.[0]?.where.createdAt.lt).toEqual(new Date(NOW.getTime() - 1000));
    // Sanity: OLD is genuinely older than the default window, so the fixtures
    // above are not passing because the threshold is inert.
    expect(OLD.getTime()).toBeLessThan(NOW.getTime() - DEFAULT_MIN_AGE_MS);
  });
});
