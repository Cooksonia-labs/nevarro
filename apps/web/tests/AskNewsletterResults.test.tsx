import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import userEvent from '@testing-library/user-event';
import type * as HooksModule from '@nevarro/hooks';
import type { AskCitation, CitationNewsletter } from '@nevarro/api-client';

/**
 * Discover results in the Ask panel.
 *
 * The point of the feature is that asking the assistant and browsing Discover
 * are the same question, so these assert the reader gets a real card with a
 * working subscribe — not a chip that only links out — and that the two
 * surfaces share one subscribe path rather than growing a second one.
 */
const { subscribeApi } = vi.hoisted(() => ({
  subscribeApi: {
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
    pendingId: null as string | null,
    portalItem: null as unknown,
    confirmPaid: vi.fn(),
    closePortal: vi.fn(),
  },
}));

vi.mock('../src/lib/discover/use-discover-subscribe', () => ({
  useDiscoverSubscribe: () => subscribeApi,
}));

// Only the live-subscriptions query is faked; everything else in the hooks
// package (ApiProvider, createQueryClient) stays real so the card renders for
// real.
const { liveSubscriptions } = vi.hoisted(() => ({
  liveSubscriptions: { data: undefined as { id: string }[] | undefined },
}));
vi.mock('@nevarro/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof HooksModule>()),
  useCatalogSubscriptions: () => liveSubscriptions,
}));

const { AskCitations } = await import('../src/components/ask/AskCitations');

function newsletter(over: Partial<CitationNewsletter> = {}): CitationNewsletter {
  return {
    id: 'cooking-weekly',
    name: 'Cooking Weekly',
    domain: 'cookingweekly.test',
    description: 'Recipes and technique, every Thursday.',
    signupUrl: 'https://cookingweekly.test/subscribe',
    subscribed: false,
    paid: false,
    plans: [],
    source: 'catalog',
    category: 'food',
    subscribers: 120_000,
    ...over,
  };
}

function citation(over: Partial<AskCitation> = {}): AskCitation {
  return {
    issueId: '',
    subject: 'Cooking Weekly',
    senderId: 'cooking-weekly',
    senderName: 'cookingweekly.test',
    snippet: 'Recipes and technique, every Thursday.',
    kind: 'newsletter',
    newsletter: newsletter(),
    ...over,
  };
}

/**
 * `DiscoverCard` renders `NewsletterInfoCard`, which reaches for the API client
 * — so the card needs the same providers the app gives it. Wrapping is truer
 * than stubbing the info card: it means these tests render the real card the
 * Discover space renders, which is the property under test.
 */
function renderCitations(citations: AskCitation[]) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={{} as never}>
        <AskCitations citations={citations} />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  subscribeApi.subscribe.mockClear();
  subscribeApi.unsubscribe.mockClear();
  subscribeApi.pendingId = null;
  liveSubscriptions.data = undefined;
});

describe('Discover results in the Ask panel', () => {
  it('renders a newsletter citation as a real card, not a chip', () => {
    renderCitations([citation()]);
    expect(screen.getByRole('list', { name: 'Newsletters found' })).toBeInTheDocument();
    expect(screen.getByText('Cooking Weekly')).toBeInTheDocument();
    expect(screen.getByText('Recipes and technique, every Thursday.')).toBeInTheDocument();
    // The reader-count and category the catalog knows — the whole reason for
    // preferring it over the edition index.
    expect(screen.getByText(/120k readers/i)).toBeInTheDocument();
    expect(screen.getByText('food')).toBeInTheDocument();
  });

  it('subscribes through the shared Discover path', async () => {
    renderCitations([citation()]);
    await userEvent.click(screen.getByTestId('discover-subscribe-cooking-weekly'));
    // Not a bespoke mutation — the same hook the Discover space uses, so the
    // paid portal, the celebration and the failure toast all come along.
    expect(subscribeApi.subscribe).toHaveBeenCalledTimes(1);
    expect(subscribeApi.subscribe.mock.calls[0]![0]).toMatchObject({ id: 'cooking-weekly' });
  });

  it('shows an already-subscribed newsletter as subscribed', () => {
    renderCitations([citation({ newsletter: newsletter({ subscribed: true }) })]);
    expect(screen.getByTestId('discover-unsubscribe-cooking-weekly')).toBeInTheDocument();
    expect(screen.queryByTestId('discover-subscribe-cooking-weekly')).not.toBeInTheDocument();
  });

  it('says what a paid newsletter costs before the reader clicks', () => {
    renderCitations([
      citation({
        newsletter: newsletter({
          paid: true,
          plans: [{ label: 'Monthly', priceCents: 1500, period: 'month', url: null }],
        }),
      }),
    ]);
    expect(screen.getByTestId('discover-paid-cooking-weekly')).toHaveTextContent('$15');
  });

  it('greys only the row that is mid-flight', () => {
    subscribeApi.pendingId = 'cooking-weekly';
    renderCitations([
      citation(),
      citation({ newsletter: newsletter({ id: 'other', name: 'Other' }) }),
    ]);
    expect(screen.getByTestId('discover-subscribe-cooking-weekly')).toBeDisabled();
    expect(screen.getByTestId('discover-subscribe-other')).not.toBeDisabled();
  });

  it('reflects a subscription made since the answer was generated', () => {
    // The citation is a snapshot persisted with the message, so it goes on
    // saying `subscribed: false` forever. Without the live overlay the reader
    // subscribes, the row really lands in the database, and the button never
    // changes — indistinguishable from an inert control.
    liveSubscriptions.data = [{ id: 'cooking-weekly' }];
    renderCitations([citation({ newsletter: newsletter({ subscribed: false }) })]);
    expect(screen.getByTestId('discover-unsubscribe-cooking-weekly')).toBeInTheDocument();
  });

  it('trusts the stored snapshot until the live answer arrives', () => {
    // Undefined means "not loaded yet", not "subscribed to nothing" — flashing
    // Subscribe over an already-subscribed row would invite a duplicate.
    liveSubscriptions.data = undefined;
    renderCitations([citation({ newsletter: newsletter({ subscribed: true }) })]);
    expect(screen.getByTestId('discover-unsubscribe-cooking-weekly')).toBeInTheDocument();
  });

  it('falls back to citation chips when there are no catalog facts', () => {
    // The edition-index fallback carries no `newsletter` payload; a chip is all
    // that can honestly be rendered for it.
    renderCitations([
      {
        issueId: 'iss1',
        subject: 'A real edition',
        senderId: 's1',
        senderName: 'Some Letter',
        snippet: 'text',
        kind: 'issue',
      },
    ]);
    expect(screen.getByRole('list', { name: 'Sources' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Newsletters found' })).not.toBeInTheDocument();
  });

  it('renders nothing when there are no citations at all', () => {
    const { container } = renderCitations([]);
    expect(container).toBeEmptyDOMElement();
  });
});
