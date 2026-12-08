import type { PrismaClient } from '@prisma/client';
import { IssueBodyState, NewsletterIssueKind } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { FastifyBaseLogger } from 'fastify';
import { issueHydrateJobId, type IssueHydrateJobData } from '../../workers/queues.js';

/**
 * Drain the excerpt-only backlog: editions sitting at `PENDING` whose article
 * was never fetched.
 *
 * ## Why this exists rather than a one-shot script
 *
 * `scripts/hydrate-thin-issues.ts` can drain the backlog, but only if somebody
 * runs it, and nothing guarantees that. Meanwhile `PENDING` is reachable by
 * three ordinary routes that all leave a row stranded with nobody coming back
 * for it:
 *
 *   1. **The migration.** Every pre-existing thin row was backfilled to
 *      `PENDING` and no job was ever enqueued for any of them.
 *   2. **A lost enqueue.** `persistSeedIssue` and the API both fire
 *      `onThinIssueStored` best-effort and swallow failures — deliberately, so a
 *      Redis blip cannot fail a subscribe. The row is then correct but idle.
 *   3. **Exhausted retries.** A publisher down for the whole retry window
 *      leaves the row `PENDING` by design (see `TransientHydrationError`:
 *      degrading to "not yet hydrated" is always safe).
 *
 * All three are silent. `PENDING` renders honestly — no read time is claimed —
 * so nothing looks broken; the edition simply never improves. That is the same
 * shape as the stranded-inbound bug, and this is the same answer:
 * `services/email/inbound-sweeper.ts`.
 */

/**
 * Leave anything younger than this alone — a healthy enqueue may still be
 * working through the queue's two attempts and 5-minute backoff.
 */
export const DEFAULT_MIN_AGE_MS = 15 * 60 * 1000;

/**
 * Cap the batch. Each item is an outbound request to somebody else's server,
 * and the per-domain limiter serialises same-host work at 10s apart — so a
 * batch far larger than this only grows the queue's delayed set.
 */
export const DEFAULT_BATCH_SIZE = 50;

export interface HydrateSweepDeps {
  prisma: PrismaClient;
  /** `remove` is not optional — see the dedupe note below. */
  queue: Pick<Queue<IssueHydrateJobData>, 'add' | 'remove'>;
  logger: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  now?: () => Date;
  minAgeMs?: number;
  batchSize?: number;
}

export interface HydrateSweepResult {
  /** Rows found at PENDING past the age threshold. */
  pending: number;
  /** Rows handed to the hydrate queue. */
  enqueued: number;
  /** Rows a worker is holding right now, so they need no rescue. */
  inFlight: number;
}

export async function sweepPendingHydration(deps: HydrateSweepDeps): Promise<HydrateSweepResult> {
  const { prisma, queue, logger } = deps;
  const now = deps.now?.() ?? new Date();
  const minAgeMs = deps.minAgeMs ?? DEFAULT_MIN_AGE_MS;
  const batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;

  const pending = await prisma.newsletterIssue.findMany({
    where: {
      bodyState: IssueBodyState.PENDING,
      // Only a syndicated edition can be an excerpt of something else. A
      // WEB_CLIP's stored body is already the article (Readability ran in the
      // user's browser at clip time) and a SHARED row points at another row's
      // object — re-fetching either reproduces what we hold, which hydration
      // scores as `no-improvement` and then settles at EXCERPT_ONLY, costing
      // the card the correct read time it already had. See `shouldHydrate`.
      kind: NewsletterIssueKind.NEWSLETTER,
      // No link, nowhere to go. `hydrateIssue` would settle these at
      // EXCERPT_ONLY, but spending a queue hop to reach that conclusion for
      // every sweep is pointless — `shouldHydrate` never marks them PENDING in
      // the first place, so any that exist predate it.
      sourceUrl: { not: null },
      createdAt: { lt: new Date(now.getTime() - minAgeMs) },
    },
    // Newest first, unlike the inbound sweeper's oldest-first. Different
    // question: inbound rescues mail that has been *invisible* longest, whereas
    // Up next shows the eight newest unread, so the newest excerpts are the
    // cards a reader is looking at today. An old stub nobody will scroll to can
    // wait for the next sweep.
    orderBy: { receivedAt: 'desc' },
    take: batchSize,
    select: { id: true },
  });

  if (pending.length === 0) return { pending: 0, enqueued: 0, inFlight: 0 };

  let enqueued = 0;
  let inFlight = 0;

  for (const row of pending) {
    const jobId = issueHydrateJobId(row.id);

    // Remove before add, and it is load-bearing. The producer sets a stable
    // `jobId` so a duplicate enqueue is a no-op — which is exactly what makes a
    // plain re-add useless here: the queue retains failed jobs
    // (`removeOnFail: 5000`) and BullMQ treats an existing job hash in ANY
    // state, including `completed` and `failed`, as a duplicate and returns
    // without adding. The retained corpse has to go first, or this sweeper
    // would silently do nothing for precisely the rows it exists to rescue.
    //
    // `remove` throws when a worker holds the job's lock right now. That is the
    // one case needing no rescue — count it and move on.
    try {
      await queue.remove(jobId);
    } catch {
      inFlight++;
      continue;
    }

    await queue.add('hydrate', { issueId: row.id }, { jobId });
    enqueued++;
  }

  // Log whenever there was a backlog at all. Silence about a backlog is how the
  // original problem stayed invisible for so long.
  logger.warn(
    { pending: pending.length, enqueued, inFlight, batchSize },
    'hydration sweeper: re-enqueued excerpt-only editions',
  );

  return { pending: pending.length, enqueued, inFlight };
}
