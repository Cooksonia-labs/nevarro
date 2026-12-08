/**
 * The one-click subscribe worker: the reader taps, and this owns everything after.
 *
 * ## What "owns the outcome" means here
 *
 * The tap writes a row and enqueues a job. It does not wait for a signup, does
 * not open a page, does not hand back an address. Every subsequent state — the
 * ladder climb, the retry, the drop to a lower rung, the eventual "no honest
 * automation finishes this one" — is decided in this file and recorded as a
 * transition. The reader is never asked a second question.
 *
 * ## The two things a job may not do
 *
 * **It may not report success.** `runLadder` returning `accepted` means a form
 * was submitted and the response looked like acceptance. That is an HTTP
 * answer, not a delivered edition, so the furthest this worker may move a row
 * is `AWAITING_CONFIRMATION`. `ACTIVE` has exactly one legal predecessor
 * (`VERIFYING`) and nothing in this file can reach it. That is the 2xx-is-
 * success bug designed out rather than commented against.
 *
 * **It may not submit twice.** Every transition is a compare-and-set, so a
 * duplicate job — a manual re-enqueue, a replica racing another — loses the
 * `RESOLVING -> SUBMITTING` move and returns instead of submitting. A signup
 * POST is the one side effect here that reaches a third party and cannot be
 * taken back; making it at-most-once matters more than making it at-least-once,
 * because the sweeper can always re-derive a row that did nothing.
 */

import { DelayedError, Worker, type ConnectionOptions, type Job } from 'bullmq';
import type { PrismaClient } from '@prisma/client';
import { SUBSCRIBE_QUEUE, type SubscribeJobData } from './queues.js';
import { unlimitedDomainRateLimiter, type DomainRateLimiter } from './domain-rate-limit.js';
import { applyTransition, tryTransition } from '../services/subscriptions/subscribe-state-store.js';
import { isSettled, type SubscribeState } from '../services/subscriptions/subscribe-state.js';
import { getAccountEmail } from '../services/accounts/account-service.js';
import {
  solveSignupForm,
  type SolveDeps,
  type SolveResult,
} from '../services/signup/solve-form-browser.js';

export interface SubscribeWorkerLogger {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
  error: (obj: object, msg?: string) => void;
}

export interface SubscribeWorkerDeps {
  prisma: PrismaClient;
  connection: ConnectionOptions;
  logger: SubscribeWorkerLogger;
  /** Per-domain gate. Defaults to open, which is only correct in tests. */
  rateLimiter?: DomainRateLimiter;
  /**
   * The signup engine. Injected rather than imported at the call site so a test
   * can drive every branch of this file without a network or a browser — and so
   * Task 4's solver can replace the ladder without touching the worker.
   */
  attempt?: (deps: SolveDeps, input: SubscribeAttemptInput) => Promise<SolveResult>;
  /** Passed through to the solver; lets a test supply a fake browser. */
  solveDeps?: SolveDeps;
  concurrency?: number;
  /** BullMQ key prefix; see `createSubscribeQueue`. Production omits it. */
  prefix?: string;
  now?: () => Date;
}

export interface SubscribeAttemptInput {
  signupUrl: string;
  email: string;
  /** The reader's real display name. Never a fabricated one. */
  displayName: string;
}

export type SubscribeJobResult =
  | { outcome: 'submitted'; rung: number }
  | { outcome: 'needs_human'; reason: string }
  | { outcome: 'rung_down'; reason: string }
  | { outcome: 'skipped'; reason: string };

/**
 * Chromium, at ~300MB a page. The unsubscribe worker settled on 2 for the same
 * reason and the two share a container, so this is a real ceiling of 4 browsers
 * rather than a per-queue preference.
 */
const DEFAULT_CONCURRENCY = 2;

interface SubscriptionRow {
  id: string;
  subscribeState: SubscribeState;
  ingestAddress: string | null;
  status: string;
  userId: string;
  /** The reader's real display name, for forms that require one. Never invented. */
  displayName: string | null;
  source: { domain: string; signupUrl: string | null; paid: boolean } | null;
}

