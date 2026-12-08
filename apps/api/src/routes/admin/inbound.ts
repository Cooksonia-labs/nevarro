import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config.js';
import { addressDomain, extractAddressToken } from '../../services/accounts/inbound-address.js';
import { inboundProviderStatus } from '../../services/email/inbound-adapters.js';
import type { RejectionCounters } from '../../services/email/inbound-rejection.js';
import { InboundQuery } from '../../schemas/inbound-admin.js';

export interface AdminInboundRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  counters: RejectionCounters;
}

/** How many recent editions to test for orphanhood. Bounds the query, not the truth. */
const ORPHAN_SCAN_LIMIT = 200;

/**
 * Editions that were stored and reached nobody.
 *
 * Under `INGEST_MODE=master` an edition is routed by *sender*, and
 * `fanOutNewEdition` only notifies users holding an ACTIVE subscription to that
 * sender. Mail arriving at the shared ingest address from a publication nobody
 * has registered or subscribed to therefore succeeds at every step — relayed,
 * authenticated, parsed, classified a newsletter, stored — and still reaches
 * zero readers. Nothing failed, so nothing looked wrong.
 *
 * This is the durable half of that signal. The worker logs a warn at the moment
 * it happens; Railway keeps roughly an hour, and "did an edition go nowhere
 * last Tuesday" is not an hour-scale question. Reading it back off the issue
 * table answers it whenever it is asked.
 *
 * The fix an operator applies from here is `POST /admin/senders` (register the
 * sender so it is carried) or pointing subscribers at it — deliberately not
 * automatic, because inferring "who should have received this" from a sender we
 * have never seen is a guess, and a wrong guess delivers someone else's mail.
 */
async function findOrphanedEditions(prisma: PrismaClient) {
  const recent = await prisma.newsletterIssue.findMany({
    orderBy: { receivedAt: 'desc' },
    take: ORPHAN_SCAN_LIMIT,
    select: {
      id: true,
      subject: true,
      receivedAt: true,
      senderId: true,
      sender: { select: { fromEmail: true, fromName: true } },
    },
  });
  if (recent.length === 0) return { scanned: 0, items: [] };

  // One grouped query rather than a count per issue: the scan window is
  // bounded but the sender set inside it is not, and N+1 here would be a
  // request that gets slower exactly as the problem gets worse.
  const senderIds = [...new Set(recent.map((issue) => issue.senderId))];
  const active = await prisma.subscription.groupBy({
    by: ['senderId'],
    where: { senderId: { in: senderIds }, status: 'ACTIVE' },
    _count: { _all: true },
  });
  const subscriberCount = new Map(active.map((row) => [row.senderId, row._count._all]));

  return {
    scanned: recent.length,
    scanLimit: ORPHAN_SCAN_LIMIT,
    items: recent
      .filter((issue) => (subscriberCount.get(issue.senderId) ?? 0) === 0)
      .map((issue) => ({
        issueId: issue.id,
        subject: issue.subject,
        receivedAt: issue.receivedAt.toISOString(),
        senderId: issue.senderId,
        // The sender address is the publication's own, not a subscriber's, so
        // it is safe here and it is the value `POST /admin/senders` needs.
        fromEmail: issue.sender.fromEmail,
        fromName: issue.sender.fromName,
        activeSubscribers: 0,
      })),
  };
}

/**
 * Mail that arrived, was parsed, and then produced no edition — because the
 * classifier scored it below `NEWSLETTER_THRESHOLD`.
 *
 * The sibling of `orphanedEditions`, and quieter still. An orphan at least has a
 * row someone can find; this has `processedAt` set and nothing else, so from the
 * outside it is indistinguishable from a healthy delivery, and
 * `findOrphanedEditions` is structurally blind to it — it scans issues, and an
 * unclassified message never became one.
 *
 * `unclassified` (30–49) is the band worth an operator's attention: the scorer
 * saw a real newsletter signal and not enough of the others. A plain-text
 * edition from a publisher's own domain carrying only `List-Unsubscribe` scores
 * exactly 40 — no `List-Id`, no `Precedence: bulk`, no HTML majority, no ESP
 * domain — and is dropped. `discard` is counted alongside it but not broken
 * down, because that band is mostly genuine non-newsletter mail and a breakdown
 * of it would bury the band that matters.
 *
 * Grouped by **signal set**, not by sender. `RawInboundEmail` has no `from`
 * column — the address exists only inside `rawPayload`, which this route must
 * never select — so naming the publisher would mean opening the message, and
 * that trade is not worth making for a diagnostic. The signals answer the more
 * useful question anyway: `["list-unsubscribe:+40"]` recurring is the signature
 * of the scorer gap, and points at the classifier rather than at a publisher.
 * Naming the publisher needs a stored sender column — see
 * `followups/new-user-content-path.md`.
 */
