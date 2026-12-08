import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../src/config.js';
import {
  retrieve,
  retrieveDiscover,
  retrieveLibrary,
  retrieveThisIssue,
  type EditionHit,
  type EditionSearcher,
} from '../../src/services/ask/retrieval.js';

const config = {} as Config;
const asPrisma = (p: unknown) => p as unknown as PrismaClient;

function makeIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: 'iss1',
    senderId: 'sA',
    subject: 'Weekly markets recap',
    snippet: 'Markets snippet',
    htmlStorageKey: 'k1',
    sourceUrl: null,
    receivedAt: new Date('2026-07-10T00:00:00Z'),
    sender: {
      id: 'sA',
      fromName: 'Market Notes',
      domain: 'marketnotes.com',
      fromEmail: 'hi@marketnotes.com',
    },
    ...overrides,
  };
}

describe('retrieveThisIssue', () => {
  /**
   * A prisma double whose subscription lookup answers `sub` (null = not subscribed).
   *
   * `findFirst`, not `findUnique`, because the lookup now carries the F-1
   * predicate as a second condition and `findUnique` takes only the unique key.
   * The double **evaluates that predicate** the way Postgres would rather than
   * ignoring the `where` — a double that returns the row regardless would make
   * every assertion here pass against a query with no access control in it.
   */
  function prismaFor(issue: unknown, sub: unknown = { status: 'ACTIVE' }) {
    return asPrisma({
      newsletterIssue: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
          if (!issue) return null;
          const owner = (issue as { deliveredToUserId?: string | null }).deliveredToUserId ?? null;
          const clauses = (where.OR ?? []) as Array<{ deliveredToUserId: string | null }>;
          return clauses.some((c) => c.deliveredToUserId === owner) ? issue : null;
        }),
      },
      subscription: { findUnique: vi.fn().mockResolvedValue(sub) },
    });
  }

  it('ranks body passages and cites the open issue', async () => {
    const gardening = 'Gardening notes. '.repeat(40);
    const finance =
      'The Federal Reserve raised interest rates to fight inflation; interest rates and inflation dominated. '.repeat(
        6,
      );
    const sports = 'Sports roundup filler. '.repeat(40);
    const prisma = prismaFor(makeIssue());
    const bodyLoader = vi
      .fn()
      .mockResolvedValue(`<p>${gardening}</p><p>${finance}</p><p>${sports}</p>`);

    const sources = await retrieveThisIssue(
      { prisma, config, bodyLoader },
      {
        issueId: 'iss1',
        userId: 'u1',
        query: 'why did they raise interest rates and inflation?',
      },
    );

    expect(sources.length).toBeGreaterThan(0);
    expect(sources[0]!.citation.issueId).toBe('iss1');
    expect(sources[0]!.citation.kind).toBe('issue');
    expect(sources[0]!.content.toLowerCase()).toContain('interest rates');
    expect(bodyLoader).toHaveBeenCalledTimes(1);
  });

  it('returns [] for an unknown issue', async () => {
    const prisma = prismaFor(null);
    expect(
      await retrieveThisIssue(
        { prisma, config },
        { issueId: 'nope', userId: 'u1', query: 'rates' },
      ),
    ).toEqual([]);
  });

  it('falls back to the snippet with no body loader', async () => {
    const prisma = prismaFor(makeIssue({ snippet: 'the fed raised rates today' }));
    const sources = await retrieveThisIssue(
      { prisma, config },
      { issueId: 'iss1', userId: 'u1', query: 'fed rates' },
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]!.content).toContain('fed raised rates');
  });

  /**
   * The access gate. `issueId` reaches here from `AskConversation.boundIssueId`,
   * which is set from the request body at conversation creation and is not
   * otherwise validated — so without this check any reader could bind a chat to
   * an arbitrary edition id and get its body back as `sources` snippets.
   *
   * The body loader assertions are the ones that matter: returning [] would be
   * cosmetic if the edition had already been fetched from R2 and chunked.
   */
  it('returns [] and never loads the body for an edition the user does not subscribe to', async () => {
    const prisma = prismaFor(makeIssue(), null);
    const bodyLoader = vi.fn().mockResolvedValue('<p>paid subscriber-only content</p>');

    const sources = await retrieveThisIssue(
      { prisma, config, bodyLoader },
      { issueId: 'iss1', userId: 'attacker', query: 'what does it say?' },
    );

    expect(sources).toEqual([]);
    expect(bodyLoader).not.toHaveBeenCalled();
  });

  // Unsubscribing revokes access to the archive, matching gatherCorpus.
  it('returns [] for a sender the user has unsubscribed from', async () => {
    const prisma = prismaFor(makeIssue(), { status: 'UNSUBSCRIBED' });
    const bodyLoader = vi.fn().mockResolvedValue('<p>content</p>');

    expect(
      await retrieveThisIssue(
        { prisma, config, bodyLoader },
        { issueId: 'iss1', userId: 'u1', query: 'rates' },
      ),
    ).toEqual([]);
    expect(bodyLoader).not.toHaveBeenCalled();
  });

  /**
   * The lead-paragraph fallback is right for a real question that misses every
   * passage, and wrong when there is no question — there it degenerates into
   * "here is the top of the page" and the model summarises the edition.
   */
  it('grounds on the lead for a real question that hits no passage', async () => {
    const prisma = prismaFor(makeIssue());
    const bodyLoader = vi.fn().mockResolvedValue('<p>Opening paragraph about nothing.</p>');
    const sources = await retrieveThisIssue(
      { prisma, config, bodyLoader },
      { issueId: 'iss1', userId: 'u1', query: 'zebra quarterly' },
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]!.content).toContain('Opening paragraph');
  });

  it('returns [] instead of the lead when the query has no searchable terms', async () => {
    const prisma = prismaFor(makeIssue());
    const bodyLoader = vi.fn().mockResolvedValue('<p>Opening paragraph about nothing.</p>');
    expect(
      await retrieveThisIssue(
        { prisma, config, bodyLoader },
        { issueId: 'iss1', userId: 'u1', query: 'what is it' },
      ),
    ).toEqual([]);
  });

  // A miss must be indistinguishable from the edition not existing, or the
  // response tells an attacker which ids are real.
  it('answers a non-subscriber exactly as it answers an unknown id', async () => {
    const notSubscribed = await retrieveThisIssue(
      { prisma: prismaFor(makeIssue(), null), config },
      { issueId: 'iss1', userId: 'attacker', query: 'rates' },
    );
    const unknown = await retrieveThisIssue(
      { prisma: prismaFor(null), config },
      { issueId: 'does-not-exist', userId: 'attacker', query: 'rates' },
    );
    expect(notSubscribed).toEqual(unknown);
  });

  // The route reaches this through retrieve(), so the userId must actually be
  // threaded through the dispatcher — the bug was that it wasn't.
  it('is scoped by user when reached through retrieve()', async () => {
    const prisma = prismaFor(makeIssue(), null);
    const bodyLoader = vi.fn().mockResolvedValue('<p>content</p>');

    const sources = await retrieve(
      { prisma, config, bodyLoader },
      { mode: 'this_issue', issueId: 'iss1', userId: 'attacker', query: 'rates' },
    );

    expect(sources).toEqual([]);
    expect(bodyLoader).not.toHaveBeenCalled();
  });
});

