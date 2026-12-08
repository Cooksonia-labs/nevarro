import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * Toast taxonomy (Task 4.8). Pick the variant that matches the
 * *consequence* of the message, not just its tone:
 *
 * - `success`  — the action completed. Subtle, auto-dismisses at 3s.
 * - `info`     — neutral status update. Auto-dismisses at 5s.
 * - `warning`  — needs the user to read it. Manual dismiss only.
 * - `error`    — something failed. Manual dismiss; pair with a retry
 *                action so the user can take the next step.
 *
 * Bare `alert()` calls are a code smell — route everything through
 * here so the experience stays consistent and accessible.
 */
export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
}

interface ShowToastInput {
  message: string;
  variant?: ToastVariant;
  action?: ToastAction;
}

interface ToastContextValue {
  toasts: Toast[];
  showToast: (input: ShowToastInput) => string;
  dismissToast: (id: string) => void;
}

const TOAST_DURATIONS_MS: Record<ToastVariant, number | null> = {
  success: 3000,
  info: 5000,
  warning: null, // manual dismiss
  error: null, // manual dismiss; pair with retry
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const showToast = useCallback(
    (input: ShowToastInput) => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const variant = input.variant ?? 'info';
      const toast: Toast = {
        id,
        message: input.message,
        variant,
        ...(input.action ? { action: input.action } : {}),
      };
      setToasts((t) => [...t, toast]);
      const duration = TOAST_DURATIONS_MS[variant];
      if (duration !== null) {
        window.setTimeout(() => dismissToast(id), duration);
      }
      return id;
    },
    [dismissToast],
  );

  const value = useMemo(
    () => ({ toasts, showToast, dismissToast }),
    [toasts, showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastRegion toasts={toasts} onDismiss={dismissToast} />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

const VARIANT_CLASSES: Record<ToastVariant, string> = {
  success: 'border-[color:var(--success)] text-[color:var(--n-900)] [--accent-line:var(--success)]',
  info: 'border-[color:var(--accent)] text-[color:var(--n-900)] [--accent-line:var(--accent)]',
  warning: 'border-[color:var(--spend)] text-[color:var(--n-900)] [--accent-line:var(--spend)]',
  error: 'border-[color:var(--danger)] text-[color:var(--n-900)] [--accent-line:var(--danger)]',
};

const VARIANT_ROLE: Record<ToastVariant, 'status' | 'alert'> = {
  success: 'status',
  info: 'status',
  warning: 'alert',
  error: 'alert',
};

function ToastRegion({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="Notifications"
      // z-[70], above the Ask dock's `z-[60]`. Both are fixed to the
      // bottom-right corner, so at z-50 the dock sat on top of every toast and
      // physically intercepted its action button — Playwright reports
      // "subtree intercepts pointer events" trying to click Undo on the reading
      // Home. A toast is transient and carries the only route to reversing an
      // action; a persistent affordance must never be the thing covering it.
      className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-80 flex-col gap-2"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role={VARIANT_ROLE[t.variant]}
          data-variant={t.variant}
          data-testid="toast"
          className={[
            'material-strong pointer-events-auto relative flex items-center justify-between gap-3 overflow-hidden rounded-xl border border-l-4 px-3 py-2 text-sm shadow-lg',
            VARIANT_CLASSES[t.variant],
          ].join(' ')}
          style={{ borderLeftColor: 'var(--accent-line)' }}
        >
          <span className="flex-1">{t.message}</span>
          {t.action ? (
            <button
              type="button"
              onClick={() => {
                t.action!.onClick();
                onDismiss(t.id);
              }}
              data-testid="toast-action"
              className="rounded px-2 py-1 text-xs font-medium text-[color:var(--accent-line)] underline hover:no-underline"
            >
              {t.action.label}
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => onDismiss(t.id)}
            className="rounded px-1 text-xs text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
