/**
 * Pure text chunking + keyword ranking for Ask retrieval.
 *
 * `this_issue` mode has no external index — we hold one edition's body in memory,
 * split it into passages, and rank them against the question with a small BM25-ish
 * term-overlap score. Everything here is deterministic and I/O-free so it unit-tests
 * without a DB or Typesense.
 */

/** A contiguous slice of an edition's body text. */
export interface Passage {
  text: string;
  /** 0-based position in the original passage order (for stable tie-breaks). */
  index: number;
}

export interface ScoredPassage extends Passage {
  score: number;
}

const DEFAULT_CHUNK_CHARS = 900;
const DEFAULT_OVERLAP_CHARS = 150;

/**
 * Split text into overlapping passages of roughly `chunkChars`, preferring to
 * break on paragraph/sentence boundaries so a passage reads as a coherent unit.
 * Overlap keeps a fact that straddles a boundary retrievable from both sides.
 */
export function chunkText(
  text: string,
  {
    chunkChars = DEFAULT_CHUNK_CHARS,
    overlapChars = DEFAULT_OVERLAP_CHARS,
  }: {
    chunkChars?: number;
    overlapChars?: number;
  } = {},
): Passage[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= chunkChars) return [{ text: clean, index: 0 }];

  const passages: Passage[] = [];
  let start = 0;
  let index = 0;
  while (start < clean.length) {
    let end = Math.min(start + chunkChars, clean.length);
    if (end < clean.length) {
      // Prefer a sentence/paragraph boundary within the trailing third.
      const window = clean.slice(start, end);
      const lastBreak = Math.max(
        window.lastIndexOf('. '),
        window.lastIndexOf('! '),
        window.lastIndexOf('? '),
      );
      if (lastBreak > chunkChars * 0.6) end = start + lastBreak + 1;
    }
    passages.push({ text: clean.slice(start, end).trim(), index: index++ });
    if (end >= clean.length) break;
    start = Math.max(end - overlapChars, start + 1);
  }
  return passages;
}

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'of',
  'to',
  'in',
  'on',
  'for',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'it',
  'this',
  'that',
  'these',
  'those',
  'with',
  'as',
  'at',
  'by',
  'from',
  'about',
  'into',
  'what',
  'which',
  'who',
  'whom',
  'how',
  'why',
  'when',
  'where',
  'do',
  'does',
  'did',
  'i',
  'you',
  'me',
  'my',
  'we',
  'they',
]);

/** Lowercased, de-punctuated, stop-word-free terms. Exported for tests. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

/**
 * Score a passage against query terms: sum of per-term (tf saturated) weighted by
 * a length norm, plus a small bonus for covering distinct query terms so a passage
 * that touches every word beats one that repeats a single word.
 */
export function scorePassage(passageText: string, queryTerms: string[]): number {
  if (queryTerms.length === 0) return 0;
  const tokens = tokenize(passageText);
  if (tokens.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const tok of tokens) counts.set(tok, (counts.get(tok) ?? 0) + 1);

  let score = 0;
  let covered = 0;
  const lengthNorm = 1 / (1 + Math.log1p(tokens.length));
  for (const term of new Set(queryTerms)) {
    const tf = counts.get(term) ?? 0;
    if (tf > 0) {
      covered += 1;
      // Saturating tf so a keyword-stuffed passage can't run away with the score.
      score += (tf / (tf + 1.2)) * lengthNorm;
    }
  }
  const coverageBonus = covered / new Set(queryTerms).size;
  return score + coverageBonus * 0.5;
}

/**
 * Rank passages against a question, returning the top `limit` with a positive
 * score, most relevant first (stable by original order on ties).
 */
export function rankPassages(passages: Passage[], query: string, limit = 5): ScoredPassage[] {
  const terms = tokenize(query);
  return passages
    .map((p) => ({ ...p, score: scorePassage(p.text, terms) }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit);
}
