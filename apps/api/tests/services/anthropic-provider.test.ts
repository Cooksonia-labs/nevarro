import { describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config.js';
import { AIError } from '../../src/services/ai/errors.js';
import {
  buildAnthropicBody,
  createAnthropicProvider,
  readAnswerStream,
} from '../../src/services/ai/providers/anthropic-provider.js';
import type { AIRequest } from '../../src/services/ai/types.js';

/**
 * The one file that knows the Anthropic wire format. Four features share it, so
 * a mistake here is a mistake in summaries, Ask, insights and stack reviews at
 * once — and the request-body cases below are the ones the four call sites used
 * to assert individually, before their builders were deleted.
 */
function cfg(over: Partial<Config> = {}): Config {
  return {
    AI_PROVIDER: 'anthropic',
    ANTHROPIC_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'sk-test',
    ANTHROPIC_MODEL: 'claude-haiku-4-5-20251001',
    ANTHROPIC_ASK_MODEL: 'claude-sonnet-5',
    ...over,
  } as Config;
}

function request(over: Partial<AIRequest> = {}): AIRequest {
  return {
    feature: 'stack-review',
    model: 'claude-sonnet-5',
    system: 'You are a reviewer.',
    messages: [{ role: 'user', content: 'the editions' }],
    maxOutputTokens: 700,
    ...over,
  };
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

function sseResponse(chunks: string[], init: ResponseInit = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(stream, init);
}

function delta(text: string): string {
  return `event: content_block_delta\ndata: ${JSON.stringify({
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text },
  })}\n\n`;
}

async function collect(gen: AsyncGenerator<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

describe('buildAnthropicBody', () => {
  it('maps the request onto the Messages API field names', () => {
    const body = buildAnthropicBody(cfg(), request(), { stream: false });
    expect(body.model).toBe('claude-sonnet-5');
    expect(body.max_tokens).toBe(700);
    expect(body.system).toBe('You are a reviewer.');
    expect(body.messages).toEqual([{ role: 'user', content: 'the editions' }]);
  });

  // A review renders all at once; `stream: false` is not the same as no key,
  // and a stack-review test asserts the property is absent entirely.
  it('omits stream on the non-streaming path rather than sending false', () => {
    expect(buildAnthropicBody(cfg(), request(), { stream: false })).not.toHaveProperty('stream');
    expect(buildAnthropicBody(cfg(), request(), { stream: true }).stream).toBe(true);
  });

  // Issue summaries have never sent a system prompt. Defaulting one here would
  // change a request this refactor must leave byte-identical.
  it('omits system entirely when the request has none', () => {
    const { system: _dropped, ...noSystem } = request({ feature: 'summary' });
    const body = buildAnthropicBody(cfg(), noSystem, {
      stream: false,
    });
    expect(body).not.toHaveProperty('system');
  });

  it('omits temperature unless the request sets one', () => {
    expect(buildAnthropicBody(cfg(), request(), { stream: false })).not.toHaveProperty(
      'temperature',
    );
    expect(
      buildAnthropicBody(cfg(), request({ temperature: 0.2 }), { stream: false }).temperature,
    ).toBe(0.2);
  });

  // Bedrock namespaces Claude under the vendor supplying it. The caller passes
  // the bare id from its own config var and never pre-transforms it.
  it('applies the provider model namespacing', () => {
    const body = buildAnthropicBody(
      cfg({ ANTHROPIC_PROVIDER: 'bedrock', AWS_REGION: 'us-east-1' }),
      request(),
      { stream: false },
    );
    expect(body.model).toBe('anthropic.claude-sonnet-5');
  });
});

/**
 * The provider must go through `messagesRequest`, not `messagesEndpoint`.
 *
 * SigV4 hashes the payload, so the signature and the request have to be over
 * the same bytes — which is why the signing wrapper takes the serialized body.
 * Calling `messagesEndpoint` directly compiles, passes every non-AWS test, and
 * then 403s on the AWS surfaces only. This pins the wiring so that regression
 * can't come back silently through a rebase.
 */
describe('AWS request signing', () => {
  function awsCfg() {
    return cfg({
      ANTHROPIC_PROVIDER: 'aws',
      AWS_REGION: 'us-east-1',
      ANTHROPIC_API_KEY: undefined,
      ANTHROPIC_AUTH_TOKEN: undefined,
    });
  }

  it('signs the exact bytes it sends on an AWS surface', async () => {
    let sentBody: string | undefined;
    let sentHeaders: Record<string, string> = {};
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      sentBody = init.body as string;
      sentHeaders = init.headers as Record<string, string>;
      return jsonResponse({ content: [{ text: 'ok' }] });
    }) as unknown as typeof fetch;

    // Credentials come from the standard provider chain; give it env creds so
    // the signer resolves without reaching IMDS.
    process.env.AWS_ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
    process.env.AWS_SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    try {
      await createAnthropicProvider({ config: awsCfg(), fetchImpl }).generate(request());
    } finally {
      delete process.env.AWS_ACCESS_KEY_ID;
      delete process.env.AWS_SECRET_ACCESS_KEY;
    }

    const auth = sentHeaders.authorization ?? sentHeaders.Authorization;
    expect(auth, 'no SigV4 Authorization header — the provider skipped messagesRequest').toMatch(
      /^AWS4-HMAC-SHA256 /,
    );
    // The signature covers the payload hash, so the sent body must be the one
    // that was signed — a re-serialization here would be a 403 in production.
    expect(sentBody).toBe(
      JSON.stringify(buildAnthropicBody(awsCfg(), request(), { stream: false })),
    );
  });

  // The first-party API authenticates with a header, not a signature.
  it('does not sign on the first-party API', async () => {
    let sentHeaders: Record<string, string> = {};
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      sentHeaders = init.headers as Record<string, string>;
      return jsonResponse({ content: [{ text: 'ok' }] });
    }) as unknown as typeof fetch;

    await createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request());
    expect(sentHeaders.authorization ?? sentHeaders.Authorization).toBeUndefined();
    expect(sentHeaders['x-api-key']).toBe('sk-test');
  });
});

