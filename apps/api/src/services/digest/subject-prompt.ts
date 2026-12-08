/**
 * The prompt that asks a model for the daily digest's subject line.
 *
 * Pure, and feature-local by rule: prompts and their validators live with the
 * feature, never inside `services/ai/`, so each surface keeps one home rather
 * than two.
 *
 * ## What the model is given, and what it is not
 *
 * Publication names and edition subjects — nothing else. Not snippets, not
 * bodies, not the reader's name, address, counts or history. Two reasons, and
 * the second is the load-bearing one:
 *
 * - A subject line does not need more. The titles are what a reader is
 *   deciding on, and they are what the deterministic subject already names.
 * - Everything here crosses to a third-party model. Edition subjects are
 *   already sent for insights and summaries; the reader's own identity is not,
 *   and this is not the feature to start with.
 *
 * ## Why so many rules
 *
 * Every line in `RULES` has a matching check in `subject-parse.ts`. That is
 * deliberate duplication: the prompt is a request and the validator is the
 * enforcement, and a model that ignores a request should produce a rejected
 * line rather than a shipped one. If you add a rule here, add its check there.
 */

/** Past this many editions the prompt stops being a prompt and starts being a corpus. */
const MAX_EDITIONS_IN_PROMPT = 8;

export interface SubjectPromptEdition {
  senderName: string;
  subject: string;
}

export interface SubjectPromptInput {
  /** Already sliced to what the email lists — see `buildSubjectPromptInput`. */
  editions: SubjectPromptEdition[];
}

/**
 * The instruction block.
 *
 * The tone target is the house voice, which is narrower than "be funny":
 * `voice.md` asks for "a thoughtful editor with a calculator… Never
 * breathless", bans exclamation points and emoji outright, and requires
 * sentence case. So the ask is dry wit — the line a sharp editor would write
 * over the day's post — not marketing cheer.
 */
const RULES = [
  'You write the subject line for one reader’s daily newsletter digest.',
  'You are given the publications that sent today’s editions and their titles.',
  '',
  'Write ONE subject line that makes this specific day sound worth opening.',
  '',
  'Rules:',
  '- Under 60 characters. Shorter is better.',
  '- Sentence case. Not title case.',
  '- Dry, wry, specific. The voice is a sharp editor with a raised eyebrow, not an advertisement.',
  '- Draw on what the editions are actually about. A line that would fit any day is a failure.',
  '- No exclamation points. No emoji. No ALL CAPS.',
  '- Never state how many issues, editions or unread items there are.',
  '- Do not copy an edition title verbatim; write about them.',
  '- No quotation marks around the line, no preamble, no explanation.',
  '',
  'Reply with the subject line and nothing else.',
].join('\n');

/** The system instruction. Stable across calls, so it is a constant, not a build. */
export function buildSubjectSystemPrompt(): string {
  return RULES;
}

/**
 * The per-digest message: what arrived, as `Publication — Title` lines.
 *
 * Capped at `MAX_EDITIONS_IN_PROMPT`. A reader with fifty unread editions does
 * not get a better subject from all fifty, and the cap bounds both the token
 * bill and how much of someone's reading crosses to a vendor.
 */
export function buildSubjectUserMessage(input: SubjectPromptInput): string {
  const lines = input.editions
    .slice(0, MAX_EDITIONS_IN_PROMPT)
    .map((e) => {
      const name = e.senderName.trim() || 'Unknown publication';
      const subject = e.subject.trim() || '(untitled)';
      return `- ${name} — ${subject}`;
    })
    .join('\n');

  return `Today’s editions:\n${lines}`;
}
