/**
 * Turn a derived recipe into a verified one, by reading what actually arrived.
 *
 * A recipe is a guess until mail lands. This is the half that closes the loop:
 * probe mail is already stored in `raw_inbound_emails` (classified `probe`, and
 * deliberately never ingested — see `probe-address.ts`), so verification is a
 * read against our own database rather than a human checking an inbox.
 *
 * ## Two numbers, never merged
 *
 * A **candidate** rung says "this is the rung we think will work", derived from
 * page inspection. A **verified** recipe says "a probe subscription to this
 * publication produced real mail". They are different claims with different
 * evidence and they must never be reported as one figure — 169 rows assigned to
 * the browser rung rest on one live success plus page inspection, and quoting
 * that as verified coverage would be inventing a measurement.
 *
 * `summariseVerification()` returns them as two separate fields and has no
 * `total` or `coverage` key, so there is nothing to accidentally quote as one
 * number. A test asserts those keys are absent.
 *
 * ## Verification upgrades; it never gates
 *
 * An unverified recipe is still run, and a reader still gets the honest
 * `VERIFICATION_REQUIRED` handoff when it cannot be proven. Verification only
 * ever *raises* what we are willing to promise. A reader subscribing today gets
 * a working experience whether or not the probe loop has reached that
 * publication.
 *
 * ## Why the confirmation gates are reused rather than rewritten
 *
 * `detectConfirmation` already encodes the security reasoning, and it applies
 * here unchanged: a probe address is no more secret than a reader's alias, so
 * "mail arrived at it" is not evidence the sender is trustworthy. Its
 * `host_mismatch` gate is what stops anyone who learns a probe address from
 * having us fetch a URL of their choosing.
 */

import type { PrismaClient } from '@prisma/client';

import {
  CONFIRMATION_WINDOW_MS,
  detectConfirmation,
  type ConfirmationVerdict,
} from '../subscriptions/confirmation-detector.js';

import { domainsRelated } from '../email/spoof-guard.js';

import { PROBE_CLASSIFICATION, isProbeAddress, probeSlug, probeSlugFor } from './probe-address.js';

/** What a probe message turned out to be. */
export type ProbeMailKind = 'CONFIRMATION' | 'EDITION' | 'OTHER';

export interface ProbeMail {
  id: string;
  receivedAt: Date;
  deliveredTo: string;
  slug: string | null;
  subject: string;
  fromEmail: string;
  kind: ProbeMailKind;
  /** Set only when `kind === 'CONFIRMATION'`. */
  confirmUrl?: string;
  /** Why a message that looked like a confirmation was refused. */
  refusedBecause?: string;
}

