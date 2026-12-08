import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { createTestServer, testConfig } from '../helpers/test-server.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';

const MAILGUN_KEY = 'mailgun-signing-key';
const SES_TOPIC = 'arn:aws:sns:us-east-1:123456789012:nevarro-inbound';
const SES_SECRET = 'ses-inbound-shared-secret-value';
const CLOUDFLARE_SECRET = 'cloudflare-inbound-shared-secret';

const POSTMARK_PAYLOAD = {
  MessageID: 'msg-provider-1',
  From: 'letters@stratechery.com',
  FromName: 'Stratechery',
  To: 'u-deadbeef@in.nevarroapp.com',
  OriginalRecipient: 'u-deadbeef+stratechery@in.nevarroapp.com',
  Subject: 'An edition',
  TextBody: 'plain body',
  HtmlBody: '<p>html body</p>',
  Date: '2026-08-01T10:00:00.000Z',
  Headers: [
    {
      Name: 'Authentication-Results',
      Value: 'mx; dkim=pass header.d=stratechery.com; spf=pass; dmarc=pass',
    },
  ],
};

function mailgunForm(over: Record<string, string> = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const token = 'tok-123';
  const signature = createHmac('sha256', MAILGUN_KEY).update(`${timestamp}${token}`).digest('hex');
  return {
    timestamp,
    token,
    signature,
    from: 'Stratechery <letters@stratechery.com>',
    recipient: 'u-deadbeef+stratechery@in.nevarroapp.com',
    subject: 'A Mailgun edition',
    'body-plain': 'plain body',
    'body-html': '<p>html body</p>',
    'Message-Id': '<mg-1@stratechery.com>',
    'message-headers': JSON.stringify([
      ['Authentication-Results', 'mx; dkim=pass header.d=stratechery.com; spf=pass; dmarc=pass'],
    ]),
    ...over,
  };
}

const RAW_MIME = [
  'From: Stratechery <letters@stratechery.com>',
  'To: u-deadbeef+stratechery@in.nevarroapp.com',
  'Subject: An SES edition',
  'Date: Fri, 01 Aug 2026 10:00:00 +0000',
  'Message-ID: <ses-1@stratechery.com>',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'plain body',
  '',
].join('\r\n');

function sesEnvelope(over: Record<string, unknown> = {}) {
  return {
    Type: 'Notification',
    TopicArn: SES_TOPIC,
    Message: JSON.stringify({
      notificationType: 'Received',
      timestamp: '2026-08-01T10:00:00.000Z',
      content: Buffer.from(RAW_MIME, 'utf8').toString('base64'),
      receipt: {
        recipients: ['u-deadbeef+stratechery@in.nevarroapp.com'],
        spfVerdict: { status: 'PASS' },
        dkimVerdict: { status: 'PASS' },
        dmarcVerdict: { status: 'PASS' },
      },
    }),
    ...over,
  };
}

