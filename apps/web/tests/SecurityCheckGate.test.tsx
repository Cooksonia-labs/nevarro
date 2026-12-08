import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import {
  SecurityCheckProvider,
  clearSessionPass,
  hasSessionPass,
  useSecurityCheck,
} from '../src/lib/security/security-check';
import { SecurityCheckGate } from '../src/components/security/SecurityCheckGate';

// The real scene pulls in lottie-web + a 168KB JSON asset that can't render in
// jsdom — stub it so the tests exercise gate behaviour, not the player.
vi.mock('../src/components/security/LottieScene', () => ({
  LottieScene: ({ phase }: { phase: string }) => <div data-testid="lottie-scene">{phase}</div>,
}));

function Harness() {
  const { begin, complete } = useSecurityCheck();
  return (
    <>
      <button onClick={() => begin()}>begin</button>
      <button onClick={() => begin({ force: true })}>force</button>
      <button onClick={() => complete()}>complete</button>
      <button onClick={() => complete({ victory: false })}>fail</button>
      <SecurityCheckGate />
    </>
  );
}

const renderHarness = () =>
  render(
    <SecurityCheckProvider>
      <Harness />
    </SecurityCheckProvider>,
  );

const click = (name: string) => act(() => screen.getByText(name).click());

describe('SecurityCheckGate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearSessionPass();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('renders nothing while idle', () => {
    renderHarness();
    expect(screen.queryByTestId('security-check-gate')).toBeNull();
  });

  it('shows the checking state with a busy live region', () => {
    renderHarness();
    click('begin');

    const gate = screen.getByTestId('security-check-gate');
    expect(gate).toHaveAttribute('role', 'status');
    expect(gate).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('heading', { name: /checking your browser/i })).toBeInTheDocument();
  });

  it('plays the victory beat then clears (motion enabled)', () => {
    renderHarness();
    click('begin');
    click('complete');

    // Minimum-visible window: still battling.
    expect(screen.getByRole('heading', { name: /checking your browser/i })).toBeInTheDocument();

    act(() => vi.advanceTimersByTime(1400));
    expect(screen.getByRole('heading', { name: /you’re verified/i })).toBeInTheDocument();
    expect(screen.getByTestId('security-check-gate')).toHaveAttribute('aria-busy', 'false');

    act(() => vi.advanceTimersByTime(2500));
    expect(screen.queryByTestId('security-check-gate')).toBeNull();
  });

  it('dismisses a failed check without a victory beat', () => {
    renderHarness();
    click('begin');
    click('fail');

    act(() => vi.advanceTimersByTime(1400));
    // Went straight to idle — never showed the win heading.
    expect(screen.queryByRole('heading', { name: /verified/i })).toBeNull();
    expect(screen.queryByTestId('security-check-gate')).toBeNull();
  });

  it('caches a passed check for the session so later loads skip the gate', () => {
    const first = renderHarness();
    click('begin');
    click('complete');
    act(() => vi.advanceTimersByTime(1400 + 2500));
    expect(hasSessionPass()).toBe(true);
    first.unmount();

    // A fresh mount (hard reload / new tab in the same session) never shows
    // the gate again.
    renderHarness();
    click('begin');
    expect(screen.queryByTestId('security-check-gate')).toBeNull();
  });

  it('does not cache a pass for a failed check', () => {
    const first = renderHarness();
    click('begin');
    click('fail');
    act(() => vi.advanceTimersByTime(1400));
    expect(hasSessionPass()).toBe(false);
    first.unmount();

    renderHarness();
    click('begin');
    expect(screen.getByTestId('security-check-gate')).toBeInTheDocument();
  });

  it('force shows the gate despite a cached pass (dev harness)', () => {
    renderHarness();
    click('begin');
    click('complete');
    act(() => vi.advanceTimersByTime(1400 + 2500));

    click('force');
    expect(screen.getByTestId('security-check-gate')).toBeInTheDocument();
  });
});

describe('SecurityCheckGate (reduced motion)', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    clearSessionPass();
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: true, // every query (incl. prefers-reduced-motion) → reduced
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('shows a static card and clears immediately, with no battle or delay', () => {
    renderHarness();
    click('begin');

    expect(screen.getByTestId('security-check-gate')).toBeInTheDocument();
    // Reduced motion → no animated scene is mounted.
    expect(screen.queryByTestId('lottie-scene')).toBeNull();

    // No min-visible timer: completing clears the gate on the spot.
    click('complete');
    expect(screen.queryByTestId('security-check-gate')).toBeNull();
  });
});
