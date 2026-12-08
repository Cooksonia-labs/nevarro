import { type ConnectionOptions, Worker } from 'bullmq';
import {
  generateInsightForIssue,
  type InsightsDeps,
  type ProcessInsightResult,
} from '../services/insights/insights-service.js';
import { INSIGHTS_QUEUE, type InsightJobData } from './queues.js';

/**
 * BullMQ wiring for per-edition insights.
 *
 * Concurrency 2, against ingestion's 5: every job here is a paid model call, so
 * the limiting factor is provider rate limits and spend rather than how fast we
 * can drain the queue. Insights are never on a user's critical path — the
 * edition is already readable — so there's nothing to gain by pushing harder.
 *
 * The processing itself lives in `services/insights/insights-service.ts` and is
 * exported separately so tests drive it directly without Redis.
 */
export function createInsightsWorker(
  opts: InsightsDeps & { connection: ConnectionOptions },
): Worker<InsightJobData> {
  const { connection, ...deps } = opts;

  const worker = new Worker<InsightJobData, ProcessInsightResult>(
    INSIGHTS_QUEUE,
    async (job) => generateInsightForIssue(deps, job.data.issueId),
    { connection, concurrency: 2 },
  );

  worker.on('failed', (job, err) => {
    deps.logger.warn(
      { jobId: job?.id, issueId: job?.data?.issueId, err: err.message },
      'insight generation failed',
    );
  });

  return worker;
}
