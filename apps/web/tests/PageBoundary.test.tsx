import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageBoundary } from '../src/components/PageBoundary';

function Boom(): never {
  throw new Error('boom');
}

describe('PageBoundary', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // React logs the boundary catch to console.error in DEV. Mute it so
    // the test runner output isn't full of red noise.
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
    delete (window as unknown as { nevarroSentryCapture?: unknown }).nevarroSentryCapture;
  });

  it('renders the ErrorState fallback with a Reload button when a child throws', () => {
    render(
      <PageBoundary>
        <Boom />
      </PageBoundary>,
    );
    expect(screen.getByTestId('error-state')).toBeInTheDocument();
    expect(screen.getByTestId('page-boundary-reload')).toBeInTheDocument();
  });

  // Nothing calls `registerSentryCapture`, so `window.nevarroSentryCapture` is
  // always undefined and no report leaves the browser. The fallback claimed
  // otherwise for as long as that has been true, and no test looked at the
  // copy — which is how it survived. Assert the promise stays unmade.
  it('does not claim the error was reported to anyone', () => {
    render(
      <PageBoundary>
        <Boom />
      </PageBoundary>,
    );
    expect(screen.queryByText(/logged it/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/the team will/i)).not.toBeInTheDocument();
  });

  it('renders children when no descendant throws', () => {
    render(
      <PageBoundary>
        <div data-testid="happy">hello</div>
      </PageBoundary>,
    );
    expect(screen.getByTestId('happy')).toBeInTheDocument();
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument();
  });

  /**
   * `main.tsx` wraps the widgets mounted beside the router with
   * `fallback={null}`. Those sit above every route-level boundary, so before
   * they were wrapped a throw in one of them unmounted the whole app — the
   * listen mini-player did exactly that. Ambient chrome must fail quietly:
   * the user loses the widget, not the page it was floating over.
   */
  it('renders a caller-supplied fallback instead of the error panel', () => {
    render(
      <PageBoundary fallback={null}>
        <Boom />
      </PageBoundary>,
    );
    expect(screen.queryByTestId('error-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('page-boundary-reload')).not.toBeInTheDocument();
  });

  it('keeps sibling widgets alive when one of them throws', () => {
    render(
      <>
        <PageBoundary fallback={null}>
          <Boom />
        </PageBoundary>
        <div data-testid="the-app">the rest of the app</div>
      </>,
    );
    expect(screen.getByTestId('the-app')).toBeInTheDocument();
  });

  it('forwards the error to window.nevarroSentryCapture when present', () => {
    const capture = vi.fn();
    (window as unknown as { nevarroSentryCapture: typeof capture }).nevarroSentryCapture = capture;
    render(
      <PageBoundary>
        <Boom />
      </PageBoundary>,
    );
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0]![0]).toBeInstanceOf(Error);
  });
});
