import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COLLECTIONS,
  MIN_COLLECTION_ENTRIES,
  isIndexable,
  listableCategories,
  publications,
  publishableCollections,
} from '@nevarro/catalog';

/**
 * WHY THIS FILE EXISTS
 * ────────────────────
 * E3 asks for the shortfall to be reported rather than left implicit: which
 * categories cannot support a collection, and how many they had. `collectionShortfall`
 * already answers that for a collection someone has written; nothing answered it
 * for the categories nobody has written one for, which is the more useful half —
 * it is the list of what to build next and what not to bother with.
 *
 * It lives in the test suite rather than in a standalone script for a practical
 * reason: `@nevarro/catalog` exports TypeScript, and `apps/web` has no TS runner
 * on its own (no `tsx`, no `vite-node`) while it does have vitest. Putting it
 * here means the numbers come from the same import the pages use, with no new
 * dependency and no second definition of "indexable" to drift.
 *
 * Regenerate the table in `followups/collections-maintenance.md` with:
 *
 *   COLLECTION_COVERAGE_OUT=/tmp/collection-coverage.txt \
 *     pnpm --filter @nevarro/web exec vitest run tests/collection-coverage.test.ts
 *
 * It writes to a FILE rather than stdout, and that is not a style choice: vitest
 * captures `console.log` from a test and the default reporter does not print it,
 * so a report written that way is silently empty. Same reason
 * `apps/api/scripts/seo-numbers.ts` writes its numbers to a file — the prose is
 * written from the artifact, not from a terminal scrollback. Opt-in, so the
 * normal suite neither prints nor writes anything.
 */

interface CategoryCoverage {
  category: string;
  total: number;
  indexable: number;
  eligible: boolean;
}

function coverage(): CategoryCoverage[] {
  return listableCategories()
    .map((category) => {
      const members = publications.filter((p) => p.category === category);
      const indexable = members.filter(isIndexable).length;
      return {
        category,
        total: members.length,
        indexable,
        // A collection needs MIN_COLLECTION_ENTRIES entries, and every entry has
        // to be indexable — so the constraint is the indexable count, never the
        // raw membership. `crypto` holds 47 publications and can support nothing.
        eligible: indexable >= MIN_COLLECTION_ENTRIES,
      };
    })
    .sort((a, b) => b.indexable - a.indexable);
}

describe('collection coverage', () => {
  const rows = coverage();

  it('counts the same publications the pages do', () => {
    // Guard the guard. If `listableCategories()` or `isIndexable` changed shape,
    // every number below would still print — just wrongly — and the followup
    // would record a table nobody could reproduce.
    expect(rows.length).toBeGreaterThan(10);
    const counted = rows.reduce((n, r) => n + r.indexable, 0);
    const everyIndexable = publications.filter(isIndexable).length;
    // Not equal: publications in categories too small to be listable, and in
    // `uncategorized`, are indexable but have no category page. The table must
    // never claim to cover more than it does.
    expect(counted).toBeLessThanOrEqual(everyIndexable);
    expect(counted).toBeGreaterThan(0);
  });

  it('never publishes a collection a category cannot support', () => {
    // The one thing here that is genuinely a bug rather than a to-do. A
    // collection is allowed to draw across categories, so this checks the
    // published lists against their own entries rather than against a category
    // count — the entries are what the reader sees.
    for (const c of publishableCollections()) {
      const entries = c.entries.filter((e) => {
        const p = publications.find((x) => x.slug === e.slug);
        return p && isIndexable(p);
      });
      expect(
        entries.length,
        `${c.slug} publishes with ${entries.length} usable entries`,
      ).toBeGreaterThanOrEqual(MIN_COLLECTION_ENTRIES);
    }
  });

  it('reports the shortfall', () => {
    const eligible = rows.filter((r) => r.eligible);
    const short = rows.filter((r) => !r.eligible);

    // The shortfall case has to exist for this report to mean anything. If every
    // category became eligible, this file would be reporting nothing and should
    // be reconsidered rather than left quietly passing.
    expect(short.length, 'no category falls short — is this report still needed?').toBeGreaterThan(
      0,
    );
    expect(eligible.length).toBeGreaterThanOrEqual(publishableCollections().length);

    const out = process.env.COLLECTION_COVERAGE_OUT;
    if (!out) return;

    const line = (r: CategoryCoverage) =>
      `  ${r.category.padEnd(14)} ${String(r.indexable).padStart(3)} indexable of ${String(r.total).padStart(3)}`;
    writeFileSync(
      out,
      [
        `threshold: ${MIN_COLLECTION_ENTRIES} indexable publications`,
        `collections defined: ${COLLECTIONS.length}, published: ${publishableCollections().length}`,
        '',
        `CAN SUPPORT A COLLECTION (${eligible.length})`,
        ...eligible.map(line),
        '',
        `FALL SHORT (${short.length} of ${rows.length})`,
        ...short.map(line),
        '',
      ].join('\n'),
    );
  });
});
