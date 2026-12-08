import { type ConnectionOptions, Worker } from 'bullmq';
import type { Logger } from 'pino';
import type { PrismaClient } from '@prisma/client';
import { rebuildCfMatrix } from '../services/recommendations/matrix-builder.js';
import { CF_MATRIX_QUEUE, type CfMatrixJobData } from './queues.js';

export interface CfMatrixWorkerOptions {
  prisma: PrismaClient;
  connection: ConnectionOptions;
  logger: Logger;
}

export function createCfMatrixWorker(opts: CfMatrixWorkerOptions): Worker<CfMatrixJobData> {
  const { prisma, connection, logger } = opts;
  const worker = new Worker<CfMatrixJobData>(
    CF_MATRIX_QUEUE,
    async (job) => {
      logger.info({ jobId: job.id, reason: job.data.reason }, 'rebuilding CF matrix');
      const result = await rebuildCfMatrix({ prisma });
      logger.info(result, 'CF matrix rebuild complete');
      return result;
    },
    {
      connection,
      concurrency: 1,
      lockDuration: 15 * 60 * 1000,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'CF matrix rebuild failed');
  });

  return worker;
}
