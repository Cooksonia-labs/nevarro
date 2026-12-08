import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EntitySearchResult } from '@nevarro/api-client';
import type { DiscoverItem } from '../src/lib/discover/merge';

// Stub the logo (it fetches a favicon) and the search hook (data injected below).
vi.mock('../src/components/inbox/NewsletterLogo', () => ({
  NewsletterLogo: () => null,
}));

let entityData: EntitySearchResult[] | undefined;
vi.mock('@nevarro/hooks', () => ({
  useEntitySearch: () => ({ data: entityData }),
}));

import { EntityResults, toDiscoverItem } from '../src/components/inbox/EntityResults';

/** A person card is a `<Link>` to `/creator/:id`, so these need a router. */
function render(ui: React.ReactElement) {
  return rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
}

function creator(over: Partial<EntitySearchResult> = {}): EntitySearchResult {
  return {
    id: 'codie-sanchez',
    type: 'creator',
    name: 'Codie Sanchez',
    description: 'Contrarian investing',
    score: 1,
    topics: ['business'],
    image: 'https://img/codie.jpg',
    website: '',
    social: [{ platform: 'twitter', url: 'https://x.com/c' }],
    publications: [
      {
        id: 'grow.com',
        name: 'Grow Getters',
        domain: 'grow.com',
        signupUrl: 'https://grow.com/',
        platform: 'substack',
        subscribers: 1000,
      },
    ],
    related: [{ id: 'naval', type: 'creator', name: 'Naval' }],
    domain: '',
    signupUrl: '',
    platform: '',
    category: '',
    subscribers: 0,
    creator: null,
    content: [
      {
        id: 'grow.com/p/1',
        title: 'Picking Your Niche',
        summary: '',
        url: 'https://grow.com/p/1',
        publishedAt: '2020-12-17',
      },
    ],
    ...over,
  };
}

function publication(over: Partial<EntitySearchResult> = {}): EntitySearchResult {
  return {
    ...creator(),
    type: 'publication',
    id: 'grow.com',
    name: 'Grow Getters',
    domain: 'grow.com',
    signupUrl: 'https://grow.com/',
    subscribers: 5000,
    creator: { id: 'codie-sanchez', type: 'creator', name: 'Codie Sanchez' },
    publications: [],
    related: [],
    social: [],
    ...over,
  };
}

function catalogItem(over: Partial<DiscoverItem> = {}): DiscoverItem {
  return {
    id: 'grow.com',
    name: 'Grow Getters',
    domain: 'grow.com',
    description: '',
    source: 'catalog',
    signupUrl: 'https://grow.com/',
    subscribed: false,
    paid: false,
    plans: [],
    ...over,
  };
}

