import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  hydrateIssue,
  TransientHydrationError,
  type HydrateDeps,
  type NetGuardLookup,
} from '../src/services/article-extract/hydrate-service.js';

/**
 * The adapter half: fetch, guard, persist.
 *
 * Two things here are worth stating because they are easy to get wrong in a way
 * that leaves a green suite proving nothing:
 *
 * 1. **DNS is stubbed, not just fetch.** `net-guard.js` resolves the hostname
 *    *before* it calls fetch, so a suite that only stubs `fetch` still makes a
 *    real DNS query for whatever host the fixture names — slow, network-
 *    dependent, and silently different in CI. Every case passes a `lookup`.
 * 2. **The redirect case is the one that matters.** A `sourceUrl` comes out of a
 *    third-party feed. A URL that is public on its face and 302s to
 *    169.254.169.254 is the realistic SSRF here, and `redirect: 'follow'` would
 *    sail straight through it — which is exactly why `fetchPublicUrl` walks the
 *    hops by hand.
 */

const PUBLISHER_PAGE = readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'article',
    'publisher-page.html',
  ),
  'utf8',
);

const EXCERPT_HTML =
  "<p>Customers still like your product and keep renewing. Meanwhile, their expectations may be changing in ways your usual signals won't reveal.</p>";

const SOURCE_URL = 'https://sidebar.io/posts/your-product-didnt-get-worse';

/** Every hostname resolves to one public address unless a test says otherwise. */
const publicLookup = vi.fn(async () => [
  { address: '93.184.216.34', family: 4 },
]) as unknown as NetGuardLookup;

interface FakeRow {
  id: string;
  sourceUrl: string | null;
  bodyState: string;
  readTimeSeconds: number | null;
  htmlStorageKey: string;
  snippet?: string | null;
  hydratedAt?: Date | null;
  hydrationReason?: string | null;
  author?: string | null;
}

function makeDeps(row: Partial<FakeRow> = {}) {
  const stored: FakeRow = {
    id: 'issue-1',
    sourceUrl: SOURCE_URL,
    bodyState: 'PENDING',
    readTimeSeconds: 30,
    htmlStorageKey: 'issues/issue-1/sanitized.html',
    ...row,
  };
  const objects = new Map<string, string>([
    ['issues/issue-1/sanitized.html', EXCERPT_HTML],
    ['issues/issue-1/raw.html', EXCERPT_HTML],
  ]);

  const prisma = {
    newsletterIssue: {
      findUnique: vi.fn(async () => ({ ...stored })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(stored, data);
        return { ...stored };
      }),
    },
  };
  const signer = {
    getObject: vi.fn(async (key: string) => {
      const v = objects.get(key);
      if (v === undefined) throw new Error(`missing ${key}`);
      return v;
    }),
    putObject: vi.fn(async (key: string, body: string) => {
      objects.set(key, body);
    }),
    signGet: vi.fn(),
  };
  return { deps: { prisma, signer } as unknown as HydrateDeps, stored, objects, prisma, signer };
}

function htmlResponse(body: string, init: { status?: number; url?: string } = {}): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

