import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient, type ListIssuesResponse } from '@nevarro/api-client';
import { ApiProvider, AuthProvider, createQueryClient } from '@nevarro/hooks';
import { ToastProvider } from '../src/lib/toast';
import { InboxPage } from '../src/pages/Inbox';

const ME_USER = {
  id: 'u1',
  email: 'demo@nevarroapp.com',
  onboardingStep: 3,
  timezone: 'UTC',
  referralCode: 'ref-u1',
  // Explicit, because `usePlan` reads `plan !== 'FREE'` — an absent field would
  // make this fixture silently Pro and paint a tier chip into the header.
  plan: 'FREE' as const,
};

function makeIssue(overrides: Partial<{ id: string; subject: string; senderName: string }> = {}) {
  return {
    id: overrides.id ?? 'i1',
    subject: overrides.subject ?? 'Why edges keep winning',
    snippet: 'A short note about scaling.',
    receivedAt: new Date('2026-05-19T12:00:00Z').toISOString(),
    state: 'unread' as const,
    kind: 'newsletter' as const,
    sourceUrl: null,
    author: null,
    publishedAt: null,
    folder: null,
    tags: [],
    costCents: null,
    costPerRead: null,
    readTimeSeconds: 120,
    sender: {
      id: 's1',
      fromName: overrides.senderName ?? 'Stratechery',
      fromEmail: 'ben@stratechery.com',
      domain: 'stratechery.com',
      category: 'tech',
    },
  };
}

function pageOf(items: ReturnType<typeof makeIssue>[]): ListIssuesResponse {
  return { items, nextCursor: null };
}

type FetchCall = {
  url: string;
  init: RequestInit;
};

interface FetchHarness {
  fetchMock: ReturnType<typeof vi.fn>;
  postCalls: FetchCall[];
  failNextPost: () => void;
}

