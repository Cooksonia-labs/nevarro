import { describe, expect, it } from 'vitest';
import { AskMemoryKind } from '@prisma/client';
import { parseMemories } from '../../src/services/ask/memory/parse.js';
import {
  buildMemorySystemPrompt,
  buildMemoryTranscript,
} from '../../src/services/ask/memory/prompt.js';
import type { AskTurn } from '../../src/services/ask/service.js';

const wrap = (memories: unknown) => JSON.stringify({ memories });

describe('parseMemories', () => {
  it('accepts a well-formed entry of each kind', () => {
    const { memories } = parseMemories(
      wrap([
        { kind: 'context', key: 'job', value: 'Trades investment-grade credit.' },
        { kind: 'interest', key: 'topic-rates', value: 'Follows central bank rate decisions.' },
        { kind: 'preference', key: 'answer-length', value: 'Prefers two-sentence answers.' },
      ]),
    );
    expect(memories).toEqual([
      { kind: AskMemoryKind.CONTEXT, key: 'job', value: 'Trades investment-grade credit.' },
      {
        kind: AskMemoryKind.INTEREST,
        key: 'topic-rates',
        value: 'Follows central bank rate decisions.',
      },
      {
        kind: AskMemoryKind.PREFERENCE,
        key: 'answer-length',
        value: 'Prefers two-sentence answers.',
      },
    ]);
  });

  it('reads through a code fence and surrounding prose', () => {
    const raw =
      'Sure, here you go:\n```json\n{"memories":[{"kind":"context","key":"job","value":"Teaches."}]}\n```';
    expect(parseMemories(raw).memories).toHaveLength(1);
  });

  /**
   * Dropped, not defaulted. Unlike an insight's category there is no sensible
   * fallback, and a kind we did not ask for means the model was not following
   * the schema — which makes the rest of the entry suspect too.
   */
  it('drops an entry with an unknown kind rather than defaulting it', () => {
    const { memories } = parseMemories(
      wrap([
        { kind: 'secret', key: 'job', value: 'Trades credit.' },
        { kind: 'context', key: 'city', value: 'Works in publishing.' },
      ]),
    );
    expect(memories.map((m) => m.key)).toEqual(['city']);
  });

  it('slugifies and clamps the key', () => {
    const { memories } = parseMemories(
      wrap([{ kind: 'context', key: '  What They DO!! ', value: 'Teaches physics.' }]),
    );
    expect(memories[0]?.key).toBe('what-they-do');
  });

  it('clamps an overlong value and collapses its whitespace', () => {
    const { memories } = parseMemories(
      wrap([{ kind: 'context', key: 'job', value: `a\n\n  b ${'x'.repeat(400)}` }]),
    );
    expect(memories[0]?.value.length).toBe(180);
    expect(memories[0]?.value.startsWith('a b ')).toBe(true);
  });

  it('drops entries with a missing or non-string key or value', () => {
    const { memories } = parseMemories(
      wrap([
        { kind: 'context', key: '', value: 'Teaches.' },
        { kind: 'context', key: 'job', value: '   ' },
        { kind: 'context', key: 'role', value: 42 },
        { kind: 'context', key: 'ok', value: 'Teaches physics.' },
      ]),
    );
    expect(memories.map((m) => m.key)).toEqual(['ok']);
  });

  it('dedupes by key and caps at three per conversation', () => {
    const { memories } = parseMemories(
      wrap([
        { kind: 'context', key: 'job', value: 'First.' },
        { kind: 'context', key: 'job', value: 'Duplicate.' },
        { kind: 'interest', key: 'a', value: 'A.' },
        { kind: 'interest', key: 'b', value: 'B.' },
        { kind: 'interest', key: 'c', value: 'C.' },
      ]),
    );
    expect(memories).toHaveLength(3);
    expect(memories.map((m) => m.key)).toEqual(['job', 'a', 'b']);
  });

  /**
   * The prompt *asks* the model not to record personal data; this *enforces*
   * it. A memory is written to the database and then replayed into every
   * future prompt, so one bad row is persistent in a way a bad sentence is not.
   */
  describe('personal data', () => {
    const pii = [
      ['an email', 'Reachable at priya@example.com.'],
      ['a phone number', 'Their number is 555-0142-8891.'],
      ['a spaced phone number', 'Call them on 020 7946 0958.'],
      ['an account number', 'Account 4929123456780012.'],
    ] as const;

    it.each(pii)('drops a value containing %s', (_label, value) => {
      const { memories, droppedForPii } = parseMemories(
        wrap([{ kind: 'context', key: 'contact', value }]),
      );
      expect(memories).toEqual([]);
      expect(droppedForPii).toEqual(['contact']);
    });

    it('reports only the key, never the value, so logs do not collect the data', () => {
      const { droppedForPii } = parseMemories(
        wrap([{ kind: 'context', key: 'contact', value: 'Email priya@example.com.' }]),
      );
      expect(droppedForPii.join()).not.toContain('priya@example.com');
    });

    it('keeps an ordinary value that merely contains a small number', () => {
      const { memories } = parseMemories(
        wrap([{ kind: 'preference', key: 'length', value: 'Prefers 2 sentences.' }]),
      );
      expect(memories).toHaveLength(1);
    });
  });

  describe('malformed replies', () => {
    // Distillation is best-effort background work: it must never throw.
    it.each([
      ['empty text', ''],
      ['prose with no object', 'I could not find anything durable.'],
      ['broken json', '{"memories": ['],
      ['memories not an array', '{"memories": "none"}'],
      ['no memories key', '{"other": []}'],
      ['entries not objects', '{"memories": ["job", null, 7]}'],
    ])('returns nothing for %s', (_label, raw) => {
      expect(parseMemories(raw)).toEqual({ memories: [], droppedForPii: [] });
    });

    it('treats an empty array as the normal, correct answer', () => {
      expect(parseMemories(wrap([])).memories).toEqual([]);
    });
  });
});

