import { describe, expect, it } from 'vitest';
import {
  ASK_BRIEFING_MAX_TOKENS,
  ASK_MAX_TOKENS,
  buildAskRequest,
  buildAskSystemPrompt,
  buildSourcesBlock,
} from '../src/services/ask/service.js';
import { retrieveLibrary } from '../src/services/ask/retrieval.js';
import { parseAskWindow } from '../src/services/ask/window.js';
import type { RetrievedSource } from '../src/services/ask/types.js';
import type { Config } from '../src/config.js';

/**
 * The blend: a `library` answer drawing on the reader's own editions and on
 * outside news at the same time.
 *
 * The thing most worth pinning is **ordering and labelling**, because both are
 * silent when wrong. `[n]` in the answer indexes the array the server built, so
 * a reordering that looks tidy repoints every marker; and without the origin
 * label the model cannot tell the two corpora apart, which makes the
 * "lead with the reader's newsletters" rule unfollowable rather than ignored.
 */
const NOW = new Date('2026-09-19T12:00:00.000Z');
const WINDOW = parseAskWindow('past week', NOW)!;

function editionSource(subject: string): RetrievedSource {
  return {
    citation: {
      issueId: `issue-${subject}`,
      subject,
      senderId: 'sender-1',
      senderName: 'Stratechery',
      snippet: subject,
      kind: 'issue',
    },
    content: `edition body about ${subject}`,
    score: 10,
  };
}

function webSource(subject: string): RetrievedSource {
  return {
    citation: {
      issueId: '',
      subject,
      senderId: 'https://news.test/rss',
      senderName: 'Test Wire',
      snippet: subject,
      kind: 'web',
      url: `https://news.test/${subject}`,
    },
    content: `news article about ${subject}`,
    score: 5,
  };
}

function promptCtx(over: Record<string, unknown> = {}) {
  return {
    mode: 'library' as const,
    kind: 'content' as const,
    profile: [],
    memories: [],
    hasSources: true,
    ...over,
  };
}

describe('buildSourcesBlock', () => {
  it('labels each source with its origin', () => {
    const block = buildSourcesBlock([editionSource('Apple'), webSource('Anthropic')]);
    expect(block).toContain('[1] (your newsletters) Stratechery — Apple');
    expect(block).toContain('[2] (the web) Test Wire — Anthropic');
  });

  it('numbers by array position so [n] keeps pointing at the right source', () => {
    const block = buildSourcesBlock([webSource('first'), editionSource('second')]);
    // Deliberately web-first here: the number must follow the array, never the
    // origin, or grouping in the UI would silently desynchronise the markers.
    expect(block).toContain('[1] (the web) Test Wire — first');
    expect(block).toContain('[2] (your newsletters) Stratechery — second');
  });

  it('still says "(none found)" for an empty set', () => {
    expect(buildSourcesBlock([])).toBe('Sources: (none found)');
  });
});

describe('buildAskSystemPrompt', () => {
  it('keeps the absolute grounding rule whether or not the web is in play', () => {
    for (const hasWebSources of [true, false]) {
      const prompt = buildAskSystemPrompt(promptCtx({ hasWebSources }));
      expect(prompt).toContain('Answer ONLY from the numbered Sources');
      expect(prompt).toContain('Do not use outside knowledge');
    }
  });

  it('adds the two-corpus rules only when a web source is actually present', () => {
    const withWeb = buildAskSystemPrompt(promptCtx({ hasWebSources: true }));
    expect(withWeb).toContain("Lead with what the reader's own newsletters said");
    expect(withWeb).toContain('Never imply a web source is something the reader subscribes to');

    const withoutWeb = buildAskSystemPrompt(promptCtx({ hasWebSources: false }));
    expect(withoutWeb).not.toContain("Lead with what the reader's own newsletters said");
  });

  it('changes the refusal line so it does not misstate where we looked', () => {
    expect(buildAskSystemPrompt(promptCtx({ hasWebSources: true }))).toContain(
      "I couldn't find that in your newsletters or in the news I can see.",
    );
    // The original line, unchanged, on the ordinary library-only turn.
    const plain = buildAskSystemPrompt(promptCtx({ hasWebSources: false }));
    expect(plain).toContain("I couldn't find that in your newsletters.");
    expect(plain).not.toContain('in the news I can see');
  });

  it('tells the model the period when the question named one', () => {
    const prompt = buildAskSystemPrompt(promptCtx({ window: WINDOW }));
    expect(prompt).toContain('the past week');
    expect(prompt).not.toContain('complete account of everything that happened.\n- The reader');
  });

  it('does not mention a period when the question named none', () => {
    expect(buildAskSystemPrompt(promptCtx())).not.toContain('The reader asked about');
  });

  it('stops claiming it cannot browse the web once news is available', () => {
    // A meta turn answers from capability, not from this turn's sources — so
    // the stock "I do not browse the web" line becomes a lie the moment the
    // news leg is switched on.
    const off = buildAskSystemPrompt(promptCtx({ kind: 'meta', newsAvailable: false }));
    expect(off).toContain('You do not browse the web');

    const on = buildAskSystemPrompt(promptCtx({ kind: 'meta', newsAvailable: true }));
    expect(on).not.toContain('You do not browse the web');
    expect(on).toContain('public news feeds');
  });
});

