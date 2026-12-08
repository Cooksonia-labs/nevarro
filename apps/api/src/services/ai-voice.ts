/**
 * AI voice — issue summaries and text-to-speech.
 *
 * Both are gated on optional config (`isSummaryConfigured` / `TTS_API_KEY`); the
 * routes return 503 until set. The prompt + digest-script builders are pure and
 * unit-tested.
 *
 * The summary goes through the AI service, so this file names no model vendor.
 * TTS does not: it is a separate OpenAI-compatible `/audio/speech` endpoint
 * configured by its own `TTS_*` vars, already provider-agnostic, and not a
 * language-model call — routing it through `AIProvider` would mean inventing an
 * audio shape on an interface that exists to describe text generation.
 */
import type { Config } from '../config.js';
import { createAIService } from './ai/ai-service.js';
import type { AILogger } from './ai/telemetry.js';
import type { AIRequest } from './ai/types.js';

export interface AiVoiceDeps {
  config: Config;
  fetchImpl?: typeof fetch;
  logger?: AILogger;
}

export interface SummaryInput {
  subject: string;
  /** Body text (or snippet) to summarise; may be empty. */
  text: string;
}

/** A spoken-word summary prompt — lead with the takeaway, no preamble. */
export function buildSummaryPrompt(input: SummaryInput): string {
  const body = input.text.trim().slice(0, 8000);
  return [
    'Summarize this newsletter issue for a busy reader in 3–4 short sentences.',
    'It will be read aloud, so write spoken-word style: lead with the single most',
    'useful takeaway, plain language, no preamble, and do not say "this newsletter".',
    '',
    `Subject: ${input.subject}`,
    '',
    body || '(No body text available — summarize from the subject alone.)',
  ].join('\n');
}

/** Short spoken-word output; this is a ceiling, not a target. */
export const SUMMARY_MAX_TOKENS = 320;

/**
 * The provider-agnostic request. Pure — asserted in tests.
 *
 * Sends no `system` prompt, which the provider must preserve by omitting the
 * field from the wire body rather than defaulting one.
 */
export function buildSummaryRequest(config: Config, input: SummaryInput): AIRequest {
  return {
    feature: 'summary',
    model: config.ANTHROPIC_MODEL,
    maxOutputTokens: SUMMARY_MAX_TOKENS,
    messages: [{ role: 'user' as const, content: buildSummaryPrompt(input) }],
  };
}

/**
 * Summarize an issue.
 *
 * Throws on failure rather than returning null — unlike reviews and insights,
 * this backs a route the user explicitly asked for, so `/issues/:id/summary`
 * turning into a 500 is the honest answer. The thrown `AIError` keeps the
 * `summary failed: <status>` message this has always produced.
 */
export async function summarizeText(deps: AiVoiceDeps, input: SummaryInput): Promise<string> {
  const serviceDeps: Parameters<typeof createAIService>[0] = { config: deps.config };
  if (deps.fetchImpl) serviceDeps.fetchImpl = deps.fetchImpl;
  if (deps.logger) serviceDeps.logger = deps.logger;

  const response = await createAIService(serviceDeps).generate(
    buildSummaryRequest(deps.config, input),
  );
  return response.text.trim();
}

export interface SynthesisResult {
  audio: Buffer;
  contentType: string;
}

/** Synthesize speech via an OpenAI-compatible /audio/speech endpoint. */
export async function synthesizeSpeech(deps: AiVoiceDeps, text: string): Promise<SynthesisResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = deps.config.TTS_BASE_URL.replace(/\/$/, '');
  const res = await fetchImpl(`${base}/audio/speech`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${deps.config.TTS_API_KEY ?? ''}`,
    },
    body: JSON.stringify({
      model: deps.config.TTS_MODEL,
      voice: deps.config.TTS_VOICE,
      input: text,
    }),
  });
  if (!res.ok) throw new Error(`tts failed: ${res.status}`);
  return { audio: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg' };
}

export interface DigestItem {
  senderName: string;
  subject: string;
  summary: string;
}

/** Assemble a daily podcast-digest script from per-issue summaries (pure). */
export function buildDigestScript(items: DigestItem[]): string {
  if (items.length === 0) {
    return "You're all caught up — no unread newsletters today.";
  }
  const noun = items.length === 1 ? 'newsletter' : 'newsletters';
  const intro = `Here's your Nevarro digest — ${items.length} ${noun} to catch up on.`;
  const body = items.map(
    (it, i) => `${i + 1}. From ${it.senderName}: ${it.subject}. ${it.summary}`,
  );
  return [intro, ...body, "That's everything. Have a good one."].join('\n\n');
}
