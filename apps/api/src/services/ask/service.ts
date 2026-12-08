/**
 * Ask generation — turns retrieved sources + a question into a streamed,
 * grounded, cited answer.
 *
 * All prompt builders are pure and unit-tested; the model call goes through the
 * AI service (`services/ai/`), so this file names no vendor and no wire format.
 * The whole thing is gated on `isAskConfigured` so the route can serve a
 * retrieval-only preview until a provider is credentialled.
 *
 * "Grounded" is enforced in the prompt: the model only ever sees the retrieved
 * `content`, is told to answer solely from it and cite sources by number, and to
 * say it couldn't find the answer rather than invent one. The structured
 * `Citation[]` returned to the client is the retrieved set itself — deterministic,
 * not parsed from the model output — and the `[n]` markers index into it.
 */
import type { Config } from '../../config.js';
import { isAskNewsConfigured } from '../../config.js';
import type { AskModeName, RetrievedSource } from './types.js';
import type { AskTurnKind } from './turn.js';
import type { AskWindow } from './window.js';
import { createAIService } from '../ai/ai-service.js';
import { sanitizeCitationMarkers } from '../ai/citations.js';
import type { AILogger } from '../ai/telemetry.js';
import type { AIRequest } from '../ai/types.js';

/** Answer length cap — grounded answers over a handful of sources stay short. */
export const ASK_MAX_TOKENS = 1024;

/**
 * A windowed question gets a larger budget.
 *
 * "What is going on with AI in the past week" is answered from up to ten
 * sources spanning two corpora, and it is asking for a survey rather than a
 * fact. At 1024 the model either drops sources or stops mid-sentence, and a
 * truncated briefing is worse than a short one because the reader cannot tell
 * which it is. Still a cap, not an invitation: the voice rules and the
 * lead-with-the-answer instruction still apply.
 */
export const ASK_BRIEFING_MAX_TOKENS = 1600;

/**
 * Small talk gets a much smaller budget than a grounded answer.
 *
 * A social turn carries no sources, which is exactly the state in which a model
 * is most inclined to fill the whole window with invention. Two sentences is
 * the brief; 200 tokens is room for it and little else.
 */
export const ASK_SOCIAL_MAX_TOKENS = 200;

export interface AskTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AskGenerationInput {
  mode: AskModeName;
  question: string;
  /** What sort of turn this is — decides the prompt and whether sources exist. */
  kind: AskTurnKind;
  /** Prior turns, oldest first, excluding the current question. */
  history: AskTurn[];
  /** Retrieved grounding, highest-relevance first. Empty for a non-content turn. */
  sources: RetrievedSource[];
  /**
   * Deterministic facts about the reader (name, timezone, topics, what they
   * subscribe to). Pass `[]` when nothing is known.
   */
  profile: string[];
  /** Durable facts learned from earlier conversations. Pass `[]` when none. */
  memories: string[];
  /**
   * The time window the question named, if any. Drives the answer budget and
   * lets the model frame the answer as "in the past week" rather than leaving
   * the reader to infer how current any of it is.
   */
  window?: AskWindow | null;
}

export interface AskServiceDeps {
  config: Config;
  fetchImpl?: typeof fetch;
  logger?: AILogger;
}

const MODE_CORPUS: Record<AskModeName, string> = {
  this_issue: 'the single newsletter issue the reader is currently reading',
  library: "the reader's own newsletter library (issues from senders they subscribe to)",
  discover: 'a catalog of newsletters the reader could subscribe to',
};

/** Everything the prompt builder needs. Pure input — no Prisma, no config. */
export interface AskPromptContext {
  mode: AskModeName;
  kind: AskTurnKind;
  profile: string[];
  memories: string[];
  /** Whether retrieval produced anything. Derived by the caller from `sources`. */
  hasSources: boolean;
  /**
   * Whether any retrieved source came from outside the reader's library.
   * Derived by the caller from `sources`, not from config: the feature being
   * enabled is not the same as this turn actually having web sources, and the
   * prompt must describe the sources in front of it rather than the ones it
   * might have had.
   */
  hasWebSources?: boolean;
  /**
   * Whether the news leg is switched on for this install at all.
   *
   * Distinct from {@link hasWebSources}, and both are needed: that one is about
   * the sources in front of the model on *this* turn, this one is about what
   * Ask can do. A meta turn ("what are you?") carries no sources, so it can
   * only answer from capability — and the honest answer changes when news is
   * on, because the stock line says "I do not browse the web".
   */
  newsAvailable?: boolean;
  /** The window the question named, if any. */
  window?: AskWindow | null;
}

