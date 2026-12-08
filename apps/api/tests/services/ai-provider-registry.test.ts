import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config.js';
import { createAIService } from '../../src/services/ai/ai-service.js';
import { AIError } from '../../src/services/ai/errors.js';
import { resolveProvider } from '../../src/services/ai/provider-registry.js';
import type { AIRequest } from '../../src/services/ai/types.js';

/**
 * Provider selection is the seam the whole layer exists for: the rest of the
 * application must never learn which vendor answered.
 */
function cfg(over: Partial<Config> = {}): Config {
  return {
    ANTHROPIC_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'sk-test',
    ANTHROPIC_ASK_MODEL: 'claude-sonnet-5',
    ...over,
  } as Config;
}

function request(over: Partial<AIRequest> = {}): AIRequest {
  return {
    feature: 'ask',
    model: 'claude-sonnet-5',
    messages: [{ role: 'user', content: 'why rates?' }],
    maxOutputTokens: 512,
    ...over,
  };
}

/**
 * A `fetchImpl` that fails loudly if a provider ever calls it.
 *
 * Only meaningful for providers the registry actually hands `fetchImpl` to —
 * today that is Anthropic alone. `fake` and `gemini` are constructed without it,
 * so passing this to them documents intent and enforces nothing; a provider that
 * quietly started making requests would not trip it. Where the *absence* of a
 * network call is the property under test, stub the global `fetch` and assert
 * the spy was not called — see the gemini block below.
 */
const forbiddenFetch = (() => {
  throw new Error('this provider must not touch the network');
}) as unknown as typeof fetch;

