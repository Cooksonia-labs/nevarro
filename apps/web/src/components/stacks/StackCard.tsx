import { Link } from 'react-router-dom';
import { useDroppable } from '@dnd-kit/core';
import type { StackSummary } from '@nevarro/api-client';
import { HomeIcons } from '@nevarro/ui';
import { usePinnedStack, useSetPinnedStack } from '@nevarro/hooks';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { stackDropId } from '../../lib/stacks/dnd';

/**
 * A single stack in the Library grid: an emoji cover, the title, a newsletter
 * count, and a row of stacked favicons previewing what's inside. The whole card
 * links to the stack's detail page.
 *
 * It is also a **drop target**: drag a newsletter from "Your newsletters" onto
 * the card and it joins the stack, without opening it first. The droppable is
 * the wrapper, not the `<Link>` — dropping must not navigate, and the pin button
 * is already a sibling for the same reason. Rendered outside a `DndContext` (as
 * in the pin test) the hook is simply inert.
 */
export function StackCard({ stack }: { stack: StackSummary }) {
  const { setNodeRef, isOver } = useDroppable({ id: stackDropId(stack.id) });

  return (
    <div
      ref={setNodeRef}
      className={
        'relative rounded-2xl transition-shadow ' +
        (isOver ? 'outline-dashed outline-2 outline-offset-4 outline-[color:var(--accent)]' : '')
      }
      data-testid={`stack-drop-${stack.id}`}
    >
      <Link
        to={`/stacks/${stack.id}`}
        data-testid={`stack-card-${stack.id}`}
        className="group flex h-full flex-col gap-3 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4 transition-colors hover:border-[color:var(--accent)]"
      >
        <div className="flex items-start gap-3">
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[color:var(--n-200)] text-2xl"
            aria-hidden
          >
            {stack.coverEmoji || <HomeIcons.Layers size={22} aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1">
            {/* Right padding keeps a long title clear of the pin button, which
                is a sibling rather than a child — a <button> inside an <a> is
                invalid HTML and browsers disagree on what the click means. */}
            <h3 className="truncate pr-9 text-[15px] font-semibold text-[color:var(--n-900)]">
              {stack.title}
            </h3>
            <p className="text-xs text-[color:var(--text-muted)]">
              {stack.itemCount} {stack.itemCount === 1 ? 'newsletter' : 'newsletters'}
            </p>
          </div>
        </div>

        {stack.previewDomains.length > 0 ? (
          <div className="flex items-center -space-x-2" aria-hidden>
            {stack.previewDomains.map((domain) => (
              <span
                key={domain}
                className="rounded-full ring-2 ring-[color:var(--n-100)]"
                style={{ borderRadius: '9999px' }}
              >
                <NewsletterLogo domain={domain} name={domain} size={24} />
              </span>
            ))}
            {stack.itemCount > stack.previewDomains.length ? (
              <span className="grid h-6 min-w-6 place-items-center rounded-full bg-[color:var(--n-200)] px-1.5 text-[10px] font-bold text-[color:var(--text-muted)] ring-2 ring-[color:var(--n-100)]">
                +{stack.itemCount - stack.previewDomains.length}
              </span>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-[color:var(--text-muted)]">
            Empty — add newsletters to fill it.
          </p>
        )}
      </Link>

      <PinButton stack={stack} />
    </div>
  );
}

/**
 * Pin / unpin this stack to the top of Home.
 *
 * Overlaid on the card rather than nested inside its `<Link>`: a `<button>`
 * inside an `<a>` is invalid HTML and browsers disagree on whether the click
 * navigates, so the two are siblings and the button sits on top.
 *
 * Pinning is single-slot, so this always sends the stack's own id — the server
 * replaces whatever was pinned before. Clicking the already-pinned stack sends
 * `null`, which is the only way to end up with nothing pinned.
 */
function PinButton({ stack }: { stack: StackSummary }) {
  const pinnedQuery = usePinnedStack();
  const setPinned = useSetPinnedStack();
  const isPinned = pinnedQuery.data?.stack?.id === stack.id;

  return (
    <button
      type="button"
      onClick={() => setPinned.mutate(isPinned ? null : stack.id)}
      disabled={setPinned.isPending}
      aria-pressed={isPinned}
      data-testid={`pin-stack-${stack.id}`}
      title={isPinned ? 'Unpin from Home' : 'Pin to the top of Home'}
      aria-label={isPinned ? `Unpin ${stack.title} from Home` : `Pin ${stack.title} to Home`}
      className={
        'absolute right-3 top-3 grid h-7 w-7 place-items-center rounded-full border transition-colors disabled:opacity-50 ' +
        (isPinned
          ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
          : 'border-[color:var(--n-300)] text-[color:var(--text-muted)] hover:border-[color:var(--accent)] hover:text-[color:var(--n-900)]')
      }
    >
      <HomeIcons.Pin size={13} strokeWidth={2} aria-hidden />
    </button>
  );
}
