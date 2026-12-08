import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useUpdateOnboardingStep } from '@nevarro/hooks';
import { ONBOARDING_COMPLETE_STEP } from '@nevarro/api-client';
import { LoadingState } from '@nevarro/ui';
import { NewsletterDiscover } from '../components/inbox/NewsletterDiscover';
import { InterestPicker } from '../components/onboarding/InterestPicker';

/**
 * First-run is two quick steps: pick a few topics (seeds recommendation
 * relevance), then the "Add newsletters" discovery surface — search any topic or
 * publication and subscribe in a tap. Nevarro routes every issue to the reading
 * inbox with nothing else to configure.
 *
 * Finishing persists the final onboarding step (which idempotently seeds the
 * welcome issue server-side) and drops the user into their inbox. A user who
 * already picked interests (e.g. reloaded mid-flow) skips straight to discovery.
 */
export function OnboardingPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const updateStep = useUpdateOnboardingStep();
  const [phase, setPhase] = useState<'interests' | 'discover'>(
    (user?.interests?.length ?? 0) > 0 ? 'discover' : 'interests',
  );

  const finish = useCallback(async () => {
    // Awaited, not fire-and-forget: the Home shell reads `onboardingStep` to
    // decide whether first-run is done, so navigating before the write lands
    // sends the user straight back here. A failed write also legitimately
    // means onboarding didn't complete (no welcome issue was seeded) — so we
    // still navigate, and the shell returning them here is the honest outcome.
    try {
      await updateStep.mutateAsync(ONBOARDING_COMPLETE_STEP);
    } catch {
      // Swallowed on purpose; the redirect below is what the user asked for.
    }
    navigate('/home', { replace: true });
  }, [updateStep, navigate]);

  // Reachable while `/auth/me` is still resolving. `return null` here was a
  // blank white page for that whole window.
  if (!user) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col justify-center bg-[color:var(--n-50)] px-6">
        <LoadingState />
      </div>
    );
  }

  if (phase === 'interests') {
    return (
      <div className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-[color:var(--n-50)]">
        <InterestPicker onDone={() => setPhase('discover')} />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[color:var(--n-50)]">
      {/* Header matches step 1 (InterestPicker) and DiscoverSpace: eyebrow +
          text-3xl. It used to be text-xl with no step counter, so the title
          shrank 36px → 22px and the progress affordance vanished mid-flow. */}
      <header className="border-b border-[color:var(--n-200)] px-6 py-5 text-center">
        <p className="text-xs font-bold uppercase tracking-wider text-muted">Step 2 of 2</p>
        <h1 className="mt-2 text-3xl font-semibold text-[color:var(--n-900)]">
          Add your first newsletters
        </h1>
        <p className="mx-auto mt-2 max-w-xl text-sm text-muted">
          Search any topic or publication and subscribe in a tap. We route every issue to your
          reading inbox. Nothing to set up.
        </p>
      </header>
      {/* max-w-3xl mirrors DiscoverSpace — without it the cards and their
          clamped descriptions run the full viewport width. */}
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        <NewsletterDiscover onClose={finish} closeLabel="Open my inbox" starterSuggestions />
      </div>
    </div>
  );
}