describe('hydrateIssue', () => {
  it('replaces an excerpt with the real article and re-derives the read time', async () => {
    const { deps, stored, objects, signer } = makeDeps();
    const fetchImpl = vi.fn(async () => htmlResponse(PUBLISHER_PAGE));

    const outcome = await hydrateIssue(
      { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
      'issue-1',
    );

    expect(outcome.status).toBe('hydrated');
    expect(stored.bodyState).toBe('HYDRATED');

    // The body the reader loads now contains text that only ever existed on the
    // publisher's page. This is the assertion the whole feature is for.
    const servedBody = objects.get('issues/issue-1/sanitized.html') ?? '';
    expect(servedBody).toContain('DISTINCTIVE-BODY-MARKER');
    expect(EXCERPT_HTML).not.toContain('DISTINCTIVE-BODY-MARKER');

    // And the read time is no longer the 30s floor, so the card can show it.
    expect(stored.readTimeSeconds).toBeGreaterThan(90);

    // The feed's own copy is preserved: it is the only record of what we were
    // given, and a feed item is not re-fetchable once it rolls off the window.
    expect(objects.get('issues/issue-1/raw.html')).toBe(EXCERPT_HTML);
    expect(signer.putObject).toHaveBeenCalledWith(
      'issues/issue-1/article.html',
      expect.stringContaining('DISTINCTIVE-BODY-MARKER'),
      expect.any(String),
    );
  });

  it('settles at EXCERPT_ONLY when the publisher blocks us', async () => {
    const { deps, stored, signer } = makeDeps();
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 403 }));

    const outcome = await hydrateIssue(
      { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
      'issue-1',
    );

    expect(outcome.status).toBe('excerpt-only');
    expect(stored.bodyState).toBe('EXCERPT_ONLY');
    expect(stored.hydrationReason).toBe('blocked-403');
    // Nothing was overwritten — the reader keeps the excerpt they had.
    expect(signer.putObject).not.toHaveBeenCalled();
  });

  it('refuses a public URL that redirects to a private address', async () => {
    const { deps, stored, signer } = makeDeps();

    // Public on its face; the Location points inside.
    const lookup = vi.fn(async (host: string) =>
      host === 'sidebar.io'
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '169.254.169.254', family: 4 }],
    ) as unknown as NetGuardLookup;

    // This mock **honours `init.redirect`**, and that is the whole point of it.
    //
    // An earlier version always returned the bare 302 regardless. That test
    // passed — and kept passing with the SSRF guard swapped out for a plain
    // `fetch(url, { redirect: 'follow' })`, because a mock that never follows
    // anything hands back a 302, `response.ok` is false, and the code settles at
    // `blocked-302`. Every assertion held while the guard was gone. Mutation
    // testing caught it; nothing else would have.
    //
    // Modelling the real behaviour instead — a following fetch reaches the
    // internal host and returns its content with a 200 — makes the two worlds
    // produce opposite outcomes: guarded is EXCERPT_ONLY, unguarded is HYDRATED
    // off a page it should never have retrieved.
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.redirect === 'follow') {
        return htmlResponse(PUBLISHER_PAGE, { status: 200 });
      }
      return new Response(null, {
        status: 302,
        headers: { location: 'http://metadata.internal-host.example/latest/meta-data/' },
      });
    });

    const outcome = await hydrateIssue(
      { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup },
      'issue-1',
    );

    expect(outcome.status).toBe('excerpt-only');
    expect(stored.bodyState).toBe('EXCERPT_ONLY');
    // The exact reason, not `/^blocked-/`. The loose pattern also matches
    // `blocked-302`, which is what an unguarded fetch produces — so it could not
    // tell "the guard refused this host" from "we happened not to follow it".
    expect(stored.hydrationReason).toBe('blocked-forbidden host');
    expect(signer.putObject).not.toHaveBeenCalled();
    // Stopped *before* requesting the internal host.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  describe('a bad minute must not become a permanent verdict', () => {
    // Every terminal path in this service writes EXCERPT_ONLY and returns
    // *normally*, which BullMQ reads as success — so a transient failure taking
    // that path would consume the queue's `attempts: 2` without ever retrying,
    // and one 503 would label a real article "link only" forever. These pin the
    // split. When the retries are exhausted the row stays PENDING, which claims
    // nothing and is swept up later.
    it.each([503, 502, 500, 429])('throws on %i rather than settling', async (status) => {
      const { deps, stored, signer } = makeDeps();
      const fetchImpl = vi.fn(async () => new Response('later', { status }));

      await expect(
        hydrateIssue(
          { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
          'issue-1',
        ),
      ).rejects.toThrow(TransientHydrationError);

      // Untouched, so the retry has something to retry.
      expect(stored.bodyState).toBe('PENDING');
      expect(stored.hydrationReason).toBeUndefined();
      expect(signer.putObject).not.toHaveBeenCalled();
    });

    it.each([401, 403, 404, 410])('settles on %i — that is their decision', async (status) => {
      const { deps, stored } = makeDeps();
      const fetchImpl = vi.fn(async () => new Response('no', { status }));

      const outcome = await hydrateIssue(
        { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
        'issue-1',
      );
      expect(outcome.status).toBe('excerpt-only');
      expect(stored.bodyState).toBe('EXCERPT_ONLY');
      expect(stored.hydrationReason).toBe(`blocked-${status}`);
    });

    it('throws when the connection drops', async () => {
      const { deps, stored } = makeDeps();
      const fetchImpl = vi.fn(async () => {
        throw new TypeError('fetch failed');
      });

      await expect(
        hydrateIssue(
          { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
          'issue-1',
        ),
      ).rejects.toThrow(TransientHydrationError);
      expect(stored.bodyState).toBe('PENDING');
    });

    it('leaves the row PENDING when storing the body fails', async () => {
      // The reader must never end up on a HYDRATED row pointing at the old
      // excerpt, so a storage failure has to propagate and be retried.
      const { deps, stored, signer } = makeDeps();
      (signer.putObject as unknown as { mockRejectedValue: (e: Error) => void }).mockRejectedValue(
        new Error('R2 down'),
      );
      const fetchImpl = vi.fn(async () => htmlResponse(PUBLISHER_PAGE));

      await expect(
        hydrateIssue(
          { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
          'issue-1',
        ),
      ).rejects.toThrow();
      expect(stored.bodyState).toBe('PENDING');
    });
  });

  it('refuses a non-HTML response rather than parsing it', async () => {
    const { deps, stored } = makeDeps();
    const fetchImpl = vi.fn(
      async () =>
        new Response('%PDF-1.4 ...', {
          status: 200,
          headers: { 'content-type': 'application/pdf' },
        }),
    );

    await hydrateIssue(
      { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
      'issue-1',
    );
    expect(stored.bodyState).toBe('EXCERPT_ONLY');
    expect(stored.hydrationReason).toBe('not-html');
  });

  it('is idempotent — an already-resolved issue is not re-fetched', async () => {
    const { deps } = makeDeps({ bodyState: 'HYDRATED' });
    const fetchImpl = vi.fn(async () => htmlResponse(PUBLISHER_PAGE));

    const outcome = await hydrateIssue(
      { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
      'issue-1',
    );

    expect(outcome.status).toBe('skipped');
    // The point: a duplicate job or a re-run of the backfill must not cost the
    // publisher another request.
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('settles without fetching when there is no source url', async () => {
    const { deps, stored } = makeDeps({ sourceUrl: null });
    const fetchImpl = vi.fn(async () => htmlResponse(PUBLISHER_PAGE));

    await hydrateIssue(
      { ...deps, fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup },
      'issue-1',
    );
    expect(stored.bodyState).toBe('EXCERPT_ONLY');
    expect(stored.hydrationReason).toBe('no-source-url');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
