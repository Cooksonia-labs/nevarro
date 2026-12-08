import { pino } from 'pino';
import { IssueBodyState } from '@prisma/client';
import { loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/db.js';
import { createR2Signer } from '../src/services/r2.js';
import { hydrateIssue } from '../src/services/article-extract/hydrate-service.js';

/**
 * Drain the `PENDING` backlog — editions already in the database whose stored
 * body is a feed excerpt.
 *
 * The migration that added `body_state` backfills these to `PENDING`, which is
 * enough to stop the UI advertising a read time over them. This script is the
 * other half: actually go and fetch the articles.
 *
 * Runs the fetches **in-process rather than enqueueing**, deliberately. The
 * backlog is a one-time, bounded, operator-supervised job; putting thousands of
 * jobs onto `issue.hydrate` would interleave them with live subscribe-time
 * hydrations and make it impossible to tell, from the queue, whether the
 * ongoing path is healthy. Sequential with a per-domain delay also means one
 * publisher never sees a burst.
 *
 * Usage:
 *   pnpm --filter @nevarro/api hydrate-thin-issues              # dry run, reports only
 *   pnpm --filter @nevarro/api hydrate-thin-issues -- --commit  # actually fetch
 *   … -- --commit --limit 50        # bound the run
 *   … -- --commit --domain sidebar.io
 *
 * Dry run is the default on purpose: this makes outbound requests to other
 * people's servers, and "I meant to check first" is a bad reason to have
 * fetched ten thousand pages.
 */

/** Minimum gap between two requests to the same host. Mirrors the worker's limiter. */
const PER_DOMAIN_DELAY_MS = 10_000;
/** Gap between unrelated hosts — keeps total throughput civil. */
const GLOBAL_DELAY_MS = 250;

interface Args {
  commit: boolean;
  limit: number;
  domain: string | null;
}

function parseArgs(argv: string[]): Args {
  const limitAt = argv.indexOf('--limit');
  const domainAt = argv.indexOf('--domain');
  return {
    commit: argv.includes('--commit'),
    limit: limitAt >= 0 ? Number(argv[limitAt + 1]) : Number.POSITIVE_INFINITY,
    domain: domainAt >= 0 ? (argv[domainAt + 1] ?? null) : null,
  };
}

function hostOf(sourceUrl: string | null): string | null {
  if (!sourceUrl) return null;
  try {
    return new URL(sourceUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const logger = pino({ name: 'nevarro-hydrate-thin-issues' });
  const prisma = createPrismaClient();
  const signer = createR2Signer({
    accountId: config.R2_ACCOUNT_ID,
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    bucket: config.R2_BUCKET,
    endpoint: config.R2_ENDPOINT,
  });

  try {
    const pending = await prisma.newsletterIssue.findMany({
      where: {
        bodyState: IssueBodyState.PENDING,
        // One `sourceUrl` key, not two. Spreading a second `sourceUrl` filter
        // for `--domain` would replace this one rather than narrow it, quietly
        // re-admitting the null-sourceUrl rows the run cannot do anything with.
        sourceUrl: args.domain ? { contains: args.domain } : { not: null },
      },
      orderBy: { receivedAt: 'desc' },
      select: { id: true, subject: true, sourceUrl: true, readTimeSeconds: true },
    });

    const byHost = new Map<string, number>();
    for (const issue of pending) {
      const host = hostOf(issue.sourceUrl) ?? '(unparseable)';
      byHost.set(host, (byHost.get(host) ?? 0) + 1);
    }

    logger.info(
      {
        pending: pending.length,
        hosts: byHost.size,
        top: [...byHost.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10),
      },
      'excerpt-only backlog',
    );

    if (!args.commit) {
      logger.info('DRY RUN — no requests made. Re-run with --commit to fetch.');
      return;
    }

    const targets = pending.slice(0, args.limit);
    // Report the cap rather than letting it look like the whole backlog. A
    // silent truncation reads as "we covered everything" when we did not.
    if (targets.length < pending.length) {
      logger.warn(
        { processing: targets.length, skipped: pending.length - targets.length },
        '--limit is bounding this run; the rest stay PENDING',
      );
    }

    const lastHitAt = new Map<string, number>();
    const tally = { hydrated: 0, excerptOnly: 0, skipped: 0, failed: 0 };

    for (const issue of targets) {
      const host = hostOf(issue.sourceUrl);
      if (host) {
        const since = Date.now() - (lastHitAt.get(host) ?? 0);
        if (since < PER_DOMAIN_DELAY_MS) await sleep(PER_DOMAIN_DELAY_MS - since);
        lastHitAt.set(host, Date.now());
      }

      try {
        const outcome = await hydrateIssue(
          { prisma, signer, proxyBase: config.API_PUBLIC_URL },
          issue.id,
        );
        if (outcome.status === 'hydrated') tally.hydrated += 1;
        else if (outcome.status === 'excerpt-only') tally.excerptOnly += 1;
        else tally.skipped += 1;
        logger.info({ ...outcome, host, subject: issue.subject.slice(0, 60) }, 'processed');
      } catch (err) {
        // One bad row must not sink the run; it stays PENDING and a later run
        // retries it.
        tally.failed += 1;
        logger.warn({ issueId: issue.id, host, err }, 'hydration threw; leaving PENDING');
      }
      await sleep(GLOBAL_DELAY_MS);
    }

    const stillPending = await prisma.newsletterIssue.count({
      where: { bodyState: IssueBodyState.PENDING },
    });
    logger.info({ ...tally, stillPending }, 'backfill complete');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