describe('generate', () => {
  it('posts to the configured endpoint and returns the text', async () => {
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://api.anthropic.com/v1/messages');
      expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-test');
      return jsonResponse({ content: [{ text: 'Rates held steady.' }] });
    }) as unknown as typeof fetch;

    const res = await createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request());
    expect(res.text).toBe('Rates held steady.');
    expect(res.provider).toBe('anthropic');
    expect(res.model).toBe('claude-sonnet-5');
    expect(res.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('reports token usage when the response carries it', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        content: [{ text: 'ok' }],
        usage: { input_tokens: 1200, output_tokens: 64 },
      }),
    ) as unknown as typeof fetch;

    const res = await createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request());
    expect(res.usage).toEqual({ inputTokens: 1200, outputTokens: 64 });
  });

  it('leaves usage undefined when the response omits it', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ content: [{ text: 'ok' }] }),
    ) as unknown as typeof fetch;
    const res = await createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request());
    expect(res.usage).toBeUndefined();
  });

  /**
   * Existing call-site tests pass a bare `{ ok, json }` object as the Response —
   * no status, no headers, no body. Reading anything else on the success path
   * throws in suites that have nothing to do with this file.
   */
  it('touches nothing but ok and json on a successful response', async () => {
    const shim = { ok: true, json: async () => ({ content: [{ text: 'fine' }] }) };
    const fetchImpl = vi.fn(async () => shim) as unknown as typeof fetch;
    await expect(
      createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request()),
    ).resolves.toMatchObject({ text: 'fine' });
  });
});