function buildHarness(issues: ReturnType<typeof makeIssue>[]): FetchHarness {
  const postCalls: FetchCall[] = [];
  let failOnce = false;
  let unread = issues.filter((i) => i.state === 'unread').length;

  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = init?.method ?? 'GET';
    if (method === 'POST') {
      postCalls.push({ url, init: init ?? {} });
      if (failOnce) {
        failOnce = false;
        return new Response('{"error":"boom"}', { status: 500 });
      }
      if (url.endsWith('/issues/read-all')) {
        const marked = unread;
        unread = 0;
        return new Response(JSON.stringify({ marked }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith('/issues/counts')) {
      return new Response(
        JSON.stringify({
          inbox: issues.length,
          saved: 0,
          snoozed: 0,
          archived: 0,
          all: issues.length,
          unread,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/auth/me')) {
      return new Response(JSON.stringify(ME_USER), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/inbox/suggestions')) {
      return new Response('[]', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/inbox/top-pick')) {
      return new Response('null', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/issues')) {
      return new Response(JSON.stringify(pageOf(issues)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/subscriptions')) {
      // Minimal shape — the inbox only reads each sub's category for the dropdown.
      return new Response(
        JSON.stringify({ subscriptions: [{ category: 'tech' }, { category: 'finance' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 200 });
  });

  return {
    fetchMock,
    postCalls,
    failNextPost: () => {
      failOnce = true;
    },
  };
}

function renderInbox(harness: FetchHarness) {
  const queryClient = createQueryClient();
  const client = createApiClient({
    baseUrl: 'http://test',
    fetch: harness.fetchMock as typeof fetch,
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <AuthProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={['/inbox']}>
              <InboxPage />
            </MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 800,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 800,
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: function (this: HTMLElement) {
      return Math.max(800, Number(this.style.height?.replace('px', '')) || 0);
    },
  });
});

describe('InboxPage', () => {
  // `/inbox` is a routable authed surface, and the public beta reached it with
  // only the tier chip in the header — no banner, no beta framing. The banner
  // was written for the app shell and mounted on the reading Home alone.
  it('carries the beta banner, wired to the feedback dialog it already mounts', async () => {
    renderInbox(buildHarness([makeIssue({ id: 'i1', subject: 'Subject one' })]));

    const banner = await screen.findByTestId('beta-banner');
    expect(banner).toHaveTextContent(/public beta/i);

    fireEvent.click(within(banner).getByTestId('beta-banner-feedback'));
    expect(await screen.findByTestId('feedback-dialog')).toBeInTheDocument();
  });

  it('renders a list of issues from the API', async () => {
    const h = buildHarness([
      makeIssue({ id: 'i1', subject: 'Subject one' }),
      makeIssue({ id: 'i2', subject: 'Subject two', senderName: 'Platformer' }),
    ]);
    renderInbox(h);

    expect(await screen.findByText('Subject one')).toBeInTheDocument();
    expect(screen.getByText('Subject two')).toBeInTheDocument();
  });

  it('badges an edition a friend shared with "Shared by <name>"', async () => {
    const shared = {
      ...makeIssue({ id: 'i3', subject: 'Forwarded gem' }),
      kind: 'shared' as const,
      author: 'jane',
    };
    const h = buildHarness([shared]);
    renderInbox(h);

    expect(await screen.findByText('Forwarded gem')).toBeInTheDocument();
    expect(screen.getByText('Shared by jane')).toBeInTheDocument();
  });

  it('shows Unread/Today tabs and a category dropdown, and toggles sort order', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue()]);
    renderInbox(h);

    // The new tabs render alongside the existing ones.
    expect(await screen.findByRole('tab', { name: /Unread/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Today/ })).toBeInTheDocument();

    // The category dropdown is populated from the subscriptions list.
    const categorySelect = await screen.findByTestId('category-filter');
    expect(within(categorySelect).getByRole('option', { name: 'tech' })).toBeInTheDocument();
    expect(within(categorySelect).getByRole('option', { name: 'finance' })).toBeInTheDocument();

    // Sort defaults to Newest and flips to Oldest, issuing a sort=oldest request.
    const sortBtn = screen.getByTestId('sort-toggle');
    expect(sortBtn).toHaveTextContent('Newest');
    await user.click(sortBtn);
    expect(sortBtn).toHaveTextContent('Oldest');
    await waitFor(() => {
      const oldestRequested = h.fetchMock.mock.calls.some(([input]) => {
        const u = typeof input === 'string' ? input : String(input);
        return u.includes('/issues') && u.includes('sort=oldest');
      });
      expect(oldestRequested).toBe(true);
    });

    // Choosing a category issues a category=tech request.
    await user.selectOptions(categorySelect, 'tech');
    await waitFor(() => {
      const catRequested = h.fetchMock.mock.calls.some(([input]) => {
        const u = typeof input === 'string' ? input : String(input);
        return u.includes('/issues') && u.includes('category=tech');
      });
      expect(catRequested).toBe(true);
    });
  });

  it('moves the active row with j and k', async () => {
    const user = userEvent.setup();
    const h = buildHarness([
      makeIssue({ id: 'i1', subject: 'First' }),
      makeIssue({ id: 'i2', subject: 'Second' }),
      makeIssue({ id: 'i3', subject: 'Third' }),
    ]);
    renderInbox(h);

    await screen.findByText('First');
    expect(screen.getByTestId('issue-row-i1').getAttribute('data-active')).toBe('true');

    await user.keyboard('j');
    await waitFor(() => {
      expect(screen.getByTestId('issue-row-i2').getAttribute('data-active')).toBe('true');
    });

    await user.keyboard('j');
    await waitFor(() => {
      expect(screen.getByTestId('issue-row-i3').getAttribute('data-active')).toBe('true');
    });

    await user.keyboard('k');
    await waitFor(() => {
      expect(screen.getByTestId('issue-row-i2').getAttribute('data-active')).toBe('true');
    });
  });

  // 'u' is no longer here because it now opens a confirm dialog
  // (requestUnsubscribe) rather than posting immediately. 'e' (archive) is
  // also excluded — it now runs through the deferred-commit undo window
  // (see the dedicated archive tests below).
  it.each([
    ['s', 'SAVED'],
    ['z', 'SNOOZED'],
  ] as const)('shortcut %s posts a %s event for the active issue', async (key, eventType) => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    await user.keyboard(key);

    await waitFor(() => {
      const call = h.postCalls.find((c) => c.url.endsWith('/issues/i1/events'));
      expect(call).toBeDefined();
      const body = JSON.parse(call!.init.body as string) as { type: string };
      expect(body.type).toBe(eventType);
    });
  });

  function archivedCalls(h: FetchHarness) {
    return h.postCalls.filter(
      (c) =>
        c.url.endsWith('/issues/i1/events') &&
        (JSON.parse(c.init.body as string) as { type: string }).type === 'ARCHIVED',
    );
  }

  it('archive shows an Undo toast and defers the API call until the window elapses', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    await user.keyboard('e');

    // Confirmation toast with Undo shows immediately (scope to the toast —
    // 'Archived' is also a filter tab label)...
    const toast = await screen.findByTestId('toast');
    expect(within(toast).getByText('Archived')).toBeInTheDocument();
    expect(within(toast).getByRole('button', { name: /undo/i })).toBeInTheDocument();
    // ...but the destructive call has NOT fired yet.
    expect(archivedCalls(h)).toHaveLength(0);

    // Once the undo window passes, the archive commits for real.
    await waitFor(() => expect(archivedCalls(h).length).toBeGreaterThanOrEqual(1), {
      timeout: 6000,
    });
  }, 10000);

  it('Undo brings the archived row back', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    await user.keyboard('e');
    // Row leaves the list during the undo window...
    await waitFor(() => expect(screen.queryByTestId('issue-row-i1')).not.toBeInTheDocument());

    await user.click(await screen.findByRole('button', { name: /undo/i }));
    // ...and comes back when undone. (That undo also cancels the pending
    // commit is proven in use-undoable-archive.test.ts.)
    await waitFor(() => expect(screen.getByTestId('issue-row-i1')).toBeInTheDocument());
  });

  it('focuses the search input on /', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    expect(document.activeElement?.tagName).not.toBe('INPUT');
    await user.keyboard('/');
    await waitFor(() => {
      expect((document.activeElement as HTMLElement | null)?.getAttribute('aria-label')).toBe(
        'Search issues',
      );
    });
  });

  it('opens the help dialog on ? listing all shortcuts', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    await user.keyboard('?');

    const dialog = await screen.findByTestId('inbox-help');
    const inDialog = within(dialog);
    for (const key of ['j', 'k', 'e', 's', 'z', 'u', '/', 'Enter']) {
      expect(inDialog.getByText(key)).toBeInTheDocument();
    }
  });

  it('rolls back optimistic save and shows a retry toast on API failure', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    h.failNextPost();
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    await user.keyboard('s');

    const toast = await screen.findByText(/couldn't save, retry\?/i);
    expect(toast).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByText('saved')).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /retry/i }));

    await waitFor(() => {
      const eventCalls = h.postCalls.filter((c) => c.url.endsWith('/issues/i1/events'));
      const savedCalls = eventCalls.filter(
        (c) => (JSON.parse(c.init.body as string) as { type: string }).type === 'SAVED',
      );
      expect(savedCalls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('shows a one-time soft share nudge after the first issue open', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    // First open surfaces the nudge — an invitation to share, no reward promised.
    await user.keyboard('{Enter}');
    const toast = await screen.findByTestId('toast');
    expect(within(toast).getByText(/share it with a friend/i)).toBeInTheDocument();
    expect(within(toast).getByRole('button', { name: /share/i })).toBeInTheDocument();

    // The gate is sticky — a second open never nags again.
    expect(localStorage.getItem('nevarro:referral-prompt-seen')).toBe('1');
  });

  it('does not show the share nudge when the gate is already set', async () => {
    const user = userEvent.setup();
    localStorage.setItem('nevarro:referral-prompt-seen', '1');
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    await user.keyboard('{Enter}');
    // Give any toast a beat to appear, then assert it never did.
    await waitFor(() => expect(screen.getByTestId('issue-preview')).toBeInTheDocument());
    expect(screen.queryByText(/share it with a friend/i)).not.toBeInTheDocument();
  });

  it('refetches the inbox when the refresh button is clicked', async () => {
    const user = userEvent.setup();
    const h = buildHarness([makeIssue({ id: 'i1', subject: 'Subject one' })]);
    renderInbox(h);
    await screen.findByText('Subject one');

    const listFetches = () =>
      h.fetchMock.mock.calls.filter(([input, init]) => {
        const url = typeof input === 'string' ? input : String(input);
        const method = ((init as RequestInit | undefined)?.method ?? 'GET') as string;
        return method === 'GET' && url.includes('/issues');
      }).length;

    const before = listFetches();
    await user.click(screen.getByTestId('inbox-refresh'));
    await waitFor(() => expect(listFetches()).toBeGreaterThan(before));
  });

  it('puts the live unread count in the tab title and drops it after mark all read', async () => {
    const harness = buildHarness([
      makeIssue({ id: 'i1' }),
      makeIssue({ id: 'i2', subject: 'Second issue' }),
    ]);
    renderInbox(harness);

    await waitFor(() => expect(document.title).toBe('Inbox (2) — Nevarro'));

    const user = userEvent.setup();
    await user.click(await screen.findByTestId('mark-all-read'));

    await waitFor(() => expect(document.title).toBe('Inbox — Nevarro'));
  });

  function openedCalls(h: FetchHarness, issueId: string) {
    return h.postCalls.filter(
      (c) =>
        c.url.endsWith(`/issues/${issueId}/events`) &&
        (JSON.parse(c.init.body as string) as { type: string }).type === 'OPENED',
    );
  }

  it('renders each row as a link to its issue, with quick actions outside the link', async () => {
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    const row = screen.getByTestId('issue-row-i1');
    expect(row.tagName).toBe('A');
    expect(row.getAttribute('href')).toBe('/issue/i1');
    // Buttons must not nest inside the anchor — quick actions are siblings.
    expect(row.querySelector('button')).toBeNull();
    expect(
      row.closest('[role="listitem"]')?.querySelector('[data-testid="quick-actions"]'),
    ).not.toBeNull();
  });

  it('plain left-click stays in-app: prevents navigation and opens the issue', async () => {
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    const notPrevented = fireEvent.click(screen.getByTestId('issue-row-i1'));
    expect(notPrevented).toBe(false); // preventDefault'd — no page navigation
    await waitFor(() => expect(openedCalls(h, 'i1')).toHaveLength(1));
  });

  it('cmd-click falls through to the browser for open-in-new-tab', async () => {
    const h = buildHarness([makeIssue({ id: 'i1' })]);
    renderInbox(h);
    await screen.findByText('Why edges keep winning');

    const notPrevented = fireEvent.click(screen.getByTestId('issue-row-i1'), { metaKey: true });
    expect(notPrevented).toBe(true); // default NOT prevented — browser opens the tab
    expect(openedCalls(h, 'i1')).toHaveLength(0);
  });

  it('Enter on a focused row opens that row, not the j/k-active one', async () => {
    const user = userEvent.setup();
    const h = buildHarness([
      makeIssue({ id: 'i1', subject: 'Subject one' }),
      makeIssue({ id: 'i2', subject: 'Subject two' }),
    ]);
    renderInbox(h);
    await screen.findByText('Subject one');
    // i1 is the active row; keyboard-focus i2 and press Enter.
    expect(screen.getByTestId('issue-row-i1').getAttribute('data-active')).toBe('true');

    screen.getByTestId('issue-row-i2').focus();
    await user.keyboard('{Enter}');

    await waitFor(() => expect(openedCalls(h, 'i2')).toHaveLength(1));
    expect(openedCalls(h, 'i1')).toHaveLength(0);
  });
});
