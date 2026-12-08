import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';

const adminUrl =
  process.env.TEST_ADMIN_DATABASE_URL ?? 'postgresql://nevarro:nevarro@localhost:5432/postgres';

const apiRoot = fileURLToPath(new URL('../../', import.meta.url));

/**
 * The test database name has to be unique **per checkout**, not just per vitest
 * worker.
 *
 * Every worktree on this machine points at the same Postgres, and each file's
 * `beforeAll` does `pg_terminate_backend` → `DROP DATABASE` → `CREATE DATABASE`
 * → `prisma migrate deploy`. Keyed on the worker id alone, two checkouts running
 * the suite at the same time both own `nevarro_test_w1` — so each one drops the
 * other's database mid-migration. That surfaces as `P2021`/`P2022` (the table or
 * column "does not exist"), `P1017`, and `FATAL: terminating connection due to
 * administrator command` inside `apply_migrations`, scattered across unrelated
 * suites. It reads exactly like the branch under test broke the schema.
 *
 * Hashing the checkout path keeps the name stable for a given worktree — so the
 * set of databases stays bounded at one per worker, and a crashed run's database
 * is reused rather than leaked — while making it disjoint from every other
 * checkout's. `TEST_DB_PREFIX` overrides it outright when a run wants explicit
 * isolation.
 */
const checkoutTag = createHash('sha256').update(apiRoot).digest('hex').slice(0, 8);
const prefix = process.env.TEST_DB_PREFIX ?? `nevarro_test_${checkoutTag}`;
const workerId = process.env.VITEST_POOL_ID ?? String(process.pid);
const dbName = `${prefix}_w${workerId}`;

function buildTestUrl(database: string): string {
  const u = new URL(adminUrl);
  u.pathname = `/${database}`;
  return u.toString();
}

const testDatabaseUrl = buildTestUrl(dbName);

let prisma: PrismaClient | undefined;

async function recreateDatabase(): Promise<void> {
  const admin = new PrismaClient({ datasourceUrl: adminUrl });
  try {
    await admin.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`,
    );
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}"`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.$disconnect();
  }
}

export async function setupTestDb(): Promise<PrismaClient> {
  if (prisma) return prisma;

  await recreateDatabase();

  execSync('pnpm exec prisma migrate deploy', {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: testDatabaseUrl },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  prisma = new PrismaClient({ datasourceUrl: testDatabaseUrl });
  return prisma;
}

export async function teardownTestDb(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
    prisma = undefined;
  }

  const admin = new PrismaClient({ datasourceUrl: adminUrl });
  try {
    await admin.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${dbName}' AND pid <> pg_backend_pid()`,
    );
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}"`);
  } finally {
    await admin.$disconnect();
  }
}

export function getTestDb(): PrismaClient {
  if (!prisma) {
    throw new Error('setupTestDb() must be called before getTestDb()');
  }
  return prisma;
}
