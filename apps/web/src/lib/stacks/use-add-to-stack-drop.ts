import { useCallback } from 'react';
import { useAddToAnyStackOptimistic, useRemoveStackItemFromAny } from '@nevarro/hooks';
import { useToast } from '../toast';
import type { StackDragPayload } from './stack-drag';

/**
 * What happens when an edition is dropped on a stack.
 *
 * A stack holds **publications, not editions** — `StackItem` is keyed by
 * `domain` and unique on `[stackId, domain]`. So dropping an edition adds the
 * publication it came from, which is exactly what the existing "Add to stack"
 * menu does. Making stacks hold individual editions would change what a stack
 * *is*, and that is explicitly out of scope.
 *
 * The toast says which publication landed, not which edition, because that is
 * what actually changed. Getting this wrong would have a reader believing they
 * had filed one issue when they had subscribed a whole feed to a shelf.
 */
export function useAddToStackDrop(stackTitleFor: (stackId: string) => string) {
  const add = useAddToAnyStackOptimistic();
  const remove = useRemoveStackItemFromAny();
  const { showToast } = useToast();

  return useCallback(
    (stackId: string, payload: StackDragPayload) => {
      const title = stackTitleFor(stackId);
      add.mutate(
        {
          stackId,
          input: {
            domain: payload.domain,
            name: payload.name,
            senderId: payload.senderId,
            ...(payload.category ? { category: payload.category } : {}),
          },
        },
        {
          onSuccess: (stack) => {
            // `addStackItem` upserts on `[stackId, domain]`, so a re-add is a
            // no-op that still returns 200. Undo must remove the row this drop
            // is responsible for — find it by domain in what the server just
            // returned, rather than assuming the last item is ours.
            const item = stack.items.find((i) => i.domain === payload.domain);
            showToast({
              variant: 'success',
              message: `${payload.name} → ${title}`,
              ...(item
                ? {
                    action: {
                      label: 'Undo',
                      onClick: () => remove.mutate({ stackId, itemId: item.id }),
                    },
                  }
                : {}),
            });
          },
          onError: () => {
            // The optimistic count has already been rolled back by the hook;
            // this is the part the reader can act on.
            showToast({
              variant: 'error',
              message: `Couldn't add ${payload.name} to ${title}`,
            });
          },
        },
      );
    },
    [add, remove, showToast, stackTitleFor],
  );
}
