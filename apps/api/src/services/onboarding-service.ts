import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { SignedUrlSigner } from './r2.js';

/**
 * Synthetic sender we use to deliver the welcome issue. The fromEmail
 * lives on `welcome.flimsi.local` so it can never collide with a real
 * ingested sender — the inbound-email pipeline only accepts our public
 * `in.nevarroapp.com` domain.
 *
 * The sender is per-user (`team+<userId>@…`, same pattern as web clips):
 * NewsletterIssue rows hang off the sender, not the user, so a shared
 * welcome sender would broadcast every user's welcome issue to every
 * subscriber of that sender.
 */
const WELCOME_SENDER_FROM_NAME = 'The Nevarro Team';
const WELCOME_SENDER_DOMAIN = 'welcome.flimsi.local';

function welcomeSenderFromEmail(userId: string): string {
  return `team+${userId}@${WELCOME_SENDER_DOMAIN}`;
}

/** Stable per-user storage key so re-runs upsert against the same object. */
function welcomeStorageKey(userId: string): string {
  return `welcome/${userId}.html`;
}

/** Three concrete steps, mirrored client-side. */
export const ONBOARDING_TOTAL_STEPS = 3;
export const ONBOARDING_COMPLETE_STEP = ONBOARDING_TOTAL_STEPS;

const WELCOME_SUBJECT = 'Welcome to Nevarro — keyboard shortcuts inside';
const WELCOME_SNIPPET =
  'Add newsletters in a tap, then sweep through them with the keyboard. Here are the eight shortcuts you will actually use.';

/**
 * The body the reader loads for the welcome issue. Chords mirror the
 * factory bindings in `apps/web/src/lib/shortcuts.ts` — if a default
 * chord changes there, update this copy too.
 */
const WELCOME_HTML = `<h2>Welcome to Nevarro</h2>
<p>Your inbox is ready. Add newsletters in a tap from <strong>Add new</strong>, and every edition lands here — no forwarding rules, no filters.</p>
<p>Reading is fastest on the keyboard. These are the eight shortcuts you will actually use:</p>
<ul>
  <li><strong>j</strong> / <strong>k</strong> — move to the next / previous issue</li>
  <li><strong>Enter</strong> — open the active issue</li>
  <li><strong>s</strong> — save it for later</li>
  <li><strong>z</strong> — snooze it</li>
  <li><strong>e</strong> — archive it</li>
  <li><strong>u</strong> — unsubscribe from the sender</li>
  <li><strong>/</strong> — search your issues</li>
  <li><strong>?</strong> — see every shortcut (and rebind them)</li>
</ul>
<p>Nevarro also watches what your paid subscriptions actually cost per read — check <strong>Stats</strong> once a few editions arrive.</p>
<p>Happy reading,<br/>The Nevarro Team</p>`;

interface OnboardingDeps {
  prisma: PrismaClient;
  /**
   * Storage used to upload the welcome issue's HTML body. Optional so unit
   * tests (and storage-less environments) can skip the upload — but without
   * it no welcome issue is seeded, since a row without a body would 404 in
   * the reader.
   */
  signer?: SignedUrlSigner | undefined;
  now?: () => Date;
}

/**
 * Sets the user's onboardingStep to `nextStep`, clamped to
 * `[0, ONBOARDING_COMPLETE_STEP]`. If the bump crosses the final
 * threshold and the user has no welcome issue yet, seed one.
 *
 * Returns the user record after the update.
 */
export async function setOnboardingStep(
  deps: OnboardingDeps,
  userId: string,
  nextStep: number,
): Promise<{ onboardingStep: number }> {
  const clamped = Math.max(0, Math.min(ONBOARDING_COMPLETE_STEP, Math.floor(nextStep)));
  const updated = await deps.prisma.user.update({
    where: { id: userId },
    data: { onboardingStep: clamped },
    select: { onboardingStep: true },
  });
  if (clamped >= ONBOARDING_COMPLETE_STEP) {
    // Don't fail the step bump if seeding errors — the welcome issue
    // is sugar, not a hard contract.
    await ensureWelcomeIssue(deps, userId).catch(() => {});
  }
  return updated;
}

/**
 * Idempotently ensures the user has the one welcome issue from "The
 * Nevarro Team". Safe to call repeatedly — the upserts use a
 * deterministic storage key + a per-user sender and subscription.
 *
 * The body is uploaded *before* the issue row is created so a storage
 * failure never strands a row whose `htmlStorageKey` points at nothing
 * (the reader would 404 on it forever).
 */
export async function ensureWelcomeIssue(
  deps: OnboardingDeps,
  userId: string,
): Promise<{ issueId: string; created: boolean }> {
  const { prisma } = deps;
  const now = (deps.now ?? (() => new Date()))();

  // Bail before creating anything — a sender + subscription with no issue
  // would still surface as an empty "newsletter" in the UI.
  if (!deps.signer) {
    throw new Error('welcome issue not seeded: no storage signer configured');
  }

  const sender = await prisma.newsletterSender.upsert({
    where: { fromEmail: welcomeSenderFromEmail(userId) },
    update: {},
    create: {
      fromEmail: welcomeSenderFromEmail(userId),
      fromName: WELCOME_SENDER_FROM_NAME,
      domain: WELCOME_SENDER_DOMAIN,
      costCents: 0,
      category: 'welcome',
    },
    select: { id: true },
  });

  await prisma.subscription.upsert({
    where: { userId_senderId: { userId, senderId: sender.id } },
    update: {},
    create: { userId, senderId: sender.id },
  });

  const storageKey = welcomeStorageKey(userId);
  const existing = await prisma.newsletterIssue.findFirst({
    where: { senderId: sender.id, htmlStorageKey: storageKey },
    select: { id: true },
  });
  if (existing) {
    return { issueId: existing.id, created: false };
  }

  // Upload first; only point a row at the object once it exists — a storage
  // failure must never strand a row the reader will 404 on.
  await deps.signer.putObject(storageKey, WELCOME_HTML, 'text/html; charset=utf-8');

  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId: sender.id,
      kind: 'NEWSLETTER',
      subject: WELCOME_SUBJECT,
      snippet: WELCOME_SNIPPET,
      htmlStorageKey: storageKey,
      readTimeSeconds: 45,
      receivedAt: now,
      // Seeded for one reader from a per-user synthetic sender, so it carries
      // the same hazard as clips and shared editions: NULL reads as "carried
      // for everyone". See F-24.
      deliveredToUserId: userId,
    },
    select: { id: true },
  });

  return { issueId: issue.id, created: true };
}

/**
 * Counts the new-this-onboarding issues we've delivered to this user.
 * Used by the inbox scan-progress card so it can show a real number
 * even before OAuth Gmail import is wired ("Found N newsletters so
 * far…" derived from inbound-email arrivals).
 */
export async function countIssuesSince(
  deps: OnboardingDeps,
  userId: string,
  since: Date,
): Promise<number> {
  return deps.prisma.newsletterIssue.count({
    where: {
      receivedAt: { gte: since },
      sender: {
        subscriptions: {
          some: { userId },
        },
      },
    },
  });
}

/** Re-export the Prisma identity so call sites don't need a separate import. */
export { Prisma as _Prisma };
