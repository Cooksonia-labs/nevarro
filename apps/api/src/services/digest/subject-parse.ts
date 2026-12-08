import { oneLine, SUBJECT_BUDGET } from '@nevarro/email';

/**
 * Decides whether a model's subject line is allowed to reach an inbox.
 *
 * The prompt asks; this enforces. Every rule here has a matching line in
 * `subject-prompt.ts`, and the duplication is the point — a model that ignores
 * an instruction must produce a *rejected* line, not a shipped one.
 *
 * ## Reject, don't clamp — the opposite of `insights/parse.ts`
 *
 * Insights clamps a bad field rather than discarding the generation, because a
 * paid call with one long summary is still worth keeping and there is nothing
 * to fall back to. A subject has `digestEmailSubject`, which is good, free and
 * already shipping. So anything doubtful returns `null` and the caller uses
 * that instead. A clamped half-sentence in a mail list is worse than a plain
 * one.
 *
 * ## The first rule is a security control
 *
 * This string becomes a mail header. `oneLine` is the repo's existing scan for
 * exactly that, and it runs before anything else looks at the value. The model
 * is reading untrusted newsletter subject lines, so a hostile publisher can try
 * to steer it — the blast radius is one subject, and these rules bound it.
 */

/** Emoji and other pictographs, which `voice.md` bans everywhere. */
const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;

/**
 * A reinstated backlog count.
 *
 * Deliberately **not** "reject every digit": `Node Weekly 583` is a legitimate
 * thing for a subject to mention. What may not come back is the count of what
 * is waiting, which the digest stopped stating on purpose — a number in a mail
 * list is a measure of how far behind the reader is.
 */
const BACKLOG_COUNT = /\d+\s+(new|unread)\s+(issue|edition|newsletter|item)s?\b/i;

/** Quotes a model wraps its own answer in, which are not part of the answer. */
const WRAPPING_QUOTES = /^["'“”‘’`]+|["'“”‘’`]+$/g;

export interface SubjectValidationInput {
  /** The edition titles the prompt was given, to catch a verbatim echo. */
  editionSubjects: string[];
}

/**
 * Returns a subject safe to send, or `null` to fall back.
 *
 * `null` is an ordinary outcome, not an error: the caller has a good
 * deterministic subject and uses it.
 */
export function parseDigestSubject(raw: string, input: SubjectValidationInput): string | null {
  // 1. Header safety, before anything else reads the value.
  const flattened = oneLine(raw);

  // 2. Models reliably wrap a one-line answer in quotes. Strip, then trim.
  const candidate = flattened.replace(WRAPPING_QUOTES, '').trim();

  // 3. Nothing to send.
  if (!candidate) return null;

  // 4. The budget the template is held to. Reject rather than truncate — the
  //    ceiling exists so a phone does not cut mid-word, and truncating here
  //    would do by hand the thing it is meant to prevent.
  if (candidate.length > SUBJECT_BUDGET) return null;

  // 5. `voice.md`: no exclamation points outside error states.
  if (candidate.includes('!')) return null;

  // 6. `voice.md`: no emoji anywhere.
  if (PICTOGRAPHIC.test(candidate)) return null;

  // 7. The backlog count, which this email deliberately no longer states.
  if (BACKLOG_COUNT.test(candidate)) return null;

  // 8. A verbatim edition title is not a subject *about* the day, and it is
  //    what a model falls back to when it has ignored the instruction. Compared
  //    case- and whitespace-insensitively so near-copies are caught too.
  const normalised = normalise(candidate);
  if (input.editionSubjects.some((s) => normalise(s) === normalised)) return null;

  return candidate;
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/\s+/g, ' ').trim();
}
