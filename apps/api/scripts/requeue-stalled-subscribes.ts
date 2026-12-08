/**
 * Re-enqueue a subscribe the reader already asked for and that never ran.
 *
 * Production has subscriptions sitting at `subscribeState: REQUESTED` with an
 * alias, a signup URL and no feed — rows where somebody tapped Subscribe and
 * the ladder never touched them, because the subscribe worker did not exist
 * when they were created (2026-09-04). The queue has processed exactly one job
 * in its life. Nothing re-derives them, so they stay stalled forever and the
 * reader is left with a subscription that will never deliver.
 *
 * **This is deliberately not the sweeper `workers/index.ts` refuses to arm.**
 * That comment is right: a timer that re-enqueues rows would run the signup
 * ladder against real publishers with nobody watching and nobody having tapped
 * anything. The distinction this script holds is that **every row it touches
 * has an explicit prior tap** — a `Subscription` row only exists because a
 * reader created one — so it finishes work that was already asked for rather
 * than starting work that wasn't. It is a human-run one-shot for the same
 * reason: no timer, no autonomy, an operator decides when.
 *
 * Dry run by default. Prints exactly what it would enqueue and why each
 * candidate was skipped; pass `--apply` to write.
 *
 *   pnpm --filter @nevarro/api exec tsx scripts/requeue-stalled-subscribes.ts
 *   pnpm --filter @nevarro/api exec tsx scripts/requeue-stalled-subscribes.ts -- --apply --limit 4
 */
import { PrismaClient } from '@prisma/client';
import { loadConfig } from '../src/config.js';
import { jobDisposition, requeueRefusal } from '../src/services/subscriptions/requeue-policy.js';
import { createSubscribeQueue, subscribeJobId } from '../src/workers/queues.js';
import { redisConnectionOptions } from '../src/workers/redis-connection.js';

type Skip = { alias: string; reason: string };

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const limitFlag = argv.indexOf('--limit');
  const limit = limitFlag !== -1 ? Number(argv[limitFlag + 1]) : 25;

  const prisma = new PrismaClient();
  // Built the same way the worker builds it, so the script cannot end up
  // talking to a different Redis than the one processing the queue.
  const config = loadConfig();
  const queue = apply ? createSubscribeQueue(redisConnectionOptions(config.REDIS_URL)) : null;

  try {
    const rows = await prisma.subscription.findMany({
      // The reader still wants it. A PAUSED or UNSUBSCRIBED row is not a
      // stalled signup, it is a decision.
      where: { status: 'ACTIVE', ingestAddress: { not: null } },
      select: {
        id: true,
        userId: true,
        sourceId: true,
        ingestAddress: true,
        subscribeState: true,
        subscribeFailures: true,
        source: {
          select: { id: true, domain: true, signupUrl: true, paid: true, serviceState: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    const skipped: Skip[] = [];
    const ready: typeof rows = [];

    for (const r of rows) {
      const alias = (r.ingestAddress ?? '').split('@')[0] ?? r.id;
      const refusal = requeueRefusal(r);
      if (refusal) {
        skipped.push({ alias, reason: refusal });
        continue;
      }
      ready.push(r);
    }

    console.log(`${rows.length} active subscriptions with an alias`);
    console.log(`${ready.length} stalled and re-enqueueable; ${skipped.length} skipped\n`);

    for (const s of skipped) console.log(`  skip  ${s.alias.padEnd(28)} ${s.reason}`);
    if (skipped.length > 0) console.log('');

    const take = ready.slice(0, limit);
    for (const r of take) {
      const alias = (r.ingestAddress ?? '').split('@')[0] ?? r.id;
      console.log(
        `  queue ${alias.padEnd(28)} ${r.source?.domain} (${r.source?.serviceState}, ${r.subscribeState})`,
      );
    }
    if (ready.length > take.length) {
      console.log(`\n  … ${ready.length - take.length} more above --limit ${limit}`);
    }

    if (!apply) {
      console.log('\nDRY RUN — pass --apply to enqueue.');
      return;
    }
    if (!queue) throw new Error('queue unavailable — is REDIS_URL set?');

    let enqueued = 0;
    let inFlight = 0;
    for (const r of take) {
      if (!r.sourceId) continue;
      // The worker's own job id, so BullMQ dedupes against a job already queued
      // for this (user, source) and the "may not submit twice" rule holds even
      // if this script is run twice in a row.
      // `requeueRefusal` already rejected any row without a source, so this
      // cannot fire — it gives the compiler a narrowing it can't derive, and
      // this file is outside `tsconfig.json`'s `src/**` so nothing else would.
      const domain = r.source?.domain;
      if (!domain) continue;

      const jobId = subscribeJobId(r.userId, r.sourceId);
      const existing = await queue.getJob(jobId);
      const state = existing ? await existing.getState() : null;

      switch (jobDisposition(state)) {
        case 'skip':
          // A live claim on the publisher. Leave it alone.
          console.log(`  held  ${domain} — already ${state}`);
          inFlight++;
          continue;
        case 'replace':
          // Finished work; the queue is keeping it only as history. Drop the
          // record so the id is free, or `add` returns the old job and silently
          // queues nothing.
          await existing?.remove();
          break;
        case 'add':
          break;
      }

      await queue.add('subscribe', { subscriptionId: r.id, domain }, { jobId });
      enqueued++;
    }
    // Report what was actually queued, never the size of the candidate list.
    console.log(
      `\nEnqueued ${enqueued}${inFlight > 0 ? `; held ${inFlight} still in flight` : ''}.`,
    );
  } finally {
    await queue?.close();
    await prisma.$disconnect();
  }
}

void main();
