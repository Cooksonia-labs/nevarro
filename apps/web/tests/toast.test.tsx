import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from '../src/lib/toast';

function Harness({
  variant,
  withAction,
}: {
  variant: 'success' | 'info' | 'warning' | 'error';
  withAction?: boolean;
}) {
  const { showToast } = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        showToast({
          variant,
          message: `hello-${variant}`,
          ...(withAction ? { action: { label: 'Retry', onClick: () => {} } } : {}),
        })
      }
    >
      fire
    </button>
  );
}

describe('toast taxonomy', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('auto-dismisses a success toast after 3s', () => {
    render(
      <ToastProvider>
        <Harness variant="success" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'fire' }));
    expect(screen.getByTestId('toast')).toHaveTextContent('hello-success');
    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(screen.getByTestId('toast')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('auto-dismisses an info toast at 5s and not before', () => {
    render(
      <ToastProvider>
        <Harness variant="info" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'fire' }));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByTestId('toast')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });

  it('does not auto-dismiss a warning toast', () => {
    render(
      <ToastProvider>
        <Harness variant="warning" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'fire' }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByTestId('toast')).toBeInTheDocument();
    expect(screen.getByTestId('toast')).toHaveAttribute('role', 'alert');
  });

  it('renders error toast with a retry action and dismisses on click', () => {
    render(
      <ToastProvider>
        <Harness variant="error" withAction />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'fire' }));
    expect(screen.getByTestId('toast-action')).toHaveTextContent('Retry');
    fireEvent.click(screen.getByTestId('toast-action'));
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument();
  });
});

/**
 * Layering against the Ask dock.
 *
 * Both the toast region and `AskDock` are `fixed` to the bottom-right corner.
 * The toast sat at `z-50` and the dock at `z-[60]`, so on the reading Home the
 * dock covered every toast and *intercepted its action button* — Playwright
 * refused to click "Undo" with "subtree intercepts pointer events", and an
 * accidental filing was left stuck with no way back.
 *
 * A toast is transient and often carries the only route to reversing an action;
 * a persistent affordance must never be the thing covering it. This reads both
 * classes off the real sources so the pair cannot silently invert again.
 */
describe('toast layering', () => {
  it('stacks the toast region above the Ask dock', async () => {
    const [toastSrc, dockSrc] = await Promise.all([
      // Resolved from the vitest root (apps/web), not `import.meta.url`, which
      // is not a file URL under the transform.
      readFile(resolve(process.cwd(), 'src/lib/toast.tsx'), 'utf8'),
      readFile(resolve(process.cwd(), 'src/components/ask/AskDock.tsx'), 'utf8'),
    ]);
    // Comments are stripped first: the note in `toast.tsx` explaining this very
    // rule names both `z-[70]` and `z-[60]`, so a scan of the raw source would
    // be reading prose rather than the className it is supposed to check.
    const z = (src: string) => {
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      const m = code.match(/z-(?:\[(\d+)\]|(\d+))/);
      return m ? Number(m[1] ?? m[2]) : null;
    };
    const toastZ = z(toastSrc);
    const dockZ = z(dockSrc);
    expect(toastZ).not.toBeNull();
    expect(dockZ).not.toBeNull();
    expect(toastZ!).toBeGreaterThan(dockZ!);
  });
});
