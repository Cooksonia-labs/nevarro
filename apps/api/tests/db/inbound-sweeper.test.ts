import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  DEFAULT_MIN_AGE_MS,
  ingestionJobIdFor,
  sweepStrandedInbound,
} from '../../src/services/email/inbound-sweeper.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';
import { stubLogger } from '../helpers/test-server.js';

const silentLogger = stubLogger();

/**
 * A stand-in for the ingestion queue that reproduces the one BullMQ behaviour
 * this sweeper has to work around: `add` with an existing `jobId` is a silent
 * no-op, in **any** state including `failed` — and the real queue retains
 * failed jobs (`removeOnFail: 5000`). A sweeper that only called `add` would
 * therefore do nothing for exactly the rows it exists to rescue.
 */
type SweepQueue = Parameters<typeof sweepStrandedInbound>[0]['queue'];

function fakeQueue({
  retained = [],
  locked = [],
}: { retained?: string[]; locked?: string[] } = {}) {
  const jobs = new Set(retained);
  const added: string[] = [];
  return {
    added,
    jobs,
    async remove(jobId: string) {
      if (locked.includes(jobId)) throw new Error('job is locked');
      jobs.delete(jobId);
    },
    async add(_name: string, data: { rawInboundEmailId: string }, opts?: { jobId?: string }) {
      const id = opts?.jobId ?? '';
      if (jobs.has(id)) return { id }; // BullMQ's duplicate path
      jobs.add(id);
      added.push(data.rawInboundEmailId);
      return { id };
    },
    // The real methods return a BullMQ Job and a removal count; the sweeper
    // reads neither, so the double only has to behave, not to match them.
  } as unknown as SweepQueue & { added: string[]; jobs: Set<string> };
}

describe('sweepStrandedInbound', () => {
  let db: PrismaClient;

  beforeAll(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await db.rawInboundEmail.deleteMany();
  });

  async function storeRaw(opts: { ageMs: number; processed?: boolean; verdict?: string }) {
    return db.rawInboundEmail.create({
      data: {
        receivedAt: new Date(Date.now() - opts.ageMs),
        rawPayload: { MessageID: `m-${Math.random()}` },
        processedAt: opts.processed ? new Date() : null,
        ...(opts.verdict ? { authVerdict: opts.verdict } : {}),
      },
      select: { id: true },
    });
  }

  it('re-enqueues mail that was stored but never processed', async () => {
    const row = await storeRaw({ ageMs: DEFAULT_MIN_AGE_MS + 60_000 });
    const queue = fakeQueue();

    const result = await sweepStrandedInbound({ prisma: db, queue, logger: silentLogger });

    expect(result).toMatchObject({ stranded: 1, requeued: 1 });
    expect(queue.added).toEqual([row.id]);
  });

  // The case the sweeper exists for AND the one a naive implementation gets
  // wrong: the job already failed its attempts and is sitting in the retained
  // failed set, so `add` alone would be swallowed as a duplicate.
  it('rescues a row whose job is retained in the failed set', async () => {
    const row = await storeRaw({ ageMs: DEFAULT_MIN_AGE_MS + 60_000 });
    const queue = fakeQueue({ retained: [ingestionJobIdFor(row.id)] });

    const result = await sweepStrandedInbound({ prisma: db, queue, logger: silentLogger });

    expect(result.requeued).toBe(1);
    expect(queue.added).toEqual([row.id]);
  });

  // Don't race a healthy enqueue that is still in flight.
  it('leaves mail younger than the age threshold alone', async () => {
    await storeRaw({ ageMs: 30_000 });
    const queue = fakeQueue();

    const result = await sweepStrandedInbound({ prisma: db, queue, logger: silentLogger });

    expect(result).toMatchObject({ stranded: 0, requeued: 0 });
    expect(queue.added).toEqual([]);
  });

  it('ignores mail that already processed', async () => {
    await storeRaw({ ageMs: DEFAULT_MIN_AGE_MS + 60_000, processed: true });
    const queue = fakeQueue();

    expect(await sweepStrandedInbound({ prisma: db, queue, logger: silentLogger })).toMatchObject({
      stranded: 0,
    });
  });

  // Mail that failed sender authentication is marked processed at intake, so it
  // should never appear here. Belt-and-braces: whatever else happens, the
  // sweeper must not be the thing that ingests a spoof.
  it('never re-enqueues mail that failed sender authentication', async () => {
    await storeRaw({ ageMs: DEFAULT_MIN_AGE_MS + 60_000, verdict: 'fail' });
    const queue = fakeQueue();

    expect(await sweepStrandedInbound({ prisma: db, queue, logger: silentLogger })).toMatchObject({
      stranded: 0,
    });
    expect(queue.added).toEqual([]);
  });

  // A worker holding the job right now is the one case needing no rescue.
  it('skips a row whose job is currently being worked', async () => {
    const row = await storeRaw({ ageMs: DEFAULT_MIN_AGE_MS + 60_000 });
    const queue = fakeQueue({ locked: [ingestionJobIdFor(row.id)] });

    const result = await sweepStrandedInbound({ prisma: db, queue, logger: silentLogger });

    expect(result).toMatchObject({ stranded: 1, requeued: 0, alreadyQueued: 1 });
    expect(queue.added).toEqual([]);
  });

  it('caps the batch and takes the longest-stranded first', async () => {
    const oldest = await storeRaw({ ageMs: DEFAULT_MIN_AGE_MS + 900_000 });
    await storeRaw({ ageMs: DEFAULT_MIN_AGE_MS + 60_000 });
    const queue = fakeQueue();

    const result = await sweepStrandedInbound({
      prisma: db,
      queue,
      logger: silentLogger,
      batchSize: 1,
    });

    expect(result).toMatchObject({ stranded: 1, requeued: 1 });
    expect(queue.added).toEqual([oldest.id]);
  });
});
