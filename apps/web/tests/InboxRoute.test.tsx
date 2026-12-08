import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { InboxRoute, deepLinkedIssueId } from '../src/pages/Inbox';

// The decision is a pure function so the exhaustive cases cost nothing and
// don't need the inbox's five queries mounted.
describe('deepLinkedIssueId', () => {
  const params = (qs: string) => new URLSearchParams(qs);

  it('reads the extension spelling', () => {
    expect(deepLinkedIssueId(params('issue=abc123'))).toBe('abc123');
  });

  // The daily digest's older spelling. Accepted, never emitted.
  it('reads the digest spelling', () => {
    expect(deepLinkedIssueId(params('issueId=abc123'))).toBe('abc123');
  });

  it('prefers the canonical spelling when both are present', () => {
    expect(deepLinkedIssueId(params('issue=new&issueId=old'))).toBe('new');
  });

  it('is null when no issue is named', () => {
    expect(deepLinkedIssueId(params(''))).toBeNull();
  });

  // These have their own separate handling (or none yet); sweeping them into
  // the redirect would send a sender filter to the reader as an issue id.
  it('ignores unrelated params', () => {
    expect(deepLinkedIssueId(params('sender=s1&gmail_import=done'))).toBeNull();
  });

  it('treats an empty value as absent', () => {
    expect(deepLinkedIssueId(params('issue='))).toBeNull();
    expect(deepLinkedIssueId(params('issue=%20%20'))).toBeNull();
  });
});

// One integration case per spelling, proving the redirect actually navigates —
// `InboxPage` never mounts on these paths, so no API mocks are needed.
describe('InboxRoute', () => {
  function renderAt(path: string) {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/inbox" element={<InboxRoute />} />
          <Route path="/issue/:id" element={<div data-testid="reader" />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('sends ?issue= to the reader', () => {
    renderAt('/inbox?issue=abc123');
    expect(screen.getByTestId('reader')).toBeInTheDocument();
  });

  it('sends ?issueId= to the reader', () => {
    renderAt('/inbox?issueId=abc123');
    expect(screen.getByTestId('reader')).toBeInTheDocument();
  });
});
