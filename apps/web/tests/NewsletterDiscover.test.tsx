import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type {
  CatalogSubscription,
  EntitySearchResult,
  NewsletterSearchResult,
  WebNewsletterSearchResponse,
} from '@nevarro/api-client';

const { state } = vi.hoisted(() => ({
  state: {
    data: undefined as NewsletterSearchResult[] | undefined,
    isLoading: false,
    isError: false,
    isFetching: false,
  },
}));

const { webState } = vi.hoisted(() => ({
  webState: {
    data: { configured: true, status: 'ok', results: [] } as WebNewsletterSearchResponse,
    isFetching: false,
  },
}));

const { subsState } = vi.hoisted(() => ({
  subsState: { data: [] as CatalogSubscription[] },
}));

/**
 * Entity search, off by default so every existing test below still renders the
 * newsletter list alone (`EntityResults` returns null with no results).
 *
 * It was previously hard-stubbed to `undefined` with no way to turn it on,
 * which meant nothing anywhere exercised the People/Publications rails through
 * their real owner — and that is precisely the seam the subscribe-state defect
 * lived in.
 */
const { entityState } = vi.hoisted(() => ({
  entityState: { data: undefined as EntitySearchResult[] | undefined },
}));

const { subState } = vi.hoisted(() => ({
  subState: {
    isPending: false,
    variables: undefined as { newsletterId: string } | undefined,
  },
}));

const {
  subscribeMutate,
  unsubscribeMutate,
  createAlertMutate,
  materializeMutate,
  requestNewsletterMutate,
} = vi.hoisted(() => ({
  subscribeMutate: vi.fn(),
  unsubscribeMutate: vi.fn(),
  createAlertMutate: vi.fn(),
  materializeMutate: vi.fn(),
  requestNewsletterMutate: vi.fn(),
}));

vi.mock('@nevarro/hooks', () => ({
  useNewsletterSearch: (query: string) => {
    // Mirror the real hook: disabled (no data) until there's a query.
    if (!query.trim())
      return {
        data: undefined,
        isLoading: false,
        isError: false,
        isFetching: false,
        refetch: vi.fn(),
      };
    return { ...state, refetch: vi.fn() };
  },
  // Live web search is folded into the same list; configurable per test.
  useWebNewsletterSearch: () => ({ data: webState.data, isFetching: webState.isFetching }),
  // Entity-first results are a separate section. Off unless a test opts in —
  // see `entityState`.
  useEntitySearch: () => ({ data: entityState.data }),
  useCatalogSubscriptions: () => ({ data: subsState.data }),
  // Only unsubscribe still goes straight to the search service; subscribing
  // moved behind the Node API's single provisioned route.
  useNewsletterSubscription: () => ({
    unsubscribe: { mutate: unsubscribeMutate, isPending: false },
  }),
  // `variables` matters: the card's disabled state is derived from which row the
  // in-flight mutation is for, not from whether one is in flight at all.
  useSubscribe: () => ({
    mutate: subscribeMutate,
    isPending: subState.isPending,
    variables: subState.variables,
  }),
  useDiscoveryNotifications: () => ({ data: { notifications: [], unreadCount: 0 } }),
  useCreateAlertFollow: () => ({ mutate: createAlertMutate, isPending: false }),
  useRequestNewsletter: () => ({ mutate: requestNewsletterMutate, isPending: false }),
  // The info card fetches its blurb lazily; these tests exercise the catalog
  // fallback, so return no enrichment.
  useNewsletterAbout: () => ({ data: undefined }),
}));

// DiscoverAlerts pulls its own hooks and only renders in the Alerts tab, which
// these search-view tests don't enter — stub it out.
vi.mock('../src/components/inbox/DiscoverAlerts', () => ({
  DiscoverAlerts: () => null,
}));

// Debounce passes the value straight through in tests (fake timers not needed).
vi.mock('../src/lib/use-debounced-value', () => ({
  useDebouncedValue: (v: string) => v,
}));

