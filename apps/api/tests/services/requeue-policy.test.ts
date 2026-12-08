import { describe, expect, it } from 'vitest';
import {
  jobDisposition,
  MAX_SUBSCRIBE_FAILURES,
  requeueRefusal,
  REQUEUEABLE_SUBSCRIBE_STATES,
  type RequeueCandidate,
} from '../../src/services/subscriptions/requeue-policy.js';

function row(over: Partial<RequeueCandidate> = {}): RequeueCandidate {
  return {
    subscribeState: 'REQUESTED',
    subscribeFailures: 0,
    source: { signupUrl: 'https://example.com/', paid: false, serviceState: 'ASSISTED' },
    ...over,
  };
}

describe('requeueRefusal', () => {
  it('admits a row the reader tapped that never ran', () => {
    expect(requeueRefusal(row())).toBeNull();
  });

  it('admits a row the ladder gave up on short of a verdict', () => {
    expect(requeueRefusal(row({ subscribeState: 'RUNG_DOWN' }))).toBeNull();
  });

  /**
   * The bug this file exists to prevent. `VERIFYING` is the one legal
   * predecessor of `ACTIVE` — the form has already been submitted — so
   * re-enqueuing it submits to a real publisher twice. A denylist missing this
   * state selected 13 production rows before it was caught.
   */
  it('refuses VERIFYING, which has already submitted the form', () => {
    expect(requeueRefusal(row({ subscribeState: 'VERIFYING' }))).toMatch(/would re-submit/);
  });

  it.each(['RESOLVING', 'SUBMITTING', 'AWAITING_CONFIRMATION', 'CONFIRMING', 'VERIFYING'])(
    'refuses in-flight state %s',
    (state) => {
      expect(requeueRefusal(row({ subscribeState: state }))).not.toBeNull();
    },
  );

  /**
   * Fails closed. A state added to the ladder later must be refused until
   * somebody decides it is safe, not silently re-submitted.
   */
  it('refuses a state nobody has classified yet', () => {
    expect(requeueRefusal(row({ subscribeState: 'SOME_FUTURE_STATE' }))).not.toBeNull();
  });

  it.each(['ACTIVE', 'LAPSED', 'NEEDS_HUMAN', 'CANCELLED'])('refuses terminal %s', (state) => {
    expect(requeueRefusal(row({ subscribeState: state }))).toMatch(/terminal/);
  });

  it('refuses a row that predates the state machine', () => {
    expect(requeueRefusal(row({ subscribeState: null }))).toMatch(/terminal/);
  });

  // Only the reader can authorise a payment; the worker refuses these before it
  // opens a browser, and enqueuing one anyway would just burn a job.
  it('refuses a paid publication', () => {
    expect(
      requeueRefusal(
        row({ source: { signupUrl: 'https://x/', paid: true, serviceState: 'ASSISTED_PAID' } }),
      ),
    ).toMatch(/paid/);
  });

  it('refuses a source with nowhere to submit', () => {
    expect(
      requeueRefusal(
        row({ source: { signupUrl: null, paid: false, serviceState: 'NEEDS_RECIPE' } }),
      ),
    ).toMatch(/no signup URL/);
  });

  // A feed already delivers; publisher signup is suppressed for these by design.
  it('refuses a feed-served source', () => {
    expect(
      requeueRefusal(
        row({ source: { signupUrl: 'https://x/', paid: false, serviceState: 'SERVED_BY_FEED' } }),
      ),
    ).toMatch(/served by feed/);
  });

  it('refuses a row that has already failed too often', () => {
    expect(requeueRefusal(row({ subscribeFailures: MAX_SUBSCRIBE_FAILURES }))).toMatch(/failures/);
    expect(requeueRefusal(row({ subscribeFailures: MAX_SUBSCRIBE_FAILURES - 1 }))).toBeNull();
  });

  it('admits a NEEDS_RECIPE source that does have a signup URL', () => {
    expect(
      requeueRefusal(
        row({ source: { signupUrl: 'https://x/', paid: false, serviceState: 'NEEDS_RECIPE' } }),
      ),
    ).toBeNull();
  });

  it('keeps the allowlist to the two states documented as safe', () => {
    expect([...REQUEUEABLE_SUBSCRIBE_STATES].sort()).toEqual(['REQUESTED', 'RUNG_DOWN']);
  });
});

/**
 * The bug here was a *report*, not a submission: BullMQ retains completed jobs
 * and dedupes against them, so re-adding a finished id queues nothing and says
 * nothing. Measured on the second production run — all 11 ids from the first
 * were still in the completed set.
 */
describe('jobDisposition', () => {
  it('adds when the queue has never seen this id', () => {
    expect(jobDisposition(null)).toBe('add');
  });

  it.each(['completed', 'failed'])('replaces a finished job (%s)', (state) => {
    // Finished work is history. The audit trail is SubscriptionEvent, not the
    // queue, so dropping the record costs nothing and frees the id.
    expect(jobDisposition(state)).toBe('replace');
  });

  it.each(['waiting', 'active', 'delayed', 'paused', 'waiting-children', 'prioritized'])(
    'refuses to touch an unfinished job (%s)',
    (state) => {
      // A live claim on the publisher — replacing it risks a second submission.
      expect(jobDisposition(state)).toBe('skip');
    },
  );

  it('fails closed on a state nobody has classified', () => {
    // Guessing wrong costs a duplicate form submission to a real publisher, so
    // anything unrecognised is treated as in flight.
    expect(jobDisposition('some-future-bullmq-state')).toBe('skip');
  });
});
