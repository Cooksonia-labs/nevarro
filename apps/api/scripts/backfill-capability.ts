/**
 * Seed the signup recipes and backfill the capability record.
 *
 *   pnpm --filter @nevarro/api backfill-capability            # dry run (default)
 *   pnpm --filter @nevarro/api backfill-capability -- --apply # writes
 *
 * Dry-run by default, like `backfill-delivered-to`: a backfill that writes on a
 * bare invocation is one typo away from being run against production by someone
 * checking what it does.
 *
 * WHY A DATA FILE RATHER THAN RE-CRAWLING
 * All 245 publications were measured on 2026-08-31 with the repo's own
 * `deriveFeedUrls` + `parseFeed` and its own excerpt threshold. Re-fetching 245
 * sites to learn what we already know would be slower, would hammer publishers
 * for no reason, and would produce a *different* answer — feed availability
 * drifts (morningbrew.com went from 200-with-40-items to 403-to-everything in
 * eleven days). The measurement and its caveats are committed alongside so the
 * numbers in the record can be traced to how they were taken.
 *
 * Idempotent with respect to itself: re-running over the same data file changes
 * nothing except `serviceStateAt`.
 *
 * ## But it does not agree with the live path about `feedState`, by construction
 *
 * The two writers of `serviceState` feed the same derivation two different
 * questions, and the enum cannot tell them apart:
 *
 *   - here, `feedState` comes from an **RSS probe** — "does this publication
 *     publish a full-text feed?"
 *   - on the live path, `sourceFeedState` returns FULL whenever
 *     `deliverableIssues > 0` — "does this reader have editions they can read?",
 *     true however they arrived, including publisher email with no feed at all.
 *
 * So a publication that delivers by email and has no RSS feed is `FULL` to the
 * live path and `NONE` here, and running this **downgrades** the row from
 * SERVED_BY_FEED to ASSISTED. Not a reader-facing break: the status modal keys
 * its copy off `provisionState`, and an ACTIVE subscription never renders the
 * branch `serviceState` chooses words for. It makes the backlog tally
 * pessimistic, not the product wrong.
 *
 * Left as-is rather than "fixed" here, because the honest repair is to stop
 * overloading one column with two questions, and that is a schema change with
 * its own argument. Recorded so the next person reading a tally knows why a row
 * they know is delivering shows up as needing a reader to finish it.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaClient, type FeedState, type Prisma } from '@prisma/client';
import { serviceStateForSource } from '../src/services/capability/service-state.js';

const DATA = fileURLToPath(
  new URL('../prisma/data/capability-backfill-2026-08-31.json', import.meta.url),
);

interface BackfillRow {
  domain: string;
  feedState: FeedState;
  feedUrl: string | null;
  feedItemCount: number;
  feedMedianReadSec: number | null;
  feedFailureReason: string | null;
  catalogProvider: string | null;
}

/**
 * The two recipes that already work, transcribed from
 * `services/search/app/signup.py` rather than reinvented — that module is the
 * only signup code that has ever run, and a paraphrase would be a second source
 * of truth for provider quirks.
 *
 * `beehiiv` is seeded as `requiresHuman` with NO steps. That is not a stub: it
 * is a recorded fact (its form is CAPTCHA-gated, per ACCOUNT-ARCHITECTURE §3),
 * and it is what keeps 12 publications out of the NEEDS_RECIPE backlog where
 * they would look like work someone could do.
 */
