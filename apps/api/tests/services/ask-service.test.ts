import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config.js';
import {
  ASK_MAX_TOKENS,
  ASK_SOCIAL_MAX_TOKENS,
  buildAskMessages,
  buildAskRequest,
  buildAskSystemPrompt,
  buildSourcesBlock,
  deriveConversationTitle,
  streamAnswer,
  type AskGenerationInput,
  type AskPromptContext,
} from '../../src/services/ask/service.js';
import type { RetrievedSource } from '../../src/services/ask/types.js';

const config = { ANTHROPIC_API_KEY: 'sk-test', ANTHROPIC_ASK_MODEL: 'claude-sonnet-5' } as Config;

function source(i: number): RetrievedSource {
  return {
    citation: {
      issueId: `i${i}`,
      subject: `Subject ${i}`,
      senderId: `s${i}`,
      senderName: `Sender ${i}`,
      snippet: `snippet ${i}`,
      kind: 'issue',
    },
    content: `Body text ${i}`,
    score: 10 - i,
  };
}

/** A content turn with nothing known about the reader — the common shape. */
function input(over: Partial<AskGenerationInput> = {}): AskGenerationInput {
  return {
    mode: 'library',
    question: 'q',
    kind: 'content',
    history: [],
    sources: [],
    profile: [],
    memories: [],
    ...over,
  };
}

/** The prompt context for a content turn, likewise. */
function promptCtx(over: Partial<AskPromptContext> = {}): AskPromptContext {
  return { mode: 'library', kind: 'content', profile: [], memories: [], hasSources: true, ...over };
}

async function collect(gen: AsyncGenerator<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(stream, init);
}

function delta(text: string): string {
  return `event: content_block_delta\ndata: ${JSON.stringify({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text },
  })}\n\n`;
}

