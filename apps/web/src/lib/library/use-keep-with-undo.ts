import { useCallback } from 'react';
import { useKeepInLibrary, useRemoveFromLibrary } from '@nevarro/hooks';
import { useToast } from '../toast';

/**
 * Keep an edition, with a visible one-click reversal.
 *
 * Deliberately a *different* shape from `use-undoable-archive`, which defers
 * the real mutation for five seconds. Archiving removes a row, so deferring
 * keeps the visible list honest while the reader decides. Keeping is additive
 * and its effect is a badge on a card that stays put — deferring would leave
 * the card asserting a state the server does not yet have, and a reader who
 * navigated away inside the window would find nothing filed. So the write goes
 * out immediately (optimistically in the cache) and undo is a real un-keep.
 *
 * Failure rolls the optimistic update back inside `useKeepInLibrary` and
 * surfaces a retry here, rather than leaving a card that claims to be filed.
 */
export function useKeepWithUndo() {
  const { showToast, dismissToast } = useToast();
  const keep = useKeepInLibrary();
  const remove = useRemoveFromLibrary();

  const keepWithUndo = useCallback(
    (issueId: string, subject: string) => {
      keep.mutate(issueId, {
        onSuccess: () => {
          const toastId = showToast({
            // `info` (5s), not `success` (3s). This toast is the only route to
            // reversing the filing, and the undoable-archive path — the
            // established precedent for an undo toast — uses the same variant
            // and the same five-second window. Three seconds to notice a
            // mistake and reach the button is not an undo.
            variant: 'info',
            message: 'Kept in your library',
            action: {
              label: 'Undo',
              onClick: () => {
                dismissToast(toastId);
                remove.mutate(issueId, {
                  onError: () =>
                    showToast({
                      variant: 'error',
                      message: "Couldn't undo, retry?",
                      action: { label: 'Retry', onClick: () => remove.mutate(issueId) },
                    }),
                });
              },
            },
          });
        },
        onError: () => {
          showToast({
            variant: 'error',
            message: `Couldn't keep “${subject}”, retry?`,
            action: { label: 'Retry', onClick: () => keepWithUndo(issueId, subject) },
          });
        },
      });
    },
    [keep, remove, showToast, dismissToast],
  );

  return { keepWithUndo, unkeep: (issueId: string) => remove.mutate(issueId) };
}