describe('EntityResults', () => {
  it('renders nothing without a query or results', () => {
    entityData = [];
    const { container } = render(<EntityResults query="" />);
    expect(container.firstChild).toBeNull();
  });

  it('renders creators and publications in separate rails', () => {
    entityData = [creator(), publication()];
    render(<EntityResults query="Codie" />);
    expect(screen.getByRole('list', { name: 'People' })).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Publications' })).toBeTruthy();
    expect(screen.getByText('Codie Sanchez')).toBeTruthy();
    expect(screen.getByText('Grow Getters')).toBeTruthy();
  });

  it('omits a rail entirely when that type has no results', () => {
    entityData = [publication()];
    render(<EntityResults query="Grow" />);
    expect(screen.queryByRole('list', { name: 'People' })).toBeNull();
    expect(screen.getByRole('list', { name: 'Publications' })).toBeTruthy();
  });

  /**
   * The whole point of the change. Previously the only clickable publication
   * was a chip inside a creator card that opened the publisher's signup page in
   * a new tab with no alias, no Subscription row and no server call.
   */
  describe('never links out to a publisher', () => {
    /**
     * The rule is "never send the reader to a publisher's signup", not "no
     * anchors". `expect(querySelectorAll('a')).toHaveLength(0)` was a proxy for
     * it, and a proxy that forbids in-app navigation too — the person card is
     * now a `<Link>` to `/creator/:id`. Assert the thing itself: every anchor
     * that exists is an internal route, and none opens a new tab.
     */
    it('has no link out to a publisher on any card', () => {
      entityData = [creator(), publication()];
      const { container } = render(<EntityResults query="Codie" />);
      expect(container.querySelectorAll('a[target="_blank"]')).toHaveLength(0);
      for (const a of container.querySelectorAll('a')) {
        expect(a.getAttribute('href')).toMatch(/^\//);
      }
    });

    it('subscribes in place instead', () => {
      const onSubscribe = vi.fn();
      entityData = [publication()];
      render(<EntityResults query="Grow" onSubscribe={onSubscribe} />);

      fireEvent.click(screen.getByTestId('entity-subscribe-grow.com'));
      expect(onSubscribe).toHaveBeenCalledTimes(1);
      expect(onSubscribe.mock.calls[0]?.[0]).toMatchObject({
        id: 'grow.com',
        name: 'Grow Getters',
        domain: 'grow.com',
      });
    });

    it('opens the creator’s own page rather than re-running their name', () => {
      entityData = [creator()];
      render(<EntityResults query="Codie" />);

      expect(screen.getByTestId('entity-creator-codie-sanchez')).toHaveAttribute(
        'href',
        '/creator/codie-sanchez',
      );
    });
  });

  describe('catalog join', () => {
    it('renders an already-subscribed publication as subscribed, with no button', () => {
      entityData = [publication()];
      render(
        <EntityResults
          query="Grow"
          onSubscribe={vi.fn()}
          catalogByDomain={new Map([['grow.com', catalogItem({ subscribed: true })]])}
        />,
      );
      expect(screen.getByTestId('entity-subscribed-grow.com')).toBeTruthy();
      expect(screen.queryByTestId('entity-subscribe-grow.com')).toBeNull();
    });

    /**
     * A paid publication must reach the price portal, not the subscribe path —
     * the worker refuses a paid source before opening a browser, so subscribing
     * straight through would be a dead end the reader never sees explained.
     */
    it('labels a paid publication for the price portal', () => {
      entityData = [publication()];
      render(
        <EntityResults
          query="Grow"
          onSubscribe={vi.fn()}
          catalogByDomain={
            new Map([
              [
                'grow.com',
                catalogItem({
                  paid: true,
                  plans: [
                    {
                      label: 'Monthly',
                      priceCents: 1000,
                      period: 'month',
                      url: 'https://grow.com/',
                    },
                  ],
                }),
              ],
            ])
          }
        />,
      );
      expect(screen.getByTestId('entity-subscribe-grow.com').textContent).toBe('See plans');
    });

    /**
     * The defect this file could not see.
     *
     * Entity search resolves publications the newsletter search legs miss, so
     * `catalogByDomain` has no row for them — and the fallback in
     * `toDiscoverItem` used to hardcode `subscribed: false`. The POST landed,
     * the reader was subscribed, and the card went back to saying "Subscribe"
     * forever, which is indistinguishable from a button that does nothing.
     */
    it('renders an entity-only publication as subscribed from the subscription set', () => {
      entityData = [publication()];
      render(
        <EntityResults
          query="Grow"
          onSubscribe={vi.fn()}
          catalogByDomain={new Map()}
          subscribedDomains={new Set(['grow.com'])}
        />,
      );
      expect(screen.getByTestId('entity-subscribed-grow.com')).toBeTruthy();
      expect(screen.queryByTestId('entity-subscribe-grow.com')).toBeNull();
    });

    it('still offers Subscribe for a publication the reader does not have', () => {
      entityData = [publication()];
      render(
        <EntityResults
          query="Grow"
          onSubscribe={vi.fn()}
          catalogByDomain={new Map()}
          subscribedDomains={new Set(['somethingelse.com'])}
        />,
      );
      expect(screen.getByTestId('entity-subscribe-grow.com')).toBeTruthy();
      expect(screen.queryByTestId('entity-subscribed-grow.com')).toBeNull();
    });

    it('marks only the in-flight row as pending', () => {
      entityData = [
        publication(),
        publication({ id: 'other.com', domain: 'other.com', name: 'Other' }),
      ];
      render(<EntityResults query="a" onSubscribe={vi.fn()} pendingId="grow.com" />);
      expect(screen.getByTestId('entity-subscribe-grow.com').textContent).toBe('Adding…');
      expect(screen.getByTestId('entity-subscribe-other.com').textContent).toBe('Subscribe');
    });
  });
});

describe('toDiscoverItem', () => {
  it('prefers the catalog row, the only source of paid/plans/subscribed', () => {
    const catalog = catalogItem({ paid: true, subscribed: true });
    expect(toDiscoverItem(publication(), new Map([['grow.com', catalog]]))).toBe(catalog);
  });

  it('falls back to the entity so an uncatalogued publication still subscribes', () => {
    const item = toDiscoverItem(publication(), new Map());
    expect(item).toMatchObject({
      id: 'grow.com',
      domain: 'grow.com',
      paid: false,
      subscribed: false,
    });
  });

  /**
   * The search service defaults `signupUrl` to `''`, and the subscribe body
   * validates `z.string().url()` — a falsy one has to stay falsy so the owner's
   * handler omits it rather than sending an empty string and 400ing.
   */
  it('keeps an absent signupUrl falsy rather than inventing one', () => {
    expect(toDiscoverItem(publication({ signupUrl: '' }), new Map()).signupUrl).toBe('');
  });

  it('reads subscribed off the subscription set when the catalog has no row', () => {
    expect(toDiscoverItem(publication(), new Map(), new Set(['grow.com'])).subscribed).toBe(true);
    expect(toDiscoverItem(publication(), new Map(), new Set()).subscribed).toBe(false);
  });

  /**
   * `Publication.id` is the domain server-side, so the two keys agree — but only
   * by construction. A persisted entity row with a blank domain would otherwise
   * answer "not subscribed" for a publication the reader has.
   */
  it('matches on the entity id as well as the domain', () => {
    const entity = publication({ id: 'grow.com', domain: '' });
    expect(toDiscoverItem(entity, new Map(), new Set(['grow.com'])).subscribed).toBe(true);
  });

  it('is not subscribed when no set is supplied at all', () => {
    expect(toDiscoverItem(publication(), new Map()).subscribed).toBe(false);
  });
});
