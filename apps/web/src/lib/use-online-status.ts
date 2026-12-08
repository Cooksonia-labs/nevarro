import { useEffect, useState } from 'react';

/**
 * Reactive wrapper around `navigator.onLine` and the browser's
 * `online` / `offline` events. The check runs immediately on mount
 * so a disconnected browser shows the offline banner on first paint
 * rather than waiting for an event. Once a real service worker
 * lands, this hook is also where we'd subscribe to its message
 * channel for "lost upstream connectivity" signals.
 */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    // Re-sync once on mount in case the listeners attached after a
    // mid-flight transition.
    setOnline(navigator.onLine);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  return online;
}
