import type { Config } from '../../config.js';

/**
 * What the world is talking about, as a score per newsletter category.
 *
 * ## Why the recommender needed this
 *
 * `hybrid-ranker.ts` scored candidates from collaborative filtering, category
 * affinity, editorial picks and global popularity — and nothing in that list
 * knows anything about the outside world. Two of the four are also structurally
 * dead on a young install: CF needs co-subscribers to find neighbours, and
 * `popularSenders` ranks by subscriber count. With one account both return
 * nothing useful, so Discover was the editor's picks plus the topics ticked at
 * onboarding, and it said the same thing every week.
 *
 * A trend signal is the one input that works with a single user.
 *
 * ## Fails closed, loudly enough to notice
 *
 * The digest is computed by the search service (`services/search/app/trending.py`,
 * which reads public trend feeds and scores our own categories against them).
 * Here it is **entirely best-effort**: an unset `SEARCH_SERVICE_URL`, a down
 * service, a timeout, a stale digest or a malformed body all produce an empty map
 * and therefore a `trend` contribution of exactly **0** for every candidate.
 *
 * A stale or unavailable digest must never be treated as "nothing is trending".
 * `/trending` reports `status` precisely so the two stay distinguishable, and
 * anything other than `ok` is discarded here — quietly degrading to a flat signal
 * is how the sibling logo sweep hid a real failure in production for eight days.
 */

/** Short: recommendations are on a request path and trends are a garnish. */
const TRENDS_TIMEOUT_MS = 1500;

/** Guard against a pathological payload becoming a huge scoring loop. */
const MAX_CATEGORIES = 40;

export interface TrendsDeps {
  config: Config;
  fetchImpl?: typeof fetch;
}

/** `{category: 0..1}`. Empty means no signal, which must score zero. */
export type TrendScores = ReadonlyMap<string, number>;

export const NO_TRENDS: TrendScores = new Map();

interface TrendingBody {
  status?: unknown;
  categories?: unknown;
}

/**
 * The current trend scores, or an empty map.
 *
 * Public + unauthenticated on the search service (it exposes public headlines and
 * our own category names, nothing about any reader), so unlike `searchCatalog`
 * this needs no session bridge token.
 */
export async function fetchTrendScores(deps: TrendsDeps): Promise<TrendScores> {
  const baseUrl = deps.config.SEARCH_SERVICE_URL;
  if (!baseUrl) return NO_TRENDS;

  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRENDS_TIMEOUT_MS);
  try {
    const res = await fetchImpl(new URL('/trending', baseUrl).toString(), {
      signal: controller.signal,
    });
    if (!res.ok) return NO_TRENDS;
    const body = (await res.json()) as TrendingBody;
    // `stale` and `unavailable` are both "we do not know what is trending".
    if (body.status !== 'ok') return NO_TRENDS;
    return parseTrendScores(body.categories);
  } catch {
    return NO_TRENDS;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validate a `categories` payload into a score map. Exported for tests, and
 * because this is the only place that decides what a well-formed score is.
 */
export function parseTrendScores(raw: unknown): TrendScores {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return NO_TRENDS;
  const out = new Map<string, number>();
  for (const [category, value] of Object.entries(raw as Record<string, unknown>)) {
    if (out.size >= MAX_CATEGORIES) break;
    const key = category.trim().toLowerCase();
    // Clamp rather than trust. This crosses a service boundary, and a score of
    // 1e9 would not just outrank taste, it would erase it.
    if (key && typeof value === 'number' && Number.isFinite(value) && value > 0) {
      out.set(key, Math.min(value, 1));
    }
  }
  return out;
}

/** How trending a candidate's category is, 0..1. Unknown category scores 0. */
export function trendScoreFor(candidate: { category: string | null }, trends: TrendScores): number {
  if (!candidate.category) return 0;
  return trends.get(candidate.category.trim().toLowerCase()) ?? 0;
}
