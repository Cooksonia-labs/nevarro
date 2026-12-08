import { useEffect, useMemo, type MouseEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { IssueListItem } from '@nevarro/api-client';
import { IssueRow } from '../components/inbox/IssueRow';
import { GroupHeader } from '../components/inbox/GroupHeaders';
import { DENSITIES, DENSITY_HEIGHT_PX, type InboxDensity } from '../lib/inbox/density';

function senderFixture(id: string, fromName: string, fromEmail: string, category: string | null) {
  return { id, fromName, fromEmail, domain: fromEmail.split('@')[1] ?? '', category };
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
    snippet:
      partial.snippet ??
      'A short look at this week’s long-form, with a turn toward the parts most people skip.',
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
    readTimeSeconds: partial.readTimeSeconds ?? null,
    sender: senderFixture(partial.senderId, partial.senderName, partial.senderEmail, null),
  };
}

const FIXTURES: IssueListItem[] = [
  issueFixture({
    id: 'fx-1',
    subject: 'Why edges keep winning',
    senderId: 'sender-stratechery',
    senderName: 'Stratechery by Ben Thompson',
    senderEmail: 'ben@stratechery.com',
    receivedAt: new Date().toISOString(),
    costCents: 1000,
  }),
  issueFixture({
    id: 'fx-2',
    subject: 'The macro frame after a noisy CPI print',
    senderId: 'sender-moneystuff',
    senderName: 'Money Stuff',
    senderEmail: 'matt@bloomberg.com',
    receivedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    state: 'read',
  }),
  issueFixture({
    id: 'fx-3',
    subject: 'Field notes on quiet leadership',
    senderId: 'sender-platformer',
    senderName: 'Platformer',
    senderEmail: 'casey@platformer.news',
    receivedAt: new Date(Date.now() - 26 * 3600_000).toISOString(),
    state: 'saved',
  }),
  issueFixture({
    id: 'fx-4',
    subject: 'Three notebooks I’ve been keeping this month',
    senderId: 'sender-not-boring',
    senderName: 'Not Boring',
    senderEmail: 'packy@notboring.co',
    receivedAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
    kind: 'web_clip',
    sourceUrl: 'https://notboring.co/notebook',
  }),
  issueFixture({
    id: 'fx-5',
    subject: 'Old letter, surfaced for re-reading',
    senderId: 'sender-the-browser',
    senderName: 'The Browser',
    senderEmail: 'curator@thebrowser.com',
    receivedAt: new Date(Date.now() - 20 * 86_400_000).toISOString(),
    state: 'read',
  }),
];

export function DevInboxFixturesPage() {
  const [params] = useSearchParams();
  const themeParam = params.get('theme');

  useEffect(() => {
    if (themeParam === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [themeParam]);

  const noop = useMemo(() => () => {}, []);
  const onRowClick = useMemo<(id: string, e: MouseEvent) => void>(() => () => {}, []);

  return (
    <main
      className="min-h-screen px-6 py-8"
      style={{ background: 'var(--n-50)', color: 'var(--n-900)' }}
    >
      <h1 className="mb-6 text-sm font-semibold text-neutral-700">
        Inbox fixtures — density × {themeParam === 'dark' ? 'dark' : 'light'}
      </h1>
      <div className="mx-auto flex max-w-3xl flex-col gap-10">
        {DENSITIES.map((d) => (
          <section
            key={d}
            data-testid={`fixture-${d}`}
            className="rounded-md border border-neutral-200"
          >
            <header className="border-b border-neutral-200 px-4 py-2 text-xs uppercase tracking-[0.14em] text-muted">
              {d} · {DENSITY_HEIGHT_PX[d]}px
            </header>
            <div role="list" aria-label={`${d} fixtures`}>
              <GroupHeader group="today" />
              {FIXTURES.slice(0, 2).map((iss) => (
                <FixtureRow key={iss.id} issue={iss} density={d} onClick={onRowClick} noop={noop} />
              ))}
              <GroupHeader group="this-week" />
              {FIXTURES.slice(2, 4).map((iss) => (
                <FixtureRow key={iss.id} issue={iss} density={d} onClick={onRowClick} noop={noop} />
              ))}
              <GroupHeader group="earlier" />
              {FIXTURES.slice(4).map((iss) => (
                <FixtureRow key={iss.id} issue={iss} density={d} onClick={onRowClick} noop={noop} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

function FixtureRow({
  issue,
  density,
  onClick,
  noop,
}: {
  issue: IssueListItem;
  density: InboxDensity;
  onClick: (id: string, e: MouseEvent) => void;
  noop: () => void;
}) {
  return (
    <IssueRow
      issue={issue}
      isActive={false}
      isSelected={false}
      density={density}
      onClick={onClick}
      onQuickSave={noop}
      onQuickSnooze={noop}
      onQuickArchive={noop}
    />
  );
}
