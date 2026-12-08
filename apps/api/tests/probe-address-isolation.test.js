import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { createFakeSigner } from './helpers/test-server.js';
import { processRawInboundEmail } from '../src/workers/email-ingestion-worker.js';
import {
  hasProbeRecipient,
  isProbeAddress,
  probeAddressFor,
  probeSlug,
} from '../src/services/signup/probe-address.js';

/**
 * The probe boundary.
 *
 * A probe address is Nevarro subscribing itself to a publication so a derived
 * recipe stops being a guess. Its mail is evidence about a recipe — never
 * content for a reader.
 *
 * The hazard is specific and it is not hypothetical. Under the shipped default
 * `INGEST_MODE=master`, mail that resolves to no account is **not** dropped: it
 * is stored as one global issue keyed by sender and fanned out to every user
 * subscribed to that sender. Without the guard, an edition arriving at a probe
 * address would be delivered to real readers who never signed up for it.
 *
 * These tests are the delivery-path leak tests for that new path. They do not
 * touch `sealed-box-isolation.test.js`, which owns the general invariant.
 */

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
let prisma;

beforeAll(async () => {
  prisma = await setupTestDb();
});
afterAll(async () => {
  await teardownTestDb();
});
beforeEach(() => {
  vi.clearAllMocks();
});

/** Store a raw inbound message addressed to `to`, as the intake would. */
async function storeInbound(to, { from = 'editor@publisher.test', subject = 'Edition #1' } = {}) {
  return prisma.rawInboundEmail.create({
    data: {
      receivedAt: new Date(),
      provider: 'cloudflare',
      deliveredTo: to,
      authVerdict: 'pass',
      rawPayload: {
        From: from,
        To: to,
        OriginalRecipient: to,
        Subject: subject,
        TextBody: 'Body of the edition.',
        HtmlBody: '<p>Body of the edition.</p>',
        Headers: [
          { Name: 'List-Unsubscribe', Value: '<https://publisher.test/u>' },
          { Name: 'List-Id', Value: 'publisher.test' },
          { Name: 'Message-ID', Value: `<${Math.random().toString(36).slice(2)}@publisher.test>` },
        ],
      },
    },
  });
}

describe('probe address recognition', () => {
  it('recognises the bare and tagged forms', () => {
    expect(isProbeAddress('probe-signup@in.nevarroapp.com')).toBe(true);
    expect(isProbeAddress('probe-signup+stratechery@in.nevarroapp.com')).toBe(true);
    expect(isProbeAddress('Probe Bot <PROBE-SIGNUP+X@IN.NEVARROAPP.COM>')).toBe(true);
  });

  it('never mistakes a reader address for a probe', () => {
    // The entire guard rests on this: reader addresses are minted `u-XXXXXXXX`
    // and cannot collide with the probe prefix. If that ever changes, a reader's
    // mail would stop being delivered — fail-safe, but still a regression.
    expect(isProbeAddress('u-a1b2c3d4@in.nevarroapp.com')).toBe(false);
    expect(isProbeAddress('u-a1b2c3d4+stratechery@in.nevarroapp.com')).toBe(false);
    expect(isProbeAddress('jane@nevarroapp.com')).toBe(false);
    expect(isProbeAddress('')).toBe(false);
    expect(isProbeAddress(null)).toBe(false);
  });

  it('does not match a lookalike local part', () => {
    expect(isProbeAddress('probe-signupx@in.nevarroapp.com')).toBe(false);
    expect(isProbeAddress('notprobe-signup@in.nevarroapp.com')).toBe(false);
  });

  it('carries the publication slug', () => {
    expect(probeSlug('probe-signup+oneusefulthing@in.nevarroapp.com')).toBe('oneusefulthing');
    expect(probeSlug('probe-signup@in.nevarroapp.com')).toBeNull();
    expect(probeAddressFor('oneusefulthing.org', 'in.nevarroapp.com')).toBe(
      'probe-signup+oneusefulthing@in.nevarroapp.com',
    );
  });

  it('checks header recipients too, not just the envelope', () => {
    expect(
      hasProbeRecipient('u-a1b2c3d4@in.nevarroapp.com', ['probe-signup+x@in.nevarroapp.com']),
    ).toBe(true);
    expect(hasProbeRecipient(null, ['reader@example.com'])).toBe(false);
  });
});

describe('probe mail never becomes a reader edition', () => {
  it('creates no issue for anyone, in master mode', async () => {
    // Master mode is the shipped default and the dangerous one: a no-account
    // message becomes a global issue and fans out by sender.
    const before = await prisma.newsletterIssue.count();
    const raw = await storeInbound('probe-signup+publisher@in.nevarroapp.com');

    const res = await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' },
      raw.id,
    );

    expect(res.outcome).toBe('probe');
    expect(await prisma.newsletterIssue.count()).toBe(before);
  });

  it('is stored and marked processed, so verification can read it', async () => {
    const raw = await storeInbound('probe-signup+readable@in.nevarroapp.com');
    await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' },
      raw.id,
    );
    const after = await prisma.rawInboundEmail.findUnique({ where: { id: raw.id } });
    expect(after.classification).toBe('probe');
    expect(after.processedAt).not.toBeNull();
    expect(after.rawPayload).toBeTruthy(); // the evidence survives
  });

  it('creates no sender, so nothing can later be subscribed to it', async () => {
    // A probe minting a NewsletterSender would give the publication a fan-out
    // target that real readers could then subscribe to.
    const before = await prisma.newsletterSender.count();
    const raw = await storeInbound('probe-signup+nosender@in.nevarroapp.com', {
      from: 'brand-new@never-seen-publisher.test',
    });
    await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' },
      raw.id,
    );
    expect(await prisma.newsletterSender.count()).toBe(before);
  });

  it('does not fan out even when readers already follow that sender', async () => {
    // The leak in its sharpest form: a real sender with a real subscriber, and
    // a probe edition arriving from that same sender.
    const user = await prisma.user.create({
      data: { email: `reader-${Date.now()}@example.com`, passwordHash: 'x' },
    });
    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'editor@followed-publisher.test',
        fromName: 'Followed Publisher',
        domain: 'followed-publisher.test',
      },
    });
    await prisma.subscription.create({
      data: { userId: user.id, senderId: sender.id, status: 'ACTIVE' },
    });

    const raw = await storeInbound('probe-signup+followed@in.nevarroapp.com', {
      from: 'editor@followed-publisher.test',
    });
    await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' },
      raw.id,
    );

    const reachable = await prisma.newsletterIssue.count({ where: { senderId: sender.id } });
    expect(reachable).toBe(0);
  });

  it('is intercepted in forwarding mode too', async () => {
    const before = await prisma.newsletterIssue.count();
    const raw = await storeInbound('probe-signup+fwd@in.nevarroapp.com');
    const res = await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger, ingestMode: 'forwarding' },
      raw.id,
    );
    expect(res.outcome).toBe('probe');
    expect(await prisma.newsletterIssue.count()).toBe(before);
  });

  it('ordinary mail is unaffected', async () => {
    // The guard must not become a delivery cliff for real readers.
    const raw = await storeInbound('u-a1b2c3d4@in.nevarroapp.com');
    const res = await processRawInboundEmail(
      { prisma, signer: createFakeSigner(), logger, ingestMode: 'master' },
      raw.id,
    );
    expect(res.outcome).not.toBe('probe');
  });
});
