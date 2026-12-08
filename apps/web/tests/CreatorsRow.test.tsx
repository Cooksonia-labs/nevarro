import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EntitySearchResult } from '@nevarro/api-client';
import { CreatorsRow } from '../src/components/discover/CreatorsRow';

/** The cards are `<Link>`s to `/creator/:id`, so they need a router. */
function renderRow(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

/**
 * The creators strip at the top of Discover. The cases that matter are the ones
 * driven by real catalog shape: creators usually carry **no image**, sometimes
 * write several publications, and sometimes carry no readership figure.
 */

function creator(over: Partial<EntitySearchResult> = {}): EntitySearchResult {
  return {
    id: 'ben-thompson',
    type: 'creator',
    name: 'Ben Thompson',
    description: '',
    score: 100_000,
    topics: [],
    image: '',
    website: '',
    social: [],
    publications: [
      {
        id: 'stratechery.com',
        name: 'Stratechery',
        domain: 'stratechery.com',
        signupUrl: 'https://stratechery.com/',
        platform: 'substack',
        subscribers: 100_000,
      },
    ],
    related: [],
    content: [],
    domain: '',
    signupUrl: '',
    platform: '',
    category: '',
    subscribers: 0,
    creator: null,
    ...over,
  } as EntitySearchResult;
}

describe('CreatorsRow', () => {
  it('renders a card per creator with their lead publication and readership', () => {
    renderRow(<CreatorsRow creators={[creator()]} />);
    expect(screen.getByText('Ben Thompson')).toBeInTheDocument();
    expect(screen.getByText('Stratechery · 100k readers')).toBeInTheDocument();
  });

  it('falls back to an initials monogram when the creator has no image', () => {
    renderRow(<CreatorsRow creators={[creator()]} />);
    // No photo in the catalog — the card must still show a face, not a gap.
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('BT')).toBeInTheDocument();
  });

  it('uses the creator photo when the catalog has one', () => {
    renderRow(<CreatorsRow creators={[creator({ image: 'https://cdn.example/ben.jpg' })]} />);
    expect(screen.getByRole('presentation')).toHaveAttribute('src', 'https://cdn.example/ben.jpg');
  });

  it('counts publications instead of naming one when a creator writes several', () => {
    const multi = creator({
      publications: [
        ...creator().publications,
        {
          id: 'other.com',
          name: 'Other',
          domain: 'other.com',
          signupUrl: 'https://other.com/',
          platform: 'substack',
          subscribers: 10,
        },
      ],
    });
    renderRow(<CreatorsRow creators={[multi]} />);
    expect(screen.getByText('2 newsletters')).toBeInTheDocument();
  });

  it('omits the readership clause when the catalog has no figure', () => {
    const noReaders = creator({
      publications: [{ ...creator().publications[0]!, subscribers: 0 }],
    });
    renderRow(<CreatorsRow creators={[noReaders]} />);
    expect(screen.getByText('Stratechery')).toBeInTheDocument();
    expect(screen.queryByText(/readers/)).not.toBeInTheDocument();
  });

  /**
   * The card used to re-run the creator's name as the Discover query. It now
   * opens their page, which is the only surface that can show the bio, socials
   * and recent posts `/creators/popular` was already returning for this row.
   */
  it('links to the creator page, carrying the name for the id-miss fallback', () => {
    renderRow(<CreatorsRow creators={[creator()]} />);
    const link = screen.getByRole('link', { name: /Ben Thompson/ });
    expect(link).toHaveAttribute('href', '/creator/ben-thompson');
  });

  it('renders nothing at all when there are no creators', () => {
    const { container } = renderRow(<CreatorsRow creators={[]} />);
    // Not an empty-state panel — the newsletters below carry the space.
    expect(container).toBeEmptyDOMElement();
  });

  it('still renders the section while loading, so the row does not pop in', () => {
    const { container } = renderRow(<CreatorsRow creators={[]} loading />);
    expect(container).not.toBeEmptyDOMElement();
    expect(screen.getByText('Creators')).toBeInTheDocument();
  });
});