/**
 * Voice, shared by every turn.
 *
 * Transcribed from `packages/ui/src/brand/voice.md` — a thoughtful editor with
 * a calculator, never breathless, never apologetic. The markdown ban is not
 * style: the panel renders answers as plain text (`whitespace-pre-wrap` in
 * AskMessage.tsx), so a model that writes **bold** puts literal asterisks on
 * the reader's screen. Caught in the browser, not by any test — jsdom renders
 * the same string either way. Fixing it here rather than with a markdown
 * renderer in the client avoids a new dependency and an HTML-injection surface
 * on model output.
 */
const VOICE_RULES = [
  'Voice:',
  '- You are a thoughtful editor with a calculator. Numbers are authoritative; prose is inviting.',
  '- Never breathless, never apologetic. Do not flatter the reader, and do not apologise for what you cannot do.',
  '- Sentence case. No exclamation points. No emoji, ever.',
  '- Short sentences. Lead with the answer, then the detail.',
  '- Write plain prose. No markdown: no **bold**, no headings, no bullet characters. Use paragraph breaks instead.',
  // The direct cause of the reported "good morning": with no grounding for a
  // greeting, the model furnished the one detail every greeting seems to want.
  // It has never been told the hour, and `profile` deliberately supplies a date
  // without one.
  "- Never guess the time of day, the date, the weather, the reader's location, or anything else you were not told. If you were not given the reader's name, do not invent one and do not use a placeholder.",
];

/** Reader context: deterministic profile first, then anything learned. */
function buildReaderBlock(ctx: AskPromptContext): string[] {
  const lines: string[] = [];
  if (ctx.profile.length > 0) {
    lines.push('', 'About this reader:', ...ctx.profile.map((p) => `- ${p}`));
  }
  if (ctx.memories.length > 0) {
    lines.push(
      '',
      'Things you have learned about this reader in earlier conversations:',
      ...ctx.memories.map((m) => `- ${m}`),
      // Memories are not retrieved sources and carry no citation index. Left
      // unsaid, a model that has been told to cite everything will try to cite
      // them, and `sanitizeCitationMarkers` would strip the marker at persist
      // time — leaving a claim in the transcript with its attribution removed.
      'These are context for how to answer. They are not sources. Never cite them, and never state them back to the reader as fact.',
    );
  }
  return lines;
}

/** The grounding contract. Pure — unit-tested for the rules that make Ask trustworthy. */
export function buildAskSystemPrompt(ctx: AskPromptContext): string {
  const intro =
    ctx.kind === 'content'
      ? `You are Ask, the reading assistant inside Nevarro, a newsletter app. You answer questions about ${MODE_CORPUS[ctx.mode]}.`
      : 'You are Ask, the reading assistant inside Nevarro, a newsletter app.';

  const body = ctx.kind === 'content' ? contentRules(ctx) : socialRules(ctx.kind === 'meta', ctx);

  return [intro, '', ...VOICE_RULES, ...buildReaderBlock(ctx), '', ...body].join('\n');
}

/**
 * The grounding contract proper. This is the trust boundary.
 *
 * "Answer ONLY from the numbered Sources" is unchanged and must stay — it is
 * the whole guarantee, and it holds identically whether a source is an edition
 * or a news article, because both arrive as server-retrieved text the model
 * never chose. What changed around it is the *description* of the corpus: with
 * a news leg the sources span two origins, so the old refusal line ("I couldn't
 * find that in your newsletters") would be wrong about where we looked.
 */
