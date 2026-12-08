import { env, createExecutionContext } from 'cloudflare:test';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import worker from '../src/index';

/**
 * The env the handler runs against is built here rather than read from
 * `.dev.vars`: that file is gitignored, so a test that depended on it would
 * pass locally and behave differently in CI.
 */
const testEnv: Env = {
  ...env,
  NEVARRO_API_BASE: 'https://api.test',
  INBOUND_TOKEN: 'test-inbound-token',
};

const RAW_EMAIL = [
  'From: Stratechery <newsletter@stratechery.com>',
  'To: u-8Kf29xQp@in.nevarroapp.com',
  'Subject: The Weekly Article',
  'Message-ID: <abc123@stratechery.com>',
  '',
  'Body text.',
].join('\r\n');

/**
 * `setReject` carries its real signature rather than `ReturnType<typeof vi.fn>`.
 * Under vitest 3 that alias widened to `Mock<any>`, which structurally satisfied
 * anything; vitest 4 resolves it to `Mock<Procedure | Constructable>`, which
 * matches no call signature at all — so every `makeMessage()` stopped being a
 * `ForwardableEmailMessage`. Naming the signature keeps the mock assertable
 * (`expect(message.setReject).toHaveBeenCalledWith(...)`) while still satisfying
 * the Cloudflare interface, and it now type-checks the reject *reason* too.
 */
interface FakeMessage extends ForwardableEmailMessage {
  setReject: Mock<(reason: string) => void>;
}

function makeMessage(overrides: Partial<ForwardableEmailMessage> = {}): FakeMessage {
  const bytes = new TextEncoder().encode(RAW_EMAIL);
  return {
    from: 'newsletter@stratechery.com',
    to: 'u-8Kf29xQp@in.nevarroapp.com',
    headers: new Headers(),
    raw: new Blob([bytes]).stream(),
    rawSize: bytes.byteLength,
    canBeForwarded: true,
    setReject: vi.fn(),
    forward: vi.fn(),
    reply: vi.fn(),
    ...overrides,
  } as unknown as FakeMessage;
}