describe('retrieveLibrary', () => {
  const hit: EditionHit = {
    issueId: 'i9',
    subject: 'AI weekly',
    senderId: 'sA',
    senderName: 'AI Weekly',
    snippet: 'ai stuff',
    body: 'a long body about ai',
    receivedAtSeconds: 1_720_000_000,
    score: 42,
  };

  it('filters the index to subscribed senders + the user, maps hits to sources', async () => {
    const prisma = asPrisma({
      subscription: {
        findMany: vi.fn().mockResolvedValue([{ senderId: 'sA' }, { senderId: 'sB' }]),
      },
      // The index filter is a recall device; Postgres is the authority. The
      // hits are re-checked against `readableEditionWhere` before they become
      // sources, so the double has to answer that lookup too.
      newsletterIssue: { findMany: vi.fn().mockResolvedValue([{ id: 'i9' }]) },
    });
    const searchEditions: EditionSearcher = vi.fn(async ({ filterBy }) => {
      expect(filterBy).toContain('sA');
      expect(filterBy).toContain('sB');
      expect(filterBy).toContain('owner_user_id:=u1');
      return [hit];
    });
    const sources = await retrieveLibrary(
      { prisma, config, searchEditions },
      { userId: 'u1', query: 'ai' },
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]!.citation.issueId).toBe('i9');
    expect(sources[0]!.citation.kind).toBe('issue');
    expect(sources[0]!.content).toBe('a long body about ai');
  });

  it('returns [] and never searches when the user has no subscriptions', async () => {
    const prisma = asPrisma({ subscription: { findMany: vi.fn().mockResolvedValue([]) } });
    const searchEditions = vi.fn();
    expect(
      await retrieveLibrary({ prisma, config, searchEditions }, { userId: 'u1', query: 'rates' }),
    ).toEqual([]);
    expect(searchEditions).not.toHaveBeenCalled();
  });

  it('uses the Postgres fallback when no searcher is available', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([makeIssue({ id: 'f1', subject: 'Fed decision', snippet: 'rates up' })]);
    const prisma = asPrisma({
      subscription: { findMany: vi.fn().mockResolvedValue([{ senderId: 'sA' }]) },
      newsletterIssue: { findMany },
    });
    const sources = await retrieveLibrary(
      { prisma, config, searchEditions: null },
      { userId: 'u1', query: 'fed rates' },
    );
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(sources[0]!.citation.issueId).toBe('f1');
    expect(sources[0]!.citation.kind).toBe('issue');
  });

  /**
   * "what is it" tokenizes to nothing — every word is a stop word. The `where`
   * used to collapse to "this reader's senders", so the reader got the six
   * newest editions in date order, handed to the model as relevant grounding.
   *
   * Both halves matter. `[]` alone would also pass if we ran the query and
   * filtered the result; "never called" is what pins that we skipped it.
   */
  it.each(['what is it', 'why', 'how do we', '   ', '?'])(
    'returns [] without searching for %j, which has no searchable terms',
    async (query) => {
      const findMany = vi.fn();
      const prisma = asPrisma({
        subscription: { findMany: vi.fn().mockResolvedValue([{ senderId: 'sA' }]) },
        newsletterIssue: { findMany },
      });
      const searchEditions = vi.fn();
      expect(
        await retrieveLibrary({ prisma, config, searchEditions }, { userId: 'u1', query }),
      ).toEqual([]);
      expect(searchEditions).not.toHaveBeenCalled();
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  // The guard is about *terms*, not length — a one-word question still works.
  it('still searches for a short but meaningful query', async () => {
    const searchEditions = vi.fn().mockResolvedValue([]);
    const prisma = asPrisma({
      subscription: { findMany: vi.fn().mockResolvedValue([{ senderId: 'sA' }]) },
    });
    await retrieveLibrary(
      { prisma, config, searchEditions },
      { userId: 'u1', query: 'inflation?' },
    );
    expect(searchEditions).toHaveBeenCalledTimes(1);
  });
});