describe('buildAskSystemPrompt', () => {
  it('states the grounding contract: sources-only, cite, refuse when absent', () => {
    const prompt = buildAskSystemPrompt(promptCtx());
    expect(prompt).toContain('ONLY from the numbered Sources');
    expect(prompt).toContain('Do not use outside knowledge');
    expect(prompt).toContain('square brackets');
    expect(prompt).toContain("I couldn't find that in your newsletters");
  });

  // AskMessage.tsx renders the answer with `whitespace-pre-wrap` and no
  // markdown parser, so a model that writes **bold** puts literal asterisks on
  // the reader's screen. Found by looking at the rendered panel — jsdom shows
  // the same string whether or not it is markdown, so no existing test could
  // have caught it.
  it('tells the model to write plain prose, because the panel renders text verbatim', () => {
    expect(buildAskSystemPrompt(promptCtx())).toContain('No markdown');
  });

  it('tailors the corpus description per mode', () => {
    expect(buildAskSystemPrompt(promptCtx({ mode: 'this_issue' }))).toContain('currently reading');
    expect(buildAskSystemPrompt(promptCtx({ mode: 'discover' }))).toContain('could subscribe to');
  });

  // The reported bug: "hello" came back "Good morning". Nothing ever told the
  // model the hour, so it furnished one. Both variants must forbid it — a
  // content turn can be just as vague.
  it.each(['content', 'social', 'meta'] as const)(
    'forbids guessing the time of day on a %s turn',
    (kind) => {
      const prompt = buildAskSystemPrompt(promptCtx({ kind }));
      expect(prompt).toContain('Never guess the time of day');
      expect(prompt).toContain('do not invent one');
    },
  );

  it.each(['content', 'social', 'meta'] as const)(
    'carries the brand voice on a %s turn',
    (kind) => {
      const prompt = buildAskSystemPrompt(promptCtx({ kind }));
      expect(prompt).toContain('thoughtful editor with a calculator');
      expect(prompt).toContain('No exclamation points');
      expect(prompt).toContain('No emoji');
      expect(prompt).toContain('No markdown');
    },
  );

  describe('social and meta turns', () => {
    // The grounding contract is meaningless without sources, and leaving the
    // citation instruction in is how a greeting acquires a "[1]".
    it.each(['social', 'meta'] as const)('drops the grounding contract on a %s turn', (kind) => {
      const prompt = buildAskSystemPrompt(promptCtx({ kind, hasSources: false }));
      expect(prompt).not.toContain('ONLY from the numbered Sources');
      expect(prompt).not.toContain('square brackets');
      expect(prompt).toContain('you must not cite anything');
    });

    it('scripts a plain greeting and one offer, and names the failure directly', () => {
      const prompt = buildAskSystemPrompt(promptCtx({ kind: 'social', hasSources: false }));
      expect(prompt).toContain('not "Good morning"');
      expect(prompt).toContain('do not repeat an offer');
      expect(prompt).toContain('Do not summarise a newsletter');
    });

    /**
     * Observed against the live model: given an unconditional "greet back" rule
     * and a separate "acknowledge a sign-off" rule, it applied both and
     * answered "Hello Priya. You are welcome." to a bare "thanks". The two
     * branches have to be mutually exclusive in the text itself.
     */
    it('makes greeting conditional on being greeted, so a sign-off is not', () => {
      const prompt = buildAskSystemPrompt(promptCtx({ kind: 'social', hasSources: false }));
      expect(prompt).toContain('If they greeted you, greet back plainly');
      expect(prompt).toContain('If instead they thanked you or signed off, do not greet them');
      // The unconditional imperative must be gone, not merely qualified later.
      expect(prompt).not.toContain('- Greet back plainly');
    });

    it('adds a self-description only for a meta turn', () => {
      const meta = buildAskSystemPrompt(promptCtx({ kind: 'meta', hasSources: false }));
      const social = buildAskSystemPrompt(promptCtx({ kind: 'social', hasSources: false }));
      expect(meta).toContain('You do not browse the web');
      expect(social).not.toContain('You do not browse the web');
    });
  });

  describe('empty sources', () => {
    // Without this the model's only script was a refusal that reads as a dead
    // end, so given anything at all it would rather talk about that instead.
    it('tells a content turn to refuse and then narrow, but only when empty', () => {
      const empty = buildAskSystemPrompt(promptCtx({ hasSources: false }));
      expect(empty).toContain('The Sources are empty');
      expect(empty).toContain('ask one short question that would narrow it down');
      expect(buildAskSystemPrompt(promptCtx({ hasSources: true }))).not.toContain(
        'The Sources are empty',
      );
    });
  });

  describe('reader context', () => {
    it('omits both blocks entirely when nothing is known', () => {
      const prompt = buildAskSystemPrompt(promptCtx());
      expect(prompt).not.toContain('About this reader');
      expect(prompt).not.toContain('learned about this reader');
    });

    it('renders the profile and memories as separate labelled blocks', () => {
      const prompt = buildAskSystemPrompt(
        promptCtx({ profile: ['They go by Priya.'], memories: ['Trades credit.'] }),
      );
      expect(prompt).toContain('About this reader:\n- They go by Priya.');
      expect(prompt).toContain('- Trades credit.');
    });

    // A model told to cite everything will try to cite these, and the persist
    // path would then strip the marker and leave the claim unattributed.
    it('tells the model memories are not sources', () => {
      const prompt = buildAskSystemPrompt(promptCtx({ memories: ['Trades credit.'] }));
      expect(prompt).toContain('They are not sources. Never cite them');
    });
  });
});

describe('buildSourcesBlock', () => {
  it('numbers sources from 1 with origin, sender, subject, and body', () => {
    const block = buildSourcesBlock([source(1), source(2)]);
    // The `(your newsletters)` / `(the web)` label is what lets the model tell
    // the two corpora apart; without it "lead with the reader's own
    // newsletters" is unfollowable rather than merely ignored.
    expect(block).toContain('[1] (your newsletters) Sender 1 — Subject 1');
    expect(block).toContain('Body text 1');
    expect(block).toContain('[2] (your newsletters) Sender 2 — Subject 2');
  });

  it('marks an empty source set', () => {
    expect(buildSourcesBlock([])).toBe('Sources: (none found)');
  });
});

