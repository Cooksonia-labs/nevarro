/**
 * One-shot: backfill `readingSeconds` on the demo account's READ events.
 *
 *   pnpm --filter @nevarro/api exec tsx scripts/backfill-demo-reading-seconds.ts
 *
 * The demo seed used to create READ events without a duration, so every
 * read-time stat (avg read time, per-sender reading totals) rendered as 0s.
 * The seed now writes durations (see prisma/seed-demo.ts); this script brings
 * an already-seeded demo account up to the same state — same deterministic
 * 1.5–9.5 min spread — without re-seeding (a re-seed would duplicate issues).
 * Idempotent: only touches rows where readingSeconds is still null.
 */
import '../src/load-env.js'; // must be first: DATABASE_URL lives in .env, not the shell
import { PrismaClient, UserIssueEventType } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const email = process.env.DEMO_EMAIL ?? 'demo@nevarroapp.com';
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`no user found for ${email} — run db:seed:demo first`);

  const events = await prisma.userIssueEvent.findMany({
    where: { userId: user.id, eventType: UserIssueEventType.READ, readingSeconds: null },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });

  for (let i = 0; i < events.length; i += 100) {
    const chunk = events.slice(i, i + 100);
    await prisma.$transaction(
      chunk.map((e, j) =>
        prisma.userIssueEvent.update({
          where: { id: e.id },
          data: { readingSeconds: 90 + (((i + j) * 137) % 480) },
        }),
      ),
    );
  }
  console.log(`backfilled readingSeconds on ${events.length} READ events for ${email}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
