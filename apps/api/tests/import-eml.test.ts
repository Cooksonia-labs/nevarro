import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { buildServer } from '../src/server.js';
import { testConfig } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const SESSION_COOKIE = 'flimsi_session';

function buildEml(opts: { to?: string; subject?: string; from?: string } = {}): string {
  return [
    `From: ${opts.from ?? 'Astral Codex Ten <astralcodexten@substack.com>'}`,
    `To: ${opts.to ?? 'personal@gmail.com'}`,
    `Subject: ${opts.subject ?? 'A real edition'}`,
    'Date: Thu, 02 Jul 2026 12:00:00 +0000',
    'Message-ID: <test-import-1@substack.com>',
    'List-Unsubscribe: <https://example.substack.com/unsub>',
    'List-Id: Example <example.substack.com>',
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<html><body><h1>A real edition</h1><p>Long-form content goes here.</p></body></html>',
    '',
  ].join('\r\n');
}

describe('POST /import/eml (temporary tester on-ramp)', () => {
  let app: FastifyInstance;
  let prisma: PrismaClient;
  const enqueued: string[] = [];

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await buildServer({
      config: testConfig,
      prisma,
      enqueueIngestion: async (id) => {
        enqueued.push(id);
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    enqueued.length = 0;
    await prisma.rawInboundEmail.deleteMany();
    await prisma.user.deleteMany();
  });

  async function register(email: string): Promise<{ cookie: string; inboundAddress: string }> {
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email, password: 'strong-pw-1234' },
    });
    if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode}`);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value;
    if (!cookie) throw new Error('no session cookie');
    // Read the delivery address from the database, not the response — it is
    // deliberately not serialised to clients.
    const { address: inboundAddress } = await prisma.accountAddress.findFirstOrThrow({
      where: { isPrimary: true, account: { user: { email } } },
      select: { address: true },
    });
    return { cookie, inboundAddress };
  }

  it('rejects unauthenticated requests', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/import/eml',
      headers: { 'content-type': 'message/rfc822' },
      payload: buildEml(),
    });
    expect(res.statusCode).toBe(401);
  });

  it('stores the email rewritten to the importer own address and enqueues it', async () => {
    const { cookie, inboundAddress } = await register('importer@example.com');

    const res = await app.inject({
      method: 'POST',
      url: '/import/eml',
      cookies: { [SESSION_COOKIE]: cookie },
      headers: { 'content-type': 'message/rfc822' },
      payload: buildEml({ to: 'someone-else@gmail.com', subject: 'Fwd: A real edition' }),
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ queued: true });

    const rows = await prisma.rawInboundEmail.findMany();
    expect(rows).toHaveLength(1);
    const payload = rows[0]?.rawPayload as {
      To: string;
      ToFull: Array<{ Email: string }>;
      CcFull: unknown[];
      Subject: string;
    };
    // Delivery is forced to the importer — the file's recipient is discarded…
    expect(payload.To).toBe(inboundAddress);
    expect(payload.ToFull).toEqual([{ Email: inboundAddress, Name: '' }]);
    expect(payload.CcFull).toEqual([]);
    // …and the forward prefix is stripped so the detector isn't penalized.
    expect(payload.Subject).toBe('A real edition');

    expect(enqueued).toEqual([rows[0]?.id]);
  });

  it('cannot publish an upload under a real publisher other users subscribe to', async () => {
    // The attack this closes: `From:` is written by the uploader, issues hang
    // off senders, and inbox membership is "do I subscribe to this sender" — so
    // attaching an upload to the global row for a real publication delivered it
    // to that publication's entire readership under its real name.
    const victim = await register('victim@example.com');
    const publisher = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'dan@stratechery.com',
        fromName: 'Stratechery',
        domain: 'stratechery.com',
      },
      select: { id: true },
    });
    await prisma.subscription.create({
      data: {
        userId: (await prisma.user.findFirstOrThrow({ where: { email: 'victim@example.com' } })).id,
        senderId: publisher.id,
        status: 'ACTIVE',
      },
    });
    expect(victim.cookie).toBeTruthy();

    const { cookie } = await register('attacker@example.com');
    const res = await app.inject({
      method: 'POST',
      url: '/import/eml',
      cookies: { [SESSION_COOKIE]: cookie },
      headers: { 'content-type': 'message/rfc822' },
      payload: buildEml({
        from: 'Stratechery <dan@stratechery.com>',
        subject: 'Action required: your payment failed',
      }),
    });
    expect(res.statusCode).toBe(202);

    const row = await prisma.rawInboundEmail.findFirstOrThrow();
    const payload = row.rawPayload as { From: string; FromFull: { Email: string; Name: string } };

    // Re-attributed to a per-user synthetic sender, keeping only the display
    // name — so "visible to subscribers of this sender" means "visible to me".
    expect(payload.From).not.toBe('dan@stratechery.com');
    expect(payload.From).toMatch(/^import\+.+@import\.flimsi\.local$/);
    expect(payload.FromFull.Name).toBe('Stratechery');

    // The attacker must not end up subscribed to the real publisher's row.
    const attacker = await prisma.user.findFirstOrThrow({
      where: { email: 'attacker@example.com' },
    });
    const crossSub = await prisma.subscription.findFirst({
      where: { userId: attacker.id, senderId: publisher.id },
    });
    expect(crossSub).toBeNull();

    // Uploaded headers are self-asserted, so the row carries no sender trust.
    expect(row.authVerdict).toBe('suspect');
  });

  it('400s on bytes that do not parse as an email', async () => {
    const { cookie } = await register('importer@example.com');
    const res = await app.inject({
      method: 'POST',
      url: '/import/eml',
      cookies: { [SESSION_COOKIE]: cookie },
      headers: { 'content-type': 'message/rfc822' },
      payload: '',
    });
    expect(res.statusCode).toBe(400);
    expect(await prisma.rawInboundEmail.count()).toBe(0);
  });
});