/**
 * The audit-trail suffix for a signup page that read as an attempt to instruct
 * the solver (SECURITY-REVIEW F-25).
 *
 * `looksLikeInstruction` has always run; its verdict was computed and then
 * dropped, so a catalogued page starting to carry injected text would have
 * been detected and reported nowhere. The matches are the *names* of the
 * shapes that fired (regex sources), never page text, so nothing a publisher
 * wrote reaches the row through this.
 *
 * Takes every attempt made for the job, because the plus-address retry replaces
 * `result` and would otherwise drop the first page's verdict.
 */
export function instructionAnomalyNote(
  attempts: ReadonlyArray<Pick<SolveResult, 'anomalous' | 'anomalyMatches'> | undefined>,
): string {
  const matches = new Set<string>();
  for (const attempt of attempts) {
    if (!attempt?.anomalous) continue;
    for (const match of attempt.anomalyMatches ?? []) matches.add(match);
    if ((attempt.anomalyMatches ?? []).length === 0) matches.add('unspecified');
  }
  if (matches.size === 0) return '';
  return ` [page text looked like instructions to the solver: ${[...matches].join(' | ').slice(0, 300)}]`;
}

export async function processSubscribeJob(
  deps: SubscribeWorkerDeps,
  job: Pick<Job<SubscribeJobData>, 'data' | 'token' | 'moveToDelayed'>,
): Promise<SubscribeJobResult> {
  const { prisma, logger } = deps;
  const limiter = deps.rateLimiter ?? unlimitedDomainRateLimiter;
  const now = deps.now ?? (() => new Date());
  const { subscriptionId } = job.data;

  const sub = (await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: {
      id: true,
      subscribeState: true,
      ingestAddress: true,
      status: true,
      userId: true,
      user: { select: { displayName: true } },
      source: { select: { domain: true, signupUrl: true, paid: true } },
    },
  })) as (Omit<SubscriptionRow, 'displayName'> & { user?: { displayName: string | null } }) | null;

  if (!sub) return { outcome: 'skipped', reason: 'subscription no longer exists' };
  const displayName = sub.user?.displayName ?? null;

  // A settled row owes nothing. Checked before the rate limiter so a cancelled
  // subscription never consumes a domain's slot, and before any transition so a
  // stale job cannot walk an ACTIVE row backwards.
  if (isSettled(sub.subscribeState)) {
    return { outcome: 'skipped', reason: `already settled: ${sub.subscribeState}` };
  }
  if (sub.status !== 'ACTIVE') {
    return { outcome: 'skipped', reason: `subscription status is ${sub.status}` };
  }

  // The publication charges money. Stop here — before the rate limiter, before
  // any state walk, and long before a browser starts.
  //
  // This is a refusal to act, not a failure to act. 8 of the 9 paid
  // publications in the catalog LOCATE a signup form from clean egress, almost
  // certainly a free-tier box beside the paywall; filling one returns a 200 and
  // records a subscription that never delivers what the reader tapped. The only
  // honest move is to hand the one step a human must take to the human, and do
  // everything else for them.
  //
  // `source.paid` and not `costCentsOverride`: the latter is per-subscription,
  // written once at create, and only when a reader picked a plan in the price
  // portal — so it reads false for a tap from any other surface. The old
  // `paid: (sub.costCentsOverride ?? 0) > 0` computed below was passed into
  // `SolveInput`, which has no such field, and was silently discarded at the
  // call boundary. It never gated anything.
  if (sub.source?.paid) {
    await applyTransition(prisma, subscriptionId, 'NEEDS_HUMAN', {
      reason: 'paid publication: only the reader can authorise payment',
      detail:
        'This publication charges for a subscription. Pay the publisher directly and ' +
        'Nevarro handles the rest — we never take payment.',
      now: now(),
    });
    logger.info({ subscriptionId, domain: sub.source.domain }, 'paid publication: handing off');
    return { outcome: 'needs_human', reason: 'paid' };
  }

  // Rate-limit BEFORE touching state. A delayed job re-enters this function
  // from the top, and a row that flickered REQUESTED -> RESOLVING -> (delay)
  // would have a state whose history says work happened when none did.
  const waitMs = await limiter.reserve(sub.source?.domain ?? job.data.domain);
  if (waitMs > 0) {
    logger.info({ subscriptionId, waitMs, domain: job.data.domain }, 'subscribe job delayed');
    await job.moveToDelayed(Date.now() + waitMs, job.token);
    // BullMQ's contract: a job moved to delayed must signal it left the active
    // set by throwing this, or the worker completes it and the delay is lost.
    throw new DelayedError();
  }

  const signupUrl = sub.source?.signupUrl ?? null;
  const email = sub.ingestAddress;

  if (!signupUrl) {
    await applyTransition(prisma, subscriptionId, 'NEEDS_HUMAN', {
      reason: 'no signup url is known for this publication',
      detail: 'We could not find a way to sign up for this one yet.',
      now: now(),
    });
    return { outcome: 'needs_human', reason: 'no signup url' };
  }
  if (!email) {
    // Without an alias the signup would use the bare account address, which
    // makes the edition unattributable to this subscription. Refusing is better
    // than succeeding into an inbox that cannot route the result.
    await applyTransition(prisma, subscriptionId, 'NEEDS_HUMAN', {
      reason: 'no ingest alias allocated for this subscription',
      detail: 'We could not set up a delivery address for this one.',
      now: now(),
    });
    return { outcome: 'needs_human', reason: 'no ingest alias' };
  }

  // `tryTransition`, not `applyTransition`, and this is the one place in the
  // file where that distinction matters.
  //
  // Two different things mean "somebody else has this row". A *lost* compare-
  // and-set (`applied: false`) means another worker moved it between our read
  // and our write. An *illegal* move (null) means it is already further along —
  // a duplicate job arriving after the first one reached AWAITING_CONFIRMATION
  // cannot go back to RESOLVING. The second is not an error and must not throw:
  // duplicate jobs are normal, and a throw here would burn a retry and log a
  // failure for a subscription that is working exactly as intended.
  const resolving = await tryTransition(prisma, subscriptionId, 'RESOLVING', {
    reason: 'subscribe job picked up',
    now: now(),
  });
  if (!resolving || !resolving.applied) {
    return { outcome: 'skipped', reason: 'another worker holds this subscription' };
  }

  const submitting = await applyTransition(prisma, subscriptionId, 'SUBMITTING', {
    reason: `climbing the ladder at ${sub.source?.domain ?? job.data.domain}`,
    now: now(),
  });
  if (!submitting.applied) {
    return { outcome: 'skipped', reason: 'another worker holds this subscription' };
  }

  const attempt = deps.attempt ?? ((d, i) => solveSignupForm(d, i));

  // Everything from here is *after* the row entered SUBMITTING, and that
  // changes what a thrown error is allowed to mean. A throw here may be a
  // network error reading the response to a POST the publisher already
  // accepted; retrying would submit twice, and at-most-once beats
  // at-least-once for the one side effect that reaches a third party.
  let result: SolveResult;
  try {
    result = await attempt(deps.solveDeps ?? {}, {
      signupUrl,
      email,
      displayName: displayName ?? '',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await applyTransition(prisma, subscriptionId, 'RUNG_DOWN', {
      reason: `attempt threw at the publisher: ${message.slice(0, 200)}`,
      now: now(),
    });
    logger.warn({ subscriptionId, err: message }, 'subscribe attempt failed at the publisher');
    return { outcome: 'rung_down', reason: message };
  }

  // Plus-addressing fallback.
  //
  // A minority of publishers reject `+` in an address — `ingest-alias.ts` says
  // so and calls the alias "an optimisation, never a requirement", but nothing
  // acted on it. Measured on morningbrew.com/subscribe:
  //
  //   u-xxxxxxxx+morningbrew@…  ->  202  {"message":"Something went wrong."}
  //   u-xxxxxxxx@…              ->  200  {"signupCreate":{"user":{...}}}
  //
  // Only the address differed. So a rejection on an aliased address is retried
  // once on the bare account address, which still routes — by sender rather
  // than by alias, which is the documented trade.
  //
  // Narrow on purpose: only on REJECTED, only when we actually sent a `+`
  // address, only once. A publisher that rejects for any other reason is not
  // asked twice.
  const attempts: SolveResult[] = [result];
  let usedAddress = email;
  if (result.outcome === 'REJECTED' && email.includes('+')) {
    const bare = await getAccountEmail(prisma, sub.userId);
    if (bare && bare !== email) {
      logger.info(
        { subscriptionId, from: 'alias', to: 'bare' },
        'retrying signup without the plus tag',
      );
      try {
        const retry = await attempt(deps.solveDeps ?? {}, {
          signupUrl,
          email: bare,
          displayName: displayName ?? '',
        });
        attempts.push(retry);
        if (retry.outcome === 'ACCEPTED') {
          result = retry;
          usedAddress = bare;
        }
      } catch {
        // Keep the original rejection; a failed retry is not new information.
      }
    }
  }

  // `successSignal` explains an acceptance. `error` and `status` explain a
  // refusal — and carrying only the first left the two outcomes that describe
  // *our* failure rather than the publisher's answer as bare enum names in the
  // audit trail, which is the one place they get read.
  //
  // Measured: the first real run of this ladder against 10 live publishers
  // (2026-09-05) recorded 3 rows as `attempt did not complete: BROWSER_ERROR`
  // with the thrown message sitting in `result.error` and dropped here, and 2
  // as bare `PUBLISHER_REFUSED` — no status, so nothing separates "blocked us
  // as a bot" (403) from "bad minute on their server" (5xx). Both are the
  // difference between a fixable defect and a publisher we cannot automate.
  const note =
    result.successSignal ??
    result.error ??
    (result.status != null ? `HTTP ${result.status}` : undefined);
  const detail = `${result.outcome}${note ? ` — ${note}` : ''}`;
  const addressNote = usedAddress === email ? '' : ' (bare address; publisher rejected the alias)';
  // Where the address actually went, when that was not the page's own site
  // (F-28). Usually the publisher's email platform; recorded so a submission to
  // the wrong form is findable rather than indistinguishable from a good one.
  const offSiteNote = result.formActionOffSiteHost
    ? ` (form posts to ${result.formActionOffSiteHost.slice(0, 120)})`
    : '';

  // Recorded on whichever transition this run writes, and logged at warn,
  // which is the level that actually reaches an operator. It changes no
  // branch: the detector is a detector, not a filter (F-25).
  const anomalyNote = instructionAnomalyNote(attempts);
  if (anomalyNote) {
    logger.warn(
      {
        subscriptionId,
        domain: sub.source?.domain ?? job.data.domain,
        matches: attempts.flatMap((a) => (a?.anomalous ? (a.anomalyMatches ?? []) : [])),
      },
      'signup page carried instruction-shaped text',
    );
  }

  if (result.outcome === 'ACCEPTED') {
    // AWAITING_CONFIRMATION, never ACTIVE. The publisher answered; nothing has
    // been delivered. Only an edition promotes.
    await applyTransition(prisma, subscriptionId, 'AWAITING_CONFIRMATION', {
      reason: `submitted and accepted: ${result.successSignal ?? 'publisher signal'}${addressNote}${offSiteNote}${anomalyNote}`,
      detail: 'Signed up. Waiting for the publisher to confirm.',
      now: now(),
    });
    logger.info(
      { subscriptionId, signal: result.successSignal, frame: result.frameIndex },
      'subscribe accepted',
    );
    return { outcome: 'submitted', rung: result.frameIndex > 0 ? 3 : 3 };
  }

  // A human challenge, or a required field we have nothing honest to put in.
  // Both are "no honest automation finishes this"; neither is retryable, and
  // neither is solved by trying harder.
  const HUMAN = new Set(['CHALLENGE_ON_LOAD', 'CAPTCHA_ON_SUBMIT', 'REQUIRES_UNKNOWN_FIELD']);
  if (HUMAN.has(result.outcome)) {
    await applyTransition(prisma, subscriptionId, 'NEEDS_HUMAN', {
      reason: `no honest automation finishes this: ${detail}${anomalyNote}`,
      detail: "We're still working on this one.",
      now: now(),
    });
    logger.warn({ subscriptionId, outcome: result.outcome }, 'subscribe needs a human');
    return { outcome: 'needs_human', reason: result.outcome };
  }

  // Everything else — no form found, nothing said, an explicit rejection — is
  // evidence about this attempt, not about whether a person could finish it.
  // RUNG_DOWN so it can be re-derived rather than written off.
  await applyTransition(prisma, subscriptionId, 'RUNG_DOWN', {
    reason: `attempt did not complete: ${detail}${offSiteNote}${anomalyNote}`,
    now: now(),
  });
  logger.warn({ subscriptionId, outcome: result.outcome }, 'subscribe did not complete');
  return { outcome: 'rung_down', reason: result.outcome };
}

/**
 * Called when BullMQ has given up on a job.
 *
 * `RUNG_DOWN`, not `NEEDS_HUMAN`. Four exhausted attempts against somebody
 * else's server is evidence about the rung, not about whether a person could
 * finish it — a timeout is not a CAPTCHA. `RUNG_DOWN` is the state the sweeper
 * re-derives from the top, so the row gets another go hours later instead of
 * being written off by a bad afternoon on the publisher's side.
 */
export async function handleExhaustedSubscribeJob(
  deps: Pick<SubscribeWorkerDeps, 'prisma' | 'logger' | 'now'>,
  subscriptionId: string,
  err: string,
): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const sub = await deps.prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { subscribeState: true },
  });
  if (!sub || isSettled(sub.subscribeState as SubscribeState)) return;

  await applyTransition(deps.prisma, subscriptionId, 'RUNG_DOWN', {
    reason: `retries exhausted: ${err.slice(0, 200)}`,
    now: now(),
  });
}

