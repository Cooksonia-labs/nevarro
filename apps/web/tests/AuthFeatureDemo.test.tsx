import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthFeatureDemo, STACKS_STEP_MS } from '../src/components/public/AuthFeatureDemo';

/** Stub `matchMedia` so `useMotionEnabled` reads a known OS preference. */
function stubReducedMotion(reduce: boolean): void {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: reduce,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
}

/**
 * Advance exactly one beat. Each next timeout is scheduled by a React effect,
 * which only runs when `act` flushes — so a single big `advanceTimersByTime`
 * fires one step, not the whole chain. Step through them.
 */
function advanceBeats(durations: readonly number[]): void {
  for (const ms of durations) {
    act(() => void vi.advanceTimersByTime(ms));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('AuthFeatureDemo', () => {
  it('plays act 1 from empty and advances to act 2', () => {
    stubReducedMotion(false);
    render(<AuthFeatureDemo />);

    // Act 1 opens on an empty shelf — nothing has been added yet.
    expect(screen.getByTestId('auth-demo-eyebrow')).toHaveTextContent('Stacks');
    expect(screen.getByText('0 newsletters')).toBeInTheDocument();

    // One row lands on the first beat.
    advanceBeats(STACKS_STEP_MS.slice(0, 1));
    expect(screen.getByText('1 newsletter')).toBeInTheDocument();

    // The shelf fills, then the suggestion is added — 3 curated + 1 grown.
    advanceBeats(STACKS_STEP_MS.slice(1, 5));
    expect(screen.getByText('4 newsletters')).toBeInTheDocument();

    // The last beat rolls the demo into Discover.
    advanceBeats(STACKS_STEP_MS.slice(5));
    expect(screen.getByTestId('auth-demo-eyebrow')).toHaveTextContent('Discover');
  });

  it('pins the FINISHED first act and schedules no timer when motion is off', () => {
    stubReducedMotion(true);
    render(<AuthFeatureDemo />);

    // Nothing is queued — the still frame is static, not a paused animation.
    expect(vi.getTimerCount()).toBe(0);

    // The frozen frame is the *completed* shelf, not the empty opening one.
    // Act 1 starts at "0 newsletters" (asserted above), so this can only pass
    // if the still frame really is the final step.
    expect(screen.getByText('4 newsletters')).toBeInTheDocument();
    expect(screen.getByTestId('auth-demo-eyebrow')).toHaveTextContent('Stacks');

    // Time passing must not move it.
    advanceBeats(STACKS_STEP_MS);
    advanceBeats(STACKS_STEP_MS);
    expect(screen.getByText('4 newsletters')).toBeInTheDocument();
    expect(screen.getByTestId('auth-demo-eyebrow')).toHaveTextContent('Stacks');
  });

  it('hides the miniature from assistive tech but keeps the prose readable', () => {
    stubReducedMotion(false);
    render(<AuthFeatureDemo />);
    expect(screen.getByTestId('auth-demo-mock')).toHaveAttribute('aria-hidden');
    // The translated line is real text — it is what carries meaning once the
    // decorative mock is hidden.
    expect(screen.getByTestId('auth-demo-eyebrow')).not.toHaveAttribute('aria-hidden');
  });

  it('clears its pending timer on unmount', () => {
    stubReducedMotion(false);
    const { unmount } = render(<AuthFeatureDemo />);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