describe('normalized errors', () => {
  function failing(status: number) {
    return vi.fn(async () => jsonResponse({}, { status })) as unknown as typeof fetch;
  }

  it.each([
    [401, 'authentication'],
    [403, 'authentication'],
    [429, 'rate_limit'],
    [500, 'unavailable'],
    [503, 'unavailable'],
    [504, 'timeout'],
  ])('maps HTTP %i onto the %s code', async (status, code) => {
    const provider = createAnthropicProvider({ config: cfg(), fetchImpl: failing(status) });
    await expect(provider.generate(request())).rejects.toMatchObject({
      name: 'AIError',
      code,
      status,
      provider: 'anthropic',
      feature: 'stack-review',
    });
  });

  it('reports a 2xx whose body is not JSON as malformed, not unavailable', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('<html>gateway</html>', { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(
      createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request()),
    ).rejects.toMatchObject({ code: 'malformed_response' });
  });

  // Prompts carry the reader's own newsletter text, so an upstream error body
  // must never ride out on the message.
  it('never puts the upstream response body in the error message', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { message: 'secret prompt echo' } }, { status: 500 }),
    ) as unknown as typeof fetch;
    const err = await createAnthropicProvider({ config: cfg(), fetchImpl })
      .generate(request())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AIError);
    expect((err as AIError).message).not.toContain('secret prompt echo');
  });

  it('classifies an aborted request as a timeout', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('The operation was aborted.', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(
      createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request()),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('classifies a transport failure as unavailable', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    await expect(
      createAnthropicProvider({ config: cfg(), fetchImpl }).generate(request()),
    ).rejects.toMatchObject({ code: 'unavailable' });
  });

  /**
   * `AbortSignal.timeout(undefined)` is a TypeError, and AI_REQUEST_TIMEOUT_MS is
   * absent from every hand-written test Config — so an unguarded read would
   * throw on the first AI call in the suite instead of timing anything out.
   */
  it('does not throw when AI_REQUEST_TIMEOUT_MS is absent', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ content: [{ text: 'ok' }] }),
    ) as unknown as typeof fetch;
    const config = cfg();
    expect(config.AI_REQUEST_TIMEOUT_MS).toBeUndefined();
    await expect(
      createAnthropicProvider({ config, fetchImpl }).generate(request()),
    ).resolves.toMatchObject({ text: 'ok' });
  });

  /**
   * A failed generation usually means unusable model output; retrying costs
   * money without changing the answer, and the queue layer owns retry policy
   * where one is wanted. Stack Review pins exact call counts on this.
   */
  it('never retries a failed request', async () => {
    const fetchImpl = failing(500);
    await createAnthropicProvider({ config: cfg(), fetchImpl })
      .generate(request())
      .catch(() => undefined);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('stream', () => {
  it('sends stream:true and yields the assistant text', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(init.body as string).stream).toBe(true);
      return sseResponse([delta('Because '), delta('inflation [1].')]);
    }) as unknown as typeof fetch;

    const provider = createAnthropicProvider({ config: cfg(), fetchImpl });
    const text = (await collect(provider.stream(request({ feature: 'ask' })))).join('');
    expect(text).toBe('Because inflation [1].');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  // `ask stream failed: <status>` is the message streamAnswer has always thrown;
  // callers matching on it must keep working across the provider refactor.
  it('throws the feature-prefixed message on a non-OK response', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([], { status: 500 }),
    ) as unknown as typeof fetch;
    const gen = createAnthropicProvider({ config: cfg(), fetchImpl }).stream(
      request({ feature: 'ask' }),
    );
    await expect(collect(gen)).rejects.toThrow(/ask stream failed: 500/);
  });
});

/**
 * Relocated from `ask/service.ts` — this is Anthropic SSE wire parsing, so it
 * belongs on the vendor's side of the boundary. Cases carried over verbatim.
 */
describe('readAnswerStream', () => {
  it('yields text_delta content and ignores other events', async () => {
    const res = sseResponse([
      'event: message_start\ndata: {"type":"message_start"}\n\n',
      delta('The Fed '),
      delta('raised rates [1].'),
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);
    const text = (await collect(readAnswerStream(res.body!))).join('');
    expect(text).toBe('The Fed raised rates [1].');
  });

  it('reassembles a delta split across chunk boundaries', async () => {
    const framed = delta('hello world');
    const mid = Math.floor(framed.length / 2);
    const res = sseResponse([framed.slice(0, mid), framed.slice(mid)]);
    const text = (await collect(readAnswerStream(res.body!))).join('');
    expect(text).toBe('hello world');
  });
});
