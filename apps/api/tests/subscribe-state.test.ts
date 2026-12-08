import { describe, expect, it } from 'vitest';
import {
  ALL_SUBSCRIBE_STATES,
  IllegalTransitionError,
  canTransition,
  isSettled,
  toProvisionState,
  toReaderState,
  transition,
  type ReaderState,
  type SubscribeState,
} from '../src/services/subscriptions/subscribe-state.js';

/**
 * The contract this file defends is mostly about what the reader is NOT shown.
 *
 * One-click subscribe means a reader taps once and is never asked for anything
 * else. Ten internal states exist so the worker can be precise; exactly three
 * reach the UI. A future change that leaks a fourth would put the reader back in
 * the loop this whole design removes, and it would do so silently.
 */

const now = new Date('2026-09-02T00:00:00Z');

describe('the reader only ever sees three states', () => {
  it('projects every internal state into exactly three values', () => {
    const seen = new Set<ReaderState>(ALL_SUBSCRIBE_STATES.map(toReaderState));
    expect([...seen].sort()).toEqual(['Connecting', 'Needs you', 'Subscribed']);
  });

  it('never leaks an internal state name to the reader', () => {
    // The failure mode: someone renders `subscribeState` directly because it is
    // "more informative". SUBMITTING and AWAITING_CONFIRMATION are not words a
    // reader should ever have to interpret.
    for (const s of ALL_SUBSCRIBE_STATES) {
      const shown = toReaderState(s);
      expect(['Connecting', 'Subscribed', 'Needs you']).toContain(shown);
      if (s !== 'ACTIVE') expect(shown).not.toBe(s);
    }
  });

  it('only ACTIVE reads as Subscribed', () => {
    // The oracle in projection form: nothing short of a delivered edition may
    // tell a reader they are subscribed.
    const subscribed = ALL_SUBSCRIBE_STATES.filter((s) => toReaderState(s) === 'Subscribed');
    expect(subscribed).toEqual(['ACTIVE']);
  });

  it('only NEEDS_HUMAN reads as Needs you', () => {
    const needs = ALL_SUBSCRIBE_STATES.filter((s) => toReaderState(s) === 'Needs you');
    expect(needs).toEqual(['NEEDS_HUMAN']);
  });

  it('LAPSED reads as Connecting, because re-derivation is real work', () => {
    // Showing "Needs you" the moment delivery stops would ask the reader to act
    // on something they cannot act on. The sweeper re-derives; if it runs out of
    // rungs the state moves to NEEDS_HUMAN and only then does the wording change.
    expect(toReaderState('LAPSED')).toBe('Connecting');
    expect(canTransition('LAPSED', 'RESOLVING')).toBe(true);
  });
});

describe('transitions', () => {
  it('walks the happy path a double opt-in publisher produces', () => {
    const path: SubscribeState[] = [
      'REQUESTED',
      'RESOLVING',
      'SUBMITTING',
      'AWAITING_CONFIRMATION',
      'CONFIRMING',
      'VERIFYING',
      'ACTIVE',
    ];
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransition(path[i]!, path[i + 1]!)).toBe(true);
    }
  });

  it('lets a single opt-in publisher skip confirmation but not verification', () => {
    // No confirmation to wait for, but an edition is still required.
    expect(canTransition('SUBMITTING', 'VERIFYING')).toBe(true);
    expect(canTransition('SUBMITTING', 'ACTIVE')).toBe(false);
  });

  it('refuses to shortcut to ACTIVE from anywhere but VERIFYING', () => {
    // The bug this prevents is the one the Substack handler already has: calling
    // a 2xx success. ACTIVE has exactly one legal predecessor.
    const canReachActive = ALL_SUBSCRIBE_STATES.filter((s) => canTransition(s, 'ACTIVE'));
    expect(canReachActive.sort()).toEqual(['NEEDS_HUMAN', 'VERIFYING']);
  });

  it('does not send a waiting subscription to NEEDS_HUMAN', () => {
    // VERIFYING means the signup worked and we are waiting on the publisher's
    // own schedule. Waiting is not a problem a human can solve, and marking it
    // "Needs you" would be asking for help with nothing to do.
    expect(canTransition('VERIFYING', 'NEEDS_HUMAN')).toBe(false);
  });

  it('CANCELLED is terminal', () => {
    for (const s of ALL_SUBSCRIBE_STATES) {
      expect(canTransition('CANCELLED', s)).toBe(false);
    }
  });

  it('every state can be cancelled except a cancelled one', () => {
    // A reader must always be able to unsubscribe, whatever the worker is doing.
    for (const s of ALL_SUBSCRIBE_STATES) {
      if (s === 'CANCELLED') continue;
      expect(canTransition(s, 'CANCELLED')).toBe(true);
    }
  });

  it('throws on an illegal transition rather than recording it', () => {
    expect(() => transition('REQUESTED', 'ACTIVE', 'wishful', now)).toThrow(IllegalTransitionError);
  });

  it('refuses a transition with no reason', () => {
    // The audit trail exists to answer "how did this get here". A blank reason
    // is a row that cannot answer it.
    expect(() => transition('REQUESTED', 'RESOLVING', '   ', now)).toThrow(/reason/);
  });

  it('records from, to, reason and timestamp', () => {
    const t = transition('SUBMITTING', 'RUNG_DOWN', 'rung 2 returned 403', now);
    expect(t).toEqual({
      from: 'SUBMITTING',
      to: 'RUNG_DOWN',
      reason: 'rung 2 returned 403',
      at: now,
    });
  });
});

describe('the legacy projection', () => {
  it('never returns VERIFICATION_REQUIRED', () => {
    // That value meant "the reader must finish this at the publisher", which
    // under one-click subscribe never happens. Any consumer still switching on
    // it should see ordinary pending work instead.
    const projected = ALL_SUBSCRIBE_STATES.map(toProvisionState);
    expect(projected).not.toContain('VERIFICATION_REQUIRED');
  });

  it('maps the states that matter', () => {
    expect(toProvisionState('ACTIVE')).toBe('ACTIVE');
    expect(toProvisionState('CANCELLED')).toBe('CANCELLED');
    expect(toProvisionState('NEEDS_HUMAN')).toBe('FAILED');
    expect(toProvisionState('SUBMITTING')).toBe('PENDING');
  });
});

describe('settled', () => {
  it('is true only where the worker owes nothing further', () => {
    const settled = ALL_SUBSCRIBE_STATES.filter(isSettled).sort();
    expect(settled).toEqual(['ACTIVE', 'CANCELLED', 'NEEDS_HUMAN']);
  });
});
