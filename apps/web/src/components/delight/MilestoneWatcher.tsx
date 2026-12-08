import { useEffect, useRef, useState } from 'react';
import { useSavings, useStats } from '@nevarro/hooks';
import {
  markMilestoneSeen,
  nextUnseenMilestone,
  type Milestone,
} from '../../lib/delight/milestones';
import { MilestoneCard } from './MilestoneCard';

/**
 * Watches reading stats + realised savings for a newly-crossed milestone and
 * shows the card once (Task 4.13, step 5). Mount inside the authed app — it
 * reuses the shared `['stats']` and savings queries, so it piggybacks on data
 * the cost/stats surfaces already load rather than adding fetches of its own.
 */
export function MilestoneWatcher() {
  const statsQuery = useStats();
  const savingsQuery = useSavings();
  const [active, setActive] = useState<Milestone | null>(null);
  const firedRef = useRef(false);

  useEffect(() => {
    if (firedRef.current || !statsQuery.data) return;
    // Savings is optional: if it hasn't resolved yet the effect re-runs when it
    // does, so a savings milestone still fires — just a beat later.
    const milestone = nextUnseenMilestone({
      stats: statsQuery.data,
      savings: savingsQuery.data ?? null,
    });
    if (milestone) {
      firedRef.current = true;
      markMilestoneSeen(milestone.id);
      setActive(milestone);
    }
  }, [statsQuery.data, savingsQuery.data]);

  if (!active) return null;
  return <MilestoneCard milestone={active} onClose={() => setActive(null)} />;
}