function stubFetch(impl: (request: Request) => Promise<Response> | Response) {
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    impl(new Request(input as RequestInfo, init)),
  );
  vi.stubGlobal('fetch', spy);
  return spy;
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('email() relay', () => {
  it('posts the raw message to the provider-agnostic inbound endpoint', async () => {
    let seen: Request | undefined;
    stubFetch((request) => {
      seen = request.clone();
      return new Response('{}', { status: 200 });
    });

    const message = makeMessage();
    await worker.email(message, testEnv, createExecutionContext());

    expect(seen).toBeDefined();
    expect(seen!.url).toBe('https://api.test/api/email/inbound?provider=cloudflare');
    expect(seen!.method).toBe('POST');
    expect(seen!.headers.get('content-type')).toBe('message/rfc822');
    expect(await seen!.text()).toBe(RAW_EMAIL);
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it('authenticates with a header, never a body field', async () => {
    let seen: Request | undefined;
    stubFetch((request) => {
      seen = request.clone();
      return new Response('{}', { status: 200 });
    });

    await worker.email(makeMessage(), testEnv, createExecutionContext());

    expect(seen!.headers.get('x-nevarro-inbound-token')).toBe('test-inbound-token');
    // The body is attacker-authored MIME; the credential must not be in it.
    expect(await seen!.text()).not.toContain('test-inbound-token');
  });

  it('forwards the SMTP envelope verbatim, +tag included', async () => {
    let seen: Request | undefined;
    stubFetch((request) => {
      seen = request.clone();
      return new Response('{}', { status: 200 });
    });

    // A per-source alias. Stripping the tag here would destroy the only
    // record of which source the subscription came from.
    const message = makeMessage({
      to: 'u-8Kf29xQp+stratechery@in.nevarroapp.com',
    });
    await worker.email(message, testEnv, createExecutionContext());

    expect(seen!.headers.get('x-nevarro-envelope-to')).toBe(
      'u-8Kf29xQp+stratechery@in.nevarroapp.com',
    );
    expect(seen!.headers.get('x-nevarro-envelope-from')).toBe('newsletter@stratechery.com');
  });

  it('relays master-mode mail that carries no per-user token', async () => {
    // INGEST_MODE=master is the shipped default: one shared address, routed
    // by sender. A worker that gated on `u-` would drop all of it.
    const fetchSpy = stubFetch(() => new Response('{}', { status: 200 }));

    const message = makeMessage({ to: 'newsletters@in.nevarroapp.com' });
    await worker.email(message, testEnv, createExecutionContext());

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it('relays a legacy in.flimsi.app recipient', async () => {
    const fetchSpy = stubFetch(() => new Response('{}', { status: 200 }));

    const message = makeMessage({ to: 'u-8Kf29xQp@in.flimsi.app' });
    await worker.email(message, testEnv, createExecutionContext());

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(message.setReject).not.toHaveBeenCalled();
  });
});

describe('email() failure handling', () => {
  it('leaves the message for MTA retry when the API is down', async () => {
    stubFetch(() => {
      throw new TypeError('network failure');
    });

    const message = makeMessage();
    await expect(worker.email(message, testEnv, createExecutionContext())).rejects.toThrow(
      /left for retry/,
    );
    // A reject here would lose the edition permanently.
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it('leaves the message for retry on a 500', async () => {
    stubFetch(() => new Response('boom', { status: 500 }));

    const message = makeMessage();
    await expect(worker.email(message, testEnv, createExecutionContext())).rejects.toThrow(/500/);
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it('leaves the message for retry on a 401, because that is our bug', async () => {
    stubFetch(() => new Response('nope', { status: 401 }));

    const message = makeMessage();
    await expect(worker.email(message, testEnv, createExecutionContext())).rejects.toThrow(/401/);
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it('leaves the message for retry on a 400, which is a payload bug not bad mail', async () => {
    stubFetch(() => new Response('bad', { status: 400 }));

    const message = makeMessage();
    await expect(worker.email(message, testEnv, createExecutionContext())).rejects.toThrow(/400/);
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it('leaves the message for retry on a 413, which the API sizes itself around', async () => {
    // This is a cross-service claim, and the other side is the one that depends
    // on it. `apps/api/src/routes/webhooks/inbound-email.ts` sets
    // MAX_INBOUND_MIME_BYTES to Cloudflare's own 25 MB ceiling and explains why
    // matching it exactly is load-bearing: "The Worker treats 413 as transient,
    // so the sender would retry the same oversized message until it bounced — a
    // permanent loss dressed up as a retry loop."
    //
    // Nothing checked that. `PERMANENT_REJECT_STATUSES` is {404, 410}, so 413
    // does fall through to retry — but adding 413 to that set would silently
    // turn the API's comment into a lie, and no build or type would notice.
    stubFetch(() => new Response('too big', { status: 413 }));

    const message = makeMessage();
    await expect(worker.email(message, testEnv, createExecutionContext())).rejects.toThrow(/413/);
    expect(message.setReject).not.toHaveBeenCalled();
  });

  it('permanently rejects only when the API says the recipient is gone', async () => {
    for (const status of [404, 410]) {
      const message = makeMessage();
      stubFetch(() => new Response('', { status }));

      await expect(
        worker.email(message, testEnv, createExecutionContext()),
      ).resolves.toBeUndefined();
      expect(message.setReject).toHaveBeenCalledWith('Recipient address is not deliverable');
      vi.unstubAllGlobals();
    }
  });

  it('rejects an oversize message without reading or relaying it', async () => {
    const fetchSpy = stubFetch(() => new Response('{}', { status: 200 }));

    const message = makeMessage({ rawSize: 30 * 1024 * 1024 });
    await worker.email(message, testEnv, createExecutionContext());

    expect(message.setReject).toHaveBeenCalledWith(
      `Message exceeds ${testEnv.MAX_MESSAGE_BYTES} bytes`,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('fetch() health endpoint', () => {
  it('reports the configured API base and that a token is set', async () => {
    const response = await worker.fetch(
      new Request('https://worker.test/health'),
      testEnv,
      createExecutionContext(),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'ok',
      apiBase: 'https://api.test',
      tokenConfigured: true,
    });
  });

  it('never echoes the token', async () => {
    const response = await worker.fetch(
      new Request('https://worker.test/health'),
      testEnv,
      createExecutionContext(),
    );

    expect(await response.text()).not.toContain('test-inbound-token');
  });

  it('404s anything that is not /health', async () => {
    const response = await worker.fetch(
      new Request('https://worker.test/'),
      testEnv,
      createExecutionContext(),
    );

    expect(response.status).toBe(404);
  });
});