const DROP_SCAN_LIMIT = 500;

async function findDroppedBeforeStorage(prisma: PrismaClient) {
  const rows = await prisma.rawInboundEmail.findMany({
    where: { classification: { in: ['unclassified', 'discard'] } },
    orderBy: { receivedAt: 'desc' },
    take: DROP_SCAN_LIMIT,
    select: { classification: true, detectionScore: true, detectionSignals: true },
  });

  const bySignals = new Map<string, { signals: string[]; count: number; score: number | null }>();
  for (const row of rows) {
    if (row.classification !== 'unclassified') continue;
    const signals = Array.isArray(row.detectionSignals) ? row.detectionSignals.map(String) : [];
    const key = signals.join(' ');
    const entry = bySignals.get(key) ?? { signals, count: 0, score: row.detectionScore };
    entry.count += 1;
    bySignals.set(key, entry);
  }

  return {
    scanned: rows.length,
    scanLimit: DROP_SCAN_LIMIT,
    unclassified: rows.filter((row) => row.classification === 'unclassified').length,
    discarded: rows.filter((row) => row.classification === 'discard').length,
    unclassifiedBySignals: [...bySignals.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 20)
      .map((entry) => ({ signals: entry.signals, score: entry.score, count: entry.count })),
  };
}

function requireAdmin(request: FastifyRequest, reply: FastifyReply): { id: string } | null {
  const user = request.requireUser();
  if (!user.isAdmin) {
    reply.status(403).send({ error: 'Forbidden', message: 'Admin only' });
    return null;
  }
  return { id: user.id };
}

/**
 * `GET /admin/inbound` — did mail arrive, and what happened to it.
 *
 * Until this existed there was no way to answer that question without psql,
 * and production Postgres is internal-only. So "inbound has never delivered a
 * message" and "inbound delivered fine and nobody was subscribed to the sender"
 * looked identical from outside, for weeks. Every field here exists to tell
 * those two apart.
 *
 * Read-only and admin-guarded. Three things are deliberately absent from the
 * response, and each one would be a leak:
 *   - `rawPayload`, which on a real intake row holds the entire message
 *     including every address in it. It is never selected, not merely omitted.
 *   - the raw `deliveredTo`. It is read and immediately reduced to the 8-char
 *     account token plus the domain, the same split the Worker's logs use.
 *     `CLAUDE.md` is explicit that the delivery address is functionally a
 *     shared secret and is never surfaced.
 *   - any secret value. Providers report a boolean `configured`, nothing more.
 */
export function adminInboundRoutes(opts: AdminInboundRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.get('/admin/inbound', async (request, reply) => {
      if (!requireAdmin(request, reply)) return reply;

      const query = InboundQuery.parse(request.query ?? {});

      const where =
        query.outcome === 'pending'
          ? { processedAt: null }
          : query.outcome === 'processed'
            ? { processedAt: { not: null } }
            : query.outcome
              ? // rejected | spoof | unclassified | discard are all stored as the
                // classification itself, so they need no per-value branch.
                { classification: query.outcome }
              : {};

      const rows = await opts.prisma.rawInboundEmail.findMany({
        where: { ...where, ...(query.provider ? { provider: query.provider } : {}) },
        orderBy: { receivedAt: 'desc' },
        take: query.limit,
        // Explicit select, not omit: `rawPayload` must never be reachable from
        // here, and a future column should default to invisible rather than
        // exposed.
        select: {
          id: true,
          receivedAt: true,
          processedAt: true,
          provider: true,
          classification: true,
          detectionScore: true,
          detectionSignals: true,
          authVerdict: true,
          deliveredTo: true,
          subscriptionId: true,
          accountId: true,
        },
      });

      return {
        providers: inboundProviderStatus(opts.config),
        rejections: {
          // Per-replica and reset by a deploy — stated rather than implied, so
          // nobody reads a zero here as proof that nothing was rejected.
          since: opts.counters.since(),
          scope: 'this API process only; resets on deploy',
          items: opts.counters.snapshot(),
        },
        orphanedEditions: await findOrphanedEditions(opts.prisma),
        // Its sibling: mail that never became an edition at all, so the orphan
        // scan above is structurally unable to see it.
        droppedBeforeStorage: await findDroppedBeforeStorage(opts.prisma),
        deliveries: rows.map((row) => ({
          id: row.id,
          receivedAt: row.receivedAt.toISOString(),
          processedAt: row.processedAt?.toISOString() ?? null,
          provider: row.provider,
          classification: row.classification,
          detectionScore: row.detectionScore,
          detectionSignals: row.detectionSignals,
          authVerdict: row.authVerdict,
          recipientToken: extractAddressToken(row.deliveredTo),
          recipientDomain: addressDomain(row.deliveredTo),
          subscriptionId: row.subscriptionId,
          accountId: row.accountId,
        })),
      };
    });
  };
}
