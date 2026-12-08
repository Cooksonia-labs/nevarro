import '../src/load-env.js'; // must be first: DATABASE_URL lives in .env, not the shell
import { createPrismaClient } from '../src/db.js';
import { rebuildCfMatrix } from '../src/services/recommendations/matrix-builder.js';

/**
 * Rebuild the CF matrix against a seeded database and report what it cost.
 *
 * Deliberately a script rather than a vitest case. A heap assertion inside the
 * suite would be flaky — GC timing, machine load, the coverage provider all move
 * the number — and a flaky test gets skipped within a month. The number belongs
 * in a PR description, measured on purpose.
 *
 * **Peak `heapUsed` is not the live set.** It measures how lazy GC was allowed to
 * be, so a lower peak can mean nothing more than a smaller heap ceiling forcing
 * earlier collection. The load-bearing measurement is the *ceiling*: descend
 * `--max-old-space-size` and record what still completes. A change that only
 * moves peak while the ceiling stays put has not bounded anything.
 *
 * Point it at a benchmark database with `--database-url`, NOT with the
 * `DATABASE_URL` env var: `load-env.js` assigns unconditionally, so a `.env`
 * on disk silently overwrites whatever the shell exported and the run lands on
 * the dev database instead. The flag is the only reliable way to aim this.
 *
 * Seed first:
 *   node scripts/seed-cf-benchmark.mjs 20000 12   # honours DATABASE_URL; no load-env
 *
 * Then, descending until it dies:
 *   pnpm exec tsx --max-old-space-size=48 scripts/bench-cf-persist.ts \
 *     --database-url postgresql://nevarro:nevarro@localhost:5432/nevarro_memhard
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const flag = argv.indexOf('--database-url');
  const databaseUrl = flag !== -1 ? argv[flag + 1] : undefined;
  if (!databaseUrl) {
    throw new Error(
      '--database-url is required. Do not rely on DATABASE_URL: load-env.js overwrites it ' +
        'from .env, which points at the dev database.',
    );
  }
  const num = (name: string): number | undefined => {
    const i = argv.indexOf(`--${name}`);
    if (i === -1) return undefined;
    const value = Number(argv[i + 1]);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} must be positive`);
    return value;
  };
  const batchSize = num('batch-size');
  const pageSize = num('page-size');

  const prisma = createPrismaClient({ databaseUrl });
  console.log(`  target      ${databaseUrl.replace(/\/\/[^@]*@/, '//***@')}`);
  console.log(`  batch/page  ${batchSize ?? 'default'} / ${pageSize ?? 'default'}`);

  let peakHeap = 0;
  let peakRss = 0;
  const sample = () => {
    const m = process.memoryUsage();
    if (m.heapUsed > peakHeap) peakHeap = m.heapUsed;
    if (m.rss > peakRss) peakRss = m.rss;
  };
  // Unref'd so it can never hold the process open on its own.
  const timer = setInterval(sample, 25);
  timer.unref();
  sample();

  const startedAt = process.hrtime.bigint();
  try {
    const result = await rebuildCfMatrix(
      { prisma },
      {
        ...(batchSize !== undefined ? { batchSize } : {}),
        ...(pageSize !== undefined ? { pageSize } : {}),
      },
    );
    sample();
    const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;

    const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);
    const cap = process.execArgv.find((a) => a.startsWith('--max-old-space-size')) ?? '(default)';

    console.log('cf matrix rebuild — completed');
    console.log(`  heap cap    ${cap}`);
    console.log(`  users       ${result.userCount.toLocaleString()}`);
    console.log(`  version     ${result.version}`);
    console.log(`  elapsed     ${(elapsedMs / 1000).toFixed(1)}s`);
    console.log(`  peak heap   ${mb(peakHeap)} MB`);
    console.log(`  peak rss    ${mb(peakRss)} MB`);
  } finally {
    clearInterval(timer);
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('cf matrix rebuild — FAILED');
  console.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exit(1);
});
