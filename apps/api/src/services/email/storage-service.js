/**
 * Persists one classified newsletter issue: raw + sanitized HTML to R2,
 * metadata to Postgres. Issues are global per sender (the same edition
 * delivered to many Nevarro addresses dedupes onto one row via the unique
 * content_hash), mirroring how web clips share newsletter_issues.
 */

import { isMutedVariant } from './muted-variants.js';

/**
 * `sanitized` is the body the reader loads (`NewsletterIssue.htmlStorageKey`
 * points at it), `raw` is what arrived before sanitizing, and `article` is the
 * publisher page fetched by hydration.
 *
 * Hydration **overwrites `sanitized` and leaves `raw` alone.** `raw` is the only
 * copy of what the feed itself said, and a feed item is not re-fetchable once
 * it rolls off the feed window — clobbering it to store the same article twice
 * would destroy the evidence of what we were originally given.
 *
 * @param {string} issueId
 * @returns {{ raw: string, sanitized: string, article: string }}
 */
export function storageKeysFor(issueId) {
  return {
    raw: `issues/${issueId}/raw.html`,
    sanitized: `issues/${issueId}/sanitized.html`,
    article: `issues/${issueId}/article.html`,
  };
}

/**
 * @param {string} text
 * @returns {string | null}
 */
function buildSnippet(text) {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  return collapsed.length > 200 ? `${collapsed.slice(0, 197)}…` : collapsed;
}

/**
 * Store one issue, deduplicating on contentHash.
 *
 * @param {object} deps
 * @param {import('@prisma/client').PrismaClient} deps.prisma
 * @param {import('../r2.js').SignedUrlSigner} deps.signer
 * @param {object} input
 * @param {string} input.senderId
 * @param {import('./mime-parser.js').ParsedEmail} input.parsed
 * @param {import('./content-sanitizer.js').SanitizedResult} input.sanitized
 * @param {string} [input.deliveredToUserId] The one reader this edition was
 *   addressed to, for the per-source alias path. Omitted for master-address and
 *   feed-seeded editions, which are carried for everyone. See the column comment
 *   on `NewsletterIssue` and F-1 in SECURITY-REVIEW.md.
 * @param {readonly import('./muted-variants.js').MutedVariantRule[]} [input.mutedRules]
 *   Override the muted-variant table. Production never passes this — it exists
 *   so a test can drive the real ingest path with a rule, rather than arming a
 *   pattern in the shipped table to make a test go green.
 * @returns {Promise<{ issue: { id: string }, created: boolean }>}
 */
export async function storeEmailIssue(
  { prisma, signer },
  { senderId, parsed, sanitized, deliveredToUserId, mutedRules },
) {
  const existing = await prisma.newsletterIssue.findUnique({
    where: { contentHash: parsed.contentHash },
    select: { id: true },
  });
  if (existing) return { issue: existing, created: false };

  /** @type {{ id: string }} */
  let issue;
  try {
    issue = await prisma.newsletterIssue.create({
      data: {
        senderId,
        kind: 'NEWSLETTER',
        subject: parsed.subject.slice(0, 512) || '(no subject)',
        snippet: buildSnippet(parsed.textBody || sanitized.sanitizedHtml.replace(/<[^>]+>/g, ' ')),
        contentHash: parsed.contentHash,
        htmlStorageKey: 'pending',
        readTimeSeconds: sanitized.readTimeSeconds,
        receivedAt: parsed.date,
        // Computed here rather than at the call sites: the worker stores editions
        // from three separate paths (master, per-source alias, forwarding), and a
        // flag set at one of them would silently leave the other two unfiltered.
        // Every path already passes `parsed`, which is all a rule reads.
        mutedVariant: mutedRules ? isMutedVariant(parsed, mutedRules) : isMutedVariant(parsed),
        ...(deliveredToUserId ? { deliveredToUserId } : {}),
      },
      select: { id: true },
    });
  } catch (err) {
    // P2002 = another delivery of the same edition won the unique race
    if (err && typeof err === 'object' && err.code === 'P2002') {
      const winner = await prisma.newsletterIssue.findUnique({
        where: { contentHash: parsed.contentHash },
        select: { id: true },
      });
      if (winner) return { issue: winner, created: false };
    }
    throw err;
  }

  const keys = storageKeysFor(issue.id);
  const rawHtml = parsed.htmlBody || `<pre>${parsed.textBody}</pre>`;
  try {
    await signer.putObject(keys.raw, rawHtml, 'text/html; charset=utf-8');
    await signer.putObject(keys.sanitized, sanitized.sanitizedHtml, 'text/html; charset=utf-8');

    await prisma.newsletterIssue.update({
      where: { id: issue.id },
      data: { htmlStorageKey: keys.sanitized, rawStorageKey: keys.raw },
    });
  } catch (err) {
    // Compensate: a row stuck at htmlStorageKey='pending' can never load in the
    // reader, and because `contentHash` is unique every later redelivery of the
    // same edition short-circuits at the `created: false` branch above — so the
    // upload is never retried and the edition is permanently unreadable.
    //
    // `clips-service` and `newsletter-seed-service` already compensate on the
    // identical create→upload→update sequence. This is the highest-volume of
    // the three and was the one missing it.
    await prisma.newsletterIssue.delete({ where: { id: issue.id } }).catch(() => {});
    throw err;
  }

  return { issue, created: true };
}
