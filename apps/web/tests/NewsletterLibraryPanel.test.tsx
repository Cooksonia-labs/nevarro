import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { SubscriptionListItem } from '@nevarro/api-client';

const { subsState, searchState } = vi.hoisted(() => ({
  searchState: { data: [] as unknown[], isLoading: false, isError: false },
  subsState: {
    data: undefined as { subscriptions: SubscriptionListItem[] } | undefined,
    isLoading: false,
  },
}));

vi.mock('@nevarro/hooks', () => ({
  useSubscriptions: () => subsState,
  // The panel now searches the catalog as well as listing your own.
  useNewsletterSearch: () => searchState,
}));

import { NewsletterLibraryPanel } from '../src/components/stacks/NewsletterLibraryPanel';
import { stackItemInputFor } from '../src/lib/stacks/dnd';

function subscription(overrides: Partial<SubscriptionListItem> = {}): SubscriptionListItem {
  return {
    id: 'sub-1',
    senderId: 'snd-1',
    senderName: 'The Diff',
    senderDomain: 'thediff.co',
    category: 'finance',
    status: 'ACTIVE',
    monthlyCostCents: 0,
    issuesReceivedLast90Days: 10,
    issuesReadLast90Days: 6,
    issuesUnreadLast30Days: 1,
    readRate: 0.6,
    costPerReadCents: null,
    ...overrides,
  };
}

function renderPanel(props: Partial<Parameters<typeof NewsletterLibraryPanel>[0]> = {}) {
  return render(
    <MemoryRouter>
      <NewsletterLibraryPanel {...props} />
    </MemoryRouter>,
  );
}

describe('NewsletterLibraryPanel', () => {
  beforeEach(() => {
    subsState.data = { subscriptions: [subscription()] };
    subsState.isLoading = false;
    searchState.data = [];
    searchState.isLoading = false;
    searchState.isError = false;
  });

  it('lists the newsletters the reader is subscribed to', () => {
    renderPanel();
    expect(screen.getByTestId('library-newsletter-snd-1')).toBeInTheDocument();
    expect(screen.getByText('The Diff')).toBeInTheDocument();
  });

  it('offers a click fallback that adds without a drag', () => {
    // Drag must never be the only route in — it is unavailable to a
    // keyboard-only reader who does not know the lift key, and awkward on touch.
    const onAdd = vi.fn();
    renderPanel({ onAdd });

    fireEvent.click(screen.getByTestId('library-add-snd-1'));

    expect(onAdd).toHaveBeenCalledWith({
      domain: 'thediff.co',
      name: 'The Diff',
      senderId: 'snd-1',
      category: 'finance',
    });
  });

  it('removes what the stack already holds, rather than dimming it', () => {
    // The panel is a list of what you could still add. A row you have already
    // used is finished work sitting in the way, so it goes — which also means
    // everything left is, by construction, something you have not added yet.
    renderPanel({ excludeDomains: ['TheDiff.CO'], onAdd: vi.fn() });

    expect(screen.queryByTestId('library-newsletter-snd-1')).toBeNull();
    expect(screen.queryByTestId('library-add-snd-1')).toBeNull();
    expect(screen.queryByRole('button', { name: /Drag The Diff/ })).toBeNull();
  });

  it('says so when everything you read is already in the stack', () => {
    // Distinct from "you have no newsletters": this is a success, and the next
    // step is the search box, not Discover.
    renderPanel({ excludeDomains: ['thediff.co'] });
    expect(screen.getByTestId('stack-panel-empty')).toHaveTextContent(
      /already in this stack. Search above/i,
    );
  });

  it('searches the whole catalog, not just what you subscribe to', async () => {
    searchState.data = [
      {
        id: 'cat-1',
        name: 'Money Stuff',
        domain: 'bloomberg.com',
        signupUrl: 'https://bloomberg.com/money-stuff',
        provider: 'bloomberg',
        category: 'finance',
        description: 'Matt Levine on markets',
        region: 'Global',
        subscribers: 100000,
        hot: true,
      },
    ];
    const onAdd = vi.fn();
    renderPanel({ onAdd });

    fireEvent.change(screen.getByTestId('stack-panel-search'), { target: { value: 'money' } });

    const row = await screen.findByTestId('catalog-newsletter-bloomberg.com');
    expect(row).toBeInTheDocument();
    // A catalog result is not something you are subscribed to — the point of
    // the search is that a stack is not limited to what you already read.
    expect(screen.queryByTestId('library-newsletter-snd-1')).toBeNull();

    fireEvent.click(screen.getByTestId('catalog-add-bloomberg.com'));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'bloomberg.com', name: 'Money Stuff' }),
    );
  });

  it('does not offer a search result the stack already holds', async () => {
    searchState.data = [
      {
        id: 'cat-1',
        name: 'The Diff',
        domain: 'thediff.co',
        signupUrl: 'https://thediff.co',
        provider: 'substack',
        category: 'finance',
        description: '',
        region: 'Global',
        subscribers: 1000,
        hot: false,
      },
    ];
    renderPanel({ excludeDomains: ['thediff.co'] });

    fireEvent.change(screen.getByTestId('stack-panel-search'), { target: { value: 'diff' } });

    expect(await screen.findByTestId('stack-panel-no-results')).toBeInTheDocument();
    expect(screen.queryByTestId('catalog-newsletter-thediff.co')).toBeNull();
  });

  it('points a reader with no subscriptions at search and Discover', () => {
    subsState.data = { subscriptions: [] };
    renderPanel();
    expect(screen.getByTestId('stack-panel-empty')).toHaveTextContent(/search above/i);
    expect(screen.getByRole('link', { name: /browse Discover/i })).toHaveAttribute(
      'href',
      '/home?space=discover',
    );
  });
});

describe('stackItemInputFor', () => {
  it('omits fields the subscriptions list does not carry, rather than nulling them', () => {
    // The add is an upsert keyed on (stackId, domain). Sending `description:
    // null` for a domain some earlier add described would clobber that fact;
    // omitting the key leaves it alone.
    const input = stackItemInputFor(subscription({ category: null }));
    expect(input).toEqual({ domain: 'thediff.co', name: 'The Diff', senderId: 'snd-1' });
    expect('category' in input).toBe(false);
    expect('description' in input).toBe(false);
  });
});
