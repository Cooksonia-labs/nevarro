import type { PrismaClient } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';
import type { EmailIngestionJobData } from '../../workers/queues.js';

/**
 * Rescue inbound mail that was stored but never processed.
 *
 * Intake is deliberately store-then-enqueue-then-200: the payload is safe the
 * moment the row exists, and answering non-200 would make the provider
 * redeliver something we already hold. The cost of that shape is that a failed
 * queue hop leaves `processed_at = null` and returns success anyway
 * (`inbound-intake.ts`), so something has to come back for those rows. Until
 * now nothing did — the comment promising "a later sweep" described machinery
 * that did not exist, and a worker restart or a Redis blip during the enqueue
 * meant the edition was durably stored and permanently invisible: no error, no
 * retry, recovery only by hand-written SQL. On the product's core path.
 */

/** Don't touch anything younger than this — a healthy enqueue is still in flight. */
export const DEFAULT_MIN_AGE_MS = 5 * 60 * 1000;

/** Cap the batch so a large backlog can't stall the worker loop. */
export const DEFAULT_BATCH_SIZE = 200;

export interface SweepDeps {
  prisma: PrismaClient;
  queue: Pick<Queue<EmailIngestionJobData>, 'add' | 'remove'>;
  logger: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  now?: () => Date;
  minAgeMs?: number;
  batchSize?: number;
}

export interface SweepResult {
  /** Rows found stranded past the age threshold. */
  stranded: number;
  /** Rows successfully handed back to the ingestion queue. */
  requeued: number;
  /** Rows skipped because a job for them was already live. */
  alreadyQueued: number;
}

/**
 * The stable ingestion job id. **The producer and this sweeper must agree**, or
 * the sweeper's dedupe check looks at a different id than the one intake used.
 *
 * The separator is a HYPHEN. BullMQ rejects a custom job id containing ':'
 * unless it splits into exactly three parts — it reserves that shape for
 * repeatable jobs — so `ingest:<id>` threw "Custom Id cannot contain :" on
 * every enqueue. Inbound mail was stored and never queued, and this sweeper,
 * written to recover exactly that, re-enqueued with the same rejected id and
 * failed too. Pinned by `tests/queue-job-ids.test.ts`.
 */
export function ingestionJobIdFor(rawInboundEmailId: string): string {
  return `ingest-${rawInboundEmailId}`;
}

export async function sweepStrandedInbound(deps: SweepDeps): Promise<SweepResult> {
  const { prisma, queue, logger } = deps;
  const now = deps.now?.() ?? new Date();
  const minAgeMs = deps.minAgeMs ?? DEFAULT_MIN_AGE_MS;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;

  const stranded = await prisma.rawInboundEmail.findMany({
    where: {
      processedAt: null,
      // A spoof is marked processed at intake, so it never reaches here. This
      // guard is belt-and-braces: whatever else happens, the sweeper must not
      // be the thing that ingests mail that failed sender authentication.
      //
      // Spelled as an explicit OR because `authVerdict` is nullable and
      // `{ not: 'fail' }` compiles to `auth_verdict <> 'fail'`, which is NULL —
      // therefore not true — for a NULL column. Rows stored before the spoof
      // guard shipped carry NULL, and those are precisely the oldest stranded
      // mail, so the tidier-looking filter would have silently skipped the ones
      // most in need of rescue.
      OR: [{ authVerdict: null }, { authVerdict: { not: 'fail' } }],
      receivedAt: { lt: new Date(now.getTime() - minAgeMs) },
    },
    // Oldest first: if the backlog is longer than one batch, the mail that has
    // been invisible longest is the mail that gets rescued first.
    orderBy: { receivedAt: 'asc' },
    take: batchSize,
    select: { id: true },
  });

  if (stranded.length === 0) return { stranded: 0, requeued: 0, alreadyQueued: 0 };

  let requeued = 0;
  let alreadyQueued = 0;

  for (const row of stranded) {
    const jobId = ingestionJobIdFor(row.id);

    // The producer sets a stable `jobId` so a redelivery can't double-process.
    // That same id is why a plain re-add would be a silent no-op here: the
    // queue retains failed jobs (`removeOnFail: 5000`), and BullMQ treats an
    // existing job hash — in ANY state, including `failed` — as a duplicate and
    // returns without adding. So the retained corpse has to go first, or the
    // sweeper would do nothing for precisely the rows it exists to rescue.
    //
    // `remove` throws when the job is locked, i.e. a worker holds it right now.
    // That is the one case needing no rescue, so treat it as "already queued"
    // and leave it alone.
    try {
      await queue.remove(jobId);
    } catch {
      alreadyQueued++;
      continue;
    }

    await queue.add('process-inbound-email', { rawInboundEmailId: row.id }, { jobId });
    requeued++;
  }

  // Always log when we found something. "N messages were stranded" has to be
  // visible — silence is what made this failure mode expensive in the first
  // place.
  logger.warn(
    { stranded: stranded.length, requeued, alreadyQueued, batchSize },
    'inbound sweeper: re-enqueued stranded mail',
  );

  return { stranded: stranded.length, requeued, alreadyQueued };
}
