import type { PrismaClient } from '@prisma/client';
import { persistMatrix, selectMatrixSenders, streamUserVectors } from './cf-engine.js';
import { CF_VECTOR_DIM } from './constants.js';

export interface MatrixBuilderDependencies {
  prisma: PrismaClient;
}

export interface RebuildResult {
  version: number;
  userCount: number;
  senderCount: number;
  durationMs: number;
}

/**
 * Full nightly rebuild of the CF embedding matrix. Steps:
 *
 *   1. Pick the top-N senders by global weighted engagement and treat
 *      that ordered list as the basis for the embedding (sender ->
 *      vector dimension).
 *   2. Stream per-(user, sender) max-weight out of the events table,
 *      projecting each user onto the basis as their rows arrive.
 *   3. In a single transaction, truncate user_interaction_vectors,
 *      bump cf_matrix_state.version, and bulk-insert the new vectors
 *      batch by batch as they're produced.
 *
 * The transactional swap means at any instant the cf_matrix_state
 * version matches the rows in user_interaction_vectors — readers can
 * trust the state row.
 *
 * Steps 2 and 3 are one pipeline on purpose. Materialising the whole
 * matrix first held every interaction row and every user's 512-float
 * vector in the heap at the same time, which is what put an OOM between
 * this job and any real user count.
 */
export async function rebuildCfMatrix(
  deps: MatrixBuilderDependencies,
  opts: { dimension?: number; batchSize?: number; pageSize?: number } = {},
): Promise<RebuildResult> {
  const dim = opts.dimension ?? CF_VECTOR_DIM;
  const started = Date.now();

  const senderIdsByIdx = await selectMatrixSenders({ prisma: deps.prisma }, dim);
  if (senderIdsByIdx.length === 0) {
    return { version: 0, userCount: 0, senderCount: 0, durationMs: Date.now() - started };
  }

  const vectors = streamUserVectors({ prisma: deps.prisma }, senderIdsByIdx, {
    ...(opts.batchSize !== undefined ? { batchSize: opts.batchSize } : {}),
    ...(opts.pageSize !== undefined ? { pageSize: opts.pageSize } : {}),
  });

  const { version, userCount } = await persistMatrix(
    { prisma: deps.prisma },
    { dimension: senderIdsByIdx.length, senderIdsByIdx, vectors },
  );

  return {
    version,
    userCount,
    senderCount: senderIdsByIdx.length,
    durationMs: Date.now() - started,
  };
}
