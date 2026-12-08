/**
 * Bulk (re)index every newsletter edition into Typesense.
 *
 * Run once to backfill an empty/new Typesense, or any time to rebuild the index
 * (idempotent — documents are keyed by issue id and upserted). The running API
 * indexes new editions automatically via the onIssueCreated hook, so this is for
 * the initial load and out-of-band rebuilds.
 *
 *   pnpm --filter @nevarro/api exec tsx scripts/reindex-typesense.ts
 *
 * Needs the same env as the API: TYPESENSE_* + DATABASE_URL + R2_* (bodies).
 */
import { loadConfig, isTypesenseConfigured } from '../src/config.js';
import { createPrismaClient } from '../src/db.js';
import { createR2Signer } from '../src/services/r2.js';
import { getTypesenseClient } from '../src/services/typesense/index.js';
import { bulkIndexIssues, ensureCollection } from '../src/services/typesense/index.js';
import { createR2BodyLoader } from '../src/services/typesense/index.js';

async function main(): Promise<number> {
  const config = loadConfig();
  if (!isTypesenseConfigured(config)) {
    console.error('TYPESENSE_HOST / TYPESENSE_API_KEY are not set — nothing to index.');
    return 1;
  }

  const prisma = createPrismaClient();
  const client = getTypesenseClient(config);
  const signer = createR2Signer({
    accountId: config.R2_ACCOUNT_ID,
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    bucket: config.R2_BUCKET,
    endpoint: config.R2_ENDPOINT,
  });

  const logger = {
    info: (obj: unknown, msg?: string) => console.log(msg ?? '', obj),
    warn: (obj: unknown, msg?: string) => console.warn(msg ?? '', obj),
    error: (obj: unknown, msg?: string) => console.error(msg ?? '', obj),
  };

  try {
    const state = await ensureCollection(client, { logger });
    console.log(`collection ${state}`);
    const result = await bulkIndexIssues({
      client,
      prisma,
      loadBodyText: createR2BodyLoader(signer),
      logger,
    });
    console.log(
      `indexed ${result.imported} editions` +
        (result.failed > 0 ? `, ${result.failed} failed: ${result.failedIds.join(', ')}` : ''),
    );
    return result.failed > 0 ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
