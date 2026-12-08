import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { addressDomain, extractAddressToken } from '../accounts/inbound-address.js';
import {
  truncateDetail,
  type InboundRejectionReason,
  type InboundProviderLabel,
} from './inbound-failures.js';
import type { FixedWindowLimiter } from '../../utils/fixed-window.js';

/**
 * The durable trace for mail that arrived and did not survive.
 *
 * Three things happen to a rejection, and which ones depend on how far the
 * request got:
 *
 *   1. **A log line, always.** One message (`inbound rejected`) with a `reason`,
 *      so one grep finds every drop point.
 *   2. **An in-process counter, always.** Railway keeps roughly an hour of
 *      logs, so by the time anyone asks "is inbound working" the evidence is
 *      already gone. The counters are readable over HTTP (`GET /admin/inbound`),
 *      which is the whole point — they answer the question after the logs have
 *      rolled. They are per-replica and reset on deploy; the admin response
 *      says so rather than pretending otherwise.
 *   3. **A `RawInboundEmail` row, only when the loss is permanent.**
 *
 * That third line is drawn on **permanence, not authentication**, and the
 * distinction is the whole design:
 *
 *   - A `normalize` failure is authenticated *and* terminal. Every retry parses
 *     the same bytes into the same failure until the sending MTA gives up and
 *     bounces — a permanently lost edition. That earns a row.
 *   - A 429 is authenticated but self-healing: the limiter exists to shed load,
 *     the provider retries into the next window, and a DB write per shed
 *     request inverts the thing it is attached to. Log and count only.
 *   - A 401 is unauthenticated. Anyone on the internet can POST this URL, so a
 *     row per request is an anonymous unbounded write primitive against a
 *     shared Postgres — strictly worse than the blindness it would fix. Log and
 *     count only; the boot-time check in `config.ts` is what makes a
 *     misconfigured provider loud.
 */

/** The reason a rejection is or is not written to the database. */
export interface RejectionContext {
  reason: InboundRejectionReason;
  status: number;
  provider: InboundProviderLabel;
  /** True only for terminal, authenticated failures — see the module comment. */
  durable: boolean;
  envelopeRecipient?: string | null;
  envelopeSender?: string | null;
  bytes?: number | undefined;
  contentType?: string | undefined;
  detail?: string | undefined;
  /** Echoed back only for `provider_unrecognised`, truncated. */
  requestedProvider?: string | undefined;
}

export interface RejectionCounter {
  reason: InboundRejectionReason;
  count: number;
  firstAt: string;
  lastAt: string;
}

export interface RejectionCounters {
  bump(reason: InboundRejectionReason, at?: Date): void;
  snapshot(): RejectionCounter[];
  /** Process start — the window these counts cover. */
  since(): string;
}

/**
 * Bounded by construction: one entry per member of a closed union, so this
 * cannot grow with traffic no matter what an unauthenticated caller sends.
 */
export function createRejectionCounters(startedAt: Date = new Date()): RejectionCounters {
  const counts = new Map<InboundRejectionReason, RejectionCounter>();
  const since = startedAt.toISOString();

  return {
    bump(reason, at = new Date()) {
      const stamp = at.toISOString();
      const existing = counts.get(reason);
      if (existing) {
        existing.count += 1;
        existing.lastAt = stamp;
        return;
      }
      counts.set(reason, { reason, count: 1, firstAt: stamp, lastAt: stamp });
    },
    snapshot() {
      return [...counts.values()].sort((a, b) => b.count - a.count);
    },
    since: () => since,
  };
}

export interface RejectionDeps {
  prisma: PrismaClient;
  logger: FastifyBaseLogger;
  counters: RejectionCounters;
  /**
   * Ceiling on durable rows, so a stuck sender cannot grow the table without
   * bound. Exceeding it still logs and still counts — only the row is skipped,
   * and the log says `recorded: false` so the gap is visible rather than
   * inferred.
   */
  recordLimiter: FixedWindowLimiter;
}

export async function recordInboundRejection(
  deps: RejectionDeps,
  ctx: RejectionContext,
): Promise<void> {
  const detail = truncateDetail(ctx.detail);

  // Envelope-derived fields are only ever populated post-authentication: on a
  // 401 the headers are attacker-authored, and logging an address a stranger
  // typed is both useless and a privacy leak waiting to happen. Even then it is
  // the 8-char account token and the domain — never the full mailbox. Null
  // token is the ordinary case under INGEST_MODE=master.
  const token = extractAddressToken(ctx.envelopeRecipient);
  const recipientDomain = addressDomain(ctx.envelopeRecipient);
  const senderDomain = addressDomain(ctx.envelopeSender);

  let recorded = false;
  if (ctx.durable && deps.recordLimiter.allow(ctx.provider)) {
    try {
      await deps.prisma.rawInboundEmail.create({
        data: {
          receivedAt: new Date(),
          // Terminal on arrival. `inbound-sweeper` only picks up rows with a
          // null processedAt, so a marker row is inert: never enqueued, never
          // swept, never ingested. Same shape the spoof path already uses.
          processedAt: new Date(),
          classification: 'rejected',
          detectionSignals: [
            `reason=${ctx.reason}`,
            `status=${ctx.status}`,
            ...(detail ? [`detail=${detail}`] : []),
          ],
          provider: ctx.provider === 'unknown' ? null : ctx.provider,
          deliveredTo: ctx.envelopeRecipient ?? null,
          // Never evaluated — we never got far enough to read the verdicts.
          authVerdict: null,
          // No Message-ID to key on, and the column is nullable-unique, so
          // NULLs stay distinct in Postgres and repeat rejections don't collide.
          messageKey: null,
          // Metadata only. The rejected body is by definition unparseable and
          // can be 25 MB of attacker-authored bytes; putting that in a JSONB
          // column an admin page renders is a bad trade for a message we
          // already know we cannot read.
          rawPayload: {
            rejected: true,
            reason: ctx.reason,
            status: ctx.status,
            provider: ctx.provider,
            ...(ctx.bytes === undefined ? {} : { bytes: ctx.bytes }),
            ...(ctx.contentType ? { contentType: ctx.contentType } : {}),
            ...(detail ? { detail } : {}),
          },
        },
      });
      recorded = true;
    } catch (cause) {
      // A failed audit write must never turn into a 500 the provider retries.
      deps.logger.error({ err: cause, reason: ctx.reason }, 'inbound rejection record failed');
    }
  }

  deps.counters.bump(ctx.reason);

  deps.logger.warn(
    {
      reason: ctx.reason,
      status: ctx.status,
      provider: ctx.provider,
      recorded,
      token,
      recipientDomain,
      senderDomain,
      ...(ctx.bytes === undefined ? {} : { bytes: ctx.bytes }),
      ...(ctx.contentType ? { contentType: ctx.contentType } : {}),
      ...(ctx.requestedProvider ? { requestedProvider: ctx.requestedProvider } : {}),
      ...(detail ? { detail } : {}),
    },
    'inbound rejected',
  );
}