describe('buildAskMessages', () => {
  it('appends the question + sources after the prior turns', () => {
    const messages = buildAskMessages(
      input({
        question: 'What did they say about rates?',
        history: [
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: 'hello' },
        ],
        sources: [source(1)],
      }),
    );
    expect(messages).toHaveLength(3);
    expect(messages[0]).toEqual({ role: 'user', content: 'hi' });
    const last = messages[2];
    expect(last!.role).toBe('user');
    expect(last!.content).toContain('Question: What did they say about rates?');
    expect(last!.content).toContain('[1] (your newsletters) Sender 1 — Subject 1');
  });

  // Replayed history is the bare `content` column, so its [n] markers index
  // into sources that are no longer present. On a social turn there is no
  // Sources block at all, and a transcript full of citations pulls the model
  // straight back into newsletter-speak — the exact regression being fixed.
  it('strips stale citation markers from replayed history on a social turn', () => {
    const history: AskGenerationInput['history'] = [
      { role: 'user', content: 'why rates?' },
      { role: 'assistant', content: 'The Fed raised rates [1][2]. It cited inflation [1].' },
    ];
    const messages = buildAskMessages(input({ kind: 'social', question: 'hi', history }));
    expect(messages[1]?.content).toBe('The Fed raised rates. It cited inflation.');
  });

  it('leaves history untouched on a content turn, where a Sources block follows', () => {
    const history: AskGenerationInput['history'] = [
      { role: 'assistant', content: 'The Fed raised rates [1].' },
    ];
    const messages = buildAskMessages(input({ history, sources: [source(1)] }));
    expect(messages[0]?.content).toBe('The Fed raised rates [1].');
  });

  it('never rewrites the reader’s own words', () => {
    const history: AskGenerationInput['history'] = [{ role: 'user', content: 'what about [1]?' }];
    const messages = buildAskMessages(input({ kind: 'social', history }));
    expect(messages[0]?.content).toBe('what about [1]?');
  });
});

describe('buildAskRequest', () => {
  it('uses the configured ask model and carries the grounding contract', () => {
    const req = buildAskRequest(config, input({ sources: [source(1)] }));
    expect(req.feature).toBe('ask');
    expect(req.model).toBe('claude-sonnet-5');
    expect(req.maxOutputTokens).toBe(ASK_MAX_TOKENS);
    expect(req.system).toContain('ONLY from the numbered Sources');
  });

  // The bare id from config, not a provider-namespaced one — namespacing is the
  // provider's job, and pre-applying it here would double-prefix on Bedrock.
  it('passes the model id through untransformed', () => {
    const req = buildAskRequest({ ...config, ANTHROPIC_PROVIDER: 'bedrock' } as Config, input());
    expect(req.model).toBe('claude-sonnet-5');
  });

  it('gives a social turn a much smaller output budget', () => {
    const req = buildAskRequest(config, input({ kind: 'social', question: 'hi' }));
    expect(req.maxOutputTokens).toBe(ASK_SOCIAL_MAX_TOKENS);
    expect(ASK_SOCIAL_MAX_TOKENS).toBeLessThan(ASK_MAX_TOKENS);
  });

  // `hasSources` is derived, never passed — two ways to say "there are no
  // sources" is one way for them to disagree.
  it('derives the empty-sources branch from the sources it was given', () => {
    expect(buildAskRequest(config, input({ sources: [] })).system).toContain(
      'The Sources are empty',
    );
    expect(buildAskRequest(config, input({ sources: [source(1)] })).system).not.toContain(
      'The Sources are empty',
    );
  });
});

describe('deriveConversationTitle', () => {
  it('collapses whitespace and truncates long questions', () => {
    expect(deriveConversationTitle('  what  is   this?  ')).toBe('what is this?');
    const long = 'a'.repeat(100);
    expect(deriveConversationTitle(long).length).toBeLessThanOrEqual(60);
    expect(deriveConversationTitle(long).endsWith('…')).toBe(true);
  });
});

/**
 * `readAnswerStream` moved to `services/ai/providers/anthropic-provider.ts` —
 * it parses Anthropic SSE frames, so it belongs on the vendor's side of the
 * boundary. Its cases live in `anthropic-provider.test.ts` now.
 */
describe('streamAnswer', () => {
  it('POSTs to Anthropic with the key + model and streams the answer', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      expect(_url).toBe('https://api.anthropic.com/v1/messages');
      const headers = init.headers as Record<string, string>;
      expect(headers['x-api-key']).toBe('sk-test');
      expect(headers['anthropic-version']).toBe('2023-06-01');
      const sent = JSON.parse(init.body as string);
      expect(sent.model).toBe('claude-sonnet-5');
      expect(sent.stream).toBe(true);
      expect(sent.messages.at(-1).content).toContain('Question: why rates?');
      return sseResponse([delta('Because '), delta('inflation [1].')]);
    }) as unknown as typeof fetch;

    const text = (
      await collect(
        streamAnswer(
          { config, fetchImpl },
          input({ question: 'why rates?', sources: [source(1)] }),
        ),
      )
    ).join('');
    expect(text).toBe('Because inflation [1].');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('throws on a non-OK response', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([], { status: 500 }),
    ) as unknown as typeof fetch;
    const gen = streamAnswer({ config, fetchImpl }, input());
    await expect(collect(gen)).rejects.toThrow(/ask stream failed: 500/);
  });
});
