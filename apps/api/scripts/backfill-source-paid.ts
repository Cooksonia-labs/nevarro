/**
 * Copy the two catalogue facts the Node side cannot derive: whether a
 * publication charges, and where a reader signs up.
 *
 * `NewsletterSource.paid` decides whether we ever submit a publisher's form.
 * The fact lives in the search catalog (`seed_newsletters.json`), which the Node
 * side never reads at runtime — the browser fetches it from the Python service
 * and only the chosen plan's price ever crosses to us, as `costCents`. So the
 * column has to be populated out of band, once, and then kept current by the
 * subscribe path (`upsertSource` raises it when a client knows).
 *
 * ## And the signup URL, which decides whether there is a route at all
 *
 * `NewsletterSource.signupUrl` is what makes `ASSISTED` reachable — it is the
 * page we open for the reader with their alias ready. Without it
 * `deriveServiceState` returns `NEEDS_RECIPE`, the status modal has no handoff
 * link, and the reader is left with a Close button. That is the only genuine
 * dead end the product has.
 *
 * Nothing filled it from the catalogue. `backfill-newsletter-sources.ts` sets it
 * only from stack items; the rows it creates from existing *senders* get none,
 * and neither other backfill writes it. So sender-derived rows sat at
 * `signupUrl = null` and therefore at `NEEDS_RECIPE` — which is exactly the
 * state all 21 production rows were measured in. Running the capability backfill
 * alone would not have moved them, because the fact it needs was never there.
 *
 * The catalogue has a `signup_url` for all 237 entries, so this is a copy, not a
 * discovery.
 *
 * Dry-run by default; `--apply` writes. Same shape as `backfill-capability.ts`.
 *
 *   pnpm --filter @nevarro/api exec tsx scripts/backfill-source-paid.ts
 *   pnpm --filter @nevarro/api exec tsx scripts/backfill-source-paid.ts -- --apply
 *
 * ## Only ever raises the flag, only ever fills a gap
 *
 * A publication missing from the catalog, or one whose entry has since lost its
 * `paid`, is left alone rather than cleared. Clearing would silently un-gate a
 * paywall we already knew about, and the cost of a wrong `false` (we submit a
 * form we should not have) is far worse than a stale `true` (a reader is offered
 * a handoff for something that turned out to be free).
 *
 * The signup URL is written **only where the row has none**. A URL already on a
 * row was observed or curated for that publication; the catalogue's is a
 * reasonable default and must not overwrite something better. Same fill-don't-
 * erase rule `upsertSource` applies.
 */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { indexSignupUrls, planSignupUrlFill } from '../src/services/sources/catalog-fill.js';

const CATALOG = fileURLToPath(
  new URL('../../../services/search/data/seed_newsletters.json', import.meta.url),
);

interface CatalogEntry {
  domain?: string;
  name?: string;
  signup_url?: string;
  paid?: boolean;
  plans?: Array<{ priceCents?: number; price_cents?: number; period?: string }>;
}

/**
 * The same rule the Python catalog applies (`catalog.py`): an explicit `paid`
 * flag, or the presence of any plan. Priced plans imply a price.
 */
function isPaid(entry: CatalogEntry): boolean {
  return Boolean(entry.paid) || (entry.plans?.length ?? 0) > 0;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient();

  try {
    const entries: CatalogEntry[] = JSON.parse(readFileSync(CATALOG, 'utf8'));
    const paidDomains = entries
      .filter((e) => e.domain && isPaid(e))
      .map((e) => e.domain!.toLowerCase());

    console.log(`catalog: ${entries.length} entries, ${paidDomains.length} paid`);
    if (!apply) console.log('DRY RUN — pass --apply to write\n');

    const rows = await prisma.newsletterSource.findMany({
      where: { domain: { in: paidDomains } },
      select: { id: true, domain: true, paid: true },
    });

    const toRaise = rows.filter((r) => !r.paid);
    console.log(`${rows.length} of those have a source row; ${toRaise.length} need raising`);
    for (const r of toRaise) console.log(`   ${r.domain}`);

    const missing = paidDomains.filter((d) => !rows.some((r) => r.domain === d));
    if (missing.length > 0) {
      // Expected, not an error: a source row is created on first subscribe, so a
      // publication nobody has tapped yet simply has none. `upsertSource` will
      // set `paid` at that moment from the client's own catalog read.
      console.log(`\n${missing.length} paid publications have no source row yet (expected):`);
      for (const d of missing) console.log(`   ${d}`);
    }

    if (apply && toRaise.length > 0) {
      const res = await prisma.newsletterSource.updateMany({
        where: { id: { in: toRaise.map((r) => r.id) } },
        data: { paid: true },
      });
      console.log(`\nraised paid on ${res.count} sources`);
    }

    // ---- signup URLs -------------------------------------------------------
    //
    // Every row without one is a reader with no route: no handoff link in the
    // status modal, and `deriveServiceState` returns NEEDS_RECIPE.
    const signupUrls = indexSignupUrls(entries);

    const routeless = await prisma.newsletterSource.findMany({
      where: { signupUrl: null },
      select: { id: true, domain: true },
    });

    const { fillable, unknown } = planSignupUrlFill(signupUrls, routeless);

    console.log(`\n${routeless.length} sources have no signup URL`);
    console.log(`   ${fillable.length} are in the catalogue and can be filled`);
    for (const r of fillable) console.log(`      ${r.domain} -> ${r.signupUrl}`);

    if (unknown.length > 0) {
      // Named, not just counted. These are the only rows that stay a genuine
      // dead end after this runs, so they are the backlog — not a rounding
      // error to be summarised away.
      console.log(`   ${unknown.length} are NOT in the catalogue and stay routeless:`);
      for (const r of unknown) console.log(`      ${r.domain}`);
    }

    if (apply && fillable.length > 0) {
      let filled = 0;
      for (const r of fillable) {
        // One row at a time because each takes a different value, and guarded on
        // `signupUrl: null` again so a concurrent subscribe that just set a real
        // one wins over this default.
        const res = await prisma.newsletterSource.updateMany({
          where: { id: r.id, signupUrl: null },
          data: { signupUrl: r.signupUrl },
        });
        filled += res.count;
      }
      console.log(`\nfilled signupUrl on ${filled} sources`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
