/**
 * Catalog search for Ask's Discover mode.
 *
 * Discover asks "what newsletters could I subscribe to?", and until now it
 * answered from the **edition index** — the Typesense collection of editions
 * Nevarro has already received, filtered to `discoverable`. That makes coverage
 * accidental: a newsletter only appears if we happen to have ingested an edition
 * of it, so "find me cooking newsletters" surfaces whatever cooking-ish edition
 * is in the index rather than what the catalog knows exists. It also carries no
 * popularity signal, so there is no honest way to order "the best ones".
 *
 * The catalog is the set the Discover *space* searches, and it already has all
 * of it: readership, paid/free with plan prices, category, description, and
 * whether this reader already subscribes.
 *
 * Auth reuses the bridge `services/subscriptions/provider-signup.ts` established
 * — mint a short-lived session token for the user and present it as the same
 * cookie the Python service already verifies (`app/auth.py: require_session`,
 * shared `jwt_secret`). Nothing new to configure, and results stay per-user, so
 * `subscribed` is true for the reader who asked rather than for nobody.
 *
 * **Entirely best-effort.** An unset `SEARCH_SERVICE_URL`, a down service, a
 * timeout, a non-2xx or a malformed body all resolve to `null`, and the caller
 * falls back to the edition index. Discover must never get *worse* than it was,
 * and must never break the answer stream.
 */
import type { Config } from '../../config.js';
import { signSession } from '../../utils/tokens.js';

/** Long enough for a cold catalog query, short enough not to stall an answer. */
const CATALOG_TIMEOUT_MS = 6_000;

/** The bridge token exists for one request. */
const BRIDGE_TOKEN_TTL = '2m';

/** One newsletter the reader could subscribe to. Mirrors the service's `NewsletterResult`. */
export interface CatalogNewsletter {
  id: string;
  name: string;
  domain: string;
  signupUrl: string | null;
  category: string | null;
  description: string | null;
  /** Readership, when the catalog knows it. Shown, never used to re-rank. */
  subscribers: number | null;
  paid: boolean;
  /** Catalog relevance for this query. Orders the model's context. */
  score: number;
  /** Whether *this* reader already subscribes — the token is minted for them. */
  subscribed: boolean;
  /** `catalog` when the curated catalog resolves the id; `web` for a live hit. */
  source: 'catalog' | 'web';
  /** Catalog-only enrichment; absent on web hits, rendered conditionally. */
  hot: boolean;
  founded: string | null;
  author: string | null;
  /** Cheapest-first is the caller's business; this is the raw list. */
  plans: { label: string | null; priceCents: number; period: string | null; url: string | null }[];
}

export interface CatalogSearchDeps {
  config: Config;
  fetchImpl?: typeof fetch;
}

export type CatalogSearcher = (params: {
  query: string;
  userId: string;
  limit: number;
}) => Promise<CatalogNewsletter[] | null>;

function toNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** One raw result → our shape, defensively. A field the service stops sending must not throw. */
function toCatalogNewsletter(raw: unknown): CatalogNewsletter | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = toStringOrNull(r.id);
  const name = toStringOrNull(r.name);
  // A result we cannot identify or name is not something to offer a reader.
  if (!id || !name) return null;

  const plansRaw = Array.isArray(r.plans) ? r.plans : [];
  return {
    id,
    name,
    domain: toStringOrNull(r.domain) ?? '',
    signupUrl: toStringOrNull(r.signupUrl),
    category: toStringOrNull(r.category),
    description: toStringOrNull(r.description),
    subscribers: toNumber(r.subscribers),
    paid: r.paid === true,
    score: toNumber(r.score) ?? 0,
    subscribed: r.subscribed === true,
    source: r.source === 'web' ? 'web' : 'catalog',
    hot: r.hot === true,
    founded: toStringOrNull(r.founded),
    author: toStringOrNull(r.author),
    plans: plansRaw.flatMap((p) => {
      if (typeof p !== 'object' || p === null) return [];
      const plan = p as Record<string, unknown>;
      const priceCents = toNumber(plan.priceCents);
      if (priceCents === null) return [];
      return [
        {
          label: toStringOrNull(plan.label),
          priceCents,
          period: toStringOrNull(plan.period),
          url: toStringOrNull(plan.url),
        },
      ];
    }),
  };
}

/**
 * Search the catalog as `userId`. Resolves to `null` for every failure mode —
 * including "configured but returned nothing useful" — so the caller can fall
 * back rather than present an empty Discover.
 */
export async function searchCatalog(
  deps: CatalogSearchDeps,
  { query, userId, limit }: { query: string; userId: string; limit: number },
): Promise<CatalogNewsletter[] | null> {
  const baseUrl = deps.config.SEARCH_SERVICE_URL;
  if (!baseUrl) return null;

  const trimmed = query.trim();
  if (trimmed === '') return null;

  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CATALOG_TIMEOUT_MS);

  try {
    const token = await signSession(userId, deps.config, BRIDGE_TOKEN_TTL);
    const url = new URL('/discover', baseUrl);
    url.searchParams.set('q', trimmed);
    url.searchParams.set('limit', String(limit));

    const res = await fetchImpl(url.toString(), {
      signal: controller.signal,
      headers: { cookie: `flimsi_session=${token}` },
    });
    if (!res.ok) return null;

    const body = (await res.json()) as { results?: unknown };
    if (!Array.isArray(body.results)) return null;

    const results = body.results.flatMap((r) => {
      const parsed = toCatalogNewsletter(r);
      return parsed ? [parsed] : [];
    });
    // An empty catalog answer is indistinguishable from a misconfigured one from
    // here, and the edition index may still have something — so fall back.
    return results.length > 0 ? results : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
