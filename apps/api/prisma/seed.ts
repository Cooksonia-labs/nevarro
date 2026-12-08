import { randomBytes, scryptSync } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { buildAccountCreate } from '../src/services/accounts/account-service.js';
import { assertDevOnlyDatabase } from '../src/utils/dev-only-guard.js';

const prisma = new PrismaClient();

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$16384$8$1$${salt}$${hash}`;
}

function shortId(): string {
  return randomBytes(4).toString('hex');
}

async function main(): Promise<void> {
  // This script creates an **administrator**. `seed-demo.ts` gained this guard
  // under F-2 and this one did not, so `pnpm db:seed` in a shell that happens to
  // carry a production `DATABASE_URL` would mint an admin there. Lower risk than
  // F-2 — the credentials come from the environment rather than being published
  // in the repo — but the account it creates is more powerful, and the guard
  // already exists. F-30c in SECURITY-REVIEW.md.
  //
  // Before anything reads env or opens a connection, same as the demo seed.
  assertDevOnlyDatabase();

  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;

  if (!email || !password) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set in the environment');
  }

  const inboundAddress = `u-${shortId()}@in.nevarroapp.com`;
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      passwordHash: hashPassword(password),
      account: buildAccountCreate(inboundAddress),
      isAdmin: true,
    },
  });

  console.log(`seeded admin user ${user.email} (id=${user.id})`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
