import { describe, expect, it } from 'vitest';
import { chunkText, rankPassages, scorePassage, tokenize } from '../../src/services/ask/chunk.js';

describe('tokenize', () => {
  it('lowercases, strips punctuation, and drops stop words', () => {
    expect(tokenize('The Fed raised RATES, sharply!')).toEqual([
      'fed',
      'raised',
      'rates',
      'sharply',
    ]);
  });

  it('drops single-character tokens', () => {
    expect(tokenize('a b cd')).toEqual(['cd']);
  });
});

describe('chunkText', () => {
  it('returns a single passage for short text', () => {
    const passages = chunkText('One short paragraph.');
    expect(passages).toHaveLength(1);
    expect(passages[0]).toMatchObject({ index: 0, text: 'One short paragraph.' });
  });

  it('returns nothing for empty/whitespace input', () => {
    expect(chunkText('   \n\t ')).toEqual([]);
  });

  it('splits long text into overlapping, ordered passages', () => {
    const sentence = 'The quarterly report covered revenue growth and margins. ';
    const passages = chunkText(sentence.repeat(60), { chunkChars: 400, overlapChars: 80 });
    expect(passages.length).toBeGreaterThan(1);
    passages.forEach((p, i) => expect(p.index).toBe(i));
    // Overlap: the tail of one passage reappears at the head of the next.
    const tail = passages[0]!.text.slice(-40);
    expect(passages[1]!.text.includes(tail.trim().split(' ').slice(-3).join(' '))).toBe(true);
  });
});

describe('scorePassage', () => {
  it('is zero with no query terms or no overlap', () => {
    expect(scorePassage('anything here', [])).toBe(0);
    expect(scorePassage('nothing relevant', ['quantum', 'physics'])).toBe(0);
  });

  it('rewards covering more distinct query terms', () => {
    const both = scorePassage('interest rates and inflation both rose', ['rates', 'inflation']);
    const one = scorePassage('interest rates rates rates rose', ['rates', 'inflation']);
    expect(both).toBeGreaterThan(one);
  });
});

describe('rankPassages', () => {
  const passages = [
    { text: 'A note about gardening and tomatoes.', index: 0 },
    { text: 'The central bank raised interest rates to fight inflation.', index: 1 },
    { text: 'Weather was mild all week.', index: 2 },
  ];

  it('returns the most relevant passage first and filters non-matches', () => {
    const ranked = rankPassages(passages, 'what did they say about interest rates and inflation?');
    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.index).toBe(1);
    expect(ranked[0]!.score).toBeGreaterThan(0);
  });

  it('honours the limit', () => {
    const ranked = rankPassages(
      [
        { text: 'rates rates', index: 0 },
        { text: 'rates inflation', index: 1 },
        { text: 'inflation rates', index: 2 },
      ],
      'rates inflation',
      2,
    );
    expect(ranked).toHaveLength(2);
  });

  it('returns nothing when the query is empty', () => {
    expect(rankPassages(passages, '')).toEqual([]);
  });
});
