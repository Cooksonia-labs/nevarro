/**
 * The Anthropic implementation of `AIProvider`.
 *
 * This is the **only** file in the repo that knows the Anthropic wire format —
 * the `content[0].text` response shape, the `max_tokens` field name, the SSE
 * `content_block_delta` frames. Everything above it speaks `AIRequest` /
 * `AIResponse`. If a second vendor ever needs a change here, that's the signal
 * the abstraction leaked.
 *
 * It composes `messages-endpoint.ts` rather than replacing it: that module still
 * owns which of the three Anthropic surfaces (first-party / Bedrock / Claude
 * Platform on AWS) a request goes to, and which credential header it carries.
 *
 * Two constraints that look like omissions and are not:
 *
 * - **No retries.** A failed generation usually means the model returned
 *   something unusable, and retrying costs money without changing the answer.
 *   Stack Review's tests pin exact call counts precisely so a retry can't be
 *   added silently; the queue layer already owns retry policy where one is
 *   wanted (`INSIGHTS_QUEUE` sets `attempts: 2`).
 * - **`res.status` is read only inside `if (!res.ok)`, and `res.headers` never.**
 *   Existing call-site tests pass a bare `{ ok, json }` object as the Response,
 *   so touching anything else throws in tests that have nothing to do with this.
 */
import type { Config } from '../../../config.js';
import { AIError, errorCodeForStatus, isAbortError } from '../errors.js';
import { messagesRequest, modelFor } from '../messages-endpoint.js';
import type { AIProvider, AIRequest, AIResponse, AIUsage } from '../types.js';

export interface AnthropicProviderDeps {
  config: Config;
  fetchImpl?: typeof fetch;
}

/** The Anthropic Messages API request body. Pure — asserted byte-for-byte in tests. */
export function buildAnthropicBody(
  config: Config,
  request: AIRequest,
  opts: { stream: boolean },
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: modelFor(config, request.model),
    max_tokens: request.maxOutputTokens,
  };
  // `system` and `temperature` are omitted rather than defaulted when absent:
  // issue summaries send no system prompt and no feature sets a temperature, so
  // emitting either would change requests this refactor must leave untouched.
  if (request.system !== undefined) body.system = request.system;
  body.messages = request.messages.map((m) => ({ role: m.role, content: m.content }));
  if (request.temperature !== undefined) body.temperature = request.temperature;
  // Only set on the streaming path — a non-streaming body must have no `stream`
  // key at all, not `stream: false`.
  if (opts.stream) body.stream = true;
  return body;
}

/**
 * A deadline for the whole request.
 *
 * Guarded rather than passed straight through: `AbortSignal.timeout(undefined)`
 * is a `TypeError`, and `AI_REQUEST_TIMEOUT_MS` is absent from every
 * hand-written test `Config`, so an unguarded call would throw on the first AI
 * call in the suite rather than time anything out.
 */
function timeoutSignal(config: Config): AbortSignal | undefined {
  const ms = config.AI_REQUEST_TIMEOUT_MS;
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return undefined;
  return AbortSignal.timeout(ms);
}

function usageFrom(raw: unknown): AIUsage | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { input_tokens: input, output_tokens: output } = raw as {
    input_tokens?: unknown;
    output_tokens?: unknown;
  };
  const usage: AIUsage = {};
  if (typeof input === 'number') usage.inputTokens = input;
  if (typeof output === 'number') usage.outputTokens = output;
  return usage.inputTokens === undefined && usage.outputTokens === undefined ? undefined : usage;
}

export function createAnthropicProvider(deps: AnthropicProviderDeps): AIProvider {
  const { config } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;

  /** Every network failure funnels through here so classification is uniform. */
  async function post(request: AIRequest, opts: { stream: boolean }): Promise<Response> {
    // One serialization, used for both the signature and the request. SigV4
    // hashes the payload, so signing one string and sending another is a 403 —
    // which is why `messagesRequest` takes the body rather than building it.
    const body = JSON.stringify(buildAnthropicBody(config, request, opts));
    const endpoint = await messagesRequest(config, body);
    const signal = timeoutSignal(config);
    const init: RequestInit = {
      method: 'POST',
      headers: endpoint.headers,
      body,
    };
    if (signal) init.signal = signal;
    try {
      return await fetchImpl(endpoint.url, init);
    } catch (err) {
      const context = { provider: 'anthropic' as const, feature: request.feature, cause: err };
      if (isAbortError(err)) {
        throw new AIError('timeout', `${request.feature} timed out`, context);
      }
      throw new AIError('unavailable', `${request.feature} could not reach the model`, context);
    }
  }

  return {
    name: 'anthropic',

    // Bedrock namespaces the id, so the wire model differs from the requested
    // one here too — the streamed telemetry line has always been slightly wrong
    // on that surface.
    resolveModel(request: AIRequest): string {
      return modelFor(config, request.model);
    },

    async generate(request: AIRequest): Promise<AIResponse> {
      const startedAt = Date.now();
      const res = await post(request, { stream: false });
      if (!res.ok) {
        // `${feature} failed: ${status}` reproduces the message `summarizeText`
        // has always thrown, so callers matching on it keep working.
        throw new AIError(
          errorCodeForStatus(res.status),
          `${request.feature} failed: ${res.status}`,
          { provider: 'anthropic', feature: request.feature, status: res.status },
        );
      }

      let data: { content?: { text?: string }[]; usage?: unknown };
      try {
        data = (await res.json()) as typeof data;
      } catch (err) {
        throw new AIError('malformed_response', `${request.feature} returned unreadable JSON`, {
          provider: 'anthropic',
          feature: request.feature,
          cause: err,
        });
      }

      const response: AIResponse = {
        text: data.content?.[0]?.text ?? '',
        provider: 'anthropic',
        model: modelFor(config, request.model),
        latencyMs: Date.now() - startedAt,
      };
      const usage = usageFrom(data.usage);
      if (usage) response.usage = usage;
      return response;
    },

    async *stream(request: AIRequest): AsyncGenerator<string> {
      const res = await post(request, { stream: true });
      if (!res.ok || !res.body) {
        // `${feature} stream failed: ${status}` reproduces the message
        // `streamAnswer` has always thrown.
        throw new AIError(
          res.ok ? 'malformed_response' : errorCodeForStatus(res.status),
          `${request.feature} stream failed: ${res.status}`,
          { provider: 'anthropic', feature: request.feature, status: res.status },
        );
      }
      yield* readAnswerStream(res.body as ReadableStream<Uint8Array>);
    },
  };
}

/**
 * Parse an Anthropic SSE stream, yielding assistant text as it arrives.
 *
 * Lived in `services/ask/service.ts` until the provider layer existed; it is
 * vendor wire parsing, so it belongs on the vendor's side of the boundary.
 * Non-text events (`message_start`, `message_delta`, keepalives) are ignored on
 * purpose — including the ones carrying token usage, which is why the streaming
 * path reports no `AIUsage`.
 */
export async function* readAnswerStream(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let evt: { type?: string; delta?: { type?: string; text?: string } };
        try {
          evt = JSON.parse(data);
        } catch {
          continue; // keepalive or a split frame — skip
        }
        if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta') {
          yield evt.delta.text ?? '';
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
