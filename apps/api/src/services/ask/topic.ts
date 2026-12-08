/**
 * Turning a Discover question into a catalog query.
 *
 * "find me cooking newsletters" is a sentence; the catalog wants "cooking".
 * Sent whole, the imperative lead-in and the word "newsletters" are just noise
 * competing with the one word that carries the topic — and every catalog row is
 * a newsletter, so "newsletters" discriminates nothing.
 *
 * Deliberately a **pure lexical function, not a model call**. The alternative —
 * asking the model to extract a topic before searching — adds a round trip and
 * a failure mode to the front of every Discover turn, and cannot be unit-tested
 * without a provider. If real queries show this is not enough, a structured
 * extraction step is the follow-up, not the opening move.
 *
 * It is conservative in the same way `turn.ts` is: it may only ever *fail to*
 * strip something. Anything it does not recognise passes through untouched, and
 * a strip that would leave nothing is abandoned in favour of the original — a
 * query that is merely noisy beats a query that is empty, which `retrieveDiscover`
 * would refuse outright.
 */

/**
 * Imperative openers, longest first so "can you recommend" wins over "can you".
 * Anchored at the start; a phrase appearing mid-sentence is left alone.
 */
const LEAD_INS: string[] = [
  'can you recommend some',
  'can you recommend any',
  'can you recommend',
  'can you suggest some',
  'can you suggest any',
  'can you suggest',
  'can you find me some',
  'can you find me any',
  'can you find me',
  'can you find',
  'i am looking for some',
  'i am looking for any',
  'i am looking for',
  'im looking for some',
  'im looking for',
  'looking for some',
  'looking for',
  'what are the best',
  'what are some good',
  'what are some',
  'whats a good',
  'what is a good',
  'are there any good',
  'are there any',
  'do you know any good',
  'do you know any',
  'show me some',
  'show me any',
  'show me',
  'find me some',
  'find me any',
  'find me',
  'get me some',
  'get me',
  'give me some',
  'give me',
  'recommend me some',
  'recommend me',
  'recommend some',
  'recommend any',
  'recommend',
  'suggest some',
  'suggest any',
  'suggest',
  'any good',
  'any',
  'best',
  'good',
  'top',
  'find',
];

/**
 * Trailing words that describe the *container* rather than the topic. Every row
 * in the catalog is a newsletter, so these never narrow anything.
 */
const TRAILERS: string[] = [
  'newsletters to subscribe to',
  'newsletters to read',
  'newsletters i should read',
  'newsletters i can subscribe to',
  'newsletter recommendations',
  'newsletters',
  'newsletter',
  'substacks',
  'substack',
  'publications',
  'publication',
  'writers',
  'blogs',
  'blog',
];

/** Words that only ever connect — dropped when they are left stranded at an edge. */
const EDGE_FILLER = new Set(['about', 'on', 'for', 'in', 'of', 'to', 'the', 'a', 'an', 'some']);

/**
 * The container nouns again, as single words, for the *leading* case.
 *
 * "recommend newsletters about cooking" strips its lead-in and leaves the
 * container at the front rather than the end, where {@link TRAILERS} would have
 * caught it. Only stripped when a connective follows, so "newsletter economics"
 * — plausibly a real topic — is left alone.
 */
const CONTAINER_HEAD = new Set([
  'newsletters',
  'newsletter',
  'substacks',
  'substack',
  'publications',
  'publication',
  'blogs',
  'blog',
]);

const HEAD_CONNECTIVE = new Set(['about', 'on', 'for', 'covering', 'discussing', 'regarding']);

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strip the longest matching phrase from `list` at the given edge, once. */
function stripEdge(words: string[], list: string[], edge: 'start' | 'end'): string[] {
  for (const phrase of list) {
    const parts = phrase.split(' ');
    if (parts.length > words.length) continue;
    const slice = edge === 'start' ? words.slice(0, parts.length) : words.slice(-parts.length);
    if (slice.join(' ') === phrase) {
      return edge === 'start' ? words.slice(parts.length) : words.slice(0, -parts.length);
    }
  }
  return words;
}

/**
 * The topic to search the catalog for. Returns the original question when
 * stripping would leave nothing — "any good newsletters?" has no topic, and the
 * raw text at least lets the catalog's own relevance decide.
 */
export function extractDiscoveryTopic(question: string): string {
  const normalized = normalize(question);
  if (normalized === '') return question.trim();

  let words = normalized.split(' ');

  // Lead-ins can stack: "find me some good cooking newsletters".
  for (let i = 0; i < 3; i++) {
    const next = stripEdge(words, LEAD_INS, 'start');
    if (next.length === words.length) break;
    words = next;
  }
  words = stripEdge(words, TRAILERS, 'end');

  // "newsletters about cooking" → "cooking". Requires the connective, so a
  // topic that merely starts with a container noun survives.
  if (words.length > 2 && CONTAINER_HEAD.has(words[0]!) && HEAD_CONNECTIVE.has(words[1]!)) {
    words = words.slice(2);
  }

  // Connectives left dangling by the strips above ("me about cooking" → "cooking").
  while (words.length > 0 && EDGE_FILLER.has(words[0]!)) words = words.slice(1);
  while (words.length > 0 && EDGE_FILLER.has(words[words.length - 1]!)) words = words.slice(0, -1);

  const topic = words.join(' ').trim();
  return topic === '' ? question.trim() : topic;
}