describe('retrieveDiscover', () => {
  it('dedupes to one edition per sender and marks them newsletters', async () => {
    const hits: EditionHit[] = [
      { issueId: 'a1', subject: 'A1', senderId: 'sA', senderName: 'A', snippet: '', score: 10 },
      { issueId: 'a2', subject: 'A2', senderId: 'sA', senderName: 'A', snippet: '', score: 20 },
      { issueId: 'b1', subject: 'B1', senderId: 'sB', senderName: 'B', snippet: '', score: 5 },
    ];
    const searchEditions: EditionSearcher = vi.fn(async ({ filterBy }) => {
      expect(filterBy).toBe('discoverable:=true');
      return hits;
    });
    const sources = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions, searchCatalog: null },
      { query: 'rates', userId: 'u1', limit: 5 },
    );
    expect(sources).toHaveLength(2);
    expect(sources.map((s) => s.citation.senderId)).toEqual(['sA', 'sB']);
    expect(sources[0]!.citation.issueId).toBe('a2'); // top-scoring for sender A
    expect(sources[0]!.citation.kind).toBe('newsletter');
  });

  // Typesense turns an empty query into `q: '*'`, which matches the whole
  // catalog — the same match-all hole as the Postgres `where` collapse.
  it('returns [] without searching a query with no searchable terms', async () => {
    const searchEditions = vi.fn();
    expect(
      await retrieveDiscover(
        { prisma: asPrisma({}), config, searchEditions, searchCatalog: null },
        { query: 'what is it', userId: 'u1' },
      ),
    ).toEqual([]);
    expect(searchEditions).not.toHaveBeenCalled();
  });

  it('fallback excludes synthetic (welcome/web-clip) senders', async () => {
    const findMany = vi.fn().mockResolvedValue([
      makeIssue({
        id: 'real',
        senderId: 'sReal',
        sender: { fromName: 'Real', domain: 'real.com', fromEmail: 'x@real.com' },
      }),
      makeIssue({
        id: 'welcome',
        senderId: 'sW',
        sender: {
          fromName: 'Welcome',
          domain: 'welcome.flimsi.local',
          fromEmail: 'w@welcome.flimsi.local',
        },
      }),
    ]);
    const prisma = asPrisma({ newsletterIssue: { findMany } });
    const sources = await retrieveDiscover(
      { prisma, config, searchEditions: null, searchCatalog: null },
      { query: 'news', userId: 'u1', limit: 5 },
    );
    expect(sources.map((s) => s.citation.issueId)).toEqual(['real']);
  });
});

