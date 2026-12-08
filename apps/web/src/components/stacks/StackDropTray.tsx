import { useStacks } from '@nevarro/hooks';
import { DROP_ATTR, useStackDrag } from '../../lib/stacks/stack-drag';

/**
 * The drop targets, revealed only while an edition is being dragged.
 *
 * A tray rather than making each stack card a target: the reader's stacks live
 * in a different space from their editions, so at the moment of the drag there
 * is usually nothing on screen to aim at. Bringing the targets to the gesture is
 * the only version that works from the reading Home, which is where editions
 * are.
 *
 * `aria-hidden`, and deliberately so. This is a pointer affordance with a
 * complete non-pointer equivalent — the "Add to stack" row action opens
 * `AddToStackDialog`, a real dialog with a list of real buttons. Exposing a tray
 * that only appears mid-gesture would add a second, worse path to the same thing
 * for exactly the users it serves least. The a11y contract is the menu, not this.
 */
export function StackDropTray() {
  const { payload, overId } = useStackDrag();
  const stacksQuery = useStacks();
  const stacks = stacksQuery.data?.stacks ?? [];

  if (!payload) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="stack-drop-tray"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-6"
    >
      <div className="material-strong flex max-w-full items-center gap-2 overflow-x-auto rounded-2xl border border-[color:var(--n-300)] px-3 py-3 shadow-lg">
        {stacks.length === 0 ? (
          <span className="whitespace-nowrap px-2 text-[13px] text-[color:var(--text-muted)]">
            No stacks yet — make one from the Stacks space
          </span>
        ) : (
          stacks.map((stack) => {
            const over = overId === stack.id;
            return (
              <div
                key={stack.id}
                {...{ [DROP_ATTR]: stack.id }}
                data-testid={`stack-drop-${stack.id}`}
                className={[
                  // `pointer-events-auto` is load-bearing, not styling. The tray
                  // wrapper is `pointer-events-none` so it never blocks the page
                  // — but hit-testing uses `elementFromPoint`, which *skips*
                  // elements with pointer-events none. Without this the drop
                  // targets are invisible to the drag and every drop silently
                  // lands on whatever is behind the tray.
                  'pointer-events-auto flex min-w-[120px] shrink-0 items-center gap-2 rounded-xl border px-3 py-2.5 text-[13px] font-semibold transition-colors',
                  over
                    ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
                    : 'border-[color:var(--n-300)] bg-[color:var(--n-100)] text-[color:var(--n-800)]',
                ].join(' ')}
              >
                <span aria-hidden="true">{stack.coverEmoji ?? '📚'}</span>
                <span className="truncate">{stack.title}</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/**
 * The pinned stack doubles as a target, because when one is pinned it is the
 * only stack already on screen and aiming at it is the obvious gesture.
 */
export function pinnedStackDropProps(stackId: string) {
  return { [DROP_ATTR]: stackId, 'data-testid': `stack-drop-${stackId}` };
}