export function createSubscribeWorker(deps: SubscribeWorkerDeps): Worker<SubscribeJobData> {
  const { connection, logger } = deps;

  const worker = new Worker<SubscribeJobData>(
    SUBSCRIBE_QUEUE,
    (job) => processSubscribeJob(deps, job),
    {
      connection,
      concurrency: deps.concurrency ?? DEFAULT_CONCURRENCY,
      ...(deps.prefix ? { prefix: deps.prefix } : {}),
    },
  );

  worker.on('failed', (job, err) => {
    // A DelayedError is the rate limiter working, not a failure. BullMQ still
    // routes it here, and treating it as one would burn an attempt and log
    // noise on every throttled job.
    if (err instanceof DelayedError || err.name === 'DelayedError') return;

    const subscriptionId = job?.data?.subscriptionId;
    logger.error({ jobId: job?.id, subscriptionId, err: err.message }, 'subscribe job failed');

    if (!subscriptionId || !job) return;
    const attemptsAllowed = job.opts?.attempts ?? 1;
    if (job.attemptsMade < attemptsAllowed) return;

    void handleExhaustedSubscribeJob(deps, subscriptionId, err.message).catch((e: unknown) => {
      // The row stays in SUBMITTING if this fails. That is recoverable — the
      // sweeper ages non-terminal rows out regardless of how they got stuck —
      // so log it rather than letting an unhandled rejection reach the process.
      logger.error({ subscriptionId, err: e }, 'could not record exhausted subscribe job');
    });
  });

  return worker;
}