describe('retrieve (dispatch)', () => {
  it('returns [] for this_issue with no issueId', async () => {
    const sources = await retrieve(
      { prisma: asPrisma({}), config },
      { mode: 'this_issue', query: 'rates', userId: 'u1' },
    );
    expect(sources).toEqual([]);
  });

  it('routes library through subscribed-sender retrieval', async () => {
    const prisma = asPrisma({ subscription: { findMany: vi.fn().mockResolvedValue([]) } });
    const sources = await retrieve(
      { prisma, config, searchEditions: vi.fn() },
      { mode: 'library', query: 'rates', userId: 'u1' },
    );
    expect(sources).toEqual([]);
  });
});

describe('retrieveDiscover — catalog preference', () => {
  const catalogHit = {
    id: 'cooking-weekly',
    name: 'Cooking Weekly',
    domain: 'cookingweekly.test',
    signupUrl: 'https://cookingweekly.test/subscribe',
    category: 'food',
    description: 'Recipes and technique, every Thursday.',
    subscribers: 120000,
    paid: false,
    score: 0.9,
    subscribed: false,
    source: 'catalog' as const,
    hot: false,
    founded: null,
    author: null,
    plans: [],
  };

  it('prefers the catalog over the edition index', async () => {
    // The whole point: the edition index only knows publications we happen to
    // have received an edition from, so it must not win when the catalog answers.
    const searchEditions: EditionSearcher = vi.fn(async () => [
      {
        issueId: 'e1',
        subject: 'Some edition',
        senderId: 'sX',
        senderName: 'X',
        snippet: '',
        score: 99,
      },
    ]);
    const searchCatalog = vi.fn(async () => [catalogHit]);
    const sources = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions, searchCatalog },
      { query: 'find me cooking newsletters', userId: 'u1', limit: 5 },
    );
    expect(sources.map((s) => s.citation.subject)).toEqual(['Cooking Weekly']);
    expect(searchEditions).not.toHaveBeenCalled();
  });

  it('searches the catalog for the topic, not the whole sentence', async () => {
    const searchCatalog = vi.fn(async () => [catalogHit]);
    await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions: null, searchCatalog },
      { query: 'find me cooking newsletters', userId: 'u1', limit: 5 },
    );
    expect(searchCatalog).toHaveBeenCalledWith({ query: 'cooking', userId: 'u1', limit: 5 });
  });

  it('falls back to the edition index when the catalog is unavailable', async () => {
    // `null` is every failure mode: unset URL, down service, timeout, empty.
    const searchEditions: EditionSearcher = vi.fn(async () => [
      {
        issueId: 'e1',
        subject: 'Some edition',
        senderId: 'sX',
        senderName: 'X',
        snippet: '',
        score: 9,
      },
    ]);
    const searchCatalog = vi.fn(async () => null);
    const sources = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions, searchCatalog },
      { query: 'cooking', userId: 'u1', limit: 5 },
    );
    expect(sources.map((s) => s.citation.subject)).toEqual(['Some edition']);
    expect(searchEditions).toHaveBeenCalledTimes(1);
  });

  it("grounds on the catalog description, never on a stranger's newsletter body", async () => {
    // `content` is pasted into the prompt and may be quoted. A catalog
    // description is public copy; an edition body would be republishing a
    // newsletter to someone who never subscribed.
    const searchCatalog = vi.fn(async () => [catalogHit]);
    const [source] = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions: null, searchCatalog },
      { query: 'cooking', userId: 'u1', limit: 5 },
    );
    expect(source!.content).toContain('Recipes and technique');
    expect(source!.content).toContain('120,000 readers');
    expect(source!.citation.kind).toBe('newsletter');
    expect(source!.citation.url).toBe('https://cookingweekly.test/subscribe');
  });

  it('carries no issue id, because a catalog result is a publication', async () => {
    const searchCatalog = vi.fn(async () => [catalogHit]);
    const [source] = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions: null, searchCatalog },
      { query: 'cooking', userId: 'u1', limit: 5 },
    );
    // There is no edition to open; the citation follows its signup URL instead.
    expect(source!.citation.issueId).toBe('');
  });

  it('carries the catalog facts so the UI can render a real card', async () => {
    // The list is real data, not model output. Without this payload the panel
    // can only show a chip that links out — no subscribe, no reader count.
    const searchCatalog = vi.fn(async () => [
      { ...catalogHit, subscribed: true, paid: true, hot: true, author: 'A Cook' },
    ]);
    const [source] = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions: null, searchCatalog },
      { query: 'cooking', userId: 'u1', limit: 5 },
    );
    expect(source!.citation.newsletter).toMatchObject({
      id: 'cooking-weekly',
      name: 'Cooking Weekly',
      domain: 'cookingweekly.test',
      signupUrl: 'https://cookingweekly.test/subscribe',
      subscribers: 120000,
      category: 'food',
      paid: true,
      subscribed: true,
      hot: true,
      author: 'A Cook',
      source: 'catalog',
    });
  });

  it('omits catalog-only enrichment a web hit does not have', async () => {
    const searchCatalog = vi.fn(async () => [
      { ...catalogHit, source: 'web' as const, subscribers: null, category: null, hot: false },
    ]);
    const [source] = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions: null, searchCatalog },
      { query: 'cooking', userId: 'u1', limit: 5 },
    );
    const n = source!.citation.newsletter!;
    // Rendered conditionally by DiscoverCard — present-but-undefined would be
    // a "0 readers" badge on a newsletter whose readership we simply don't know.
    expect('subscribers' in n).toBe(false);
    expect('category' in n).toBe(false);
    expect('hot' in n).toBe(false);
    expect(n.source).toBe('web');
  });

  it('leaves an edition-index hit without a newsletter payload', async () => {
    const searchEditions: EditionSearcher = vi.fn(async () => [
      {
        issueId: 'e1',
        subject: 'An edition',
        senderId: 'sX',
        senderName: 'X',
        snippet: '',
        score: 9,
      },
    ]);
    const [source] = await retrieveDiscover(
      { prisma: asPrisma({}), config, searchEditions, searchCatalog: async () => null },
      { query: 'cooking', userId: 'u1', limit: 5 },
    );
    // The fallback has no catalog facts, so the panel must fall back to a chip.
    expect(source!.citation.newsletter).toBeUndefined();
  });

  it('never calls the catalog for a question with no searchable terms', async () => {
    const searchCatalog = vi.fn(async () => [catalogHit]);
    expect(
      await retrieveDiscover(
        { prisma: asPrisma({}), config, searchEditions: null, searchCatalog },
        { query: 'what is it', userId: 'u1' },
      ),
    ).toEqual([]);
    expect(searchCatalog).not.toHaveBeenCalled();
  });
});
