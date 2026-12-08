import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HomeIcons } from '@nevarro/ui';
import type { InboxTopPick, IssueListItem } from '@nevarro/api-client';
import { setThemePreference } from '../lib/theme';
import { HomeRail } from '../components/home/HomeRail';
import { StartHereHero } from '../components/home/StartHereHero';
import { UpNextQueue } from '../components/home/UpNextQueue';
import { RecentlySavedRailView } from '../components/home/RecentlySavedRail';
import { InsightLine } from '../components/home/InsightLine';
import { useQueryClient } from '@tanstack/react-query';
import { stacksQueryKey } from '@nevarro/hooks';
import { StackDragProvider } from '../lib/stacks/stack-drag';
import { StackDropTray } from '../components/stacks/StackDropTray';
import { ReadingList } from '../components/home/ReadingList';
import { CommandPalette, type Command } from '../components/home/CommandPalette';
import { HomeGuide } from '../components/home/HomeGuide';
import { SpaceIntro } from '../components/home/space-intros';
import { BetaBanner } from '../components/BetaBanner';
import { ALL_SPACES, type SpaceId } from '../components/home/spaces';
import type { HomeGroup } from '../components/home/useHomeReading';

/**
 * Deterministic, API-free render of the reading Home for visual-regression
 * baselines (`e2e-visual/home.spec.ts`) — the sibling of `/dev/inbox-fixtures`.
 * The Home's canvas pieces (hero / queue / insight line / list) and the rail
 * are all presentational, so we feed them fixed props: a frozen greeting and
 * dates (older items land in the stable "Jan 15" branch of `rowTimeLabel`, not
 * the relative-weekday one) keep every pixel stable across runs.
 *   ?theme=light|dark  — page theme
 *   ?palette=1         — also render the ⌘K command palette open
 *   ?guide=1           — also render the first-run quick guide open
 *   ?intro=<space>     — also render that space's first-run demo open
 */
function todayAt(hours: number, minutes: number): string {
  const d = new Date();
  d.setHours(hours, minutes, 0, 0);
  return d.toISOString();
}

function issueFixture(
  partial: Partial<IssueListItem> & {
    id: string;
    subject: string;
    senderId: string;
    senderName: string;
    senderEmail: string;
    receivedAt: string;
  },
): IssueListItem {
  return {
    id: partial.id,
    subject: partial.subject,
    snippet: partial.snippet ?? 'A short look at this week’s long-form, in a calm, curated view.',
    receivedAt: partial.receivedAt,
    state: partial.state ?? 'unread',
    kind: partial.kind ?? 'newsletter',
    bodyState: partial.bodyState ?? 'FEED_FULL',
    sourceUrl: partial.sourceUrl ?? null,
    author: partial.author ?? null,
    publishedAt: partial.publishedAt ?? null,
    folder: partial.folder ?? null,
    tags: partial.tags ?? [],
    costCents: partial.costCents ?? null,
    costPerRead: partial.costPerRead ?? null,
    readTimeSeconds: partial.readTimeSeconds ?? 300,
    sender: {
      id: partial.senderId,
      fromName: partial.senderName,
      fromEmail: partial.senderEmail,
      domain: partial.senderEmail.split('@')[1] ?? '',
      category: null,
    },
  };
}

const PICK: InboxTopPick = {
  issueId: 'fx-pick',
  subject: 'Why the edges keep winning',
  reason: 'You read Stratechery most mornings',
  score: 0.92,
  sender: {
    id: 'sender-stratechery',
    fromName: 'Stratechery by Ben Thompson',
    domain: 'stratechery.com',
  },
};

const QUEUE: IssueListItem[] = [
  issueFixture({
    id: 'fx-q1',
    subject: 'The macro frame after a noisy CPI print',
    senderId: 'sender-moneystuff',
    senderName: 'Money Stuff',
    senderEmail: 'matt@bloomberg.com',
    receivedAt: todayAt(8, 15),
    readTimeSeconds: 360,
  }),
  issueFixture({
    id: 'fx-q2',
    subject: 'Field notes on quiet leadership',
    senderId: 'sender-platformer',
    senderName: 'Platformer',
    senderEmail: 'casey@platformer.news',
    receivedAt: todayAt(7, 40),
    readTimeSeconds: 180,
  }),
  // An excerpt-only card, on purpose. This is the shape that shipped the bug —
  // a link-roundup publication whose feed carries two sentences, rendered with
  // a confident "1 min read". Note `readTimeSeconds: 30` is retained and is a
  // *correct* measurement of the stored body; the card must still refuse to
  // show it. A fixture that also nulled the read time would pass for the wrong
  // reason and would not catch a regression that reads the number directly.
  issueFixture({
    id: 'fx-q-excerpt',
    subject: 'Your product didn’t get worse',
    senderId: 'sender-sidebar',
    senderName: 'Sidebar',
    senderEmail: 'hello@sidebar.io',
    receivedAt: todayAt(7, 10),
    readTimeSeconds: 30,
    bodyState: 'EXCERPT_ONLY',
    sourceUrl: 'https://sidebar.io/posts/your-product-didnt-get-worse',
    snippet: 'Customers still like your product and keep renewing.',
  }),
  issueFixture({
    id: 'fx-q3',
    subject: 'Three notebooks worth keeping this month',
    senderId: 'sender-not-boring',
    senderName: 'Not Boring',
    senderEmail: 'packy@notboring.co',
    receivedAt: todayAt(6, 55),
    readTimeSeconds: 480,
  }),
];

