import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config.js';
import { AIError } from '../../src/services/ai/errors.js';
import type { AIRequest } from '../../src/services/ai/types.js';

/**
 * Gemini provider unit tests.
 *
 * The SDK is mocked at the module boundary — these never touch the network and
 * never need a real key. `@google/genai` owns its own transport, so there is no
 * `fetchImpl` seam to inject the way the Anthropic provider's tests do; the
 * mock stands in for the client itself.
 *
 * What's worth pinning here is everything that is *not* obvious from the types:
 * that a `claude-*` model id never reaches Gemini, that an assistant turn is
 * re-spelled `model`, that a leaked key is scrubbed out of an error before it
 * can reach pino, and that each upstream status lands on the right `AIError`
 * code. The happy path is the least interesting case.
 */

const generateContent = vi.fn();
const generateContentStream = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent, generateContentStream };
    constructor(public opts: { apiKey: string }) {}
  },
}));

const {
  createGeminiProvider,
  buildGeminiConfig,
  toGeminiContents,
  resolveGeminiModel,
  scrubSecret,
} = await import('../../src/services/ai/providers/gemini-provider.js');

const KEY = 'test-gemini-key-abcdef123456';

function config(over: Partial<Config> = {}): Config {
  return {
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: KEY,
    AI_MODEL: 'gemini-3.1-flash-lite',
    AI_MAX_OUTPUT_TOKENS: 2048,
    AI_TEMPERATURE: 0.2,
    ...over,
  } as Config;
}

function request(over: Partial<AIRequest> = {}): AIRequest {
  return {
    feature: 'ask',
    // Every feature builds its request with an Anthropic model var; the point of
    // several tests below is that this value must never reach Gemini.
    model: 'claude-sonnet-5',
    maxOutputTokens: 1024,
    messages: [{ role: 'user', content: 'hello' }],
    ...over,
  };
}

/** The SDK's ApiError shape: an Error carrying a numeric `status`. */
function apiError(status: number, message = 'upstream said no'): Error {
  return Object.assign(new Error(message), { status });
}

async function collect(gen: AsyncGenerator<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

afterEach(() => {
  generateContent.mockReset();
  generateContentStream.mockReset();
});

describe('model resolution', () => {
  // The single most important behaviour in this file. Ask and Stack Review both
  // build their request with `config.ANTHROPIC_ASK_MODEL`, so a provider that
  // honoured `request.model` would send `claude-sonnet-5` to Gemini and 404 on
  // every call.
  it('ignores the request model and uses AI_MODEL', async () => {
    generateContent.mockResolvedValue({ text: 'ok' });
    const res = await createGeminiProvider({ config: config() }).generate(request());

    expect(generateContent.mock.calls[0]?.[0].model).toBe('gemini-3.1-flash-lite');
    expect(generateContent.mock.calls[0]?.[0].model).not.toContain('claude');
    // And the response reports what actually went on the wire, not what was asked for.
    expect(res.model).toBe('gemini-3.1-flash-lite');
  });

  it('falls back to a real model id when AI_MODEL is unset', () => {
    expect(resolveGeminiModel(config({ AI_MODEL: undefined }))).toBe('gemini-2.5-flash');
  });
});

describe('request translation', () => {
  // Gemini spells an assistant turn `model`; sending `assistant` is a 400.
  it('re-spells assistant turns as model', () => {
    const contents = toGeminiContents(
      request({
        messages: [
          { role: 'user', content: 'q1' },
          { role: 'assistant', content: 'a1' },
          { role: 'user', content: 'q2' },
        ],
      }),
    );
    expect(contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(contents[1]?.parts[0]?.text).toBe('a1');
  });

  it('maps system to systemInstruction and applies the configured temperature', () => {
    const cfg = buildGeminiConfig(config(), request({ system: 'be grounded' }));
    expect(cfg.systemInstruction).toBe('be grounded');
    expect(cfg.temperature).toBe(0.2);
  });

  // AI_MAX_OUTPUT_TOKENS is documented as a fallback the feature outranks.
  it("prefers the feature's token cap over the global fallback", () => {
    const cfg = buildGeminiConfig(config(), request({ maxOutputTokens: 700 }));
    expect(cfg.maxOutputTokens).toBe(700);
  });

  it('requests JSON decoding only when the caller asked for it', () => {
    expect(buildGeminiConfig(config(), request()).responseMimeType).toBeUndefined();
    expect(buildGeminiConfig(config(), request({ responseFormat: 'json' })).responseMimeType).toBe(
      'application/json',
    );
  });
});

describe('responses', () => {
  it('maps Gemini usage metadata onto the normalized shape', async () => {
    generateContent.mockResolvedValue({
      text: 'answer',
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 34 },
    });
    const res = await createGeminiProvider({ config: config() }).generate(request());
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 34 });
    expect(res.provider).toBe('gemini');
  });

  // Usage is reported when the provider has it and omitted when it doesn't —
  // never invented.
  it('omits usage entirely when Gemini reports none', async () => {
    generateContent.mockResolvedValue({ text: 'answer' });
    const res = await createGeminiProvider({ config: config() }).generate(request());
    expect(res.usage).toBeUndefined();
  });

  // A safety block yields a candidate with no text part, so the getter is undefined.
  it('degrades a text-less candidate to an empty string, not a crash', async () => {
    generateContent.mockResolvedValue({ text: undefined });
    const res = await createGeminiProvider({ config: config() }).generate(request());
    expect(res.text).toBe('');
  });
});

