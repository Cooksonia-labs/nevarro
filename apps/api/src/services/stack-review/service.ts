/**
 * Review generation — the one impure step: a single non-streaming model call
 * per stack per window.
 *
 * Non-streaming (unlike `services/ask/service.ts`) because a review is a small
 * JSON object rendered all at once, not prose that reads better as it arrives.
 * Shaped like `ai-voice.ts` and `insights/service.ts`: the request is built by a
 * pure function next door, the call goes through the AI service, and the caller
 * gates on `isAskConfigured` first. No vendor is named here.
 */
import type { Config } from '../../config.js';
import { parseReview, type ParsedReview } from './parse.js';
import { createAIService } from '../ai/ai-service.js';
import type { AILogger } from '../ai/telemetry.js';
import type { AIRequest } from '../ai/types.js';
import {
  buildReviewSystemPrompt,
  buildReviewUserMessage,
  type ReviewPromptInput,
} from './prompt.js';

/** A topics-and-one-sentence payload is small; this is headroom, not a target. */
export const REVIEW_MAX_TOKENS = 700;

export interface ReviewServiceDeps {
  config: Config;
  fetchImpl?: typeof fetch;
  logger?: AILogger;
}

/** The provider-agnostic request. Pure — asserted in tests. */
export function buildReviewRequest(config: Config, input: ReviewPromptInput): AIRequest {
  return {
    feature: 'stack-review',
    model: config.ANTHROPIC_ASK_MODEL,
    maxOutputTokens: REVIEW_MAX_TOKENS,
    system: buildReviewSystemPrompt(),
    messages: [{ role: 'user' as const, content: buildReviewUserMessage(input) }],
    // A review is parsed as JSON, so say so and let a provider that can
    // constrain decoding do it. Providers that can't ignore the field, and
    // `parseReview` still validates and re-derives every count either way —
    // this removes a class of "```json fence plus an apology" answers, not the
    // need to check the answer.
    responseFormat: 'json',
  };
}

/**
 * Generate one review. Returns null when the model is unreachable or its output
 * can't be validated — callers treat that as "no review yet" and leave the cache
 * empty so the next view retries, rather than persisting a bad review for a week.
 *
 * Every `AIError` is swallowed into that same null. The distinction between
 * "rate limited" and "returned nonsense" matters to the telemetry line, which
 * the service already emitted, but not to a panel whose only two states are a
 * review and no review.
 */
export async function generateReview(
  deps: ReviewServiceDeps,
  input: ReviewPromptInput,
): Promise<ParsedReview | null> {
  const serviceDeps: Parameters<typeof createAIService>[0] = { config: deps.config };
  if (deps.fetchImpl) serviceDeps.fetchImpl = deps.fetchImpl;
  if (deps.logger) serviceDeps.logger = deps.logger;

  let raw: string;
  try {
    const response = await createAIService(serviceDeps).generate(
      buildReviewRequest(deps.config, input),
    );
    raw = response.text;
  } catch {
    return null;
  }
  if (!raw.trim()) return null;

  return parseReview(raw, input.editions);
}
