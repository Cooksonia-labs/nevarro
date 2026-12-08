import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deriveServiceState, hasPathForReader } from '../src/services/capability/service-state.js';

/**
 * The invariant, as a gate: **no catalogued publication is a dead end.**
 *
 * `hasPathForReader(state)` is `state !== 'NEEDS_RECIPE'`, so "every publication
 * has a route a reader can finish" is exactly "nothing derives NEEDS_RECIPE".
 * `deriveServiceState` returns `ASSISTED` (or `ASSISTED_PAID`) whenever there is
 * a page we can open with the reader's alias ready — no recipe required — so the
 * whole claim reduces to one checkable fact about the catalogue: does every row
 * carry a URL?
 *
 * Today all 237 do. That is worth holding, because the failure is silent: a new
 * entry added without `signup_url` derives NEEDS_RECIPE, and the only symptom is
 * one reader eventually meeting a publication nothing can do anything with.
 *
 * ## What this does NOT claim
 *
 * That 237 rows have a route is not that 237 rows are automated. Automated
 * coverage is a separate, smaller, separately-earned number, and conflating the
 * two is the over-claim this project has corrected repeatedly. `ASSISTED` means
 * a reader finishes it themselves in about ten seconds — a real route, and not
 * the same thing as us doing it for them.
 */

const CATALOG = fileURLToPath(
  new URL('../../../services/search/data/seed_newsletters.json', import.meta.url),
);

interface CatalogEntry {
  domain?: string;
  name?: string;
  signup_url?: string;
  paid?: boolean;
  plans?: unknown[];
}

const entries: CatalogEntry[] = JSON.parse(readFileSync(CATALOG, 'utf8'));

/** Mirrors `backfill-source-paid.ts`: an explicit flag, or any priced plan. */
const isPaid = (e: CatalogEntry) => Boolean(e.paid) || (e.plans?.length ?? 0) > 0;

/**
 * The worst case a real row can be in: no feed worth reading and no recipe.
 * `signup_recipes` is empty in every environment, so this is not a pessimistic
 * hypothetical — it is what production actually derives from today.
 */
const worstCase = { feedState: 'NONE' as const, recipe: null };

/**
 * Calls `deriveServiceState` directly rather than the source-shaped wrapper.
 *
 * This is a rule test over the catalogue — the same category as the others that
 * vary one axis at a time — and the single-entry-point guard scopes itself to
 * `src/` and `scripts/` for exactly that reason. It also keeps this file
 * independent of merge order.
 */
function routeFor(e: CatalogEntry) {
  return deriveServiceState({
    ...worstCase,
    hasSignupUrl: Boolean(e.signup_url),
    paid: isPaid(e),
  });
}

describe('no catalogued publication is a dead end', () => {
  it('has a catalogue to check', () => {
    // A zero-length corpus would make every assertion below vacuously true, and
    // "found nothing" is what reading the wrong path produces.
    expect(entries.length).toBeGreaterThan(200);
  });

  it('gives every single row a route, even with no feed and no recipe', () => {
    const routeless = entries
      .filter((e) => !hasPathForReader(routeFor(e)))
      .map((e) => e.domain ?? e.name ?? '(unnamed)');

    // Named, not counted: if this ever fails, the failure message is the
    // worklist.
    expect(routeless).toEqual([]);
  });

  it('routes the nine that charge to the paid handoff, not the ordinary one', () => {
    const paid = entries.filter(isPaid);
    expect(paid.length).toBeGreaterThan(0);

    for (const e of paid) {
      expect(routeFor(e)).toBe('ASSISTED_PAID');
    }
  });

  it('would notice a new row added without a URL', () => {
    // The guard has to be able to fail. A catalogue where every row happens to
    // pass proves nothing unless the same rule rejects one that should not.
    const state = deriveServiceState({ ...worstCase, hasSignupUrl: false, paid: false });
    expect(state).toBe('NEEDS_RECIPE');
    expect(hasPathForReader(state)).toBe(false);
  });

  it('does not mistake a route for automation', () => {
    // `ASSISTED` is a reader finishing it themselves. It must not read as
    // "served" anywhere, or the coverage number quietly doubles.
    const state = deriveServiceState({ ...worstCase, hasSignupUrl: true, paid: false });
    expect(state).toBe('ASSISTED');
    expect(hasPathForReader(state)).toBe(true);
  });
});