function contentRules(ctx: AskPromptContext): string[] {
  const hasSources = ctx.hasSources;
  const rules = [
    'Grounding rules — these are absolute:',
    '- Answer ONLY from the numbered Sources provided in the user message. Do not use outside knowledge.',
    '- Cite every claim with the source number in square brackets, e.g. [1] or [2][3].',
    ctx.hasWebSources
      ? '- If the Sources do not contain the answer, say "I couldn\'t find that in your newsletters or in the news I can see." and stop. Never invent an answer or a citation.'
      : '- If the Sources do not contain the answer, say "I couldn\'t find that in your newsletters." and stop. Never invent an answer or a citation.',
    '- Be concise and lead with the answer. Quote sparingly.',
  ];

  if (ctx.window) {
    // Without this the model has no idea the question was time-bounded, and
    // narrates retrieved material with no sense of period — "the Fed raised
    // rates" reads as now whether the edition is from Tuesday or from March.
    rules.push(
      `- The reader asked about ${ctx.window.label}. Every Source given to you is from that period. Frame the answer as covering ${ctx.window.label}, and do not imply it is a complete account of everything that happened.`,
    );
  }

  if (ctx.hasWebSources) {
    // The ordering rule is the product: the reader's own subscriptions are what
    // they pay attention to, and the outside sources are there to fill what
    // those missed. Stated as two separate instructions because a single
    // "combine them" reliably produced an undifferentiated blend in which the
    // reader could not tell which half was theirs.
    rules.push(
      '- The Sources come from two places, each labelled: "your newsletters" are editions the reader subscribes to, and "the web" are public news articles.',
      "- Lead with what the reader's own newsletters said, then add what the web sources add on top.",
      '- If the newsletters did not cover something the web sources did, say so plainly in a few words — that gap is useful to the reader, not an embarrassment.',
      '- Never imply a web source is something the reader subscribes to.',
    );
  }

  if (!hasSources) {
    // Without this, an empty Sources block left the model one scripted line —
    // a refusal that reads as a dead end. Given anything at all to talk about
    // it would rather talk, which is how a vague question turned into a summary
    // of whatever happened to be retrieved. Refusing *and moving the
    // conversation forward* has to be the scripted behaviour instead.
    rules.push(
      '- The Sources are empty for this question. Say you could not find it, then ask one short question that would narrow it down — a sender, a topic, or a timeframe. Do not answer from memory and do not summarise anything.',
    );
  }
  return rules;
}

/** Small talk and questions about Ask itself. No sources, so no citation contract. */
function socialRules(isMeta: boolean, ctx: AskPromptContext): string[] {
  const rules = [
    "This turn is small talk or a question about you, not a question about the reader's newsletters. There are no Sources, and you must not cite anything.",
    '',
    '- Reply in one or two sentences. Do not summarise a newsletter, do not list issues, and do not mention any specific sender or subject unless the reader named one.',
    // Greeting a "thanks" was an observed failure: told to greet back and to
    // acknowledge separately, the model did both and answered "Hello Priya.
    // You are welcome." Only one of these branches may apply to a turn.
    '- If they greeted you, greet back plainly — "Hello", not "Good morning", because you do not know what time it is where they are. Then offer one concrete thing you can do, phrased as an offer and not a sell. Vary it; do not repeat an offer you already made earlier in this conversation.',
    '- If instead they thanked you or signed off, do not greet them. Acknowledge it in a few words and stop, with no offer.',
  ];
  if (isMeta) {
    rules.push(
      ctx.newsAvailable
        ? '- They asked what you are: you read the newsletters in their Nevarro library and answer questions from them, always citing what you drew on. When they ask about a stretch of time — "this week", "the past month" — you also draw on a fixed set of public news feeds, and you say which is which. You never answer from general knowledge. Say that in one or two sentences.'
        : '- They asked what you are: you read the newsletters in their Nevarro library and answer questions from them, always citing the issues you drew on. You do not browse the web and you do not answer from general knowledge. Say that in one sentence.',
    );
  }
  return rules;
}

/**
 * Render retrieved sources as a numbered block the model cites by index.
 *
 * Each entry carries its origin. Without the label the model cannot honour the
 * "lead with the reader's own newsletters" rule — it sees ten indistinguishable
 * sources and has no way to tell which two came from outside the library, so
 * the instruction is unfollowable rather than merely ignored. The label is
 * server-authored and sits in the same position for every source, so it is also
 * the thing the model would have to actively contradict to misattribute one.
 */