const RECIPES: Prisma.SignupRecipeCreateInput[] = [
  {
    platform: 'substack',
    engine: 'http/1',
    doubleOptIn: true,
    steps: [
      {
        method: 'POST',
        url: 'https://{domain}/api/v1/free',
        encoding: 'form',
        body: { email: '{email}', first_url: 'https://{domain}' },
        successWhen: '2xx',
      },
    ],
    notes: 'Transcribed from _substack_subscribe. Public no-auth free-subscribe endpoint.',
  },
  {
    platform: 'ghost',
    engine: 'http/1',
    doubleOptIn: true,
    steps: [
      {
        method: 'POST',
        url: 'https://{domain}/members/api/send-magic-link/',
        encoding: 'json',
        body: { email: '{email}', emailType: 'subscribe' },
        successWhen: '2xx',
      },
    ],
    notes: 'Transcribed from _ghost_subscribe. Triggers the confirmation mail, not the subscribe.',
  },
  {
    platform: 'beehiiv',
    engine: 'manual/1',
    requiresHuman: true,
    steps: [],
    notes:
      'CAPTCHA-gated public form (ACCOUNT-ARCHITECTURE.md §3). Recorded so its 12 ' +
      'publications resolve to MANUAL rather than sitting in the build backlog.',
  },
];

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  const now = new Date();
  const file = JSON.parse(readFileSync(DATA, 'utf8')) as {
    probeVersion: number;
    measuredAt: string;
    rows: BackfillRow[];
  };

  try {
    // 1. Recipes first — service state depends on whether one exists.
    for (const recipe of RECIPES) {
      if (apply) {
        await prisma.signupRecipe.upsert({
          where: { platform: recipe.platform as string },
          create: recipe,
          update: {
            engine: recipe.engine,
            steps: recipe.steps as Prisma.InputJsonValue,
            requiresHuman: recipe.requiresHuman ?? false,
            doubleOptIn: recipe.doubleOptIn ?? false,
            ...(recipe.notes ? { notes: recipe.notes } : {}),
          },
        });
      }
      console.log(`  recipe ${apply ? 'upserted' : 'would upsert'}: ${recipe.platform}`);
    }

    const recipes = apply
      ? await prisma.signupRecipe.findMany()
      : RECIPES.map((r) => ({ ...r, enabled: true, requiresHuman: r.requiresHuman ?? false }));
    const byPlatform = new Map(
      recipes.map((r) => [
        r.platform as string,
        { enabled: r.enabled ?? true, requiresHuman: r.requiresHuman ?? false },
      ]),
    );

    // 2. The capability record, one publication at a time.
    const tally: Record<string, number> = {};
    let touched = 0;
    let missing = 0;

    for (const row of file.rows) {
      const source = await prisma.newsletterSource.findUnique({
        where: { domain: row.domain },
        select: { id: true, platform: true, platformSource: true, signupUrl: true, paid: true },
      });
      if (!source) {
        // A catalog entry nothing has subscribed to yet has no row. Expected,
        // not an error — the probe will fill it in at discovery.
        missing += 1;
        continue;
      }

      // A real fingerprint must never be overwritten by a catalog guess.
      const keepFingerprint =
        source.platformSource === 'FINGERPRINT' || source.platformSource === 'MANUAL';
      const platform = keepFingerprint ? source.platform : row.catalogProvider;
      // Every input `deriveServiceState` takes, or this script writes a
      // different answer from the live path for the same publication.
      //
      // It used to pass only `feedState` and `recipe`. `signup_recipes` is empty
      // in every environment, so `recipe` is always null, so every row with no
      // usable feed derived NEEDS_RECIPE — "there is nothing this reader can
      // do" — including rows whose signup page we hold and can open for them.
      // Running it in that state would have marked the catalog routeless and
      // silently reverted what the live path had just recorded.
      const serviceState = serviceStateForSource({
        feedState: row.feedState,
        recipe: platform ? (byPlatform.get(platform) ?? null) : null,
        source,
      });
      tally[serviceState] = (tally[serviceState] ?? 0) + 1;
      touched += 1;

      if (apply) {
        await prisma.newsletterSource.update({
          where: { id: source.id },
          data: {
            feedState: row.feedState,
            feedItemCount: row.feedItemCount,
            feedMedianReadSec: row.feedMedianReadSec,
            feedFailureReason: row.feedFailureReason,
            feedCheckedAt: new Date(file.measuredAt),
            ...(keepFingerprint ? {} : { platform, platformSource: 'CATALOG' as const }),
            serviceState,
            serviceStateAt: now,
            probedAt: new Date(file.measuredAt),
            probeVersion: file.probeVersion,
          },
        });
      }
    }

    console.log(`\n  ${apply ? 'updated' : 'would update'} ${touched} sources`);
    console.log(`  ${missing} catalog rows have no NewsletterSource yet (expected)`);
    for (const [state, n] of Object.entries(tally).sort((a, b) => b[1] - a[1])) {
      console.log(`    ${String(n).padStart(4)}  ${state}`);
    }
    if (!apply) console.log('\n  DRY RUN — re-run with `-- --apply` to write.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
