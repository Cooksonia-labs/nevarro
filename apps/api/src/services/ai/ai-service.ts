/**
 * The AI service — what the rest of the application talks to.
 *
 * No file outside `services/ai/` ever holds an `AIProvider`. Features call
 * `createAIService(deps).generate(...)` / `.stream(...)`, and provider
 * selection, the failure vocabulary, and the telemetry line all live here, once.
 *
 * It is feature-**agnostic** on purpose. Methods like `answerAssistantQuestion`
 * would give each feature two homes — its prompt builders in
 * `services/<feature>/`, its model call here — and the repo's grain is one
 * impure function colocated with its pure builders (`ai-voice.ts`,
 * `ask/service.ts`, `insights/service.ts`, `stack-review/service.ts` are all
 * that shape). Those functions stay where they are; this is what they call.
 *
 * It holds no Prisma client and does no retrieval. Deciding *what* evidence a
 * model sees is a domain question that already has an owner.
 */
import type { Config } from '../../config.js';
import { AIError } from './errors.js';
import { resolveProvider } from './provider-registry.js';
import { recordAICall, type AILogger } from './telemetry.js';
import type { AIProvider, AIRequest, AIResponse } from './types.js';

export interface AIServiceDeps {
  config: Config;
  /** The established test seam; threaded through to the provider. */
  fetchImpl?: typeof fetch;
  /** Optional so no existing service has to be rewired to get one. */
  logger?: AILogger;
  /** Bypass provider selection with a double. */
  provider?: AIProvider;
}

export interface AIService {
  readonly provider: AIProvider;
  generate(request: AIRequest): Promise<AIResponse>;
  stream(request: AIRequest): AsyncGenerator<string>;
}

/**
 * Anything a provider throws that isn't already an `AIError` becomes one, so a
 * caller only ever has to know one error type — and a raw vendor error, which
 * routinely echoes the request body (and therefore the reader's own newsletter
 * text), can't escape this layer.
 */
function normalize(err: unknown, request: AIRequest, provider: AIProvider): AIError {
  if (err instanceof AIError) return err;
  return new AIError('unavailable', `${request.feature} generation failed`, {
    provider: provider.name,
    feature: request.feature,
    cause: err,
  });
}

/**
 * The model id the provider will actually send, known before the call.
 *
 * `AIResponse.model` covers the success path of `generate`; this covers the
 * streaming path and both error paths, which have no response to read.
 */
function wireModel(provider: AIProvider, request: AIRequest): string {
  return provider.resolveModel?.(request) ?? request.model;
}

export function createAIService(deps: AIServiceDeps): AIService {
  const registryDeps: Parameters<typeof resolveProvider>[0] = { config: deps.config };
  if (deps.fetchImpl) registryDeps.fetchImpl = deps.fetchImpl;
  if (deps.provider) registryDeps.provider = deps.provider;
  const provider = resolveProvider(registryDeps);

  return {
    provider,

    async generate(request: AIRequest): Promise<AIResponse> {
      const startedAt = Date.now();
      try {
        const response = await provider.generate(request);
        recordAICall(deps.logger, {
          provider: response.provider,
          model: response.model,
          feature: request.feature,
          latencyMs: response.latencyMs,
          ok: true,
          inputTokens: response.usage?.inputTokens,
          outputTokens: response.usage?.outputTokens,
        });
        return response;
      } catch (err) {
        const aiError = normalize(err, request, provider);
        recordAICall(deps.logger, {
          provider: provider.name,
          model: wireModel(provider, request),
          feature: request.feature,
          latencyMs: Date.now() - startedAt,
          ok: false,
          errorCode: aiError.code,
        });
        throw aiError;
      }
    },

    async *stream(request: AIRequest): AsyncGenerator<string> {
      const startedAt = Date.now();
      try {
        yield* provider.stream(request);
      } catch (err) {
        const aiError = normalize(err, request, provider);
        recordAICall(deps.logger, {
          provider: provider.name,
          model: wireModel(provider, request),
          feature: request.feature,
          latencyMs: Date.now() - startedAt,
          ok: false,
          errorCode: aiError.code,
        });
        throw aiError;
      }
      // Logged after the generator drains rather than in a `finally`, so the
      // latency reflects the full stream and a consumer that breaks early
      // doesn't get counted as a completed call.
      recordAICall(deps.logger, {
        provider: provider.name,
        model: wireModel(provider, request),
        feature: request.feature,
        latencyMs: Date.now() - startedAt,
        ok: true,
      });
    },
  };
}
