/**
 * Emit the numbers behind the weekly SEO report, as JSON, to a file.
 *
 *   pnpm --filter @nevarro/api seo-numbers
 *   pnpm --filter @nevarro/api seo-numbers -- --previous followups/seo-weekly-2026-09-13.md
 *
 * House convention: a script emits machine-readable numbers, the prose is
 * written from them, and nothing writes to `followups/` directly
 * (`scripts/locate-corpus.ts` → `followups/locate-coverage-*.md` is the
 * precedent). The report cites this file; this file never cites the report.
 *
 * THREE RULES, and they are the reason most of this code exists.
 *
 * 1. **A number is reported with its source, or it is reported as unavailable.**
 *    Never estimated, never carried over from a previous week, never inferred
 *    from a proxy. Every metric below is an explicit `value` or an explicit
 *    `unavailable` with a reason string.
 *
 * 2. **Organic and direct are never merged.** They are different acquisition
 *    channels and the interesting one is the one we are working on. Today they
 *    are not even separable: `byReferrerHost` distinguishes *a* referrer from
 *    none, which is not the same as distinguishing organic search from direct.
 *    A referrer of `www.google.com` is evidence of a Google referral and nothing
 *    more precise until a Search Console property exists.
 *
 * 3. **A failed measurement is not a zero.** The sitemap fetch is the live
 *    example: this sandbox's egress IP is Cloudflare-flagged
 *    (`followups/measure-where-it-runs-egress.md`) and the apex is proxied, so a
 *    403 is entirely possible. Reported as `unavailable`, never as "0 pages",
 *    because "0 indexed pages" and "we could not ask" look identical in a table
 *    and mean opposite things.
 */

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

const OUT = process.env.SEO_NUMBERS_OUT ?? '/tmp/seo-numbers.json';
const SITEMAP_URL = process.env.SEO_SITEMAP_URL ?? 'https://nevarroapp.com/sitemap.xml';

/** Reporting window. Seven days, to match the cadence of the report itself. */
const WINDOW_DAYS = 7;

type Measured<T> = { value: T; source: string } | { unavailable: true; reason: string };

function measured<T>(value: T, source: string): Measured<T> {
  return { value, source };
}
function unavailable(reason: string): Measured<never> {
  return { unavailable: true, reason };
}

interface Snapshot {
  takenAt: string;
  windowDays: number;
  signups: {
    total: Measured<number>;
    inWindow: Measured<number>;
    /**
     * Split three ways and never summed into a rate. `attributed` is signups we
     * have a row for; `unattributed` is OAuth, mobile, and every signup that
     * predates the attribution work. A "% organic" computed over `total` would
     * be wrong by the size of `unattributed`, silently.
     */
    attributed: Measured<number>;
    unattributed: Measured<number>;
    byReferrerHost: Measured<Array<{ host: string | null; count: number }>>;
    byLandingPath: Measured<Array<{ path: string; count: number }>>;
  };
  pages: {
    sitemapUrls: Measured<number>;
    indexedByGoogle: Measured<number>;
  };
  searchConsole: {
    impressions: Measured<number>;
    clicks: Measured<number>;
    topQueries: Measured<string[]>;
  };
  spend: {
    totalCents: Measured<number>;
  };
  costPerOrganicSignup: Measured<number>;
}

/** `null` host means the row exists and there was no referrer — a direct visit. */
type HostRow = { host: string | null; count: number };

/**
 * The single row an aggregate query must have returned.
 *
 * Throws rather than defaulting to 0. `SELECT count(*)` always returns exactly
 * one row, so an empty result means the query did not run the way this code
 * thinks it did — and a 0 reported for that is a fabricated number, which is the
 * one thing this script must never produce.
 */
function one<T>(rows: T[], what: string): T {
  const row = rows[0];
  if (!row) throw new Error(`${what}: expected one row, got none`);
  return row;
}

