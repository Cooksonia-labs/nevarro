import { PrismaClient } from '@prisma/client';
import { computeContentHash } from '../src/services/email/mime-parser.js';

/**
 * Backfill `newsletter_issues.delivered_to_user_id` for editions already
 * ingested through the per-source alias path (F-1 in SECURITY-REVIEW.md).
 *
 * Why a script and not SQL in the migration: `content_hash` is
 * `sha256(subject + fromEmail + date.toISOString())` computed in Node
 * (`services/email/mime-parser.js:84`). Reproducing JS's ISO-8601 formatting in
 * Postgres well enough to join on is exactly the kind of clever query that
 * matches zero rows and reports success. Here the real function is in scope.
 *
 * `raw_inbound_emails.subscription_id` is set only by `processAliasedDelivery`
 * — the master path leaves it null — so it is precisely the record of "this
 * delivery was addressed to one subscription". That is what makes the recipient
 * recoverable for rows stored before the column existed.
 *
 * Deletes nothing. It only narrows visibility of a personalized copy to the
 * person the publisher addressed it to.
 *
 * Usage:
 *   pnpm --filter @nevarro/api backfill-delivered-to           # dry run, default
 *   pnpm --filter @nevarro/api backfill-delivered-to -- --apply
 */

interface RawPayload {
  Subject?: unknown;
  From?: unknown;
  Date?: unknown;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Mirrors `parsePostmarkInbound`'s address extraction closely enough to hash. */
function bareAddress(value: string): string {
  const open = value.lastIndexOf('<');
  const close = value.lastIndexOf('>');
  const inner = open !== -1 && close > open ? value.slice(open + 1, close) : value;
  return inner.trim().toLowerCase();
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();

  try {
    const aliasDeliveries = await prisma.rawInboundEmail.findMany({
      where: { subscriptionId: { not: null }, classification: 'newsletter' },
      select: { id: true, subscriptionId: true, rawPayload: true },
    });

    console.log(`alias-path deliveries found: ${aliasDeliveries.length}`);
    if (aliasDeliveries.length === 0) {
      console.log('nothing to backfill.');
      return;
    }

    const subscriptionIds = [
      ...new Set(aliasDeliveries.map((d) => d.subscriptionId).filter((id): id is string => !!id)),
    ];
    const subs = await prisma.subscription.findMany({
      where: { id: { in: subscriptionIds } },
      select: { id: true, userId: true },
    });
    const userBySubscription = new Map(subs.map((s) => [s.id, s.userId]));

    let matched = 0;
    let updated = 0;
    let unmatched = 0;

    for (const delivery of aliasDeliveries) {
      const userId = delivery.subscriptionId
        ? userBySubscription.get(delivery.subscriptionId)
        : undefined;
      if (!userId) {
        unmatched += 1;
        continue;
      }

      const payload = (delivery.rawPayload ?? {}) as RawPayload;
      const subject = asString(payload.Subject);
      const fromEmail = bareAddress(asString(payload.From));
      const rawDate = asString(payload.Date);
      const date = rawDate ? new Date(rawDate) : null;
      if (!date || Number.isNaN(date.getTime())) {
        unmatched += 1;
        continue;
      }

      const contentHash = computeContentHash(subject, fromEmail, date);
      const issue = await prisma.newsletterIssue.findUnique({
        where: { contentHash },
        select: { id: true, deliveredToUserId: true },
      });
      if (!issue) {
        unmatched += 1;
        continue;
      }

      matched += 1;
      if (issue.deliveredToUserId === userId) continue;

      console.log(
        `${apply ? 'SET ' : 'WOULD SET '}issue=${issue.id} deliveredToUserId=${userId}` +
          (issue.deliveredToUserId ? ` (was ${issue.deliveredToUserId})` : ''),
      );
      if (apply) {
        await prisma.newsletterIssue.update({
          where: { id: issue.id },
          data: { deliveredToUserId: userId },
        });
      }
      updated += 1;
    }

    console.log(
      `\nmatched to an edition: ${matched}\n` +
        `${apply ? 'updated' : 'would update'}: ${updated}\n` +
        `unmatched (no subscription, unparseable date, or edition already gone): ${unmatched}`,
    );
    if (!apply) console.log('\nDry run. Re-run with --apply to write.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