describe('POST /api/email/inbound', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({
      prisma,
      config: {
        MAILGUN_SIGNING_KEY: MAILGUN_KEY,
        SES_INBOUND_TOPIC_ARN: SES_TOPIC,
        SES_INBOUND_SECRET: SES_SECRET,
        CLOUDFLARE_INBOUND_SECRET: CLOUDFLARE_SECRET,
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.rawInboundEmail.deleteMany();
  });

  describe('postmark', () => {
    it('stores the payload, the provider and the envelope recipient', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=postmark',
        headers: { 'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET },
        payload: POSTMARK_PAYLOAD,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'accepted' });

      const rows = await prisma.rawInboundEmail.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        provider: 'postmark',
        deliveredTo: 'u-deadbeef+stratechery@in.nevarroapp.com',
        authVerdict: 'pass',
        processedAt: null,
      });
    });

    it('401s a wrong or missing token, and stores nothing', async () => {
      for (const headers of [{}, { 'x-postmark-webhook-token': 'wrong' }]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/email/inbound?provider=postmark',
          headers,
          payload: POSTMARK_PAYLOAD,
        });
        expect(res.statusCode).toBe(401);
      }
      expect(await prisma.rawInboundEmail.count()).toBe(0);
    });
  });

  describe('mailgun', () => {
    it('accepts a correctly signed form and maps it onto the canonical shape', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=mailgun',
        payload: mailgunForm(),
      });

      expect(res.statusCode).toBe(200);
      const row = await prisma.rawInboundEmail.findFirstOrThrow();
      expect(row.provider).toBe('mailgun');
      expect(row.deliveredTo).toBe('u-deadbeef+stratechery@in.nevarroapp.com');
      expect(row.authVerdict).toBe('pass');

      const payload = row.rawPayload as Record<string, unknown>;
      expect(payload.From).toBe('Stratechery <letters@stratechery.com>');
      expect(payload.Subject).toBe('A Mailgun edition');
      expect(payload.HtmlBody).toBe('<p>html body</p>');
      expect(payload.TextBody).toBe('plain body');
      expect(payload.OriginalRecipient).toBe('u-deadbeef+stratechery@in.nevarroapp.com');
    });

    it('401s a forged signature', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=mailgun',
        payload: mailgunForm({ signature: 'f'.repeat(64) }),
      });
      expect(res.statusCode).toBe(401);
      expect(await prisma.rawInboundEmail.count()).toBe(0);
    });

    it('401s a replayed request even though its signature is genuine', async () => {
      // A captured request stays correctly signed forever — the timestamp
      // window is the only thing that stops it being resent.
      const stale = String(Math.floor(Date.now() / 1000) - 3600);
      const token = 'tok-old';
      const signature = createHmac('sha256', MAILGUN_KEY).update(`${stale}${token}`).digest('hex');

      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=mailgun',
        payload: mailgunForm({ timestamp: stale, token, signature }),
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('ses', () => {
    it('decodes the raw MIME out of the SNS envelope', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/email/inbound?provider=ses&token=${SES_SECRET}`,
        payload: sesEnvelope(),
      });

      expect(res.statusCode).toBe(200);
      const row = await prisma.rawInboundEmail.findFirstOrThrow();
      expect(row.provider).toBe('ses');
      expect(row.deliveredTo).toBe('u-deadbeef+stratechery@in.nevarroapp.com');
      // SES hands over its own verdicts, the cleanest signal of the three.
      expect(row.authVerdict).toBe('pass');

      const payload = row.rawPayload as Record<string, unknown>;
      expect(payload.Subject).toBe('An SES edition');
      expect(String(payload.TextBody)).toContain('plain body');
    });

    it('401s a notification from an unexpected topic', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/email/inbound?provider=ses&token=${SES_SECRET}`,
        payload: sesEnvelope({ TopicArn: 'arn:aws:sns:us-east-1:999:someone-else' }),
      });
      expect(res.statusCode).toBe(401);
    });

    /**
     * The topic ARN is a semi-public identifier that arrives in a body the
     * caller writes — so it cannot be the credential. Without the shared secret
     * in the URL, anyone who learned the ARN could post forged mail; and since
     * this adapter reads its SPF/DKIM verdicts out of that same body, they could
     * mark it authenticated too, and alias routing would then promote a
     * subscription off the back of it.
     */
    it('401s a correctly-shaped notification that carries no shared secret', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=ses',
        payload: sesEnvelope(),
      });
      expect(res.statusCode).toBe(401);
      expect(await prisma.rawInboundEmail.count()).toBe(0);
    });

    it('401s a wrong shared secret even when the topic ARN is right', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=ses&token=not-the-secret',
        payload: sesEnvelope(),
      });
      expect(res.statusCode).toBe(401);
      expect(await prisma.rawInboundEmail.count()).toBe(0);
    });

    it('cannot be reached by sniffing when the secret is absent', async () => {
      // No ?provider=, so the shape picks the SES adapter — which must still
      // demand the secret rather than trusting the body that selected it.
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound',
        payload: sesEnvelope(),
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('cloudflare', () => {
    const ENVELOPE_TO = 'u-deadbeef+stratechery@in.nevarroapp.com';

    function cloudflareMime(body = 'plain body') {
      return [
        'From: Stratechery <letters@stratechery.com>',
        // Deliberately NOT the envelope recipient: the `To:` header is what a
        // list rewrites, and the adapter must prefer the envelope over it.
        'To: subscribers@stratechery.com',
        'Subject: A Cloudflare edition',
        'Date: Fri, 01 Aug 2026 10:00:00 +0000',
        'Message-ID: <cf-1@stratechery.com>',
        'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=stratechery.com; spf=pass; dmarc=pass',
        'Content-Type: text/plain; charset=utf-8',
        '',
        body,
        '',
      ].join('\r\n');
    }

    function cloudflareHeaders(over: Record<string, string> = {}) {
      return {
        'content-type': 'message/rfc822',
        'x-nevarro-inbound-token': CLOUDFLARE_SECRET,
        'x-nevarro-envelope-to': ENVELOPE_TO,
        'x-nevarro-envelope-from': 'letters@stratechery.com',
        ...over,
      };
    }

    it('parses the raw MIME and routes on the envelope, not the To: header', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload: Buffer.from(cloudflareMime(), 'utf8'),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'accepted' });

      const row = await prisma.rawInboundEmail.findFirstOrThrow();
      expect(row.provider).toBe('cloudflare');
      // The +tag survives: it is how a delivery is attributed to one source.
      expect(row.deliveredTo).toBe(ENVELOPE_TO);
      // Cloudflare stamps Authentication-Results onto the message itself.
      expect(row.authVerdict).toBe('pass');
      expect(row.processedAt).toBeNull();

      const payload = row.rawPayload as Record<string, unknown>;
      expect(payload.Subject).toBe('A Cloudflare edition');
      expect(payload.From).toBe('letters@stratechery.com');
      expect(payload.OriginalRecipient).toBe(ENVELOPE_TO);
      expect(String(payload.TextBody)).toContain('plain body');
    });

    it('401s a missing or wrong token, and stores nothing', async () => {
      for (const headers of [
        cloudflareHeaders({ 'x-nevarro-inbound-token': '' }),
        cloudflareHeaders({ 'x-nevarro-inbound-token': 'not-the-secret' }),
      ]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/email/inbound?provider=cloudflare',
          headers,
          payload: Buffer.from(cloudflareMime(), 'utf8'),
        });
        expect(res.statusCode).toBe(401);
      }
      expect(await prisma.rawInboundEmail.count()).toBe(0);
    });

    it('sniffs the provider from the token header when no query parameter is given', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound',
        headers: cloudflareHeaders(),
        payload: Buffer.from(cloudflareMime(), 'utf8'),
      });

      expect(res.statusCode).toBe(200);
      expect((await prisma.rawInboundEmail.findFirstOrThrow()).provider).toBe('cloudflare');
    });

    // Still a 400, but it now leaves a trace. An authenticated message that
    // cannot be parsed is permanently lost — every retry fails identically
    // until the sending MTA bounces it — so the one thing that must not happen
    // is for it to vanish with no record that it ever arrived.
    it('400s a body that is not parseable as mail, and records why', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload: Buffer.alloc(0),
      });

      expect(res.statusCode).toBe(400);
      const rows = await prisma.rawInboundEmail.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.classification).toBe('rejected');
      expect(rows[0]!.detectionSignals).toContain('reason=body_not_raw_mime');
      // Terminal on arrival, so the sweeper never picks it up.
      expect(rows[0]!.processedAt).not.toBeNull();
    });

    /**
     * The raw-MIME parser carries its own `bodyLimit`. Without it this would
     * 413 on Fastify's 1 MB default — and since the Worker treats 413 as
     * transient, every newsletter with inline images would retry until the
     * sending MTA gave up.
     */
    it('accepts a message far larger than the default 1 MB body limit', async () => {
      const big = Buffer.from(cloudflareMime('x'.repeat(2 * 1024 * 1024)), 'utf8');
      expect(big.length).toBeGreaterThan(1024 * 1024);

      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=cloudflare',
        headers: cloudflareHeaders(),
        payload: big,
      });

      expect(res.statusCode).toBe(200);
      expect(await prisma.rawInboundEmail.count()).toBe(1);
    });

    describe('when no secret is configured', () => {
      let closed: FastifyInstance;

      beforeAll(async () => {
        closed = await createTestServer({
          prisma,
          config: { CLOUDFLARE_INBOUND_SECRET: undefined },
        });
      });

      afterAll(async () => {
        await closed.close();
      });

      it('401s rather than accepting unauthenticated mail', async () => {
        // An unconfigured provider must be closed, not open — otherwise adding
        // an adapter would create an unauthenticated write path by default.
        const res = await closed.inject({
          method: 'POST',
          url: '/api/email/inbound?provider=cloudflare',
          headers: cloudflareHeaders(),
          payload: Buffer.from(cloudflareMime(), 'utf8'),
        });

        expect(res.statusCode).toBe(401);
        expect(await prisma.rawInboundEmail.count()).toBe(0);
      });
    });
  });

  describe('spoof handling', () => {
    it('stores a DMARC failure but never queues it, and still answers 200', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=postmark',
        headers: { 'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET },
        payload: {
          ...POSTMARK_PAYLOAD,
          Headers: [
            { Name: 'Authentication-Results', Value: 'mx; dkim=fail; spf=fail; dmarc=fail' },
          ],
        },
      });

      // 200, not 4xx: a 4xx makes the provider retry the same spoof forever and
      // tells the sender their probe was rejected.
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'rejected' });

      const row = await prisma.rawInboundEmail.findFirstOrThrow();
      expect(row.authVerdict).toBe('fail');
      expect(row.classification).toBe('spoof');
      // Marked processed on the spot so no worker ever picks it up.
      expect(row.processedAt).not.toBeNull();
    });

    it('ingests unauthenticated mail as suspect rather than dropping it', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=postmark',
        headers: { 'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET },
        payload: { ...POSTMARK_PAYLOAD, Headers: [] },
      });

      expect(res.statusCode).toBe(200);
      const row = await prisma.rawInboundEmail.findFirstOrThrow();
      expect(row.authVerdict).toBe('suspect');
      expect(row.processedAt).toBeNull();
    });
  });

  describe('provider selection', () => {
    it('sniffs the provider when no query parameter is given', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound',
        headers: { 'x-postmark-webhook-token': testConfig.POSTMARK_INBOUND_SECRET },
        payload: POSTMARK_PAYLOAD,
      });
      expect(res.statusCode).toBe(200);
      expect((await prisma.rawInboundEmail.findFirstOrThrow()).provider).toBe('postmark');
    });

    it('400s an unrecognised provider', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=carrier-pigeon',
        payload: {},
      });
      expect(res.statusCode).toBe(400);
    });
  });

  it('401s a provider whose credentials are not configured', async () => {
    const bare = await createTestServer({ prisma });
    try {
      const res = await bare.inject({
        method: 'POST',
        url: '/api/email/inbound?provider=mailgun',
        payload: mailgunForm(),
      });
      // An unconfigured provider must be closed, never an open write path.
      expect(res.statusCode).toBe(401);
    } finally {
      await bare.close();
    }
  });
});