async function signupNumbers(prisma: PrismaClient): Promise<Snapshot['signups']> {
  const since = new Date(Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const { n: total } = one(
    await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM users`,
    'total users',
  );
  const { n: inWindow } = one(
    await prisma.$queryRaw<
      Array<{ n: bigint }>
    >`SELECT count(*) AS n FROM users WHERE created_at >= ${since}`,
    'users in window',
  );

  // The table may genuinely not exist yet: this script is expected to run
  // against production before the attribution migration has been deployed there.
  // A missing table is a state to report, not a crash and not a zero.
  const { present } = one(
    await prisma.$queryRaw<
      Array<{ present: string | null }>
    >`SELECT to_regclass('public.signup_attribution')::text AS present`,
    'signup_attribution existence check',
  );

  if (!present) {
    const why = 'signup_attribution table not deployed to this database yet';
    return {
      total: measured(Number(total), 'users table'),
      inWindow: measured(Number(inWindow), `users table, last ${WINDOW_DAYS}d`),
      attributed: unavailable(why),
      unattributed: unavailable(why),
      byReferrerHost: unavailable(why),
      byLandingPath: unavailable(why),
    };
  }

  const { n: attributed } = one(
    await prisma.$queryRaw<
      Array<{ n: bigint }>
    >`SELECT count(*) AS n FROM signup_attribution WHERE created_at >= ${since}`,
    'attributed signups in window',
  );

  const hosts = await prisma.$queryRaw<Array<{ host: string | null; n: bigint }>>`
    SELECT referrer_host AS host, count(*) AS n
      FROM signup_attribution WHERE created_at >= ${since}
     GROUP BY referrer_host ORDER BY n DESC`;

  const paths = await prisma.$queryRaw<Array<{ path: string; n: bigint }>>`
    SELECT landing_path AS path, count(*) AS n
      FROM signup_attribution WHERE created_at >= ${since}
     GROUP BY landing_path ORDER BY n DESC LIMIT 20`;

  const toRows = (rows: Array<{ host: string | null; n: bigint }>): HostRow[] =>
    rows.map((r) => ({ host: r.host, count: Number(r.n) }));

  return {
    total: measured(Number(total), 'users table'),
    inWindow: measured(Number(inWindow), `users table, last ${WINDOW_DAYS}d`),
    attributed: measured(Number(attributed), `signup_attribution, last ${WINDOW_DAYS}d`),
    // Deliberately a subtraction that is stated, not a second query that could
    // silently disagree with the first.
    unattributed: measured(
      Number(inWindow) - Number(attributed),
      'users in window minus attribution rows in window — OAuth, mobile, and pre-attribution signups',
    ),
    byReferrerHost: measured(toRows(hosts), `signup_attribution, last ${WINDOW_DAYS}d`),
    byLandingPath: measured(
      paths.map((r) => ({ path: r.path, count: Number(r.n) })),
      `signup_attribution, last ${WINDOW_DAYS}d, top 20`,
    ),
  };
}

/**
 * Count the URLs in the **live** sitemap, not the one this checkout would build.
 *
 * The question the report answers is how many pages are actually offered to a
 * crawler, and the local tree is not what a crawler sees. A non-2xx or a network
 * failure is reported as unavailable with the status attached — see rule 3.
 */
async function sitemapUrlCount(): Promise<Measured<number>> {
  try {
    const res = await fetch(SITEMAP_URL, { redirect: 'follow' });
    if (!res.ok) {
      return unavailable(
        `GET ${SITEMAP_URL} returned ${res.status} — not a page count. This sandbox's egress IP is Cloudflare-flagged; re-run from a clean network before believing any number here.`,
      );
    }
    const xml = await res.text();
    const count = (xml.match(/<loc>/g) ?? []).length;
    if (count === 0) {
      return unavailable(`GET ${SITEMAP_URL} returned 200 but contained no <loc> elements`);
    }
    return measured(count, `live ${SITEMAP_URL}, count of <loc>`);
  } catch (err) {
    return unavailable(`GET ${SITEMAP_URL} failed: ${(err as Error).message}`);
  }
}

const NO_GSC =
  'no Search Console property exists for nevarroapp.com — verification needs a token from the domain owner';

async function buildSnapshot(prisma: PrismaClient): Promise<Snapshot> {
  return {
    takenAt: new Date().toISOString(),
    windowDays: WINDOW_DAYS,
    signups: await signupNumbers(prisma),
    pages: {
      sitemapUrls: await sitemapUrlCount(),
      // Pages we offer is not pages Google kept. Only GSC knows the second.
      indexedByGoogle: unavailable(NO_GSC),
    },
    searchConsole: {
      impressions: unavailable(NO_GSC),
      clicks: unavailable(NO_GSC),
      topQueries: unavailable(NO_GSC),
    },
    spend: {
      totalCents: unavailable(
        'no ad spend, agency cost or content cost is recorded anywhere in this repo',
      ),
    },
    costPerOrganicSignup: unavailable(
      `both inputs are missing: organic cannot be separated from direct (${NO_GSC}), and no spend is recorded`,
    ),
  };
}

// ── Deltas ────────────────────────────────────────────────────────────────────

