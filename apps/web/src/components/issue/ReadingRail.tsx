import { Link } from 'react-router-dom';
import { Archive, BookOpen, Clock, Search } from '@nevarro/ui';
import type { IssueListItem } from '@nevarro/api-client';
import { useRelatedFromSender } from '../../lib/reader/related';
import { useTableOfContents } from '../../lib/reader/toc';

export interface ReadingRailActionsProps {
  state: IssueListItem['state'] | undefined;
  onSave: () => void;
  onSnooze: () => void;
  onArchive: () => void;
  onShare: () => void;
  /** Opens Ask bound to this issue ("this issue" mode). */
  onAsk?: () => void;
  listenSlot?: React.ReactNode;
}

export interface ReadingRailProps {
  bodyContainer: HTMLElement | null;
  senderId: string;
  currentIssueId: string;
  actions: ReadingRailActionsProps;
}

export function ReadingRail({
  bodyContainer,
  senderId,
  currentIssueId,
  actions,
}: ReadingRailProps) {
  const { entries, activeId } = useTableOfContents(bodyContainer);
  const related: IssueListItem[] = useRelatedFromSender(senderId, currentIssueId, 2);

  return (
    <aside
      data-testid="reading-rail"
      className="hidden min-[1100px]:block print:hidden"
      aria-label="Reading rail"
    >
      <div className="sticky top-20 ml-8 w-56 space-y-8 text-sm text-neutral-600">
        {entries.length > 0 ? (
          <section aria-labelledby="rail-toc">
            <h2 id="rail-toc" className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
              In this issue
            </h2>
            <ol className="space-y-1">
              {entries.map((e) => (
                <li
                  key={e.id}
                  className={e.level === 3 ? 'pl-3' : ''}
                  data-active={activeId === e.id ? 'true' : 'false'}
                >
                  <a
                    href={`#${e.id}`}
                    className={[
                      'block truncate text-xs leading-snug',
                      activeId === e.id ? 'text-neutral-900' : 'text-muted hover:text-neutral-700',
                    ].join(' ')}
                  >
                    {e.text}
                  </a>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        <section aria-labelledby="rail-actions">
          <h2 id="rail-actions" className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted">
            Actions
          </h2>
          <div className="flex flex-col gap-1.5">
            <RailButton
              icon={<BookOpen size={14} />}
              label={actions.state === 'saved' ? 'Saved' : 'Save'}
              active={actions.state === 'saved'}
              onClick={actions.onSave}
            />
            <RailButton icon={<Clock size={14} />} label="Snooze" onClick={actions.onSnooze} />
            <RailButton icon={<Archive size={14} />} label="Archive" onClick={actions.onArchive} />
            <RailButton label="Share" onClick={actions.onShare} />
            {actions.onAsk && (
              <RailButton
                icon={<Search size={14} />}
                label="Ask about this issue"
                onClick={actions.onAsk}
              />
            )}
            {actions.listenSlot}
          </div>
        </section>

        {related.length > 0 ? (
          <section aria-labelledby="rail-related">
            <h2
              id="rail-related"
              className="mb-2 text-[11px] uppercase tracking-[0.14em] text-muted"
            >
              More from this sender
            </h2>
            <ul className="space-y-3">
              {related.map((i) => (
                <li key={i.id}>
                  <Link
                    to={`/issue/${i.id}`}
                    className="block text-xs leading-snug text-neutral-700 hover:text-neutral-900"
                  >
                    <span className="line-clamp-2 font-medium">{i.subject}</span>
                    <span className="mt-0.5 block text-muted">
                      {new Date(i.receivedAt).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </aside>
  );
}

function RailButton({
  icon,
  label,
  onClick,
  active,
}: {
  icon?: React.ReactNode;
  label: string;
  onClick: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active ?? false}
      className={[
        'inline-flex items-center gap-2 rounded px-2 py-1 text-left text-xs',
        active ? 'bg-neutral-900 text-neutral-50' : 'text-neutral-700 hover:bg-neutral-100',
      ].join(' ')}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
