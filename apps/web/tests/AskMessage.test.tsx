import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AskMessageDto } from '@nevarro/api-client';
import { AskMessage, AskStreamingMessage } from '../src/components/ask/AskMessage';

function renderIn(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

function assistant(over: Partial<AskMessageDto> = {}): AskMessageDto {
  return {
    id: 'm1',
    role: 'assistant',
    content: '',
    citations: [],
    createdAt: new Date().toISOString(),
    ...over,
  };
}

const citation = {
  issueId: 'i1',
  subject: 'Inflation update',
  senderId: 's1',
  senderName: 'Market Notes',
  snippet: 'snip',
  kind: 'issue' as const,
};

describe('AskMessage', () => {
  /**
   * This line used to render for *any* empty assistant turn. A greeting
   * retrieves nothing, so it announced a find and then showed an empty list.
   */
  it('does not claim to have found newsletters when there are no citations', () => {
    renderIn(<AskMessage message={assistant()} />);
    expect(screen.queryByText(/what I found in your newsletters/i)).not.toBeInTheDocument();
  });

  it('still introduces the citations when there are some', () => {
    renderIn(<AskMessage message={assistant({ citations: [citation] })} />);
    expect(screen.getByText(/what I found in your newsletters/i)).toBeInTheDocument();
  });

  it('renders the answer text when there is one', () => {
    renderIn(<AskMessage message={assistant({ content: 'Rates rose [1].' })} />);
    expect(screen.getByText('Rates rose [1].')).toBeInTheDocument();
    expect(screen.queryByText(/what I found in your newsletters/i)).not.toBeInTheDocument();
  });
});

describe('AskStreamingMessage', () => {
  // Small talk skips retrieval entirely, so this placeholder would be a lie.
  it('says "One moment" rather than claiming to read newsletters on small talk', () => {
    renderIn(<AskStreamingMessage text="" citations={[]} warming={null} kind="social" />);
    expect(screen.getByText('One moment…')).toBeInTheDocument();
    expect(screen.queryByText('Reading your newsletters…')).not.toBeInTheDocument();
  });

  it('still says it is reading newsletters on a content turn', () => {
    renderIn(<AskStreamingMessage text="" citations={[]} warming={null} kind="content" />);
    expect(screen.getByText('Reading your newsletters…')).toBeInTheDocument();
  });

  // An API that predates the field sends no kind; the client defaults it.
  it('defaults to the content placeholder when kind is omitted', () => {
    renderIn(<AskStreamingMessage text="" citations={[]} warming={null} />);
    expect(screen.getByText('Reading your newsletters…')).toBeInTheDocument();
  });

  it('prefers the warming note over either placeholder', () => {
    renderIn(
      <AskStreamingMessage text="" citations={[]} warming="Ask is warming up." kind="social" />,
    );
    expect(screen.getByText('Ask is warming up.')).toBeInTheDocument();
    expect(screen.queryByText('One moment…')).not.toBeInTheDocument();
  });
});