describe('streaming', () => {
  it('reassembles text deltas and skips metadata-only chunks', async () => {
    generateContentStream.mockResolvedValue(
      (async function* () {
        yield { text: 'Hello ' };
        yield { text: undefined, usageMetadata: { promptTokenCount: 1 } };
        yield { text: 'world' };
      })(),
    );
    const provider = createGeminiProvider({ config: config() });
    expect(await collect(provider.stream(request()))).toEqual(['Hello ', 'world']);
  });

  // generateContentStream returns a *Promise of* a generator. Forgetting the
  // await is a TypeError at runtime, not a type error at build time.
  it('awaits the stream promise before iterating', async () => {
    generateContentStream.mockResolvedValue(
      (async function* () {
        yield { text: 'x' };
      })(),
    );
    const provider = createGeminiProvider({ config: config() });
    await expect(collect(provider.stream(request()))).resolves.toEqual(['x']);
  });

  it('wraps a mid-stream failure as an AIError', async () => {
    generateContentStream.mockResolvedValue(
      (async function* () {
        yield { text: 'partial' };
        throw apiError(500);
      })(),
    );
    const provider = createGeminiProvider({ config: config() });
    await expect(collect(provider.stream(request()))).rejects.toBeInstanceOf(AIError);
  });
});

describe('error normalization', () => {
  it.each([
    [401, 'authentication'],
    [403, 'authentication'],
    [429, 'rate_limit'],
    [500, 'unavailable'],
    [503, 'unavailable'],
    [504, 'timeout'],
  ])('maps HTTP %i onto %s', async (status, code) => {
    generateContent.mockRejectedValue(apiError(status));
    const provider = createGeminiProvider({ config: config() });
    await expect(provider.generate(request())).rejects.toMatchObject({ code, provider: 'gemini' });
  });

  it('reports a missing key as configuration, not unavailable', async () => {
    const provider = createGeminiProvider({ config: config({ GEMINI_API_KEY: undefined }) });
    await expect(provider.generate(request())).rejects.toMatchObject({ code: 'configuration' });
    // And it never reached the network to find out.
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('classifies an aborted request as a timeout', async () => {
    generateContent.mockRejectedValue(
      Object.assign(new Error('aborted'), { name: 'TimeoutError' }),
    );
    const provider = createGeminiProvider({ config: config() });
    await expect(provider.generate(request())).rejects.toMatchObject({ code: 'timeout' });
  });

  it('classifies a transport error with no status as unavailable', async () => {
    generateContent.mockRejectedValue(new Error('socket hang up'));
    const provider = createGeminiProvider({ config: config() });
    await expect(provider.generate(request())).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('the API key never escapes', () => {
  it('scrubs the key out of an error message before it can be logged', async () => {
    // The failure mode this guards: an SDK that echoes the request URL, with the
    // key on it, into the error it throws. AIError carries `cause` into pino.
    generateContent.mockRejectedValue(
      apiError(400, `POST https://generativelanguage.googleapis.com/v1?key=${KEY} failed`),
    );
    const provider = createGeminiProvider({ config: config() });

    const err = await provider.generate(request()).catch((e: unknown) => e);
    const serialized = JSON.stringify({
      message: (err as AIError).message,
      cause: String((err as AIError).cause),
    });

    expect(serialized).not.toContain(KEY);
    expect(serialized).toContain('[REDACTED]');
  });

  it('leaves text alone when there is no secret to scrub', () => {
    expect(scrubSecret('nothing to see', undefined)).toBe('nothing to see');
    // A short value would turn every message into mush if replaced blindly.
    expect(scrubSecret('a short a string', 'a')).toBe('a short a string');
  });

  it('keeps the key out of the AIError for a plain auth rejection', async () => {
    generateContent.mockRejectedValue(apiError(401, 'API key not valid'));
    const provider = createGeminiProvider({ config: config() });
    const err = (await provider.generate(request()).catch((e: unknown) => e)) as AIError;
    expect(JSON.stringify({ m: err.message, c: String(err.cause) })).not.toContain(KEY);
  });
});

describe('telemetry names the model that was actually called', () => {
  /**
   * The bug this pins was found by the live smoke test, not by a unit test: the
   * Ask telemetry line read `provider: "gemini", model: "claude-sonnet-5"`.
   * `generate` reports the wire id on its response, but `stream` yields bare
   * text, so the streamed line fell back to `request.model` — the Anthropic id
   * every feature builds its request with. That is the field you would group by
   * to attribute spend, so it has to name the model that ran.
   */
  it('reports the gemini model on a streamed call, not the requested one', async () => {
    const { createAIService } = await import('../../src/services/ai/ai-service.js');
    generateContentStream.mockResolvedValue(
      (async function* () {
        yield { text: 'hi' };
      })(),
    );
    const logger = { info: vi.fn(), warn: vi.fn() };
    const service = createAIService({ config: config(), logger });

    for await (const _ of service.stream(request())) void _;

    const line = logger.info.mock.calls[0]?.[0] as { provider: string; model: string };
    expect(line.provider).toBe('gemini');
    expect(line.model).toBe('gemini-3.1-flash-lite');
    expect(line.model).not.toBe('claude-sonnet-5');
  });

  it('reports the gemini model on a failed call too', async () => {
    const { createAIService } = await import('../../src/services/ai/ai-service.js');
    generateContent.mockRejectedValue(apiError(429));
    const logger = { info: vi.fn(), warn: vi.fn() };
    const service = createAIService({ config: config(), logger });

    await service.generate(request()).catch(() => undefined);

    const line = logger.warn.mock.calls[0]?.[0] as { model: string; errorCode: string };
    expect(line.model).toBe('gemini-3.1-flash-lite');
    expect(line.errorCode).toBe('rate_limit');
  });
});
