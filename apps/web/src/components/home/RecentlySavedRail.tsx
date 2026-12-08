import { EmptyState, HomeIcons, NoDataIllustration, Skeleton } from '@nevarro/ui';
import { useRecentlySaved } from '@nevarro/hooks';
import type { RecentlySavedItem } from '@nevarro/api-client';
import { Rail } from '../common/Rail';
import { SenderAvatar } from './SenderAvatar';
import { rowTimeLabel } from './home-format';
import { useKeepWithUndo } from '../../lib/library/use-keep-with-undo';

/**
 * "Recently saved" — what the reader set aside, newest *save* first.
 *
 * Deliberately not `useIssues({filter:'saved'})`: that list is ordered by
 * arrival and filtered after pagination, so it answers a different question and
 * cannot say when a save happened. `GET /issues/recently-saved` exists for this.
 *
 * Twelve, and a trailing card into the Library. `UpNextQueue` caps at eight
 * because it is a queue you are meant to finish; this is a shelf you browse, so
 * it runs a little longer — but a rail nobody can reach the end of is a scroll
 * trap, and Library's Saved shelf is the real "all of it" surface.
 */
const RAIL_LIMIT = 12;

/** Card geometry, shared by the real card and its skeleton so nothing shifts. */
const CARD_BASIS = 'basis-[250px]';
/**
 * Absorbs the subject's own `min-h-[75px]`. Both grew by 15px together when the
 * subject moved from 15px to the `lg` step — move one without the other and the
 * card either clips its third line or gains dead space under it.
 */
const CARD_MIN_H = 'min-h-[183px]';

export function RecentlySavedRail({
  onOpen,
  onOpenLibrary,
}: {
  onOpen: (issueId: string) => void;
  onOpenLibrary: () => void;
}) {
  const saved = useRecentlySaved(RAIL_LIMIT);
  const { keepWithUndo, unkeep } = useKeepWithUndo();
  return (
    <RecentlySavedRailView
      items={saved.data?.items ?? []}
      loading={saved.isLoading}
      error={saved.isError}
      onOpen={onOpen}
      onOpenLibrary={onOpenLibrary}
      onKeep={keepWithUndo}
      onUnkeep={unkeep}
    />
  );
}

/**
 * The rail without its data source, so `/dev/home-fixtures` can render the real
 * component with seeded rows and no API — the same deal every other section on
 * that page gets. A cache-seeding trick would not do it here: the query still
 * fires, the fixture route has no API behind it, and the error branch below
 * (correctly) renders nothing.
 */
export function RecentlySavedRailView({
  items,
  loading = false,
  error = false,
  onOpen,
  onOpenLibrary,
  onKeep = () => {},
  onUnkeep = () => {},
}: {
  items: RecentlySavedItem[];
  loading?: boolean;
  error?: boolean;
  onOpen: (issueId: string) => void;
  onOpenLibrary: () => void;
  onKeep?: (issueId: string, subject: string) => void;
  onUnkeep?: (issueId: string) => void;
}) {
  // A failed fetch must not render as "you've saved nothing" — that is a claim
  // about the reader's library rather than about the request. The rail simply
  // isn't there, and the reading list below still carries the page.
  if (error) return null;

  return (
    <section className="mb-11">
      {loading ? (
        <LoadingRail />
      ) : items.length === 0 ? (
        <>
          <div className="mb-4">
            <RailHeading />
          </div>
          <EmptyState
            variant="first-run"
            illustration={<NoDataIllustration />}
            title="Nothing saved yet"
            description="Save an edition while you're reading and it lands here, so a save means “later” rather than “never”."
          />
        </>
      ) : (
        <Rail label="Recently saved" heading={<RailHeading />} fade>
          {items.map((item) => (
            <li key={item.id} className={`flex-none ${CARD_BASIS} snap-start`}>
              <SavedCard item={item} onOpen={onOpen} onKeep={onKeep} onUnkeep={onUnkeep} />
            </li>
          ))}
          <li className="flex-none basis-[132px] snap-start">
            <button
              type="button"
              onClick={onOpenLibrary}
              className={`flex h-full w-full flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[color:var(--n-300)] p-4 text-[13px] font-semibold text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--accent)] ${CARD_MIN_H}`}
            >
              <HomeIcons.LayoutGrid size={18} strokeWidth={1.8} />
              See all
            </button>
          </li>
        </Rail>
      )}
    </section>
  );
}

