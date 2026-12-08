import { pino } from 'pino';
import { loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/db.js';
import { rebuildCfMatrix } from '../src/services/recommendations/matrix-builder.js';

/**
 * One-shot script that rebuilds the CF matrix without going through
 * BullMQ. Useful for local benchmarking, smoke tests on a freshly-
 * seeded DB, and CI dry-runs. Production should use the BullMQ
 * scheduler in src/workers/index.ts instead.
 *
 * Usage: pnpm --filter @nevarro/api rebuild-cf-matrix
 */
async function main(): Promise<void> {
  loadConfig();
  const logger = pino({ name: 'nevarro-rebuild-cf-matrix' });
  const prisma = createPrismaClient();
  try {
    const result = await rebuildCfMatrix({ prisma });
    logger.info(result, 'rebuild complete');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
