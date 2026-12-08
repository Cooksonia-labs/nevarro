import type { IssueListItem } from '@nevarro/api-client';
import { HomeIcons } from '@nevarro/ui';
import { Rail } from '../common/Rail';
import { SenderAvatar } from './SenderAvatar';
import { issueLength } from './home-format';

interface UpNextQueueProps {
  items: IssueListItem[];
  onOpen: (issueId: string) => void;
  onFindMore: () => void;
}

/**
 * "Up next" — a horizontal queue of what to read after the top pick (unread
 * editions). Interim ordering is newest-first; a user-orderable queue is a
 * later step. Hidden entirely when there's nothing queued.
 */
export function UpNextQueue({ items, onOpen, onFindMore }: UpNextQueueProps) {
  if (items.length === 0) return null;
  return (
    <section className="mb-11">
      <Rail
        label="Up next"
        fade
        heading={
          <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
            Up next
          </h2>
        }
      >
        {items.map((it) => {
          const length = issueLength(it);
          return (
            <li key={it.id} className="flex-none basis-[250px] snap-start">
              <button
                type="button"
                onClick={() => onOpen(it.id)}
                className="flex h-full w-full flex-col rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4 text-left transition-shadow hover:shadow-lg"
              >
                <span className="mb-3 flex items-center gap-2 text-[12px] font-semibold text-[color:var(--text-muted)]">
                  <SenderAvatar
                    id={it.sender.id}
                    name={it.sender.fromName}
                    domain={it.sender.domain}
                    size={26}
                  />
                  {it.costCents ? (
                    <span
                      aria-hidden
                      className="h-1.5 w-1.5 flex-none rounded-full bg-[color:var(--spend)]"
                    />
                  ) : null}
                  <span className="truncate">{it.sender.fromName}</span>
                </span>
                {/* `min-h` tracks the step: three lines of 18px at leading-snug
                    is ~75px, so it must move with the type or the third line
                    clips. Kept in sync with RecentlySavedRail's card. */}
                <span className="line-clamp-3 min-h-[75px] font-serif text-prose-lg font-semibold leading-snug text-[color:var(--n-900)]">
                  {it.subject}
                </span>
                {length ? (
                  <span className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-[color:var(--text-muted)]">
                    {length.kind === 'read' ? (
                      <>
                        <HomeIcons.Clock size={13} strokeWidth={1.8} />
                        {length.label} read
                      </>
                    ) : (
                      // Not a read time. This publication's feed carries the
                      // headline and a link, and we could not fetch the post —
                      // so the card says where it goes instead of how long it
                      // takes. `ChevronRight` is already in `HomeIcons`; the
                      // curated set is closed and adding a glyph costs one.
                      <>
                        <HomeIcons.ChevronRight size={13} strokeWidth={1.8} />
                        {length.label}
                      </>
                    )}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
        <li className="flex-none basis-[132px] snap-start">
          <button
            type="button"
            onClick={onFindMore}
            className="flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[color:var(--n-300)] p-4 text-[13px] font-semibold text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]"
          >
            <HomeIcons.Plus size={18} strokeWidth={1.8} />
            Find more
          </button>
        </li>
      </Rail>
    </section>
  );
}
