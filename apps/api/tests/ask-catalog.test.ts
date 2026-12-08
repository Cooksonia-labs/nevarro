import { describe, expect, it, vi } from 'vitest';
import { searchCatalog } from '../src/services/ask/catalog.js';
import type { Config } from '../src/config.js';
import { verifySession } from '../src/utils/tokens.js';

/**
 * The catalog client behind Ask's Discover mode.
 *
 * The happy path is the least interesting part. This client sits on the Ask hot
 * path, so every failure mode must resolve to `null` — the caller falls back to
 * the edition index, and the answer still streams. A throw here would break a
 * conversation over a search service being briefly down.
 */
const JWT_SECRET = 'test-secret-at-least-32-characters-long!!';

function config(over: Partial<Config> = {}): Config {
  return {
    JWT_SECRET,
    SEARCH_SERVICE_URL: 'https://search.test',
    ...over,
  } as Config;
}

function newsletter(over: Record<string, unknown> = {}) {
  return {
    id: 'cooking-weekly',
    name: 'Cooking Weekly',
    domain: 'cookingweekly.test',
    signupUrl: 'https://cookingweekly.test/subscribe',
    category: 'food',
    description: 'Recipes and technique, every Thursday.',
    subscribers: 120_000,
    paid: false,
    score: 0.91,
    subscribed: false,
    plans: [],
    ...over,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('searchCatalog', () => {
  it('returns catalog newsletters for a topic', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ results: [newsletter()] }));
    const results = await searchCatalog(
      { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
      { query: 'cooking', userId: 'u1', limit: 6 },
    );
    expect(results).toHaveLength(1);
    expect(results![0]).toMatchObject({
      id: 'cooking-weekly',
      name: 'Cooking Weekly',
      subscribers: 120_000,
      paid: false,
      subscribed: false,
    });
  });

  it('asks the catalog for the topic, with the limit', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ results: [newsletter()] }));
    await searchCatalog(
      { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
      { query: 'cooking', userId: 'u1', limit: 6 },
    );
    const url = new URL(fetchImpl.mock.calls[0]![0] as string);
    expect(url.pathname).toBe('/discover');
    expect(url.searchParams.get('q')).toBe('cooking');
    expect(url.searchParams.get('limit')).toBe('6');
  });

  it('authenticates as the asking reader, so `subscribed` is theirs', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ results: [newsletter()] }));
    await searchCatalog(
      { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
      { query: 'cooking', userId: 'reader-42', limit: 6 },
    );
    const init = fetchImpl.mock.calls[0]![1] as RequestInit;
    const cookie = (init.headers as Record<string, string>).cookie!;
    const token = cookie.replace('flimsi_session=', '');
    // A real, verifiable session for that user — the same auth the browser uses.
    await expect(verifySession(token, JWT_SECRET)).resolves.toMatchObject({
      userId: 'reader-42',
    });
  });

  it('is inert when the search service is not configured', async () => {
    const fetchImpl = vi.fn();
    const results = await searchCatalog(
      {
        config: config({ SEARCH_SERVICE_URL: undefined }),
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      { query: 'cooking', userId: 'u1', limit: 6 },
    );
    expect(results).toBeNull();
    // Not merely null — it must not have reached for the network at all.
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('falls back rather than throwing when the service errors', async () => {
    // The body is deliberately *well-formed*. With `{detail:'boom'}` this test
    // passed even with the status check deleted — rejected for having no
    // `results` array rather than for the 500. Only the status can reject this.
    const fetchImpl = vi.fn(async () => jsonResponse({ results: [newsletter()] }, 500));
    await expect(
      searchCatalog(
        { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
        { query: 'cooking', userId: 'u1', limit: 6 },
      ),
    ).resolves.toBeNull();
  });

  it('falls back rather than throwing when the request fails outright', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    await expect(
      searchCatalog(
        { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
        { query: 'cooking', userId: 'u1', limit: 6 },
      ),
    ).resolves.toBeNull();
  });

  it('falls back on a malformed body', async () => {
    for (const body of [{}, { results: 'nope' }, null]) {
      const fetchImpl = vi.fn(async () => jsonResponse(body));
      await expect(
        searchCatalog(
          { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
          { query: 'cooking', userId: 'u1', limit: 6 },
        ),
      ).resolves.toBeNull();
    }
  });

  it('falls back on an empty result set, so Discover can still try the edition index', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ results: [] }));
    await expect(
      searchCatalog(
        { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
        { query: 'cooking', userId: 'u1', limit: 6 },
      ),
    ).resolves.toBeNull();
  });

  it('drops a result it cannot identify rather than offering a nameless card', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ results: [newsletter(), { id: 'x' }, { name: 'No id' }] }),
    );
    const results = await searchCatalog(
      { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
      { query: 'cooking', userId: 'u1', limit: 6 },
    );
    expect(results).toHaveLength(1);
  });

  it('survives fields the service stops sending', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ results: [{ id: 'a', name: 'Sparse Letter' }] }),
    );
    const results = await searchCatalog(
      { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
      { query: 'cooking', userId: 'u1', limit: 6 },
    );
    expect(results![0]).toMatchObject({
      id: 'a',
      name: 'Sparse Letter',
      subscribers: null,
      paid: false,
      subscribed: false,
      plans: [],
    });
  });

  it('keeps plan prices so a paid newsletter can say what it costs', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        results: [
          newsletter({
            paid: true,
            plans: [
              { label: 'Monthly', priceCents: 1500, period: 'month', url: null },
              { label: 'Broken', period: 'year' },
            ],
          }),
        ],
      }),
    );
    const results = await searchCatalog(
      { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
      { query: 'cooking', userId: 'u1', limit: 6 },
    );
    // The priceless plan is dropped; the real one survives.
    expect(results![0]!.plans).toEqual([
      { label: 'Monthly', priceCents: 1500, period: 'month', url: null },
    ]);
  });

  it('does not call out for an empty query', async () => {
    const fetchImpl = vi.fn();
    await expect(
      searchCatalog(
        { config: config(), fetchImpl: fetchImpl as unknown as typeof fetch },
        { query: '   ', userId: 'u1', limit: 6 },
      ),
    ).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