interface RawPayloadish {
  From?: unknown;
  Subject?: unknown;
  TextBody?: unknown;
  HtmlBody?: unknown;
  Headers?: unknown;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** An edition carries list headers; a confirmation almost never does. */
function looksLikeEdition(payload: RawPayloadish): boolean {
  const headers = Array.isArray(payload.Headers) ? payload.Headers : [];
  return headers.some((h) => {
    const name = String((h as { Name?: unknown }).Name ?? '').toLowerCase();
    return name === 'list-unsubscribe' || name === 'list-id';
  });
}

/**
 * Read the probe mail stored for a publication.
 *
 * `deliveredTo` is the SMTP envelope recipient, which is the only reliable
 * routing key — the `To:` header is routinely rewritten by ESPs and set to the
 * list address on real editions.
 */
export async function readProbeMail(
  prisma: PrismaClient,
  opts: { slug?: string; since?: Date; limit?: number } = {},
): Promise<ProbeMail[]> {
  const rows = await prisma.rawInboundEmail.findMany({
    where: {
      classification: PROBE_CLASSIFICATION,
      ...(opts.since ? { receivedAt: { gte: opts.since } } : {}),
    },
    orderBy: { receivedAt: 'desc' },
    take: opts.limit ?? 200,
    select: {
      id: true,
      receivedAt: true,
      deliveredTo: true,
      authVerdict: true,
      rawPayload: true,
    },
  });

  const out: ProbeMail[] = [];
  const expectedCache = new Map<string, string | null>();
  for (const row of rows) {
    const to = row.deliveredTo ?? '';
    if (!isProbeAddress(to)) continue; // defence in depth: the column could drift
    const slug = probeSlug(to);
    if (opts.slug && slug !== opts.slug) continue;

    const payload = (row.rawPayload ?? {}) as RawPayloadish;
    const message = {
      subject: str(payload.Subject),
      textBody: str(payload.TextBody),
      htmlBody: str(payload.HtmlBody),
    };
    const fromEmail = str(payload.From);

    let kind: ProbeMailKind = 'OTHER';
    let confirmUrl: string | undefined;
    let refusedBecause: string | undefined;

    if (!expectedCache.has(slug ?? '')) {
      expectedCache.set(slug ?? '', await expectedDomainForSlug(prisma, slug));
    }
    const expectedDomain = expectedCache.get(slug ?? '') ?? null;

    // Whoever actually sent it must be the publication we probed. `List-Id` and
    // `List-Unsubscribe` are trivially forgeable, so header shape alone would
    // let anyone who learns a probe address mark a recipe verified by mailing
    // it. Sender alignment plus a passing auth verdict is what makes an edition
    // evidence rather than an assertion.
    const senderDomain = fromEmail.includes('@')
      ? fromEmail.slice(fromEmail.lastIndexOf('@') + 1).toLowerCase()
      : '';
    const senderMatches =
      expectedDomain !== null &&
      senderDomain !== '' &&
      // Containment, not a two-label fold: the fold matched `evil.co.uk`
      // against `thetimes.co.uk` (SECURITY-REVIEW F-20, same class as F-16).
      domainsRelated(senderDomain, expectedDomain);

    if (looksLikeEdition(payload)) {
      // List headers mean the publisher is already sending us the newsletter,
      // which is the strongest verification there is: not "they accepted the
      // signup" but "they are delivering".
      if (senderMatches && row.authVerdict !== 'suspect') {
        kind = 'EDITION';
      } else {
        refusedBecause = !senderMatches ? 'sender_mismatch' : 'suspect_auth';
      }
    } else {
      const verdict: ConfirmationVerdict = detectConfirmation({
        message,
        pending: {
          // Gate 1 requires a signup that is still in flight. A probe read is
          // exactly that: we initiated the signup and this call is us waiting
          // on it, so the state is the in-flight one by construction.
          //
          // A probe subscription is not a reader's subscription and has no row
          // in the state machine — this is a synthetic pending record, not a
          // read of one.
          subscribeState: 'AWAITING_CONFIRMATION',
          provisionState: 'VERIFICATION_REQUIRED',
          provisionUpdatedAt: row.receivedAt,
          // From the catalog, never the sender — see expectedDomainForSlug.
          expectedDomain,
          platform: null,
        },
        suspect: row.authVerdict === 'suspect',
        now: row.receivedAt,
      });
      if (verdict.confirmed) {
        kind = 'CONFIRMATION';
        confirmUrl = verdict.url;
      } else {
        refusedBecause = verdict.reason;
      }
    }

    out.push({
      id: row.id,
      receivedAt: row.receivedAt,
      deliveredTo: to,
      slug,
      subject: message.subject,
      fromEmail,
      kind,
      ...(confirmUrl ? { confirmUrl } : {}),
      ...(refusedBecause ? { refusedBecause } : {}),
    });
  }
  return out;
}

/**
 * The publication a probe slug was minted for, resolved from the **catalog**.
 *
 * This must never be derived from the sender. An earlier draft did exactly that
 * — `expectedDomain` came from the `From:` header — which made the
 * `host_mismatch` gate meaningless: an attacker who learns a probe address
 * controls both the sender and the link, so mail from `attacker.test` linking to
 * `attacker.test` passed. The gate only constrains anything when the expected
 * domain comes from something the sender cannot choose.
 *
 * No match returns null, which makes `allowedHosts` empty and refuses with
 * `unknown_publisher`. Failing closed is correct: an unattributable probe
 * message is not evidence about any recipe.
 */
async function expectedDomainForSlug(
  prisma: PrismaClient,
  slug: string | null,
): Promise<string | null> {
  if (!slug) return null;
  const sources = await prisma.newsletterSource.findMany({ select: { domain: true } });
  return sources.find((s) => probeSlugFor(s.domain) === slug)?.domain ?? null;
}

export interface VerificationSummary {
  /** Publications where a probe subscription produced real mail. */
  verified: number;
  /** Publications with a recipe we have not proven. Never added to `verified`. */
  candidates: number;
  /** Slugs with mail, and what arrived. */
  bySlug: Record<string, { kind: ProbeMailKind; receivedAt: Date }>;
}

/**
 * Summarise the loop's state. **Returns two counts and never merges them** —
 * see the note at the top of this file.
 */
export async function summariseVerification(
  prisma: PrismaClient,
  opts: { since?: Date } = {},
): Promise<VerificationSummary> {
  const mail = await readProbeMail(prisma, {
    ...(opts.since ? { since: opts.since } : {}),
    limit: 1000,
  });
  const bySlug: VerificationSummary['bySlug'] = {};
  for (const m of mail) {
    if (!m.slug) continue;
    if (m.kind === 'OTHER') continue;
    const existing = bySlug[m.slug];
    // An EDITION outranks a CONFIRMATION: delivery is stronger evidence.
    if (!existing || (existing.kind !== 'EDITION' && m.kind === 'EDITION')) {
      bySlug[m.slug] = { kind: m.kind, receivedAt: m.receivedAt };
    }
  }

  const candidates = await prisma.signupRecipe.count({
    where: { enabled: true, verifiedAt: null },
  });

  return { verified: Object.keys(bySlug).length, candidates, bySlug };
}

/**
 * Mark a recipe verified because mail arrived.
 *
 * Only ever raises the claim: a recipe that was already verified is left alone,
 * and nothing here can downgrade one or block the honest handoff.
 */
export async function markRecipeVerified(
  prisma: PrismaClient,
  opts: { domain: string; outcome: ProbeMailKind },
): Promise<boolean> {
  const recipe = await prisma.signupRecipe.findUnique({ where: { domain: opts.domain } });
  if (!recipe || recipe.verifiedAt) return false;
  await prisma.signupRecipe.update({
    where: { id: recipe.id },
    data: {
      verifiedAt: new Date(),
      verificationOutcome: opts.outcome,
      lastSuccessAt: new Date(),
      consecutiveFailures: 0,
    },
  });
  return true;
}

export { CONFIRMATION_WINDOW_MS };
