import { useOnlineStatus } from '../lib/use-online-status';

/**
 * Slim top banner that appears within one event-loop turn of the
 * browser firing the `offline` event (well under the 3-second target
 * in Task 4.8). Sits above all page chrome and hides itself the
 * moment connectivity returns.
 */
export function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      className="sticky top-0 z-40 flex items-center justify-center gap-2 bg-[color:var(--n-900)] px-4 py-1.5 text-xs font-medium text-[color:var(--n-50)] print:hidden"
    >
      <span
        aria-hidden
        className="inline-block h-1.5 w-1.5 rounded-full bg-[color:var(--danger)]"
      />
      <span>You&apos;re offline. Some things will not work until you reconnect.</span>
    </div>
  );
}
