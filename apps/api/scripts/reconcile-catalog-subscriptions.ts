/**
 * Reconcile `search_catalog_subscription` (owned by the Python search service)
 * with the Node `Subscription` table.
 *
 * Two stores, two purposes, no shared key — and nothing reconciles them:
 *
 *   - Node `Subscription`            keyed by `senderId` — the real inbox subscription.
 *   - `search_catalog_subscription`  keyed by `newsletter_id` (a domain) — what the
 *                                    Discover surface shows as "subscribed", the
 *                                    Following list, and alert-seeding exclusions.
 *
 * They drifted because Discover's subscribe fired two independent calls and the
 * search-side one 404'd for any publication absent from the 245-row seed catalog
 * (`followups/…`). The inbox subscription succeeded, the catalog row never
 * landed, so Discover showed real subscriptions as NOT subscribed.
 *
 *   pnpm --filter @nevarro/api exec tsx scripts/reconcile-catalog-subscriptions.ts
 *   pnpm --filter @nevarro/api exec tsx scripts/reconcile-catalog-subscriptions.ts --apply
 *
 * Dry-run by default: it prints every mapping and writes nothing. Read the list
 * before passing `--apply`.
 *
 * ---------------------------------------------------------------------------
 * THE JOIN KEY — read this before changing how the domain is obtained.
 *
 * Use `newsletter_senders.domain`. It is the domain as recorded, and it is
 * populated. Do **not** derive it from the synthetic `from_email`
 * (`feed+<slug>@discovered.flimsi.local`).
 *
 * That encoding replaces dots with hyphens, and **hyphens are legal in domain
 * names**, so the reversal is lossy and silently wrong:
 *
 *     my-newsletter.substack.com  ->  my-newsletter-substack-com
 *     my-newsletter-substack-com  ->  my.newsletter.substack.com   (WRONG)
 *
 * There is no way to tell, from the slug alone, which hyphens were dots. A
 * reversal produces a plausible-looking domain that does not exist, and writes a
 * catalog row keyed to it — which then reads back as "not subscribed" forever,
 * i.e. exactly the bug this script exists to repair. If `domain` is ever null for
 * a row, SKIP it and report it; do not guess.
 * ---------------------------------------------------------------------------
 */
import { createPrismaClient } from '../src/db.js';

/** Synthetic senders (welcome issues, web clips) are not real publications. */
const SYNTHETIC_SUFFIX = '.flimsi.local';

interface CatalogRow {
  user_id: string;
  newsletter_id: string;
  status: string;
}

async function main(): Promise<number> {
  const apply = process.argv.includes('--apply');
  const prisma = createPrismaClient();

  try {
    const subs = await prisma.subscription.findMany({
      select: {
        userId: true,
        status: true,
        sender: { select: { fromName: true, fromEmail: true, domain: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    const catalog = await prisma.$queryRawUnsafe<CatalogRow[]>(
      'SELECT user_id, newsletter_id, status FROM search_catalog_subscription',
    );

    // user -> domains, from each side.
    const wanted = new Map<string, Map<string, string>>(); // userId -> domain -> label
    const skipped: string[] = [];

    for (const s of subs) {
      const domain = s.sender.domain;
      const label = s.sender.fromName || s.sender.fromEmail;
      if (!domain) {
        // Never derive it from `from_email` — see the header. A missing domain is
        // reported for a human, not guessed at.
        skipped.push(`${label}: sender.domain is null (${s.sender.fromEmail}) — NOT derived`);
        continue;
      }
      if (domain.endsWith(SYNTHETIC_SUFFIX)) {
        skipped.push(`${label}: synthetic sender (${domain})`);
        continue;
      }
      if (s.status !== 'ACTIVE') {
        skipped.push(`${label}: subscription status=${s.status}`);
        continue;
      }
      const byUser = wanted.get(s.userId) ?? new Map<string, string>();
      byUser.set(domain, label);
      wanted.set(s.userId, byUser);
    }

    const have = new Map<string, Set<string>>();
    for (const r of catalog) {
      const set = have.get(r.user_id) ?? new Set<string>();
      set.add(r.newsletter_id);
      have.set(r.user_id, set);
    }

    const toAdd: Array<{ userId: string; domain: string; label: string }> = [];
    const toRemove: Array<{ userId: string; domain: string }> = [];

    for (const [userId, domains] of wanted) {
      const existing = have.get(userId) ?? new Set<string>();
      for (const [domain, label] of domains) {
        if (!existing.has(domain)) toAdd.push({ userId, domain, label });
      }
    }
    for (const [userId, domains] of have) {
      const w = wanted.get(userId) ?? new Map<string, string>();
      for (const domain of domains) {
        if (!w.has(domain)) toRemove.push({ userId, domain });
      }
    }

    console.log(`Node subscriptions : ${subs.length}`);
    console.log(`Catalog rows       : ${catalog.length}`);
    console.log('');
    console.log('--- mapping (from newsletter_senders.domain, NOT derived) ---');
    for (const [userId, domains] of wanted) {
      for (const [domain, label] of domains) {
        const present = (have.get(userId) ?? new Set()).has(domain);
        console.log(`  ${present ? 'ok     ' : 'ADD    '} ${label.padEnd(24)} -> ${domain}`);
      }
    }
    for (const { userId, domain } of toRemove) {
      console.log(
        `  REMOVE ${'(no Node subscription)'.padEnd(24)} -> ${domain} [user ${userId.slice(0, 8)}]`,
      );
    }
    if (skipped.length > 0) {
      console.log('');
      console.log('--- skipped ---');
      for (const s of skipped) console.log(`  ${s}`);
    }

    console.log('');
    console.log(`to add: ${toAdd.length}   to remove: ${toRemove.length}`);

    if (!apply) {
      console.log('');
      console.log(
        'DRY RUN — nothing written. Re-run with --apply once the mapping above looks right.',
      );
      return 0;
    }

    for (const { userId, domain } of toAdd) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO search_catalog_subscription (user_id, newsletter_id, status, source, created_at, updated_at)
         VALUES ($1, $2, 'subscribed', 'catalog', NOW(), NOW())
         ON CONFLICT (user_id, newsletter_id) DO UPDATE SET status = 'subscribed', updated_at = NOW()`,
        userId,
        domain,
      );
    }
    for (const { userId, domain } of toRemove) {
      await prisma.$executeRawUnsafe(
        'DELETE FROM search_catalog_subscription WHERE user_id = $1 AND newsletter_id = $2',
        userId,
        domain,
      );
    }
    console.log(`applied: +${toAdd.length} / -${toRemove.length}`);
    return 0;
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
