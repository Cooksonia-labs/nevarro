import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Recommendation } from '@nevarro/api-client';

const { recsState, catalogState, authState, materializeMutate, showToast, delight } = vi.hoisted(
  () => ({
    recsState: { data: undefined as { items: Recommendation[] } | undefined, isLoading: false },
    // The catalog leg, reached only when the recommender came back empty.
    catalogState: { data: undefined as unknown[] | undefined, isLoading: false },
    // Interests are declared one screen earlier, in the InterestPicker.
    authState: { interests: [] as string[] },
    // Captures the (vars, callbacks) pair so a test can drive onSuccess/onError.
    materializeMutate: vi.fn(),
    showToast: vi.fn(),
    delight: vi.fn(),
  }),
);

vi.mock('@nevarro/hooks', () => ({
  useRecommendations: () => ({ data: recsState.data, isLoading: recsState.isLoading }),
  useSubscribe: () => ({ mutate: materializeMutate, isPending: false }),
  useAuth: () => ({ user: { interests: authState.interests } }),
  useNewsletterSearch: () => ({ data: catalogState.data, isLoading: catalogState.isLoading }),
}));

vi.mock('../src/lib/toast', () => ({ useToast: () => ({ showToast }) }));

vi.mock('../src/lib/delight/subscribe-delight', () => ({ triggerSubscribeDelight: delight }));

// The logo resolves through the /logo proxy; irrelevant here.
vi.mock('../src/components/inbox/NewsletterLogo', () => ({
  NewsletterLogo: () => null,
}));

import {
  OnboardingSuggestions,
  POPULAR_STARTERS,
} from '../src/components/onboarding/OnboardingSuggestions';

const FIRST = POPULAR_STARTERS[0]!;

/** Click the first starter card's Subscribe button. */
function clickFirstSubscribe() {
  fireEvent.click(screen.getByTestId(`starter-subscribe-${FIRST.newsletterId}`));
}

/** Run the callbacks the component handed to `materialize.mutate`. */
function lastCallbacks() {
  const call = materializeMutate.mock.calls.at(-1);
  return call?.[1] as { onSuccess?: () => void; onError?: () => void } | undefined;
}

describe('OnboardingSuggestions', () => {
  beforeEach(() => {
    recsState.data = undefined;
    recsState.isLoading = false;
    catalogState.data = undefined;
    catalogState.isLoading = false;
    authState.interests = [];
    materializeMutate.mockClear();
    showToast.mockClear();
    delight.mockClear();
  });

  it('renders a Subscribe button per starter on cold start', () => {
    render(<OnboardingSuggestions />);
    for (const s of POPULAR_STARTERS) {
      expect(screen.getByTestId(`starter-subscribe-${s.newsletterId}`)).toBeInTheDocument();
    }
  });

  it('starts a reader on the interests they declared, not the hardcoded three', () => {
    // The fix. Every leg of the recommender ranks `newsletter_senders`, and a
    // new account has none — so this path is what every first run actually hits,
    // and it used to show everybody the same three cards regardless of what they
    // had just told the InterestPicker.
    authState.interests = ['food'];
    catalogState.data = [
      {
        id: 'vittles.example',
        name: 'Vittles',
        domain: 'vittles.example',
        signupUrl: 'https://vittles.example/',
        provider: 'substack',
        category: 'food',
        description: 'Food writing.',
        region: 'Global',
        subscribers: 50_000,
        hot: false,
      },
    ];

    render(<OnboardingSuggestions />);

    expect(screen.getByTestId('starter-subscribe-vittles.example')).toBeInTheDocument();
    // And specifically NOT the curated fallback.
    expect(screen.queryByTestId(`starter-subscribe-${FIRST.newsletterId}`)).toBeNull();
    // The heading follows the source: claiming popularity for a pick made on the
    // reader's own stated topics would be the same small dishonesty as an ACTIVE
    // subscription no publisher has heard of.
    expect(screen.getByText('Picked for your interests')).toBeInTheDocument();
  });

  it('falls back to the curated three when the reader declared no interests', () => {
    // Skipping the picker is allowed, and an empty first screen would be worse
    // than a generic one.
    authState.interests = [];
    render(<OnboardingSuggestions />);
    expect(screen.getByTestId(`starter-subscribe-${FIRST.newsletterId}`)).toBeInTheDocument();
    expect(screen.getByText('Popular to start')).toBeInTheDocument();
  });

  it('waits for the catalog rather than flashing the fallback first', () => {
    // Rendering the hardcoded three and then replacing them a moment later reads
    // as a bug, so the skeleton has to gate on both legs.
    authState.interests = ['food'];
    catalogState.isLoading = true;
    render(<OnboardingSuggestions />);
    expect(screen.queryByTestId(`starter-subscribe-${FIRST.newsletterId}`)).toBeNull();
  });

  it('shows skeletons and no Subscribe buttons while recommendations load', () => {
    recsState.isLoading = true;
    render(<OnboardingSuggestions />);
    expect(screen.queryByTestId(`starter-subscribe-${FIRST.newsletterId}`)).toBeNull();
  });

  it('flips to Added and celebrates once the subscribe actually persists', () => {
    render(<OnboardingSuggestions />);
    clickFirstSubscribe();

    // Nothing is celebrated until the server confirms.
    expect(delight).not.toHaveBeenCalled();

    act(() => lastCallbacks()?.onSuccess?.());

    expect(screen.getByTestId(`starter-subscribed-${FIRST.newsletterId}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`starter-subscribe-${FIRST.newsletterId}`)).toBeNull();
    expect(delight).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'success' }) as unknown as never,
    );
  });

  // The regression test. The optimistic flip used to be unconditional with no
  // rollback, so a failed materialize (a dead API, or the 503 the endpoint
  // returns whenever R2 is unconfigured) still replaced Subscribe with a green
  // "Added" — the user believed they had subscribed and nothing was stored.
  it('rolls back to Subscribe and reports the error when the subscribe fails', () => {
    render(<OnboardingSuggestions />);
    clickFirstSubscribe();

    // Optimistic: it reads as Added while the request is in flight.
    expect(screen.getByTestId(`starter-subscribed-${FIRST.newsletterId}`)).toBeInTheDocument();

    act(() => lastCallbacks()?.onError?.());

    expect(screen.getByTestId(`starter-subscribe-${FIRST.newsletterId}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`starter-subscribed-${FIRST.newsletterId}`)).toBeNull();
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: 'error' }) as unknown as never,
    );
    // No confetti for a subscribe that never happened.
    expect(delight).not.toHaveBeenCalled();
  });

  it('passes the newsletter through to materialize', () => {
    render(<OnboardingSuggestions />);
    clickFirstSubscribe();
    expect(materializeMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        newsletterId: FIRST.newsletterId,
        name: FIRST.name,
        domain: FIRST.domain,
      }) as unknown as never,
      expect.anything() as unknown as never,
    );
  });
});