/**
 * Recently saved fixtures. Deliberately a *different* set from QUEUE and with
 * old `receivedAt` values, so the rail visibly orders by save time rather than
 * arrival — a fixture where both orders agree would prove nothing.
 */
const SAVED: IssueListItem[] = [
  issueFixture({
    id: 'fx-s1',
    subject: 'What the bond market is telling us about 2027',
    senderId: 'sender-moneystuff',
    senderName: 'Money Stuff',
    senderEmail: 'matt@bloomberg.com',
    receivedAt: '2026-02-11T09:00:00.000Z',
    readTimeSeconds: 420,
  }),
  issueFixture({
    id: 'fx-s2',
    subject: 'The quiet case for smaller teams',
    senderId: 'sender-platformer',
    senderName: 'Platformer',
    senderEmail: 'casey@platformer.news',
    receivedAt: '2026-03-02T09:00:00.000Z',
    readTimeSeconds: 240,
  }),
  issueFixture({
    id: 'fx-s3',
    subject: 'Three notebooks worth keeping this month',
    senderId: 'sender-notboring',
    senderName: 'Not Boring',
    senderEmail: 'packy@notboring.co',
    receivedAt: '2026-01-19T09:00:00.000Z',
    readTimeSeconds: 500,
  }),
  issueFixture({
    id: 'fx-s4',
    subject: 'A short history of the index fund',
    senderId: 'sender-moneystuff',
    senderName: 'Money Stuff',
    senderEmail: 'matt@bloomberg.com',
    receivedAt: '2026-04-04T09:00:00.000Z',
    readTimeSeconds: 300,
  }),
];

const GROUPS: HomeGroup[] = [
  {
    key: 'today',
    label: 'Today',
    items: [
      issueFixture({
        id: 'fx-t1',
        subject: 'What a week of slow mornings taught me',
        senderId: 'sender-the-browser',
        senderName: 'The Browser',
        senderEmail: 'curator@thebrowser.com',
        receivedAt: todayAt(9, 12),
      }),
      issueFixture({
        id: 'fx-t2',
        subject: 'The quiet compounding of small habits',
        senderId: 'sender-dense-discovery',
        senderName: 'Dense Discovery',
        senderEmail: 'kai@densediscovery.com',
        receivedAt: todayAt(8, 3),
        state: 'read',
      }),
    ],
  },
  {
    key: 'earlier',
    label: 'Earlier',
    items: [
      issueFixture({
        id: 'fx-e1',
        subject: 'An old letter, surfaced for re-reading',
        senderId: 'sender-the-pudding',
        senderName: 'The Pudding',
        senderEmail: 'hello@pudding.cool',
        receivedAt: '2026-01-15T12:00:00.000Z',
        state: 'read',
      }),
      issueFixture({
        id: 'fx-e2',
        subject: 'Notes toward a calmer inbox',
        senderId: 'sender-hurry-slowly',
        senderName: 'Hurry Slowly',
        senderEmail: 'jocelyn@hurryslowly.co',
        receivedAt: '2026-01-12T12:00:00.000Z',
      }),
    ],
  },
];

/**
 * Saved-at times, newest first and independent of each edition's arrival.
 *
 * Deliberately more than a week old. `rowTimeLabel` renders anything inside
 * seven days as a weekday ("Fri") and anything older as a date ("Aug 4") — with
 * a recent fixture date the label would silently change format as real time
 * passed, and quietly stale any visual baseline taken from this page.
 */
const SAVED_WITH_TIMES = SAVED.map((item, i) => ({
  ...item,
  savedAt: new Date(Date.UTC(2026, 7, 20 - i * 3, 12)).toISOString(),
  // One already filed, so the fixture shows both states of the Keep control.
  kept: i === 1,
}));