describe('buildAskRequest budget', () => {
  const config = { ANTHROPIC_ASK_MODEL: 'test-model', ASK_NEWS_ENABLED: false } as Config;
  const base = {
    mode: 'library' as const,
    question: 'what is going on with AI',
    kind: 'content' as const,
    history: [],
    sources: [editionSource('Apple')],
    profile: [],
    memories: [],
  };

  it('raises the cap for a windowed question', () => {
    expect(buildAskRequest(config, { ...base, window: WINDOW }).maxOutputTokens).toBe(
      ASK_BRIEFING_MAX_TOKENS,
    );
  });

  it('leaves an ordinary question on the standard cap', () => {
    expect(buildAskRequest(config, base).maxOutputTokens).toBe(ASK_MAX_TOKENS);
    expect(ASK_BRIEFING_MAX_TOKENS).toBeGreaterThan(ASK_MAX_TOKENS);
  });

  it('derives the web flag from the sources, not from config', () => {
    // Config says the feature is off, but this turn carries a web source. The
    // prompt must describe the sources in front of it.
    const req = buildAskRequest(config, { ...base, sources: [webSource('x')] });
    expect(req.system).toContain("Lead with what the reader's own newsletters said");
  });
});

describe('retrieveLibrary blending', () => {
  /**
   * `readableIssueIds` re-checks every index hit against Postgres — the index
   * is a recall device, Postgres is the authority — so a stub that returns no
   * rows filters every edition away and the blend looks empty. That is the
   * guard working, not a bug; the stub has to echo the ids back.
   */
  function prismaWith(readableIds: string[]) {
    return {
      subscription: { findMany: async () => [{ senderId: 'sender-1' }] },
      newsletterIssue: { findMany: async () => readableIds.map((id) => ({ id })) },
    } as never;
  }

  const hit = {
    issueId: 'i1',
    subject: 'Edition',
    senderId: 'sender-1',
    senderName: 'Stratechery',
    snippet: 's',
    score: 1,
  };

  const config = { ASK_NEWS_MAX_ITEMS: 4 } as Config;

  it('puts editions before news so [1] is the reader’s own material', async () => {
    const out = await retrieveLibrary(
      {
        prisma: prismaWith(['i1']),
        config,
        searchEditions: async () => [hit],
        searchNews: async () => [webSource('News')],
      },
      { userId: 'u1', query: 'AI', window: WINDOW },
    );
    expect(out.map((s) => s.citation.kind)).toEqual(['issue', 'web']);
  });

  /**
   * The recency filter on the path that does NOT run on a dev machine.
   *
   * `apps/api/.env` carries no `TYPESENSE_*`, so `resolveSearcher` hands back
   * the Postgres fallback and opening the app exercises the `where` clause
   * instead. A hand-check that passes proves nothing about the index path, and
   * the index path is the one that runs in production. Hence: assert the exact
   * `filter_by` string through the injected searcher.
   *
   * Both directions are asserted. A filter that is always applied and one that
   * is never applied both pass a test that only checks the windowed case.
   */
  it('scopes the Typesense query to the window, parenthesised so && binds correctly', async () => {
    let seen: string | undefined;
    await retrieveLibrary(
      {
        prisma: prismaWith(['i1']),
        config,
        searchEditions: async ({ filterBy }) => {
          seen = filterBy;
          return [hit];
        },
        searchNews: null,
      },
      { userId: 'u1', query: 'AI', window: WINDOW },
    );
    const seconds = Math.floor(WINDOW.since.getTime() / 1000);
    // The sender disjunction must be wrapped before `&&`, or `a || b && c`
    // binds as `a || (b && c)` and the sender arm comes back unfiltered —
    // returning editions from outside the window the reader asked for.
    expect(seen).toBe(
      `((sender_id:[sender-1]) || (owner_user_id:=u1)) && received_at:>=${seconds}`,
    );
  });

  it('applies NO date filter when the question named no window', async () => {
    let seen: string | undefined;
    await retrieveLibrary(
      {
        prisma: prismaWith(['i1']),
        config,
        searchEditions: async ({ filterBy }) => {
          seen = filterBy;
          return [hit];
        },
        searchNews: null,
      },
      { userId: 'u1', query: 'AI', window: null },
    );
    expect(seen).not.toContain('received_at');
    expect(seen).toBe('((sender_id:[sender-1]) || (owner_user_id:=u1))');
  });

  it('does not call the news leg for a question with no window', async () => {
    let called = false;
    await retrieveLibrary(
      {
        prisma: prismaWith([]),
        config,
        searchEditions: null,
        searchNews: async () => {
          called = true;
          return [];
        },
      },
      { userId: 'u1', query: 'what did Stratechery say about Apple', window: null },
    );
    expect(called).toBe(false);
  });

  it('still answers from the library when the news leg throws', async () => {
    const out = await retrieveLibrary(
      {
        prisma: prismaWith(['i1']),
        config,
        searchEditions: async () => [hit],
        searchNews: async () => {
          throw new Error('publisher down');
        },
      },
      { userId: 'u1', query: 'AI', window: WINDOW },
    );
    expect(out.map((s) => s.citation.kind)).toEqual(['issue']);
  });
});
