import { useEffect } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import { useMotionEnabled } from '../../lib/delight/motion';
import { startFaviconPulse, stopFaviconPulse } from '../../lib/delight/favicon';

/**
 * Pulses the favicon while React Query has requests in flight (Task 4.13,
 * step 7). Mounted once, globally, inside the QueryClientProvider. Renders
 * nothing and no-ops entirely when motion is reduced.
 */
export function FaviconPulse() {
  const fetching = useIsFetching();
  const motionEnabled = useMotionEnabled();

  useEffect(() => {
    if (fetching > 0 && motionEnabled) {
      startFaviconPulse();
      return () => stopFaviconPulse();
    }
    stopFaviconPulse();
    return undefined;
  }, [fetching, motionEnabled]);

  return null;
}