// The component pulls useToast for request/subscribe feedback; these search-view
// tests don't assert on toasts, so stub it rather than wrap every render in a
// ToastProvider.
vi.mock('../src/lib/toast', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

import { NewsletterDiscover } from '../src/components/inbox/NewsletterDiscover';

/**
 * A card's title links to `/newsletter/:slug` when the catalog publishes a page
 * for that domain, so these renders need a router.
 */
function render(ui: React.ReactElement) {
  const result = rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
  return {
    ...result,
    rerender: (next: React.ReactElement) => result.rerender(<MemoryRouter>{next}</MemoryRouter>),
  };
}

const RESULTS: NewsletterSearchResult[] = [
  {
    id: 'reactnewsletter.com',
    name: 'React Newsletter',
    domain: 'reactnewsletter.com',
    signupUrl: 'https://reactnewsletter.com/',
    provider: 'custom',
    category: 'engineering',
    description: 'A weekly roundup of the best React.js news.',
    score: 1,
    subscribed: false,
    paid: false,
    plans: [],
  },
];

const PAID: NewsletterSearchResult = {
  id: 'stratechery.com',
  name: 'Stratechery',
  domain: 'stratechery.com',
  signupUrl: 'https://stratechery.com/membership/',
  provider: 'passport',
  category: 'tech',
  description: "Ben Thompson's daily analysis.",
  region: 'Global',
  subscribers: 300000,
  hot: true,
  founded: '2013',
  score: 2,
  subscribed: false,
  paid: true,
  plans: [
    {
      label: 'Monthly',
      priceCents: 1500,
      period: 'month',
      url: 'https://stratechery.com/membership/',
    },
    {
      label: 'Annual',
      priceCents: 15000,
      period: 'year',
      url: 'https://stratechery.com/membership/',
    },
  ],
};

describe('NewsletterDiscover', () => {
  beforeEach(() => {
    state.data = undefined;
    state.isLoading = false;
    state.isError = false;
    state.isFetching = false;
    webState.data = { configured: true, status: 'ok', results: [] };
    webState.isFetching = false;
    subsState.data = [];
    entityState.data = undefined;
    subState.isPending = false;
    subState.variables = undefined;
    subscribeMutate.mockClear();
    unsubscribeMutate.mockClear();
    materializeMutate.mockClear();
  });

  it('shows the first-run prompt before any query', () => {
    render(<NewsletterDiscover onClose={() => {}} />);
    expect(screen.getByText('Find your next newsletter')).toBeInTheDocument();
  });

  it('renders ranked results with a subscribe button and signup link', () => {
    state.data = RESULTS;
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });

    expect(screen.getByTestId('discover-results')).toBeInTheDocument();
    expect(screen.getByText('React Newsletter')).toBeInTheDocument();
    expect(screen.getByTestId('discover-subscribe-reactnewsletter.com')).toBeInTheDocument();
    expect(screen.getByTestId('discover-signup-reactnewsletter.com')).toHaveAttribute(
      'href',
      'https://reactnewsletter.com/',
    );
  });

  /**
   * A subscribe in flight must disable its own button and nothing else. The
   * previous `subscribeMutation.isPending || unsubscribe.isPending` fed every
   * card, so one click greyed out the whole list — and since this path has no
   * timeout, a hung request left it that way indefinitely, which reads exactly
   * like "the subscribe buttons don't work".
   */
  it('disables only the row being subscribed, not every row', () => {
    const second: NewsletterSearchResult = {
      ...RESULTS[0]!,
      id: 'othernews.com',
      name: 'Other News',
      domain: 'othernews.com',
    };
    state.data = [RESULTS[0]!, second];
    subState.isPending = true;
    subState.variables = { newsletterId: 'reactnewsletter.com' };

    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'news' } });

    expect(screen.getByTestId('discover-subscribe-reactnewsletter.com')).toBeDisabled();
    expect(screen.getByTestId('discover-subscribe-othernews.com')).toBeEnabled();
  });

  it('keeps the results list mounted during a background refetch (no scroll jump)', () => {
    // Subscribing invalidates the search query → a refetch. With results already
    // cached (isLoading false, isFetching true) the list must stay rendered;
    // swapping it for the loading skeleton was what reset the scroll to the top.
    state.data = RESULTS;
    state.isLoading = false;
    state.isFetching = true;
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });

    expect(screen.getByTestId('discover-results')).toBeInTheDocument();
    expect(screen.getByText('React Newsletter')).toBeInTheDocument();
  });

  it('subscribes on click and shows Subscribed when remembered', () => {
    state.data = RESULTS;
    const { rerender } = render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });

    fireEvent.click(screen.getByTestId('discover-subscribe-reactnewsletter.com'));
    // ONE provisioned call now, carrying the metadata. This was a pair — a
    // browser-direct catalog subscribe plus a Node materialize — which could
    // disagree, and did: the catalog half 404'd for anything outside the curated
    // catalog, so the inbox subscription landed while the catalog row did not.
    // Second arg carries onSuccess/onError — the delight fires on success only.
    expect(subscribeMutate).toHaveBeenCalledWith(
      {
        newsletterId: 'reactnewsletter.com',
        name: 'React Newsletter',
        domain: 'reactnewsletter.com',
        signupUrl: 'https://reactnewsletter.com/',
        category: 'engineering',
      },
      expect.objectContaining({
        onSuccess: expect.any(Function) as unknown,
        onError: expect.any(Function) as unknown,
      }),
    );

    // After memory updates, the result comes back subscribed → toggle flips.
    state.data = [{ ...RESULTS[0]!, subscribed: true }];
    rerender(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('discover-unsubscribe-reactnewsletter.com'));
    expect(unsubscribeMutate).toHaveBeenCalledWith('reactnewsletter.com');
  });

  it('merges web results into the same list and subscribes them with metadata', () => {
    state.data = RESULTS;
    webState.data = {
      configured: true,
      status: 'ok',
      results: [
        {
          id: 'thewebone.com',
          name: 'The Web One',
          domain: 'thewebone.com',
          description: 'A newsletter found on the web',
          url: 'https://thewebone.com/',
        },
      ],
    };
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });

    // Catalog and web sit in one list, both subscribable.
    expect(screen.getByText('React Newsletter')).toBeInTheDocument();
    expect(screen.getByText('The Web One')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('discover-subscribe-thewebone.com'));
    // Identical shape to a catalog result. The client used to branch on
    // `item.source === 'web'` and send a different body — and an ABSENT source
    // read as "catalog", which is exactly what 404'd crawler-discovered
    // publications. Provenance is the server's to decide, not the client's to
    // infer.
    expect(subscribeMutate).toHaveBeenCalledWith(
      expect.objectContaining({ newsletterId: 'thewebone.com', domain: 'thewebone.com' }),
      expect.objectContaining({
        onSuccess: expect.any(Function) as unknown,
        onError: expect.any(Function) as unknown,
      }),
    );
  });

  it('shows a web result as subscribed when it is in the subscriptions list', () => {
    state.data = RESULTS;
    webState.data = {
      configured: true,
      status: 'ok',
      results: [
        {
          id: 'thewebone.com',
          name: 'The Web One',
          domain: 'thewebone.com',
          description: 'A newsletter found on the web',
          url: 'https://thewebone.com/',
        },
      ],
    };
    subsState.data = [
      {
        id: 'thewebone.com',
        name: 'The Web One',
        domain: 'thewebone.com',
        category: 'From the web',
        signupUrl: 'https://thewebone.com/',
      },
    ];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });
    expect(screen.getByTestId('discover-unsubscribe-thewebone.com')).toBeInTheDocument();
  });

  it('shows an empty message when nothing matches', () => {
    state.data = [];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('discover-empty')).toBeInTheDocument();
  });

  it('shows an error state when the service fails', () => {
    state.isError = true;
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });
    expect(screen.getByText('Search is unavailable')).toBeInTheDocument();
  });

  it('notes when the live web search is unavailable', () => {
    state.data = RESULTS; // catalog still answers
    webState.data = { configured: true, status: 'unavailable', results: [] };
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });
    expect(screen.getByTestId('discover-web-unavailable')).toBeInTheDocument();
  });

  it('flags a paid newsletter with its cheapest plan price, and leaves free ones unmarked', () => {
    state.data = [PAID, RESULTS[0]];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'newsletter' },
    });
    // Paid: badge shows the cheapest plan ($15/mo, not the $150/yr annual).
    const badge = screen.getByTestId('discover-paid-stratechery.com');
    expect(badge).toHaveTextContent('$15/mo');
    expect(badge).toHaveAttribute('aria-label', 'Paid newsletter, from $15/mo');
    // Free: no paid badge at all.
    expect(screen.queryByTestId('discover-paid-reactnewsletter.com')).not.toBeInTheDocument();
  });

  it('reveals an info card with the brief and founding year on focus', () => {
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    // No card until the info trigger is engaged.
    expect(screen.queryByTestId('discover-infocard-stratechery.com')).not.toBeInTheDocument();
    fireEvent.focus(screen.getByTestId('discover-info-stratechery.com'));
    const card = screen.getByTestId('discover-infocard-stratechery.com');
    expect(card).toHaveTextContent("Ben Thompson's daily analysis.");
    expect(card).toHaveTextContent('Launched');
    expect(card).toHaveTextContent('2013');
    // Closes on blur.
    fireEvent.blur(screen.getByTestId('discover-info-stratechery.com'));
    expect(screen.queryByTestId('discover-infocard-stratechery.com')).not.toBeInTheDocument();
  });

  it('keeps the info card open across a scroll tick while the anchor is visible', () => {
    // A trailing trackpad-momentum scroll used to close the card while the
    // pointer was still resting on the row — and it could never reopen without
    // fully leaving and re-hovering. Scrolling must reposition, not close.
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    fireEvent.focus(screen.getByTestId('discover-info-stratechery.com'));
    expect(screen.getByTestId('discover-infocard-stratechery.com')).toBeInTheDocument();
    fireEvent.scroll(window);
    expect(screen.getByTestId('discover-infocard-stratechery.com')).toBeInTheDocument();
  });

  it('closes the info card when its anchor scrolls out of view', () => {
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    fireEvent.focus(screen.getByTestId('discover-info-stratechery.com'));
    expect(screen.getByTestId('discover-infocard-stratechery.com')).toBeInTheDocument();
    // Push the anchor row below the viewport, then scroll.
    const anchor = within(screen.getByTestId('discover-results'))
      .getByText('Stratechery')
      .closest('li')!;
    vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({
      top: window.innerHeight + 50,
      bottom: window.innerHeight + 150,
      left: 0,
      right: 320,
      width: 320,
      height: 100,
      x: 0,
      y: window.innerHeight + 50,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.scroll(window);
    expect(screen.queryByTestId('discover-infocard-stratechery.com')).not.toBeInTheDocument();
  });

  it('opens the payment portal for a paid newsletter instead of subscribing instantly', () => {
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    // Clicking Add does NOT subscribe yet — it opens the portal with plan options.
    fireEvent.click(screen.getByTestId('discover-subscribe-stratechery.com'));
    expect(subscribeMutate).not.toHaveBeenCalled();
    const portal = screen.getByTestId('paid-portal');
    expect(portal).toBeInTheDocument();
    expect(screen.getByTestId('paid-plan-0')).toBeInTheDocument();
    expect(screen.getByTestId('paid-plan-1')).toBeInTheDocument();
    // The modal must mount at <body>, not inside the discovery overlay — that
    // overlay's backdrop-filter would otherwise trap the fixed modal and make
    // the click look like it did nothing.
    expect(portal.parentElement).toBe(document.body);
  });

  it('records the chosen plan price when adding a paid newsletter', () => {
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    fireEvent.click(screen.getByTestId('discover-subscribe-stratechery.com'));
    // Pick the annual plan, go and pay, then say so. The confirm does not exist
    // until the handoff has happened — that ordering is the point.
    fireEvent.click(screen.getByTestId('paid-plan-1'));
    fireEvent.click(screen.getByTestId('paid-continue'));
    fireEvent.click(screen.getByTestId('paid-confirm'));
    // BOTH halves of the plan, in the one call. Node stores no billing cycle —
    // `period` is forwarded to the search service's cost tracker, and the bridge
    // sent neither field until 2026-08-21, so routing this through the API would
    // otherwise have silently dropped the plan the portal just recorded.
    expect(subscribeMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        newsletterId: 'stratechery.com',
        costCents: 15000,
        period: 'year',
      }),
      expect.anything(),
    );
    // Portal closes after confirming.
    expect(screen.queryByTestId('paid-portal')).not.toBeInTheDocument();
  });

  it('tells the server the publication charges, not just what this reader paid', () => {
    // The last untested hop of the paid chain, and the one that decides whether
    // the gate is armed at all.
    //
    // `paid` and `costCents` are different facts. `costCents` is a price *this
    // reader picked*; a publication charges whether or not anyone picked one.
    // Only the search catalogue knows the second, so the client has to say — and
    // a first-ever subscribe *creates* the source row, so there is nothing for an
    // offline backfill to have marked. Get this wrong and the worker launches a
    // browser at a paywall.
    //
    // It was accepted by `SubscribeBody`, documented on both union arms, dropped
    // by the route, and never sent by the client. Every hop of that chain now has
    // a test; this is the client's.
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    fireEvent.click(screen.getByTestId('discover-subscribe-stratechery.com'));
    fireEvent.click(screen.getByTestId('paid-continue'));
    fireEvent.click(screen.getByTestId('paid-confirm'));

    expect(subscribeMutate).toHaveBeenCalledWith(
      expect.objectContaining({ newsletterId: 'stratechery.com', paid: true }),
      expect.anything(),
    );
  });

  it('sends it on the already-subscribe route too', () => {
    // The escape hatch skips the handoff, so it is the path most likely to be
    // forgotten — and a reader who already pays still needs the row gated, or
    // the next reader to tap this publication gets a solver pointed at a paywall.
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    fireEvent.click(screen.getByTestId('discover-subscribe-stratechery.com'));
    fireEvent.click(screen.getByTestId('paid-already-subscribed'));

    expect(subscribeMutate).toHaveBeenCalledWith(
      expect.objectContaining({ paid: true }),
      expect.anything(),
    );
  });

  function openPaidPortal() {
    state.data = [PAID];
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), {
      target: { value: 'stratechery' },
    });
    fireEvent.click(screen.getByTestId('discover-subscribe-stratechery.com'));
  }

  it('offers no way to record a purchase that has not happened', () => {
    // The bug this closes. "Continue to pay" opened a tab and recorded nothing,
    // while "Add to my subscriptions ($150/yr)" sat right beneath the price and
    // wrote a priced subscription with no evidence of payment — so a reader
    // could record a paid subscription they had never bought, and one who did
    // buy left no trace. Two halves of one intention, neither aware of the
    // other.
    openPaidPortal();

    expect(screen.getByTestId('paid-continue')).toBeInTheDocument();
    expect(screen.queryByTestId('paid-confirm')).toBeNull();
    // And the old always-present primary is gone for good.
    expect(screen.queryByTestId('paid-add-cost')).toBeNull();
  });

  it('asks for the money only after sending the reader to the publisher', () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    openPaidPortal();

    fireEvent.click(screen.getByTestId('paid-continue'));

    // The selected plan's own checkout URL, which is what a reader needs to
    // land on the right tier rather than the publisher's generic page.
    expect(open).toHaveBeenCalledWith(
      'https://stratechery.com/membership/',
      '_blank',
      'noopener,noreferrer',
    );
    // The sequence advanced: the ask is now here, and the way back out is too.
    expect(screen.getByTestId('paid-confirm')).toBeInTheDocument();
    expect(screen.getByTestId('paid-handed-off')).toBeInTheDocument();
    expect(screen.queryByTestId('paid-continue')).toBeNull();
    expect(subscribeMutate).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('still lets an existing subscriber record what they already pay', () => {
    // Refusing this would be a new dead end in the name of closing an old one:
    // someone who already pays must be able to say so without pretending to buy
    // it again. It is the quietest control in the modal, not the primary.
    openPaidPortal();

    fireEvent.click(screen.getByTestId('paid-already-subscribed'));

    expect(subscribeMutate).toHaveBeenCalledWith(
      // The default plan, monthly — nothing was selected, so nothing is assumed.
      expect.objectContaining({ newsletterId: 'stratechery.com', costCents: 1500 }),
      expect.anything(),
    );
  });

  it('calls onClose from Done', () => {
    const onClose = vi.fn();
    render(<NewsletterDiscover onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('creates an alert for the current query from "Alert me"', () => {
    state.data = RESULTS;
    render(<NewsletterDiscover onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });

    fireEvent.click(screen.getByTestId('discover-alert-me'));
    expect(createAlertMutate).toHaveBeenCalledWith({ query: 'react' }, expect.anything());
  });

  /**
   * A newsletter you can open.
   *
   * `/newsletter/:slug` has existed the whole time — public, pre-rendered, in
   * the sitemap — and nothing in the authed app ever linked to it. The name was
   * dead text and the only way out of a card was the publisher's own site.
   */
  describe('the overview link', () => {
    it('links the name to the publication page when we publish one', () => {
      state.data = RESULTS;
      render(<NewsletterDiscover onClose={() => {}} />);
      fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });

      // `react-newsletter` is the slug the catalog derives from the NAME, while
      // the search result is keyed by domain — which is the whole reason
      // `byDomain` exists.
      expect(screen.getByTestId('discover-overview-reactnewsletter.com')).toHaveAttribute(
        'href',
        '/newsletter/react-newsletter',
      );
    });

    /**
     * Web-leg results (live Substack / Brave) are not in `@nevarro/catalog` by
     * construction, so there is no page to open. The name stays text and the
     * signup link stays the way out — a link to the wrong publication's page
     * would be worse than no link.
     */
    it('leaves a result we publish no page for as plain text', () => {
      state.data = [];
      webState.data = {
        configured: true,
        status: 'ok',
        results: [
          {
            id: 'thewebone.com',
            name: 'The Web One',
            domain: 'thewebone.com',
            description: 'Found on the open web.',
            url: 'https://thewebone.com/',
          },
        ],
      };
      render(<NewsletterDiscover onClose={() => {}} />);
      fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'web' } });

      expect(screen.getByText('The Web One')).toBeInTheDocument();
      expect(screen.queryByTestId('discover-overview-thewebone.com')).not.toBeInTheDocument();
      // ...and the off-site path is still there, so the card is not a dead end.
      expect(screen.getByTestId('discover-signup-thewebone.com')).toBeInTheDocument();
    });

    it('offers the same page from the hover card', async () => {
      state.data = RESULTS;
      render(<NewsletterDiscover onClose={() => {}} />);
      fireEvent.change(screen.getByLabelText('Search newsletters'), { target: { value: 'react' } });

      fireEvent.focus(screen.getByRole('button', { name: /About React Newsletter/i }));
      expect(await screen.findByTestId('info-overview-reactnewsletter.com')).toHaveAttribute(
        'href',
        '/newsletter/react-newsletter',
      );
    });
  });

  it('runs a suggested search when its chip is tapped', () => {
    state.data = RESULTS;
    render(<NewsletterDiscover onClose={() => {}} />);

    const chips = screen.getByTestId('discover-suggestions');
    const chip = within(chips).getByRole('button', { name: 'popular canadian newsletters' });
    fireEvent.click(chip);

    expect(screen.getByLabelText('Search newsletters')).toHaveValue('popular canadian newsletters');
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    // The chip's query actually runs — results render.
    expect(screen.getByTestId('discover-results')).toBeInTheDocument();
  });

  /**
   * The Publications rail, through its real owner.
   *
   * `EntityResults` has its own unit tests, but they hand it a `vi.fn()` — they
   * prove the button calls its prop, not that the prop does anything or that the
   * owner wires it. Both halves of the defect lived in that gap: a publication
   * entity search found but `/discover` did not return has no row in
   * `catalogByDomain`, so the card's only source of `subscribed` is the
   * subscription set, and `NewsletterDiscover` was not passing it.
   */
  describe('the Publications rail', () => {
    const ENTITY_ONLY: EntitySearchResult = {
      id: 'lennysnewsletter.com',
      type: 'publication',
      name: "Lenny's Newsletter",
      description: 'Product, growth and career advice.',
      score: 1,
      topics: ['product'],
      image: '',
      website: '',
      social: [],
      publications: [],
      related: [],
      domain: 'lennysnewsletter.com',
      signupUrl: 'https://lennysnewsletter.com/',
      platform: 'substack',
      category: 'product',
      subscribers: 900000,
      creator: null,
      content: [],
    };

    const subscription = (domain: string): CatalogSubscription => ({
      id: domain,
      name: domain,
      domain,
      category: 'product',
      signupUrl: `https://${domain}/`,
    });

    function search() {
      render(<NewsletterDiscover onClose={() => {}} />);
      fireEvent.change(screen.getByLabelText('Search newsletters'), {
        target: { value: 'lenny' },
      });
    }

    it('subscribes a publication the newsletter search leg never returned', () => {
      entityState.data = [ENTITY_ONLY];
      // Deliberately empty: this publication exists only in entity search, which
      // is the whole point.
      state.data = [];
      search();

      fireEvent.click(screen.getByTestId('entity-subscribe-lennysnewsletter.com'));

      expect(subscribeMutate).toHaveBeenCalledTimes(1);
      expect(subscribeMutate.mock.calls[0]?.[0]).toMatchObject({
        newsletterId: 'lennysnewsletter.com',
        name: "Lenny's Newsletter",
        domain: 'lennysnewsletter.com',
      });
    });

    /**
     * The symptom the maintainer reported: the POST lands, and the card goes on saying
     * "Subscribe" — indistinguishable from a control that does nothing.
     */
    it('shows the card as subscribed once the subscription set carries it', () => {
      entityState.data = [ENTITY_ONLY];
      state.data = [];
      subsState.data = [subscription('lennysnewsletter.com')];
      search();

      expect(screen.getByTestId('entity-subscribed-lennysnewsletter.com')).toBeInTheDocument();
      expect(screen.queryByTestId('entity-subscribe-lennysnewsletter.com')).not.toBeInTheDocument();
    });

    it('leaves a publication the reader does not have on Subscribe', () => {
      entityState.data = [ENTITY_ONLY];
      state.data = [];
      subsState.data = [subscription('someoneelse.com')];
      search();

      expect(screen.getByTestId('entity-subscribe-lennysnewsletter.com')).toBeInTheDocument();
    });
  });
});