export function DevHomeFixturesPage() {
  const [params] = useSearchParams();
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  const showPalette = params.get('palette') === '1';
  const showGuide = params.get('guide') === '1';
  // This page is a hand-rolled re-implementation of the Home shell, not a
  // wrapper around it, so nothing added to `HomeShell` shows up here for free.
  // `?beta=1` mirrors `?guide=1` and backs the beta-banner visual baseline.
  const showBeta = params.get('beta') === '1';
  // `?intro=<space>` renders that space's first-run demo, API-free. The mocks
  // are token-driven CSS that has to be looked at in both themes rather than
  // reasoned about, and signing in to reach six modals is not a review loop.
  const introParam = params.get('intro');
  const introSpace = ALL_SPACES.some((s) => s.id === introParam) ? (introParam as SpaceId) : null;

  useEffect(() => {
    setThemePreference(theme);
  }, [theme]);

  const noop = useMemo(() => () => {}, []);

  // Fixture stacks for the drop tray. The tray, the drag controller and the
  // rows are all the production components — only the stack list is seeded, so
  // the route stays API-free and deterministic like the rest of this page.
  const queryClient = useQueryClient();
  useEffect(() => {
    queryClient.setQueryData(stacksQueryKey(), {
      stacks: [
        {
          id: 'stack_reading',
          title: 'Weekend reading',
          description: null,
          coverEmoji: '📖',
          visibility: 'PRIVATE',
          token: 'tok_reading',
          itemCount: 4,
          updatedAt: '2026-09-01T10:00:00.000Z',
          previewDomains: ['stratechery.com'],
        },
        {
          id: 'stack_tech',
          title: 'Tech strategy',
          description: null,
          coverEmoji: '🛠',
          visibility: 'PRIVATE',
          token: 'tok_tech',
          itemCount: 7,
          updatedAt: '2026-09-02T10:00:00.000Z',
          previewDomains: ['platformer.news'],
        },
      ],
    });
  }, [queryClient]);

  // Records what a drop would have done, so the gesture can be verified without
  // a server. Read back by the e2e spec.
  const [dropped, setDropped] = useState<string | null>(null);
  const onFixtureDrop = useMemo(
    () => (stackId: string, payload: { name: string }) =>
      setDropped(`${payload.name} → ${stackId}`),
    [],
  );
  const commands: Command[] = useMemo(
    () => [
      ...ALL_SPACES.map((s) => ({
        id: `space-${s.id}`,
        label: s.label,
        hint: 'Space',
        Icon: s.Icon,
        keywords: s.blurb,
        run: noop,
      })),
      {
        id: 'toggle-theme',
        label: theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
        hint: 'Action',
        Icon: theme === 'dark' ? HomeIcons.Sun : HomeIcons.Moon,
        keywords: 'theme dark light appearance',
        run: noop,
      },
    ],
    [noop, theme],
  );

  return (
    <div
      data-testid="home-fixture"
      className="flex h-screen flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]"
    >
      {showBeta ? <BetaBanner onFeedback={noop} /> : null}
      <div className="flex min-h-0 flex-1">
        <HomeRail
          active="home"
          onSelect={noop}
          initials="RD"
          account={{ email: 'reader@nevarroapp.com', displayName: 'Reader', avatarUrl: null }}
          onLogout={noop}
          onOpenGuide={noop}
        />
        <main className="min-w-0 flex-1 overflow-y-auto" aria-label="Home">
          <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
            <header className="mb-9 flex flex-wrap items-center gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                  Wednesday, January 15
                </div>
                <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
                  Good morning, Reader
                </h1>
              </div>
              <button
                type="button"
                onClick={noop}
                className="ml-auto inline-flex items-center gap-2 rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-3.5 py-2 text-[13px] text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--n-400)]"
              >
                <HomeIcons.Search size={15} />
                Search or jump to
                <kbd className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-200)] px-1.5 py-0.5 font-mono text-[11px]">
                  ⌘K
                </kbd>
              </button>
            </header>

            <StartHereHero pick={PICK} onRead={noop} onFeedback={noop} />
            <UpNextQueue items={QUEUE} onOpen={noop} onFindMore={noop} />
            <RecentlySavedRailView items={SAVED_WITH_TIMES} onOpen={noop} onOpenLibrary={noop} />
            <InsightLine streakDays={6} spendLabel="$149" prunable={3} onOpenSpace={noop} />
            {/* Wrapped exactly as production wraps it. A fixture that renders
                the list outside the drag provider would be a picture of a
                component the reader never sees — and the rows would quietly
                lose their drag handle. */}
            <StackDragProvider onDrop={onFixtureDrop}>
              <ReadingList
                groups={GROUPS}
                activeId={null}
                exitingIds={new Set()}
                loading={false}
                markAllPending={false}
                onOpen={noop}
                onSave={noop}
                onSnooze={noop}
                onArchive={noop}
                onMarkAll={noop}
                onSetActive={noop}
                onAddToStack={(item) =>
                  setDropped(`${item.sender.fromName} → Add to stack (dialog)`)
                }
              />
              {/* The production tray, over fixture stacks. */}
              <StackDropTray />
              {dropped ? (
                <p data-testid="fixture-drop-result" className="mt-4 text-[13px]">
                  {dropped}
                </p>
              ) : null}
            </StackDragProvider>
          </div>
        </main>
      </div>
      <CommandPalette open={showPalette} commands={commands} onClose={noop} />
      <HomeGuide open={showGuide} onClose={noop} />
      <SpaceIntro space={introSpace} open={introSpace !== null} onClose={noop} />
    </div>
  );
}
