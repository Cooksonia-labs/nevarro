import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { IssueBodyState, IssueListItem } from '@nevarro/api-client';
import { UpNextQueue } from '../src/components/home/UpNextQueue';
import { compactLengthText, issueLength } from '../src/components/home/home-format';

/**
 * One rule, held from two directions: **no surface may advertise a read time
 * for a body that is not the article.**
 *
 * The bug this guards was not a wrong number. `readTimeSeconds` was 30 — a
 * correct measurement of the stored body — and the card rendered "1 min read"
 * over two sentences, because the feed's `<description>` excerpt *was* the
 * stored body and nothing at the call site could tell. So these tests keep
 * `readTimeSeconds` populated in the excerpt cases on purpose. A fixture that
 * also nulled it would pass whether or not `bodyState` is consulted, which is
 * the shape of a test that proves nothing.
 */
function item(over: Partial<IssueListItem> = {}): IssueListItem {
  return {
    id: 'i1',
    subject: "Your product didn't get worse",
    snippet: 'Customers still like your product and keep renewing.',
    receivedAt: '2026-09-07T09:00:00.000Z',
    state: 'unread',
    kind: 'newsletter',
    sourceUrl: 'https://sidebar.io/posts/your-product-didnt-get-worse',
    author: null,
    publishedAt: null,
    folder: null,
    tags: [],
    costCents: null,
    costPerRead: null,
    // Deliberately present and deliberately the 30s floor: this is exactly the
    // production row that shipped "1 min read".
    readTimeSeconds: 30,
    bodyState: 'EXCERPT_ONLY',
    sender: {
      id: 's1',
      fromName: 'Sidebar',
      fromEmail: 'hello@sidebar.io',
      domain: 'sidebar.io',
      category: 'design',
    },
    ...over,
  };
}

function renderQueue(items: IssueListItem[]) {
  return render(<UpNextQueue items={items} onOpen={vi.fn()} onFindMore={vi.fn()} />);
}

describe('issueLength', () => {
  const cases: Array<[IssueBodyState, 'read' | 'link' | 'nothing']> = [
    ['FEED_FULL', 'read'],
    ['HYDRATED', 'read'],
    ['EXCERPT_ONLY', 'link'],
    ['PENDING', 'nothing'],
  ];

  it.each(cases)('%s → %s', (bodyState, expected) => {
    const length = issueLength(item({ bodyState, readTimeSeconds: 300 }));
    if (expected === 'nothing') {
      expect(length).toBeNull();
      return;
    }
    expect(length?.kind).toBe(expected);
  });

  it('names the publisher on a link, not a duration', () => {
    expect(issueLength(item())).toEqual({ kind: 'link', label: 'sidebar.io' });
  });

  it('falls back to the sender domain when sourceUrl is unusable', () => {
    expect(issueLength(item({ sourceUrl: 'not a url' }))?.label).toBe('sidebar.io');
  });

  it('strips www so the chip reads as a publication', () => {
    expect(issueLength(item({ sourceUrl: 'https://www.sidebar.io/x' }))?.label).toBe('sidebar.io');
  });

  it('says nothing when the read time is unknown and the body is whole', () => {
    expect(issueLength(item({ bodyState: 'FEED_FULL', readTimeSeconds: null }))).toBeNull();
  });

  it('compact rows say "Link", not a duration', () => {
    expect(compactLengthText(item())).toBe('Link');
    expect(compactLengthText(item({ bodyState: 'HYDRATED', readTimeSeconds: 300 }))).toBe('5 min');
    expect(compactLengthText(item({ bodyState: 'PENDING' }))).toBeNull();
  });
});

describe('Up next cards', () => {
  it('renders no read time for an excerpt-only edition', () => {
    renderQueue([item()]);
    // Scoped to the whole rail on purpose: the claim is that the string appears
    // nowhere, not that one particular element omits it.
    expect(screen.queryByText(/min read/i)).toBeNull();
    expect(screen.queryByText(/\bmin\b/i)).toBeNull();
    expect(screen.getByText('sidebar.io')).toBeInTheDocument();
  });

  it('renders no read time while hydration is still pending', () => {
    renderQueue([item({ bodyState: 'PENDING' })]);
    expect(screen.queryByText(/min/i)).toBeNull();
    // And no half-finished link chip either — PENDING claims nothing at all.
    expect(screen.queryByText('sidebar.io')).toBeNull();
  });

  it('still renders a read time when we hold the whole article', () => {
    renderQueue([item({ bodyState: 'HYDRATED', readTimeSeconds: 420 })]);
    expect(screen.getByText(/7 min/)).toBeInTheDocument();
  });

  it('renders a read time for an edition whose feed was full to begin with', () => {
    renderQueue([item({ bodyState: 'FEED_FULL', readTimeSeconds: 360 })]);
    expect(screen.getByText(/6 min/)).toBeInTheDocument();
  });

  it('a mixed rail shows each card only what its own state allows', () => {
    renderQueue([
      item({ id: 'a', bodyState: 'EXCERPT_ONLY' }),
      item({ id: 'b', bodyState: 'HYDRATED', readTimeSeconds: 420 }),
    ]);
    // Exactly one read time across the rail, and it belongs to the hydrated card.
    expect(screen.getAllByText(/min/).length).toBe(1);
    expect(screen.getByText(/7 min/)).toBeInTheDocument();
  });
});
