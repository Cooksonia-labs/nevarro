import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CatalogSubscription,
  EntitySearchResponse,
  EntitySearchResult,
  NewsletterRegion,
  NewsletterSearchResponse,
  NewsletterSearchResult,
  WebNewsletterSearchResponse,
} from '@nevarro/api-client';

/**
 * Talks to the Python search service (the "Add new" discovery tab). It's a
 * separate origin from the Node API, so we hit it directly with credentials so
 * the shared `flimsi_session` cookie rides along for the service to verify.
 *
 * This package is platform-agnostic (web / mobile / extension), so it does NOT
 * read Vite env itself — the consumer passes the service URL via `baseUrl`
 * (the web app sources it from VITE_SEARCH_URL). Falls back to the local
 * uvicorn port for dev convenience.
 */
export interface UseNewsletterSearchOptions {
  /** Override the fetch impl (tests). */
  fetchImpl?: typeof fetch;
  /** Base URL of the search service (consumers read it from their build env). */
  baseUrl: string;
  /** Restrict results to a single region (e.g. "India"); omit for everywhere. */
  region?: string | undefined;
}

/**
 * How many catalog results the authed discover panel asks for.
 *
 * Was 200, which is neither what the panel renders nor a number any human
 * scrolls to — it was just "everything". It also has to travel the wire and be
 * validated into 200 Pydantic models per request. Sixty is well past the fold
 * and still a page the client can hold without virtualizing.
 *
 * Note this no longer controls the live leg's cost: the service caps what it
 * asks the upstream for separately (`DISCOVER_LIVE_BLEND_LIMIT`), because that
 * number is a pagination stopping condition rather than a page size.
 */
export const DISCOVER_LIMIT = 60;

async function fetchDiscover(
  query: string,
  opts: UseNewsletterSearchOptions,
  signal?: AbortSignal,
): Promise<NewsletterSearchResult[]> {
  const base = opts.baseUrl;
  const doFetch = opts.fetchImpl ?? fetch;
  let url = `${base}/discover?q=${encodeURIComponent(query)}&limit=${DISCOVER_LIMIT}`;
  if (opts.region) url += `&region=${encodeURIComponent(opts.region)}`;
  // `?? null` rather than passing `signal` through: the package builds with
  // `exactOptionalPropertyTypes`, under which `AbortSignal | undefined` is not
  // assignable to RequestInit's `AbortSignal | null`.
  const res = await doFetch(url, { credentials: 'include', signal: signal ?? null });
  if (!res.ok) {
    throw new Error(`search failed: ${res.status}`);
  }
  const body = (await res.json()) as NewsletterSearchResponse;
  return body.results;
}

export function newsletterSearchQueryKey(query: string, region?: string) {
  return ['newsletter-search', query, region ?? ''] as const;
}