function RailHeading() {
  return (
    <h2 className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
      Recently saved
    </h2>
  );
}

function SavedCard({
  item,
  onOpen,
  onKeep,
  onUnkeep,
}: {
  item: RecentlySavedItem;
  onOpen: (issueId: string) => void;
  onKeep: (issueId: string, subject: string) => void;
  onUnkeep: (issueId: string) => void;
}) {
  return (
    // The Keep control is a **sibling** of the card button, not a child: a
    // <button> inside a <button> is invalid HTML and browsers disagree about
    // which one a click reaches. Same reasoning as PinnedStackCard's pin.
    <div className={`relative h-full ${CARD_MIN_H}`}>
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        // Without this the card's accessible name is every scrap of text inside
        // it run together — sender, subject and the saved-at line — which reads
        // badly and collides with the Keep control's own subject-bearing name.
        aria-label={`Open “${item.subject}”`}
        className={`flex h-full w-full flex-col rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4 pr-12 text-left transition-shadow hover:shadow-lg ${CARD_MIN_H}`}
      >
        <span className="mb-3 flex items-center gap-2 text-[12px] font-semibold text-[color:var(--text-muted)]">
          <SenderAvatar
            id={item.sender.id}
            name={item.sender.fromName}
            domain={item.sender.domain}
            size={26}
          />
          <span className="truncate">{item.sender.fromName}</span>
        </span>
        {/* Publisher-controlled text, rendered as a text node. Never as HTML. */}
        <span className="line-clamp-3 min-h-[75px] font-serif text-prose-lg font-semibold leading-snug text-[color:var(--n-900)]">
          {item.subject}
        </span>
        {/* `text-muted`, not n-400/n-500 — this is body text and both fail AA. */}
        <span className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-[color:var(--text-muted)]">
          <HomeIcons.BookOpen size={13} strokeWidth={1.8} aria-hidden />
          Saved {rowTimeLabel(item.savedAt)}
        </span>
      </button>

      <button
        type="button"
        onClick={() => (item.kept ? onUnkeep(item.id) : onKeep(item.id, item.subject))}
        aria-pressed={item.kept}
        // Named with the subject: several identical "Keep" buttons in one rail
        // are ambiguous the moment a screen reader lists the controls.
        aria-label={
          item.kept ? `Remove “${item.subject}” from library` : `Keep “${item.subject}” in library`
        }
        className={[
          'absolute right-2.5 top-2.5 grid h-8 w-8 place-items-center rounded-full',
          'border transition-colors',
          item.kept
            ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
            : 'border-[color:var(--n-300)] bg-[color:var(--n-50)] text-[color:var(--text-muted)] hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]',
        ].join(' ')}
      >
        {item.kept ? (
          <HomeIcons.Check size={16} strokeWidth={2.2} aria-hidden />
        ) : (
          <HomeIcons.LayoutGrid size={15} strokeWidth={1.8} aria-hidden />
        )}
      </button>
    </div>
  );
}

/**
 * The loading shape is the loaded shape. Skeleton cards carry the same basis
 * and min-height as real ones, so the rail occupies its final height on the
 * first paint and the reading list below it never jumps when data lands.
 */
function LoadingRail() {
  return (
    <>
      <div className="mb-4">
        <RailHeading />
      </div>
      <div
        role="status"
        aria-label="Loading recently saved"
        className="flex gap-3.5 overflow-hidden pb-2"
      >
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className={`flex flex-none flex-col gap-3 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4 ${CARD_BASIS} ${CARD_MIN_H}`}
          >
            <Skeleton width={110} height={26} />
            <Skeleton height={14} />
            <Skeleton width="80%" height={14} />
            <Skeleton width={70} height={12} className="mt-auto" />
          </div>
        ))}
      </div>
    </>
  );
}
