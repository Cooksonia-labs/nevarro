/**
 * Copying catalogue facts onto source rows, decided as a pure function.
 *
 * The two facts a `NewsletterSource` row cannot derive for itself live in the
 * search catalogue (`seed_newsletters.json`), which the Node side never reads at
 * runtime: whether a publication charges, and where a reader signs up.
 *
 * The second is the one that decides whether a reader has a route at all.
 * `NewsletterSource.signupUrl` is what makes `ASSISTED` reachable — it is the
 * page we open with their alias ready. Without it `deriveServiceState` returns
 * `NEEDS_RECIPE`, the status modal has no handoff link, and the reader gets a
 * Close button. That is the only genuine dead end the product has.
 *
 * This lives in `src/` rather than beside the backfill script because
 * `apps/api/tsconfig.json` includes only `src/**` — logic left in `scripts/` is
 * neither typechecked by `pnpm typecheck` nor reachable from a test, and this
 * decides whether readers have a route.
 */

/** The shape a source row needs to present to be considered. */
export interface RoutelessRow {
  id: string;
  domain: string;
}

export interface SignupUrlFill {
  id: string;
  domain: string;
  signupUrl: string;
}

export interface FillPlan {
  /** Rows we hold a catalogue URL for. */
  fillable: SignupUrlFill[];
  /**
   * Rows with no URL and no catalogue entry. **The backlog**, and the only rows
   * that remain a genuine dead end after the fill runs — named rather than
   * counted so they can be worked, not summarised away.
   */
  unknown: RoutelessRow[];
}

/** Catalogue entries, as they appear in `seed_newsletters.json`. */
export interface CatalogEntryLike {
  domain?: string | undefined;
  signup_url?: string | undefined;
}

/**
 * Domain → signup URL, lowercased.
 *
 * Entries without both are skipped rather than mapped to a blank: an empty
 * string would satisfy a `null` check downstream and write a URL that opens
 * nothing, which is worse than leaving the row honestly routeless.
 */
export function indexSignupUrls(entries: readonly CatalogEntryLike[]): Map<string, string> {
  const byDomain = new Map<string, string>();
  for (const entry of entries) {
    const domain = entry.domain?.trim().toLowerCase();
    const url = entry.signup_url?.trim();
    if (!domain || !url) continue;
    byDomain.set(domain, url);
  }
  return byDomain;
}

/**
 * Split rows with no signup URL into those the catalogue can answer for and
 * those it cannot.
 *
 * Deliberately decides nothing about rows that already have a URL — the caller
 * queries for `signupUrl: null`. A URL already on a row was observed or curated
 * for that publication; the catalogue's is a reasonable default and must never
 * overwrite something better. Same fill-don't-erase rule `upsertSource` applies.
 */
export function planSignupUrlFill(
  signupUrls: ReadonlyMap<string, string>,
  routeless: readonly RoutelessRow[],
): FillPlan {
  const fillable: SignupUrlFill[] = [];
  const unknown: RoutelessRow[] = [];

  for (const row of routeless) {
    const url = signupUrls.get(row.domain.trim().toLowerCase());
    if (url) fillable.push({ id: row.id, domain: row.domain, signupUrl: url });
    else unknown.push(row);
  }

  return { fillable, unknown };
}
