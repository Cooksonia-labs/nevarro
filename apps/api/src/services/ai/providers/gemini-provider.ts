/**
 * The Gemini implementation of `AIProvider`.
 *
 * This is the **only** file in the repo that knows the Gemini wire format — the
 * `contents`/`parts` message shape, the `role: 'model'` spelling for an
 * assistant turn, `systemInstruction`, `responseMimeType`, and the
 * `promptTokenCount`/`candidatesTokenCount` usage fields. Everything above it
 * speaks `AIRequest` / `AIResponse`.
 *
 * Three things here are deliberate and easy to "fix" wrongly:
 *
 * - **`request.model` is ignored; the model comes from `AI_MODEL`.** Every
 *   feature builds its request with `config.ANTHROPIC_ASK_MODEL` (or
 *   `ANTHROPIC_MODEL`) because those are the only per-feature model vars that
 *   exist, and forwarding a `claude-*` id to Gemini is an instant 404. `AI_MODEL`
 *   is documented in `config.ts` as "read only by a provider with no per-feature
 *   model var of its own" — that provider is this one. The consequence worth
 *   knowing: under Gemini every feature shares one model, so the cheap-model
 *   split that `ANTHROPIC_MODEL` gives the insights pipeline does not apply.
 *   `AIResponse.model` reports what actually went on the wire.
 *
 * - **No retries.** Same reasoning as the Anthropic provider: a failed
 *   generation usually means unusable output, retrying costs money without
 *   changing the answer, and the queue layer owns retry policy where one is
 *   wanted. Stack Review's tests pin exact call counts.
 *
 * - **Errors are scrubbed before they are wrapped.** An SDK error message can
 *   echo the request URL, and a URL is one plausible place for an API key to
 *   appear. `AIError` carries its cause into pino, so anything that reaches it
 *   is a candidate for the log. `scrubSecret` makes that structurally
 *   impossible rather than relying on the vendor never doing it.
 */
import { GoogleGenAI } from '@google/genai';
import type { Config } from '../../../config.js';
import { AIError, errorCodeForStatus, isAbortError } from '../errors.js';
import type { AIProvider, AIRequest, AIResponse, AIUsage } from '../types.js';

export interface GeminiProviderDeps {
  config: Config;
}

/**
 * Used only when `AI_MODEL` is unset. Not a recommendation — it exists so a
 * misconfigured deploy fails against a real model id with a clear API error
 * rather than sending `undefined` and getting an unreadable 400.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

const MISSING_KEY =
  'AI_PROVIDER=gemini is selected but GEMINI_API_KEY is not set. ' +
  'Set GEMINI_API_KEY, or set AI_PROVIDER=anthropic.';

/**
 * Remove a secret from anything about to be logged.
 *
 * Substring replacement rather than a key-shaped regex: the value is known
 * exactly, and a pattern that tries to recognise "a Gemini key" would drift the
 * moment the format changes. No-ops on a short/empty secret so a blank config
 * can't turn every message into mush.
 */
export function scrubSecret(text: string, secret: string | undefined): string {
  if (!secret || secret.length < 8) return text;
  return text.split(secret).join('[REDACTED]');
}

/** The bare `Error` we hand to `AIError` as `cause`, with the key stripped out. */
function scrubbedCause(err: unknown, secret: string | undefined): Error {
  const message = err instanceof Error ? err.message : String(err);
  const scrubbed = new Error(scrubSecret(message, secret));
  scrubbed.name = err instanceof Error ? err.name : 'Error';
  return scrubbed;
}

/** The SDK's `ApiError` carries a numeric `status`; plain network errors don't. */
function statusOf(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const status = (err as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * A deadline for the whole request.
 *
 * Guarded exactly like the Anthropic provider's: `AI_REQUEST_TIMEOUT_MS` is
 * absent from every hand-written test `Config`, and `AbortSignal.timeout(undefined)`
 * is a `TypeError`, so an unguarded call would throw on the first AI call in the
 * suite rather than time anything out.
 */
function timeoutSignal(config: Config): AbortSignal | undefined {
  const ms = config.AI_REQUEST_TIMEOUT_MS;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return undefined;
  return AbortSignal.timeout(ms);
}

export function resolveGeminiModel(config: Config): string {
  return config.AI_MODEL ?? DEFAULT_GEMINI_MODEL;
}

/**
 * `AIMessage[]` → Gemini `contents`.
 *
 * The only real translation is the role: Gemini spells an assistant turn
 * `model`, and sending `assistant` is a 400 rather than a silently ignored
 * field. Pure — asserted in tests.
 */
export function toGeminiContents(request: AIRequest): {
  role: string;
  parts: { text: string }[];
}[] {
  return request.messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
}

/**
 * The `GenerateContentConfig` for a request. Pure — asserted in tests.
 *
 * `maxOutputTokens` takes the request's value first: every feature sets its own
 * cap (Ask 1024, Stack Review 700) and `AI_MAX_OUTPUT_TOKENS` is documented as a
 * fallback those outrank. `temperature` goes the other way — no feature sets one,
 * so the configured value is what applies.
 */
export function buildGeminiConfig(
  config: Config,
  request: AIRequest,
  signal?: AbortSignal,
): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: request.maxOutputTokens ?? config.AI_MAX_OUTPUT_TOKENS,
  };

  const temperature = request.temperature ?? config.AI_TEMPERATURE;
  if (typeof temperature === 'number') generationConfig.temperature = temperature;

  if (request.system !== undefined) generationConfig.systemInstruction = request.system;

  // Structured output, when the caller asked for it. Gemini's JSON mode
  // constrains decoding so the body is parseable by construction — but it says
  // nothing about the object being *right*, so the feature's own parser and its
  // citation validation still run on the result. This is a guardrail, not a
  // substitute for validation.
  if (request.responseFormat === 'json') generationConfig.responseMimeType = 'application/json';

  if (signal) generationConfig.abortSignal = signal;
  return generationConfig;
}

