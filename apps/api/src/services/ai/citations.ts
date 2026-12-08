/**
 * Citation validation — the model is not trusted to cite honestly.
 *
 * Nevarro grounds answers two different ways, and each needs a different check:
 *
 * - **Stack Review** has the model return positional indices into an edition
 *   block the server itself built, never issue ids, so id-forgery is
 *   structurally impossible. `stack-review/parse.ts` validates those indices,
 *   drops out-of-range ones, drops topics left with no citation, and recomputes
 *   the counts. That is already the validator for that surface; it is not
 *   duplicated here.
 *
 * - **Ask** streams prose containing `[n]` markers that index into the
 *   retrieved source list. The `Citation[]` sent to the client is the retrieved
 *   set itself — deterministic, emitted before generation, and impossible to
 *   hallucinate — but the markers inside the prose were never checked. A model
 *   that writes `[7]` over five sources renders a citation chip pointing at
 *   nothing. That is what this module fixes.
 *
 * Pure: no I/O, no Prisma, no ownership lookups. Whether the reader may see a
 * source is decided upstream, when the evidence is gathered — `retrieve()`
 * scopes to subscribed senders, and `gatherCorpus` gates on a live
 * subscription. Re-deriving that here would be a second, weaker copy of an
 * access rule that already has an owner.
 */

/** `[1]`, `[12]` — the marker shape the Ask system prompt asks for. */
const MARKER = /\[(\d{1,3})\]/g;

export interface SanitizedAnswer {
  /** The answer with every out-of-range marker removed. */
  text: string;
  /** 1-based indices that survived, in first-seen order, deduped. */
  cited: number[];
  /** 1-based indices that were dropped, in first-seen order, deduped. */
  dropped: number[];
}

/**
 * Strip `[n]` markers that don't point at a supplied source.
 *
 * Dropping rather than rejecting matches the convention `parse.ts` already
 * set: one bad citation shouldn't discard an answer that is otherwise
 * grounded and that we paid for. This never throws and never returns null —
 * an answer is never lost to a bad marker.
 *
 * Called on the **accumulated** answer once the stream finishes, never
 * mid-stream: a marker can straddle two deltas, and rewriting tokens in flight
 * would mean buffering the stream and giving up the incremental UX.
 */
export function sanitizeCitationMarkers(text: string, sourceCount: number): SanitizedAnswer {
  const cited: number[] = [];
  const dropped: number[] = [];

  const sanitized = text.replace(MARKER, (match, digits: string) => {
    const n = Number(digits);
    const valid = Number.isInteger(n) && n >= 1 && n <= sourceCount;
    const seen = valid ? cited : dropped;
    if (!seen.includes(n)) seen.push(n);
    return valid ? match : '';
  });

  return { text: dropped.length === 0 ? text : tidy(sanitized), cited, dropped };
}

/**
 * Close the gaps a removed marker leaves.
 *
 * Only runs when something was actually dropped, so an untouched answer is
 * returned byte-identical rather than whitespace-normalised — reflowing prose
 * nobody complained about is its own regression.
 */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+([,.;:!?])/g, '$1') // "rates ." -> "rates."
    .replace(/[ \t]{2,}/g, ' ') // "rose  sharply" -> "rose sharply"
    .replace(/[ \t]+$/gm, ''); // trailing space a marker left at EOL
}
