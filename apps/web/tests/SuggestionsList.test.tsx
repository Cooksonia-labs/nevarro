import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { InboxSuggestion } from '@nevarro/api-client';
import { SuggestionsList } from '../src/components/inbox/SuggestionsList';

function makeSuggestion(overrides: Partial<InboxSuggestion> = {}): InboxSuggestion {
  return {
    id: 'i1',
    subject: 'Deep dive on chips',
    snippet: 'preview',
    receivedAt: new Date().toISOString(),
    state: 'unread',
    kind: 'newsletter',
    sourceUrl: null,
    author: null,
    publishedAt: null,
    folder: null,
    tags: [],
    costCents: null,
    costPerRead: null,
    readTimeSeconds: 300,
    sender: {
      id: 's1',
      fromName: 'Stratechery',
      fromEmail: 's@example.com',
      domain: 'example.com',
      category: null,
    },
    reason: 'Because you keep reading Stratechery',
    ...overrides,
  };
}

const noop = () => {};

function renderList(props: Partial<React.ComponentProps<typeof SuggestionsList>> = {}) {
  return render(
    <SuggestionsList
      suggestions={[]}
      isLoading={false}
      motionEnabled={false}
      onOpen={noop}
      onQuickSave={noop}
      onQuickSnooze={noop}
      onQuickArchive={noop}
      onDismiss={noop}
      {...props}
    />,
  );
}

describe('SuggestionsList', () => {
  it('shows a loading state while fetching', () => {
    renderList({ isLoading: true });
    expect(screen.getByLabelText('Loading suggestions')).toBeInTheDocument();
    expect(screen.queryByTestId('suggestions-list')).not.toBeInTheDocument();
  });

  it('shows the empty state on cold start', () => {
    renderList({ suggestions: [] });
    expect(screen.getByText('No suggestions yet')).toBeInTheDocument();
  });

  it('renders each suggestion with its subject, sender, and reason', () => {
    renderList({ suggestions: [makeSuggestion()] });
    expect(screen.getByTestId('suggestions-list')).toBeInTheDocument();
    expect(screen.getByText('Deep dive on chips')).toBeInTheDocument();
    expect(screen.getByText('Stratechery')).toBeInTheDocument();
    expect(screen.getByTestId('suggestion-reason')).toHaveTextContent(
      'Because you keep reading Stratechery',
    );
  });

  it('opens a suggestion on click and dismisses on the × button', () => {
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    renderList({ suggestions: [makeSuggestion()], onOpen, onDismiss });

    fireEvent.click(screen.getByTestId('suggestion-row-i1'));
    expect(onOpen).toHaveBeenCalledWith('i1');

    fireEvent.click(screen.getByTestId('suggestion-dismiss'));
    expect(onDismiss).toHaveBeenCalledWith('i1');
  });
});
