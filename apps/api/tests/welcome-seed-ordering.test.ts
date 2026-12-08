import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createFakeSigner, stubSigner } from './helpers/test-server.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import { ensureWelcomeIssue } from '../src/services/onboarding-service.js';

/**
 * `ensureWelcomeIssue` carries an ordering claim in its own doc comment:
 *
 *   "The body is uploaded *before* the issue row is created so a storage
 *    failure never strands a row whose `htmlStorageKey` points at nothing
 *    (the reader would 404 on it forever)."
 *
 * That was prose, and prose is a claim nobody tests. It went unexercised because
 * the storage double in this suite has never been able to fail —
 * `createFakeSigner` records every `putObject` and resolves. So the ordering held
 * by inspection only: a refactor that moved the `create` above the `putObject`
 * would have kept the whole suite green while reintroducing exactly the
 * 404-forever row the comment exists to prevent.
 *
 * Making the double able to fail is the only thing that turns the sentence into
 * an assertion. See `followups/a-double-must-be-able-to-fail.md`.
 *
 * The welcome sender's address (`team+<userId>@welcome.flimsi.local`) is the
 * documented contract in CLAUDE.md, so these assert against it rather than
 * exporting module-private helpers purely to be testable.
 */
const welcomeSenderEmail = (userId: string) => `team+${userId}@welcome.flimsi.local`;

describe('welcome issue seeding — the upload-before-row ordering', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = await setupTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await prisma.newsletterIssue.deleteMany();
    await prisma.subscription.deleteMany();
    await prisma.newsletterSender.deleteMany();
    await prisma.user.deleteMany();
  });

  async function makeUser(email: string): Promise<string> {
    const user = await prisma.user.create({
      data: { email, passwordHash: 'x'.repeat(20) },
      select: { id: true },
    });
    return user.id;
  }

  /** Issues belonging to this user's welcome sender. */
  async function welcomeIssues(userId: string) {
    return prisma.newsletterIssue.findMany({
      where: { sender: { fromEmail: welcomeSenderEmail(userId) } },
      select: { id: true, htmlStorageKey: true },
    });
  }

  it('creates no issue row when the upload rejects', async () => {
    const userId = await makeUser('storage-fails@example.com');
    const signer = stubSigner({
      putObject: async () => {
        throw new Error('r2 unavailable');
      },
    });

    await expect(ensureWelcomeIssue({ prisma, signer }, userId)).rejects.toThrow('r2 unavailable');

    // The claim, asserted: no row points at an object that was never written.
    expect(await welcomeIssues(userId)).toEqual([]);
  });

  it('writes the object before the row, not merely at some point', async () => {
    // Presence is not ordering. This fails if the row is created first, even
    // though the object would still have been written in that world.
    const userId = await makeUser('order-matters@example.com');
    let rowsAtUploadTime = -1;

    const signer = stubSigner({
      putObject: async () => {
        rowsAtUploadTime = (await welcomeIssues(userId)).length;
        throw new Error('r2 unavailable');
      },
    });

    await expect(ensureWelcomeIssue({ prisma, signer }, userId)).rejects.toThrow('r2 unavailable');
    expect(rowsAtUploadTime, 'the issue row existed before the upload ran').toBe(0);
  });

  it('seeds the issue once the upload succeeds, and is idempotent', async () => {
    const userId = await makeUser('storage-works@example.com');
    const signer = createFakeSigner();

    const first = await ensureWelcomeIssue({ prisma, signer }, userId);
    expect(first.created).toBe(true);

    const second = await ensureWelcomeIssue({ prisma, signer }, userId);
    expect(second.created).toBe(false);
    expect(second.issueId).toBe(first.issueId);

    // One row, and the second call re-uploads nothing.
    expect(await welcomeIssues(userId)).toHaveLength(1);
    expect(signer.calls).toHaveLength(1);
  });

  it('recovers on a later attempt after a storage failure', async () => {
    // The point of failing closed: the user is not permanently left without a
    // welcome issue, because nothing durable was written to block the retry.
    const userId = await makeUser('recovers@example.com');

    const failing = stubSigner({
      putObject: async () => {
        throw new Error('r2 unavailable');
      },
    });
    await expect(ensureWelcomeIssue({ prisma, signer: failing }, userId)).rejects.toThrow(
      'r2 unavailable',
    );

    const working = createFakeSigner();
    const after = await ensureWelcomeIssue({ prisma, signer: working }, userId);
    expect(after.created).toBe(true);
    expect(await welcomeIssues(userId)).toHaveLength(1);
  });
});
