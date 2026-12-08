import { pino } from 'pino';
import { loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/db.js';
import { DISCOVERY_SENDER_HOST } from '../src/services/newsletter-seed-service.js';
import { normalizeDomain, upsertSource } from '../src/services/sources/source-service.js';

/**
 * One-shot backfill: give every publication users *already* follow a row in the
 * source registry, so the provisioning state machine and the feed poller have
 * something to hang off from day one rather than only for newly-created
 * subscriptions.
 *
 * Two inputs, in ascending order of trust:
 *   1. **Discovery senders** (`feed+<slug>@discovered.flimsi.local`) — every one
 *      of these came from a discovery subscribe, so its domain is a real
 *      publication. These also get their `Subscription.sourceId` linked.
 *   2. **Stack items** — curated publication metadata (name, description,
 *      signup URL, platform, category) that fills in fields the sender row
 *      never carried. Applied second so it enriches rather than being overwritten.
 *
 * Idempotent: `upsertSource` is keyed on domain and only writes fields the
 * caller actually supplied, so re-running never blanks out data a later
 * subscribe discovered.
 *
 * Usage: pnpm --filter @nevarro/api backfill-newsletter-sources
 */
async function main(): Promise<void> {
  loadConfig();
  const logger = pino({ name: 'nevarro-backfill-newsletter-sources' });
  const prisma = createPrismaClient();

  let sourcesUpserted = 0;
  let subscriptionsLinked = 0;
  let skipped = 0;

  try {
    const senders = await prisma.newsletterSender.findMany({
      where: { fromEmail: { endsWith: `@${DISCOVERY_SENDER_HOST}` } },
      select: { id: true, domain: true, fromName: true, category: true },
    });

    for (const sender of senders) {
      const domain = normalizeDomain(sender.domain);
      if (!domain) {
        skipped += 1;
        logger.warn({ senderId: sender.id, domain: sender.domain }, 'unparseable sender domain');
        continue;
      }

      const source = await upsertSource(
        { prisma },
        {
          domain,
          name: sender.fromName,
          category: sender.category,
          senderId: sender.id,
          // These subscriptions have been delivering; they are not "unverified".
          status: 'ACTIVE',
        },
      );
      sourcesUpserted += 1;

      const linked = await prisma.subscription.updateMany({
        where: { senderId: sender.id, sourceId: null },
        data: { sourceId: source.id },
      });
      subscriptionsLinked += linked.count;
    }

    // Enrich from curated stack metadata. Stack items are keyed by domain too,
    // so this lands on the rows above wherever the two overlap and creates
    // UNVERIFIED rows for publications only ever seen in a stack.
    const stackItems = await prisma.stackItem.findMany({
      select: {
        domain: true,
        name: true,
        description: true,
        signupUrl: true,
        platform: true,
        category: true,
      },
      distinct: ['domain'],
    });

    for (const item of stackItems) {
      const domain = normalizeDomain(item.domain);
      if (!domain) {
        skipped += 1;
        continue;
      }
      await upsertSource(
        { prisma },
        {
          domain,
          name: item.name,
          description: item.description,
          signupUrl: item.signupUrl,
          platform: item.platform,
          category: item.category,
        },
      );
      sourcesUpserted += 1;
    }

    const total = await prisma.newsletterSource.count();
    logger.info(
      { sourcesUpserted, subscriptionsLinked, skipped, totalSources: total },
      'backfill complete',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
