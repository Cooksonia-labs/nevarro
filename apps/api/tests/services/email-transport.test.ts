import { describe, expect, it, vi } from 'vitest';
import {
  createPostmarkEmailTransport,
  PostmarkSendError,
  selectEmailTransport,
  type EmailLogger,
} from '../../src/services/email-transport.js';
import type { Config } from '../../src/config.js';

function fakeLogger(): EmailLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createPostmarkEmailTransport', () => {
  it('posts a well-formed request and resolves on ErrorCode 0', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { ErrorCode: 0, Message: 'OK', MessageID: 'mid-1' }),
    );
    const transport = createPostmarkEmailTransport({
      serverToken: 'tok',
      defaultFrom: 'from@nevarroapp.com',
      messageStream: 'outbound',
      logger: fakeLogger(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await transport.send({
      to: 'a@b.com',
      subject: 'Hi',
      html: '<p>x</p>',
      replyTo: 'r@b.com',
      headers: { 'List-Unsubscribe': '<https://nevarroapp.com/unsubscribe?token=t>' },
      metadata: { kind: 'share' },
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://api.postmarkapp.com/email');
    const requestInit = init as RequestInit;
    expect(requestInit.method).toBe('POST');
    expect((requestInit.headers as Record<string, string>)['X-Postmark-Server-Token']).toBe('tok');
    expect(JSON.parse(requestInit.body as string)).toMatchObject({
      From: 'from@nevarroapp.com',
      To: 'a@b.com',
      Subject: 'Hi',
      HtmlBody: '<p>x</p>',
      ReplyTo: 'r@b.com',
      MessageStream: 'outbound',
      Headers: [
        { Name: 'List-Unsubscribe', Value: '<https://nevarroapp.com/unsubscribe?token=t>' },
      ],
      Metadata: { kind: 'share' },
    });
  });

  it('throws PostmarkSendError on a non-2xx response', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(422, { ErrorCode: 300, Message: 'Invalid email request' }),
    );
    const transport = createPostmarkEmailTransport({
      serverToken: 'tok',
      defaultFrom: 'f@x.com',
      messageStream: 'outbound',
      logger: fakeLogger(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(transport.send({ to: 'a@b.com', subject: 's', html: 'h' })).rejects.toBeInstanceOf(
      PostmarkSendError,
    );
  });

  it('flags an inactive recipient (ErrorCode 406)', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(422, { ErrorCode: 406, Message: 'Inactive recipient' }),
    );
    const transport = createPostmarkEmailTransport({
      serverToken: 'tok',
      defaultFrom: 'f@x.com',
      messageStream: 'outbound',
      logger: fakeLogger(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await expect(transport.send({ to: 'a@b.com', subject: 's', html: 'h' })).rejects.toMatchObject({
      isInactiveRecipient: true,
      errorCode: 406,
    });
  });
});

describe('selectEmailTransport', () => {
  it('returns the logging stub (no network) when no server token is set', async () => {
    const logger = fakeLogger();
    const config = {
      POSTMARK_SERVER_TOKEN: undefined,
      EMAIL_FROM_ADDRESS: 'f@x.com',
      POSTMARK_MESSAGE_STREAM: 'outbound',
    } as unknown as Config;
    const transport = selectEmailTransport(config, logger);
    await transport.send({ to: 'a@b.com', subject: 's', html: 'h' });
    expect(logger.info).toHaveBeenCalled();
  });
});
