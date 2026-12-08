import type { Config } from '../../config.js';
import { parseInsight } from './parse.js';
import { buildInsightSystemPrompt, buildInsightUserMessage } from './prompt.js';
import type { InsightInput, InsightJson } from './types.js';
import { createAIService } from '../ai/ai-service.js';
import type { AILogger } from '../ai/telemetry.js';
import type { AIRequest } from '../ai/types.js';

/**
 * Insight generation — the one impure step: a single non-streaming model call
 * per edition.
 *
 * Shaped like `stack-review/service.ts` and `ai-voice.ts`: the request is built
 * by a pure function, the call goes through the AI service, and the caller gates
 * on `isInsightsConfigured`.
 *
 * Haiku, not Sonnet: this is short structured output at high volume, which is
 * exactly what `ANTHROPIC_MODEL` is documented for. That per-feature choice is
 * why `AI_MODEL` is a fallback the request outranks rather than an override —
 * a global model here would multiply the cost of every ingested edition.
 */

/** A small JSON object; this is headroom, not a target. */
export const INSIGHT_MAX_TOKENS = 900;

export interface InsightServiceDeps {
  config: Config;
  fetchImpl?: typeof fetch;
  logger?: AILogger;
}

/** The provider-agnostic request. Pure — asserted in tests. */
export function buildInsightRequest(config: Config, input: InsightInput): AIRequest {
  return {
    feature: 'insight',
    model: config.ANTHROPIC_MODEL,
    maxOutputTokens: INSIGHT_MAX_TOKENS,
    system: buildInsightSystemPrompt(),
    messages: [{ role: 'user' as const, content: buildInsightUserMessage(input) }],
    // Parsed as JSON — same reasoning as `buildReviewRequest`. `parseInsight`
    // still validates every field.
    responseFormat: 'json',
  };
}

/**
 * Generate one insight. Returns null when the model is unreachable or its output
 * can't be validated — the caller records that as a failure and retries, rather
 * than persisting an empty insight that would render as a blank card forever.
 */
export async function generateInsight(
  deps: InsightServiceDeps,
  input: InsightInput,
): Promise<InsightJson | null> {
  const serviceDeps: Parameters<typeof createAIService>[0] = { config: deps.config };
  if (deps.fetchImpl) serviceDeps.fetchImpl = deps.fetchImpl;
  if (deps.logger) serviceDeps.logger = deps.logger;

  let raw: string;
  try {
    const response = await createAIService(serviceDeps).generate(
      buildInsightRequest(deps.config, input),
    );
    raw = response.text;
  } catch {
    return null;
  }
  if (!raw.trim()) return null;

  return parseInsight(raw);
}