/**
 * Pull a snapshot out of a previous run: a `.json` file, or the fenced JSON block
 * a weekly report carries at the bottom.
 *
 * The report embedding its own numbers is what makes this chain self-contained —
 * the figures travel with the prose that cites them, so next week's comparison
 * cannot end up pointed at numbers nobody published.
 */
function readPrevious(path: string): Snapshot | null {
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, 'utf8');
  if (path.endsWith('.json')) return JSON.parse(raw) as Snapshot;
  const fenced = /```json seo-numbers\n([\s\S]*?)```/.exec(raw);
  return fenced ? (JSON.parse(fenced[1]!) as Snapshot) : null;
}

type Verdict = 'regressed' | 'flat' | 'improved' | 'new' | 'unavailable';

interface Delta {
  metric: string;
  verdict: Verdict;
  detail: string;
}

function numberOf(m: Measured<number> | undefined): number | null {
  return m && 'value' in m ? m.value : null;
}

/** Every metric where more is better, compared against the previous snapshot. */
function deltas(now: Snapshot, prev: Snapshot | null): Delta[] {
  const pairs: Array<[string, Measured<number>, Measured<number> | undefined]> = [
    ['signups in window', now.signups.inWindow, prev?.signups.inWindow],
    ['attributed signups', now.signups.attributed, prev?.signups.attributed],
    ['sitemap URLs', now.pages.sitemapUrls, prev?.pages.sitemapUrls],
    ['pages indexed by Google', now.pages.indexedByGoogle, prev?.pages.indexedByGoogle],
    ['search impressions', now.searchConsole.impressions, prev?.searchConsole.impressions],
    ['search clicks', now.searchConsole.clicks, prev?.searchConsole.clicks],
  ];

  return pairs.map(([metric, current, previous]) => {
    if (!('value' in current)) {
      return { metric, verdict: 'unavailable' as const, detail: current.reason };
    }
    const before = numberOf(previous);
    if (before === null) {
      return { metric, verdict: 'new' as const, detail: `${current.value} (no previous figure)` };
    }
    const diff = current.value - before;
    // Flat is called out as loudly as a drop. A metric that has not moved is the
    // most common way work turns out to have achieved nothing, and it is the
    // easiest thing to omit from a report that leads with what went up.
    const verdict: Verdict = diff < 0 ? 'regressed' : diff === 0 ? 'flat' : 'improved';
    return {
      metric,
      verdict,
      detail: `${before} → ${current.value} (${diff >= 0 ? '+' : ''}${diff})`,
    };
  });
}

async function main() {
  const prevArg = process.argv.indexOf('--previous');
  const prevPath = prevArg >= 0 ? process.argv[prevArg + 1] : undefined;

  const prisma = new PrismaClient();
  try {
    const snapshot = await buildSnapshot(prisma);
    const previous = prevPath ? readPrevious(prevPath) : null;
    const movement = deltas(snapshot, previous);

    writeFileSync(
      OUT,
      `${JSON.stringify({ snapshot, previousPath: prevPath ?? null, movement }, null, 2)}\n`,
    );

    // Stdout ordering mirrors the report's: what is wrong comes first. If the
    // summary a human skims leads with the wins, the report written from it will
    // too, whatever the instructions at the top of the file say.
    const bad = movement.filter((d) => d.verdict === 'regressed' || d.verdict === 'flat');
    const missing = movement.filter((d) => d.verdict === 'unavailable');
    const good = movement.filter((d) => d.verdict === 'improved' || d.verdict === 'new');

    console.log(`\nREGRESSED OR FLAT (${bad.length})`);
    for (const d of bad)
      console.log(`  ${d.verdict.toUpperCase().padEnd(9)} ${d.metric}: ${d.detail}`);
    if (!bad.length)
      console.log(previous ? '  none' : '  n/a — no previous snapshot to compare against');

    console.log(`\nNOT MEASURABLE (${missing.length})`);
    for (const d of missing) console.log(`  ${d.metric}: ${d.detail}`);

    console.log(`\nEVERYTHING ELSE (${good.length})`);
    for (const d of good)
      console.log(`  ${d.verdict.toUpperCase().padEnd(9)} ${d.metric}: ${d.detail}`);

    console.log(`\ncost per organic signup: NOT COMPUTABLE`);
    if ('unavailable' in snapshot.costPerOrganicSignup) {
      console.log(`  ${snapshot.costPerOrganicSignup.reason}`);
    }
    console.log(`\nwrote ${OUT}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