export function useNewsletterSearch(query: string, options: UseNewsletterSearchOptions) {
  const trimmed = query.trim();
  return useQuery<NewsletterSearchResult[]>({
    queryKey: newsletterSearchQueryKey(trimmed, options.region),
    queryFn: ({ signal }) => fetchDiscover(trimmed, options, signal),
    enabled: trimmed.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

/**
 * How many results the landing demo asks for.
 *
 * Sent explicitly rather than relying on the server default, because the number
 * is a **latency** control: the service's live leg pages Substack ~20 at a time
 * and keeps going until it has `limit`, so a large limit costs sequential
 * upstream round trips. Twelve fits in one page. The server clamps to its own
 * `PUBLIC_DISCOVER_MAX_RESULTS` regardless, so drift here is harmless — this is
 * about the request describing what the page actually renders.
 */
export const PUBLIC_DISCOVER_LIMIT = 12;

/**
 * Anonymous landing-page demo search — hits /discover/public with NO
 * credentials (there's no session yet). The endpoint is rate-limited and caps
 * its own result count; `retry: false` so a sleeping service fails fast to the
 * demo's quiet fallback instead of spinning.
 *
 * Returns the whole envelope, not just `results`, so callers can tell an empty
 * list caused by a failed live leg (`liveStatus !== 'ok'`) apart from a genuine
 * no-match. Rendering the first as "no newsletters match" is a lie.
 */
export function usePublicNewsletterSearch(query: string, options: UseNewsletterSearchOptions) {
  const trimmed = query.trim();
  return useQuery<NewsletterSearchResponse>({
    queryKey: ['public-newsletter-search', trimmed],
    queryFn: async () => {
      const base = options.baseUrl;
      const doFetch = options.fetchImpl ?? fetch;
      const res = await doFetch(
        `${base}/discover/public?q=${encodeURIComponent(trimmed)}&limit=${PUBLIC_DISCOVER_LIMIT}`,
      );
      if (!res.ok) throw new Error(`public search failed: ${res.status}`);
      return (await res.json()) as NewsletterSearchResponse;
    },
    enabled: trimmed.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * Internal newsletter search over ingested editions (the search service's
 * /search/web, backed by Typesense). Surfaces newsletters by what their editions
 * are about — complementing the curated catalog search. Separate query so a web
 * call only fires per search, not per keystroke beyond the shared debounce, and
 * the catalog stays instant.
 */
export function useWebNewsletterSearch(query: string, options: UseNewsletterSearchOptions) {
  const trimmed = query.trim();
  return useQuery<WebNewsletterSearchResponse>({
    queryKey: ['web-newsletter-search', trimmed],
    queryFn: async ({ signal }) => {
      const base = options.baseUrl;
      const doFetch = options.fetchImpl ?? fetch;
      const res = await doFetch(`${base}/search/web?q=${encodeURIComponent(trimmed)}`, {
        credentials: 'include',
        signal,
      });
      if (!res.ok) throw new Error(`web search failed: ${res.status}`);
      return (await res.json()) as WebNewsletterSearchResponse;
    },
    enabled: trimmed.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

/**
 * Top creators, no query (the search service's /creators/popular) — what the
 * Discover space leads with before anyone has typed anything.
 *
 * Deliberately not `useEntitySearch('')`: /search requires a query, so there is
 * no query that means "show me the popular ones". Ranked server-side by combined
 * readership; `score` carries that reach rather than a relevance score.
 */
export function usePopularCreators(options: UseNewsletterSearchOptions & { limit?: number }) {
  const limit = options.limit ?? 24;
  return useQuery<EntitySearchResult[]>({
    queryKey: ['popular-creators', limit],
    queryFn: async () => {
      const doFetch = options.fetchImpl ?? fetch;
      const res = await doFetch(`${options.baseUrl}/creators/popular?limit=${limit}`, {
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`popular creators failed: ${res.status}`);
      return ((await res.json()) as EntitySearchResponse).results;
    },
    staleTime: 10 * 60_000,
  });
}

/**
 * One creator by id (the search service's `/creators/{id}`) — what the creator
 * page renders.
 *
 * Deliberately not `useEntitySearch(name)`: a name is not a key. Two creators
 * can share one, a rename changes it, and the search would have to be re-ranked
 * and then guessed at to find the row the URL meant. The id is the same slug the
 * cards already carry, so a link is exact and a pasted URL resolves.
 *
 * `retry: false` — a 404 here means "no such creator", which retrying cannot
 * change, and the page has a name-search fallback to run instead.
 */
export function useCreator(
  id: string | undefined,
  options: UseNewsletterSearchOptions & { enabled?: boolean },
) {
  return useQuery<EntitySearchResult>({
    queryKey: ['creator', id],
    queryFn: async ({ signal }) => {
      const doFetch = options.fetchImpl ?? fetch;
      const res = await doFetch(`${options.baseUrl}/creators/${encodeURIComponent(id ?? '')}`, {
        credentials: 'include',
        signal,
      });
      if (!res.ok) throw new Error(`creator failed: ${res.status}`);
      return (await res.json()) as EntitySearchResult;
    },
    enabled: (options.enabled ?? true) && Boolean(id),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * Entity search (the search service's /search): resolves a query to creators +
 * publications with their connections — bio, socials, the creator's publications,
 * recent content, and related creators. Its own query so it fires per search and
 * the entity-first section can render as soon as it resolves.
 */
export function useEntitySearch(query: string, options: UseNewsletterSearchOptions) {
  const trimmed = query.trim();
  return useQuery<EntitySearchResult[]>({
    queryKey: ['entity-search', trimmed],
    queryFn: async ({ signal }) => {
      const base = options.baseUrl;
      const doFetch = options.fetchImpl ?? fetch;
      const res = await doFetch(`${base}/search?q=${encodeURIComponent(trimmed)}&limit=30`, {
        credentials: 'include',
        signal,
      });
      if (!res.ok) throw new Error(`entity search failed: ${res.status}`);
      return ((await res.json()) as EntitySearchResponse).results;
    },
    enabled: trimmed.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

/** The discovery regions (with counts) for the filter chips. */
export function useNewsletterRegions(options: UseNewsletterSearchOptions) {
  const base = options.baseUrl;
  const doFetch = options.fetchImpl ?? fetch;
  return useQuery<NewsletterRegion[]>({
    queryKey: ['newsletter-regions'],
    queryFn: async () => {
      const res = await doFetch(`${base}/regions`, { credentials: 'include' });
      if (!res.ok) throw new Error(`regions failed: ${res.status}`);
      return (await res.json()) as NewsletterRegion[];
    },
    staleTime: 5 * 60_000,
  });
}

/**
 * What to subscribe to: a catalog newsletter is just its `id`; a live web-search
 * result also carries its metadata so the service can remember it (it isn't in
 * the curated catalog). Either way it becomes a first-class subscription.
 */
export interface SubscribeInput {
  id: string;
  web?: { name: string; domain: string; url: string };
  /** Paid plan the user picked in the payment portal — recorded as the cost. */
  plan?: { priceCents: number; period: string };
}

async function postSubscribe(
  input: SubscribeInput,
  opts: UseNewsletterSearchOptions,
): Promise<void> {
  const base = opts.baseUrl;
  const doFetch = opts.fetchImpl ?? fetch;
  const body: Record<string, unknown> = input.web
    ? {
        newsletter_id: input.id,
        name: input.web.name,
        domain: input.web.domain,
        url: input.web.url,
      }
    : { newsletter_id: input.id };
  if (input.plan) {
    body.price_cents = input.plan.priceCents;
    body.period = input.plan.period;
  }
  const res = await doFetch(`${base}/subscribe`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`/subscribe failed: ${res.status}`);
  }
}

async function postUnsubscribe(
  newsletterId: string,
  opts: UseNewsletterSearchOptions,
): Promise<void> {
  const base = opts.baseUrl;
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${base}/unsubscribe`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newsletter_id: newsletterId }),
  });
  if (!res.ok) {
    throw new Error(`/unsubscribe failed: ${res.status}`);
  }
}

export function catalogSubscriptionsQueryKey() {
  return ['catalog-subscriptions'] as const;
}

/**
 * The user's catalog subscriptions (newsletters followed via discovery), for the
 * Subscriptions page's "Following" section. Reads the search service directly.
 */
export function useCatalogSubscriptions(
  options: UseNewsletterSearchOptions & { enabled?: boolean },
) {
  const base = options.baseUrl;
  const doFetch = options.fetchImpl ?? fetch;
  return useQuery<CatalogSubscription[]>({
    queryKey: catalogSubscriptionsQueryKey(),
    queryFn: async () => {
      const res = await doFetch(`${base}/subscriptions`, { credentials: 'include' });
      if (!res.ok) throw new Error(`subscriptions failed: ${res.status}`);
      return (await res.json()) as CatalogSubscription[];
    },
    enabled: options.enabled ?? true,
    staleTime: 30_000,
  });
}

/**
 * Subscribe / unsubscribe a catalog newsletter (the "memory"). On success the
 * subscribed badge has to update — but that is a one-field change to one row.
 *
 * This used to `invalidateQueries(['newsletter-search'])`, which refetches every
 * cached discover query. Each of those re-runs the service's live upstream leg,
 * so a single Subscribe click cost a full re-search — and because the mutation's
 * `isPending` is threaded into every card, the whole list went busy while it
 * happened. The badge is now written straight into the cache instead: same
 * visible result, no network at all.
 *
 * `/subscriptions` is still invalidated, because that list genuinely gained or
 * lost a member and its shape is not derivable from here.
 */
function setSubscribedInSearchCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  newsletterId: string,
  subscribed: boolean,
) {
  queryClient.setQueriesData<NewsletterSearchResult[]>(
    { queryKey: ['newsletter-search'] },
    (rows) => {
      if (!rows?.some((r) => r.id === newsletterId && r.subscribed !== subscribed)) {
        return rows;
      }
      return rows.map((r) => (r.id === newsletterId ? { ...r, subscribed } : r));
    },
  );
}

export function useNewsletterSubscription(options: UseNewsletterSearchOptions) {
  const queryClient = useQueryClient();

  const subscribe = useMutation<void, Error, SubscribeInput>({
    mutationFn: (input) => postSubscribe(input, options),
    onSuccess: (_data, input) => {
      setSubscribedInSearchCaches(queryClient, input.id, true);
      queryClient.invalidateQueries({ queryKey: catalogSubscriptionsQueryKey() });
    },
  });
  const unsubscribe = useMutation<void, Error, string>({
    mutationFn: (newsletterId) => postUnsubscribe(newsletterId, options),
    onSuccess: (_data, newsletterId) => {
      setSubscribedInSearchCaches(queryClient, newsletterId, false);
      queryClient.invalidateQueries({ queryKey: catalogSubscriptionsQueryKey() });
    },
  });
  return { subscribe, unsubscribe };
}