async function collect(gen: AsyncGenerator<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

describe('resolveProvider', () => {
  it('selects the Anthropic provider by name', () => {
    expect(resolveProvider({ config: cfg({ AI_PROVIDER: 'anthropic' }) }).name).toBe('anthropic');
  });

  it('selects the fake provider by name', () => {
    expect(resolveProvider({ config: cfg({ AI_PROVIDER: 'fake' }) }).name).toBe('fake');
  });

  it('selects the gemini placeholder by name', () => {
    expect(resolveProvider({ config: cfg({ AI_PROVIDER: 'gemini' }) }).name).toBe('gemini');
  });

  /**
   * The hand-written Config literals in tests aren't typechecked and carry no
   * AI_PROVIDER. Without the `?? 'anthropic'` fallback this hits `default:` and
   * throws on every AI call in the suite.
   */
  it('falls back to anthropic when AI_PROVIDER is absent', () => {
    const config = cfg();
    expect(config.AI_PROVIDER).toBeUndefined();
    expect(resolveProvider({ config }).name).toBe('anthropic');
  });

  it('rejects a provider name with no implementation', () => {
    const config = cfg({ AI_PROVIDER: 'openai' as unknown as Config['AI_PROVIDER'] });
    expect(() => resolveProvider({ config })).toThrow(AIError);
    try {
      resolveProvider({ config });
    } catch (err) {
      expect((err as AIError).code).toBe('unsupported_provider');
    }
  });

  it('lets a caller inject its own provider outright', () => {
    const double = {
      name: 'fake' as const,
      generate: vi.fn(),
      stream: vi.fn(),
    };
    expect(resolveProvider({ config: cfg(), provider: double })).toBe(double);
  });
});

describe('provider switching', () => {
  // The same request, the same service call, two vendors — and the caller only
  // sees `text`. This is the property the whole layer is for.
  it('routes an identical request to whichever vendor is configured', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ content: [{ text: 'from anthropic' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ) as unknown as typeof fetch;

    const viaAnthropic = await createAIService({
      config: cfg({ AI_PROVIDER: 'anthropic' }),
      fetchImpl,
    }).generate(request());
    const viaFake = await createAIService({
      config: cfg({ AI_PROVIDER: 'fake' }),
      fetchImpl: forbiddenFetch,
    }).generate(request());

    expect(viaAnthropic.provider).toBe('anthropic');
    expect(viaAnthropic.text).toBe('from anthropic');
    expect(viaFake.provider).toBe('fake');
    expect(viaFake.text).toContain('fake AI provider');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

/**
 * Gemini is implemented, so the gap these guard is no longer "no code" but "no
 * key": it must fail loudly rather than return empty answers that read as a
 * model with nothing to say, and it must not reach the network to discover that.
 *
 * **The transport seam here is the global `fetch`, not `fetchImpl`.** The
 * registry hands Gemini no `fetchImpl` on purpose — the SDK owns its own
 * transport — so passing one to `createAIService` for this provider is inert,
 * and a `forbiddenFetch` handed in that way proves nothing about whether the
 * network was touched. What the SDK does do is resolve bare `fetch` from the
 * global at call time, so stubbing that is the seam that actually bites; the
 * spy below is asserted on directly rather than trusted to throw.
 */
describe('gemini without a credential', () => {
  let networkFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    networkFetch = vi.fn(() => Promise.reject(new Error('no network in tests')));
    vi.stubGlobal('fetch', networkFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fails with a configuration error naming the missing key', async () => {
    const service = createAIService({ config: cfg({ AI_PROVIDER: 'gemini' }) });
    await expect(service.generate(request())).rejects.toMatchObject({
      name: 'AIError',
      code: 'configuration',
      provider: 'gemini',
    });
    await expect(service.generate(request())).rejects.toThrow(/GEMINI_API_KEY/);
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it('fails the same way on the streaming path', async () => {
    const service = createAIService({ config: cfg({ AI_PROVIDER: 'gemini' }) });
    await expect(collect(service.stream(request()))).rejects.toMatchObject({
      code: 'configuration',
    });
    expect(networkFetch).not.toHaveBeenCalled();
  });

  /**
   * The complement: with a key present the provider gets past the gate. Without
   * it, a gate that threw `configuration` unconditionally — key or no key —
   * would still satisfy both tests above.
   *
   * Reaching the transport *is* the property, so the assertion is that the fetch
   * happened, not merely that the resulting error was some other code. This used
   * to call the real Gemini endpoint and lean on that failing inside vitest's 5s
   * default; on a slow runner it timed out instead and CI went red for a reason
   * unrelated to the code under test.
   */
  it('gets past the credential gate once GEMINI_API_KEY is set', async () => {
    const service = createAIService({
      config: cfg({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k-abcdef123456' }),
    });
    const err = await service.generate(request()).catch((e: unknown) => e);
    expect(networkFetch).toHaveBeenCalled();
    expect((err as AIError).code).not.toBe('configuration');
  });

  it('does not leak the key into the error it raises', async () => {
    const key = 'k-abcdef123456';
    // The transport must fail *carrying the key*, or this asserts nothing: the
    // default stub rejects with "no network in tests", which contains no secret,
    // so the check would pass with `scrubSecret` deleted. An SDK error echoing
    // the request URL is the realistic carrier, and a URL is exactly where a key
    // shows up.
    networkFetch.mockRejectedValueOnce(
      new Error(`request to https://generativelanguage.googleapis.com/v1beta/x?key=${key} failed`),
    );
    const service = createAIService({
      config: cfg({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: key }),
    });
    const err = (await service.generate(request()).catch((e: unknown) => e)) as AIError;
    expect(`${err.message} ${String(err.cause)}`).toContain('[REDACTED]');
    expect(`${err.message} ${String(err.cause)}`).not.toContain(key);
  });
});

describe('the AI service', () => {
  it('wraps a non-AIError from a provider so callers only see AIError', async () => {
    const exploding = {
      name: 'fake' as const,
      generate: () => Promise.reject(new TypeError('undici exploded')),
      // eslint-disable-next-line require-yield -- a double that only ever throws
      stream: async function* (): AsyncGenerator<string> {
        throw new TypeError('undici exploded');
      },
    };
    const service = createAIService({ config: cfg(), provider: exploding });
    await expect(service.generate(request())).rejects.toBeInstanceOf(AIError);
    await expect(collect(service.stream(request()))).rejects.toBeInstanceOf(AIError);
  });

  it('logs one line per successful call', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    await createAIService({
      config: cfg({ AI_PROVIDER: 'fake' }),
      logger,
      fetchImpl: forbiddenFetch,
    }).generate(request({ feature: 'stack-review' }));

    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0]?.[0]).toMatchObject({
      provider: 'fake',
      feature: 'stack-review',
      ok: true,
    });
    expect(logger.info.mock.calls[0]?.[1]).toBe('ai call');
  });

  // A failed model call is not a server error — the route turns it into a 503
  // or a degraded surface — so it must not log at error level.
  it('logs a failure at warn with the normalized code', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const service = createAIService({
      config: cfg({ AI_PROVIDER: 'gemini' }),
      logger,
      fetchImpl: forbiddenFetch,
    });
    await service.generate(request()).catch(() => undefined);

    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]?.[0]).toMatchObject({
      provider: 'gemini',
      ok: false,
      errorCode: 'configuration',
    });
  });

  it('works with no logger at all', async () => {
    await expect(
      createAIService({ config: cfg({ AI_PROVIDER: 'fake' }) }).generate(request()),
    ).resolves.toMatchObject({ provider: 'fake' });
  });
});