export function buildSourcesBlock(sources: RetrievedSource[]): string {
  if (sources.length === 0) return 'Sources: (none found)';
  const items = sources.map((s, i) => {
    const { senderName, subject, kind } = s.citation;
    const origin = kind === 'web' ? 'the web' : 'your newsletters';
    return `[${i + 1}] (${origin}) ${senderName} — ${subject}\n${s.content.trim()}`;
  });
  return ['Sources:', ...items].join('\n\n');
}

/**
 * Assemble the `messages` array: prior turns, then question + sources.
 *
 * Replayed history is the bare `content` column, so prior assistant turns still
 * carry their `[1]`/`[2]` markers while the sources those indexed are long gone.
 * On a content turn that is survivable — there is a fresh Sources block right
 * below. On a social turn there is none, and a transcript of citation-laden
 * answers is precisely the pull back toward newsletter-speak that the social
 * prompt is trying to escape: the model sees ten turns of "the Fed raised rates
 * [1][2]" and one bare "hi", and reaches for the register it just saw. Strip
 * the markers there, reusing the same sanitizer the persist path already trusts.
 */
export function buildAskMessages(input: AskGenerationInput): AskTurn[] {
  const history =
    input.kind === 'content'
      ? input.history
      : input.history.map((turn) =>
          turn.role === 'assistant'
            ? { ...turn, content: sanitizeCitationMarkers(turn.content, 0).text }
            : turn,
        );
  const finalUser: AskTurn = {
    role: 'user',
    content: `${buildSourcesBlock(input.sources)}\n\nQuestion: ${input.question.trim()}`,
  };
  return [...history, finalUser];
}

/**
 * The output budget for a turn.
 *
 * Social turns are capped hard. A content turn gets the briefing budget only
 * when the question named a window — that is the one shape that legitimately
 * needs the room, and gating on the window rather than on "has web sources"
 * means a windowed library-only answer gets it too.
 */
function contentBudget(input: AskGenerationInput): number {
  if (input.kind !== 'content') return ASK_SOCIAL_MAX_TOKENS;
  return input.window ? ASK_BRIEFING_MAX_TOKENS : ASK_MAX_TOKENS;
}

/** The provider-agnostic request. Pure — asserted in tests. */
export function buildAskRequest(config: Config, input: AskGenerationInput): AIRequest {
  return {
    feature: 'ask',
    model: config.ANTHROPIC_ASK_MODEL,
    maxOutputTokens: contentBudget(input),
    system: buildAskSystemPrompt({
      mode: input.mode,
      kind: input.kind,
      profile: input.profile,
      memories: input.memories,
      // Derived, never passed in: two ways to say "there are no sources" is one
      // way for them to disagree. The same applies to the web flag below —
      // it answers "did this turn get any", which only the source list knows.
      hasSources: input.sources.length > 0,
      hasWebSources: input.sources.some((s) => s.citation.kind === 'web'),
      newsAvailable: isAskNewsConfigured(config),
      window: input.window ?? null,
    }),
    messages: buildAskMessages(input),
  };
}

/** A short conversation title from the first question (for the history list). */
export function deriveConversationTitle(question: string, max = 60): string {
  const clean = question.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Stream a grounded answer, one text delta at a time.
 *
 * Callers must gate on `isAskConfigured` first — this assumes a credentialled
 * provider and throws an `AIError` otherwise. Deltas are yielded exactly as the
 * provider produces them, unbuffered, so the route can `sse()` each one the
 * moment it arrives; validation of the `[n]` markers happens on the accumulated
 * answer at persist time, never mid-stream.
 */
export async function* streamAnswer(
  deps: AskServiceDeps,
  input: AskGenerationInput,
): AsyncGenerator<string> {
  const serviceDeps: Parameters<typeof createAIService>[0] = { config: deps.config };
  if (deps.fetchImpl) serviceDeps.fetchImpl = deps.fetchImpl;
  if (deps.logger) serviceDeps.logger = deps.logger;
  yield* createAIService(serviceDeps).stream(buildAskRequest(deps.config, input));
}
