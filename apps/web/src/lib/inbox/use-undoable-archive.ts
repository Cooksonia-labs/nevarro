import { useCallback, useEffect, useRef, useState } from 'react';
import { motionEnabledNow } from '../delight/motion';

/**
 * Undoable archive with a deferred commit (Task 4.13, steps 2 + 3).
 *
 * Archiving doesn't hit the API right away. Instead:
 *   1. the row slides off and the list closes the gap (the visual half
 *      lives in IssueRow + InboxList; this hook just tracks which ids are
 *      `exiting` then `removed`);
 *   2. an "Archived · Undo" toast shows for the length of the undo window;
 *   3. only when that window elapses does the real archive fire.
 *
 * Undo cancels the pending commit and brings the row back. If the user
 * navigates away first, pending commits are flushed on unmount so nothing
 * is silently dropped. A failed commit restores the row and offers a retry.
 *
 * Batching one *or many* ids per call means a bulk archive is a single
 * toast and a single undo, not N of them.
 */
const EXIT_MS = 200;
const UNDO_WINDOW_MS = 5000;

export interface UndoableArchiveDeps {
  /** Perform the real archive for one issue. Should reject on failure. */
  archive: (issueId: string) => Promise<unknown>;
  showToast: (input: {
    message: string;
    variant?: 'info' | 'error';
    action?: { label: string; onClick: () => void };
  }) => string;
  dismissToast: (id: string) => void;
}

interface Batch {
  ids: string[];
  commitTimer: number;
  toastId: string;
}

function without(set: Set<string>, ids: string[]): Set<string> {
  const next = new Set(set);
  ids.forEach((id) => next.delete(id));
  return next;
}

function withAll(set: Set<string>, ids: string[]): Set<string> {
  const next = new Set(set);
  ids.forEach((id) => next.add(id));
  return next;
}

export function useUndoableArchive({ archive, showToast, dismissToast }: UndoableArchiveDeps) {
  const [exitingIds, setExitingIds] = useState<Set<string>>(new Set());
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  const batchesRef = useRef<Map<string, Batch>>(new Map());

  const archiveRef = useRef(archive);
  archiveRef.current = archive;

  const restore = useCallback((ids: string[]) => {
    setRemovedIds((prev) => without(prev, ids));
    setExitingIds((prev) => without(prev, ids));
  }, []);

  const runCommit = useCallback(
    (ids: string[]) => {
      ids.forEach((id) => {
        void Promise.resolve(archiveRef.current(id)).catch(() => {
          // Surface the failure: bring the row back, offer a retry.
          restore([id]);
          showToast({
            variant: 'error',
            message: "Couldn't archive, retry?",
            action: { label: 'Retry', onClick: () => runCommit([id]) },
          });
        });
      });
    },
    [restore, showToast],
  );

  const commitBatch = useCallback(
    (batchId: string) => {
      const batch = batchesRef.current.get(batchId);
      if (!batch) return;
      batchesRef.current.delete(batchId);
      window.clearTimeout(batch.commitTimer);
      dismissToast(batch.toastId);
      runCommit(batch.ids);
    },
    [dismissToast, runCommit],
  );

  const undoBatch = useCallback(
    (batchId: string) => {
      const batch = batchesRef.current.get(batchId);
      if (!batch) return;
      batchesRef.current.delete(batchId);
      window.clearTimeout(batch.commitTimer);
      restore(batch.ids);
    },
    [restore],
  );

  const archiveWithUndo = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const batchId = `arch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      if (motionEnabledNow()) {
        // Slide the row(s) off first, then drop them so the gap closes.
        setExitingIds((prev) => withAll(prev, ids));
        window.setTimeout(() => {
          setExitingIds((prev) => without(prev, ids));
          setRemovedIds((prev) => withAll(prev, ids));
        }, EXIT_MS);
      } else {
        setRemovedIds((prev) => withAll(prev, ids));
      }

      const toastId = showToast({
        variant: 'info',
        message: ids.length > 1 ? `Archived ${ids.length}` : 'Archived',
        action: { label: 'Undo', onClick: () => undoBatch(batchId) },
      });
      const commitTimer = window.setTimeout(() => commitBatch(batchId), UNDO_WINDOW_MS);
      batchesRef.current.set(batchId, { ids, commitTimer, toastId });
    },
    [showToast, undoBatch, commitBatch],
  );

  // Flush any pending commits on unmount so leaving the page still archives.
  const runCommitRef = useRef(runCommit);
  runCommitRef.current = runCommit;
  useEffect(
    () => () => {
      batchesRef.current.forEach((batch) => {
        window.clearTimeout(batch.commitTimer);
        runCommitRef.current(batch.ids);
      });
      batchesRef.current.clear();
    },
    [],
  );

  return { exitingIds, removedIds, archiveWithUndo };
}