function usageFrom(raw: unknown): AIUsage | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { promptTokenCount: input, candidatesTokenCount: output } = raw as {
    promptTokenCount?: unknown;
    candidatesTokenCount?: unknown;
  };
  const usage: AIUsage = {};
  if (typeof input === 'number') usage.inputTokens = input;
  if (typeof output === 'number') usage.outputTokens = output;
  return usage.inputTokens === undefined && usage.outputTokens === undefined ? undefined : usage;
}

export function createGeminiProvider(deps: GeminiProviderDeps): AIProvider {
  const { config } = deps;

  /**
   * Built per call rather than once at module load, so selecting Gemini without
   * a key fails as a `configuration` AIError on the request that needs it —
   * not as a throw during import that takes the whole API down at boot.
   */
  function client(request: AIRequest): GoogleGenAI {
    const apiKey = config.GEMINI_API_KEY;
    if (!apiKey) {
      throw new AIError('configuration', MISSING_KEY, {
        provider: 'gemini',
        feature: request.feature,
      });
    }
    return new GoogleGenAI({ apiKey });
  }

  /** Every failure funnels through here so classification is uniform. */
  function wrap(err: unknown, request: AIRequest): AIError {
    // A configuration failure raised above is already the right shape; re-wrapping
    // it as `unavailable` would turn "no key" into "the model is down".
    if (err instanceof AIError) return err;

    const secret = config.GEMINI_API_KEY;
    const context = {
      provider: 'gemini' as const,
      feature: request.feature,
      cause: scrubbedCause(err, secret),
    };

    if (isAbortError(err)) {
      return new AIError('timeout', `${request.feature} timed out`, context);
    }
    const status = statusOf(err);
    if (status !== undefined) {
      return new AIError(errorCodeForStatus(status), `${request.feature} failed: ${status}`, {
        ...context,
        status,
      });
    }
    return new AIError('unavailable', `${request.feature} could not reach the model`, context);
  }

  return {
    name: 'gemini',

    // This provider ignores `request.model`, so without this the telemetry line
    // for a streamed Ask call would name the Anthropic id it was handed.
    resolveModel(): string {
      return resolveGeminiModel(config);
    },

    async generate(request: AIRequest): Promise<AIResponse> {
      const startedAt = Date.now();
      const model = resolveGeminiModel(config);
      const ai = client(request);

      let result: Awaited<ReturnType<typeof ai.models.generateContent>>;
      try {
        result = await ai.models.generateContent({
          model,
          contents: toGeminiContents(request),
          config: buildGeminiConfig(config, request, timeoutSignal(config)),
        });
      } catch (err) {
        throw wrap(err, request);
      }

      // `text` is a getter that returns undefined when the candidate carried no
      // text part — a safety block or a pure function call. Empty string keeps
      // the contract's `text: string`, and every caller already treats an empty
      // answer as a failed generation.
      const response: AIResponse = {
        text: result.text ?? '',
        provider: 'gemini',
        model,
        latencyMs: Date.now() - startedAt,
      };
      const usage = usageFrom(result.usageMetadata);
      if (usage) response.usage = usage;
      return response;
    },

    async *stream(request: AIRequest): AsyncGenerator<string> {
      const model = resolveGeminiModel(config);
      const ai = client(request);

      // Note the double await: `generateContentStream` returns a *Promise of* an
      // AsyncGenerator, not an AsyncGenerator. `yield*` on the unawaited promise
      // is a TypeError at runtime.
      let stream: Awaited<ReturnType<typeof ai.models.generateContentStream>>;
      try {
        stream = await ai.models.generateContentStream({
          model,
          contents: toGeminiContents(request),
          config: buildGeminiConfig(config, request, timeoutSignal(config)),
        });
      } catch (err) {
        throw wrap(err, request);
      }

      try {
        for await (const chunk of stream) {
          const text = chunk.text;
          // Chunks carrying only usage or safety metadata have no text; yielding
          // '' would be harmless but noisy for an SSE consumer that writes a
          // frame per delta.
          if (text) yield text;
        }
      } catch (err) {
        throw wrap(err, request);
      }
    },
  };
}
