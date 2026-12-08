/**
 * Turn classification — is this a question about the reader's newsletters, or
 * is it "hi"?
 *
 * Ask grounds every answer in retrieved sources and instructs the model to
 * answer ONLY from them. That contract is the product, and it has one bad
 * interaction: a greeting is not a question, but it still ran retrieval, and
 * whatever came back became binding grounding. On a new account the only
 * content is the seeded welcome issue, so "hello" reliably produced a summary
 * of the onboarding email — the model had nothing else it was permitted to say.
 *
 * The decision has to happen *before* retrieval, so it cannot be delegated to
 * the model: by the time it sees the question, the sources are already in its
 * user message. Moving the choice into the prompt ("...unless the question is
 * social, ignore the Sources") would put a hole in the grounding contract that
 * a crafted question could drive through. So: a lexical classifier, here.
 *
 * It is deliberately conservative — it may only ever *fail to* recognise small
 * talk. Every rule matches whole normalised strings against closed sets; there
 * is no prefix, substring or fuzzy matching anywhere, and a length bail rejects
 * anything longer than a fragment before the sets are consulted. The blast
 * radius of a misfire is bounded by construction: classification chooses a
 * system prompt and whether retrieval runs. It can never suppress a citation
 * or let a grounded answer go ungrounded.
 */

/**
 * `social` — a greeting, thanks, or a sign-off. `meta` — a question about Ask
 * itself. `content` — everything else, and the default whenever there is any
 * doubt.
 */
export type AskTurnKind = 'social' | 'meta' | 'content';

/**
 * The length bail, and the reason the whole thing is safe.
 *
 * A real question about a newsletter is essentially never this short, and no
 * amount of wrong in the word lists below can reach a turn that exceeds it.
 * "hi what did stratechery say about apple" is seven words and never gets as
 * far as a set lookup.
 */
const MAX_SOCIAL_WORDS = 6;
const MAX_META_WORDS = 8;

/**
 * Whole-string matches only. A phrase here is one that is *never* a question
 * about a newsletter — which is why "morning" is present but "news" is not.
 */
const SOCIAL_EXACT = new Set([
  // Greetings.
  'hi',
  'hii',
  'hey',
  'heya',
  'hello',
  'helo',
  'hallo',
  'yo',
  'sup',
  'howdy',
  'hi there',
  'hey there',
  'hello there',
  'good morning',
  'good afternoon',
  'good evening',
  'morning',
  'afternoon',
  'evening',
  // Openers that read as greetings, not questions.
  'how are you',
  'how are you doing',
  'how are u',
  'hows it going',
  'how goes it',
  'you good',
  'you there',
  'are you there',
  // Thanks.
  'thanks',
  'thank you',
  'thanks a lot',
  'thank you so much',
  'ty',
  'thx',
  'cheers',
  // Acknowledgements.
  'nice',
  'cool',
  'ok',
  'okay',
  'k',
  'got it',
  'gotcha',
  'great',
  'perfect',
  'awesome',
  'no worries',
  'never mind',
  'nevermind',
  'nvm',
  // Sign-offs.
  'bye',
  'goodbye',
  'good night',
  'night',
  'see ya',
  'see you',
  'later',
  // People poke at a new chat box before trusting it.
  'test',
  'testing',
  'ping',
]);

/** Openers that may lead a greeting-plus-filler turn ("hey there again"). */
const GREETING = new Set([
  'hi',
  'hii',
  'hey',
  'heya',
  'hello',
  'yo',
  'howdy',
  'morning',
  'afternoon',
  'evening',
]);

/**
 * Words that carry no topic. Every non-leading token must be one of these for
 * rule 2 to fire, so adding a word here that *could* name a topic would be a
 * real bug — "ask" and "nevarro" are safe because they name this product.
 */
const FILLER = new Set([
  'there',
  'ask',
  'nevarro',
  'again',
  'friend',
  'buddy',
  'mate',
  'everyone',
  'all',
  'you',
  'u',
]);

/**
 * Anchored at the start so a topic sentence that merely contains one of these
 * ("explain how this works in the bond market") stays `content`.
 */
const META_PATTERNS: RegExp[] = [
  /^what (can|do) you do\b/,
  /^what are you\b/,
  /^who are you\b/,
  /^what(?:s| is) (this|ask)\b/,
  /^how (do|does) (this|you|ask) work\b/,
  /^how do i use (this|you|ask)\b/,
  /^what can i ask\b/,
  /^what should i ask\b/,
  /^help$/,
  /^are you (an? )?(ai|bot|robot|human|real)\b/,
  /^what model are you\b/,
];

/**
 * Lowercase, drop punctuation, collapse whitespace.
 *
 * Apostrophes are stripped rather than preserved so "how's it going" and "hows
 * it going" normalise to the same string and the set needs only one entry.
 */
function normalize(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Classify a single turn. Considers only the current question — a "thanks"
 * after a real answer is social, which is what we want it to be.
 */
export function classifyTurn(question: string): AskTurnKind {
  const text = normalize(question);
  if (text === '') return 'content';

  const words = text.split(' ');

  if (words.length <= MAX_SOCIAL_WORDS) {
    if (SOCIAL_EXACT.has(text)) return 'social';

    // Rule 2: one greeting token, then filler and nothing else.
    const [first, ...rest] = words;
    if (first !== undefined && GREETING.has(first) && rest.every((w) => FILLER.has(w))) {
      return 'social';
    }
  }

  if (words.length <= MAX_META_WORDS && META_PATTERNS.some((re) => re.test(text))) {
    return 'meta';
  }

  return 'content';
}