describe('buildMemorySystemPrompt', () => {
  it('names the closed vocabulary and forbids personal data', () => {
    const prompt = buildMemorySystemPrompt();
    expect(prompt).toContain('"context" | "interest" | "preference"');
    expect(prompt).toContain('Never record a name, an email address');
  });

  // The failure mode is manufacturing a profile out of small talk, not
  // extracting too little — so the prompt has to say so outright.
  it('tells the model that extracting nothing is the common correct answer', () => {
    expect(buildMemorySystemPrompt()).toContain('An empty array is the correct and common answer');
  });

  it('scopes extraction to the reader, not the assistant or the newsletters', () => {
    const prompt = buildMemorySystemPrompt();
    expect(prompt).toContain('only what the READER said about themselves');
    expect(prompt).toContain('never extract anything from a newsletter');
  });
});

describe('buildMemoryTranscript', () => {
  const history: AskTurn[] = [
    { role: 'user', content: 'what did the fed do' },
    { role: 'assistant', content: 'It raised rates [1].' },
  ];

  it('labels the speakers and appends the current question last', () => {
    const t = buildMemoryTranscript(history, 'I trade credit, so that matters to me');
    expect(t).toContain('Reader: what did the fed do');
    expect(t).toContain('Assistant: It raised rates [1].');
    expect(t.endsWith('Reader: I trade credit, so that matters to me')).toBe(true);
  });

  // Truncating from the front would drop exactly the turn we care about.
  it('truncates from the start, keeping the most recent turns', () => {
    const long: AskTurn[] = [{ role: 'user', content: 'x'.repeat(5_000) }];
    const t = buildMemoryTranscript(long, 'I work in publishing', 200);
    expect(t.length).toBe(200);
    expect(t.endsWith('Reader: I work in publishing')).toBe(true);
  });

  it('keeps only the last few turns', () => {
    const many: AskTurn[] = Array.from({ length: 20 }, (_, i) => ({
      role: 'user' as const,
      content: `turn ${i}`,
    }));
    const t = buildMemoryTranscript(many, 'latest');
    expect(t).not.toContain('turn 0');
    expect(t).toContain('turn 19');
  });
});
