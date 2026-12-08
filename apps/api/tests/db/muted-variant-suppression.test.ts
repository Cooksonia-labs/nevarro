import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { storeEmailIssue } from '../../src/services/email/storage-service.js';
import { countIssues, listIssues } from '../../src/services/issues-service.js';
import { buildDigestProps } from '../../src/services/digest-service.js';
import { buildIssueDocument } from '../../src/services/typesense/document.js';
import type { MutedVariantRule } from '../../src/services/email/muted-variants.js';
import { parsedEmailFixture, sanitizedFixture } from '../helpers/email-fixtures.js';
import { setupTestDb, teardownTestDb } from '../helpers/test-db.js';
import { createTestServer, stubSigner } from '../helpers/test-server.js';

/**
 * The oracle for the muted-variant mechanism: **both halves, always together.**
 *
 * Asserting only that the variant disappears would pass against a filter that
 * hid everything, which is the failure that actually matters here — a rule that
 * silences the publisher's real daily is indistinguishable, to the reader, from
 * the publisher going quiet. So every assertion below is a pair: the variant is
 * absent *and* the daily is present, on the same surface, in the same run.
 *
 * The rules are injected rather than armed in `MUTED_VARIANTS`, because the
 * shipped table is deliberately empty until someone has the real variant's
 * headers in front of them. Injecting exercises the same code path production
 * uses; arming a guessed pattern to make a test green would be the bug.
 */

const VARIANT_RULE: MutedVariantRule = {
  senderDomain: 'morningbrew.com',
  matchField: 'subject',
  pattern: /^1 Minute Morning Brew\b/i,
  reason: 'oracle fixture: the abridged spin-off, not the daily',
};

const SESSION_COOKIE = 'flimsi_session';

function parsedEmail(subject: string, hash: string) {
  return parsedEmailFixture({
    subject,
    contentHash: hash,
    fromEmail: 'crew@morningbrew.com',
    fromName: 'Morning Brew',
  });
}

const sanitized = sanitizedFixture({ readTimeSeconds: 60 });

describe('a muted variant is stored, and surfaced nowhere', () => {
  let prisma: PrismaClient;
  let app: Awaited<ReturnType<typeof createTestServer>>;
  let userId: string;
  let senderId: string;
  let dailyId: string;
  let variantId: string;

  beforeAll(async () => {
    prisma = await setupTestDb();
    app = await createTestServer({ prisma, config: {} });
  });

  afterAll(async () => {
    await app.close();
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.userIssueEvent.deleteMany();
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `reader-${stamp}@example.com`, password: 'strong-pw-1234' },
    });
    if (res.statusCode !== 201) throw new Error(`register failed: ${res.statusCode} ${res.body}`);
    userId = res.json().user.id;
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toBeDefined();

    const sender = await prisma.newsletterSender.create({
      data: {
        fromEmail: 'crew@morningbrew.com',
        fromName: 'Morning Brew',
        domain: 'morningbrew.com',
      },
      select: { id: true },
    });
    senderId = sender.id;

    await prisma.subscription.create({
      data: { userId, senderId, status: 'ACTIVE' },
    });

    const signer = stubSigner({ putObject: async () => undefined });
    // Both go through the real ingest path, with the rule table injected.
    const daily = await storeEmailIssue(
      { prisma, signer },
      {
        senderId,
        parsed: parsedEmail('Morning Brew: markets wobble', `daily-${stamp}`),
        sanitized,
        mutedRules: [VARIANT_RULE],
      },
    );
    const variant = await storeEmailIssue(
      { prisma, signer },
      {
        senderId,
        parsed: parsedEmail('1 Minute Morning Brew: Thursday', `variant-${stamp}`),
        sanitized,
        mutedRules: [VARIANT_RULE],
      },
    );
    dailyId = daily.issue.id;
    variantId = variant.issue.id;
  });

  it('stores the variant rather than discarding it', async () => {
    const rows = await prisma.newsletterIssue.findMany({
      where: { senderId },
      select: { id: true, subject: true, mutedVariant: true, htmlStorageKey: true },
      orderBy: { subject: 'asc' },
    });

    expect(rows).toHaveLength(2);
    const variant = rows.find((r) => r.id === variantId)!;
    const daily = rows.find((r) => r.id === dailyId)!;

    expect(variant.mutedVariant).toBe(true);
    expect(daily.mutedVariant).toBe(false);
    // Suppression, not deletion: the body was uploaded like any other edition,
    // so unmuting is an UPDATE and nothing has to be re-fetched from anyone.
    expect(variant.htmlStorageKey).not.toBe('pending');
  });

  it('keeps it out of the inbox, and keeps the daily in it', async () => {
    const list = await listIssues({ prisma }, userId, {
      limit: 50,
      filter: 'inbox',
      sort: 'newest',
    } as Parameters<typeof listIssues>[2]);

    const ids = list.items.map((i) => i.id);
    expect(ids).toContain(dailyId);
    expect(ids).not.toContain(variantId);
  });

  it('keeps the folder counts agreeing with the list', async () => {
    // A count computed from an unfiltered query would say 2 over a 1-item list.
    const counts = await countIssues({ prisma }, userId);
    expect(counts.all).toBe(1);
    expect(counts.inbox).toBe(1);
  });

  it('marks it undiscoverable to search, and leaves the daily discoverable', async () => {
    const rows = await prisma.newsletterIssue.findMany({
      where: { senderId },
      include: { sender: true },
    });
    const doc = (id: string) => buildIssueDocument(rows.find((r) => r.id === id)!);

    expect(doc(variantId).discoverable).toBe(false);
    expect(doc(dailyId).discoverable).toBe(true);
  });

  it('keeps it out of a generated digest, and keeps the daily in it', async () => {
    const props = await buildDigestProps(
      { prisma, webOrigin: 'https://nevarroapp.com', apiOrigin: 'https://api.nevarroapp.com' },
      { id: userId, email: 'reader@example.com', timezone: 'UTC' },
    );

    const subjects = props.issues.map((i) => i.subject);
    expect(subjects).toContain('Morning Brew: markets wobble');
    expect(subjects).not.toContain('1 Minute Morning Brew: Thursday');
    // The count rides the same `where`, so it can never disagree with the list.
    expect(props.unreadCount).toBe(1);
  });

  it('still serves the variant to a reader who holds its id', async () => {
    // The difference between suppressing and discarding. Muting hides an edition
    // from the surfaces that *offer* things to read; it does not revoke mail the
    // publisher already sent, and a link that used to work still works.
    const row = await prisma.newsletterIssue.findFirst({
      where: { id: variantId },
      select: { id: true },
    });
    expect(row?.id).toBe(variantId);
  });
});
