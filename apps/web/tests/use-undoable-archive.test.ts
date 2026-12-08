import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useUndoableArchive } from '../src/lib/inbox/use-undoable-archive';

interface ToastInput {
  action?: { label: string; onClick: () => void };
}

function setup() {
  const archive = vi.fn().mockResolvedValue(undefined);
  const dismissToast = vi.fn();
  const captured: { onUndo?: () => void } = {};
  const showToast = vi.fn((input: ToastInput) => {
    captured.onUndo = input.action?.onClick;
    return 'toast-1';
  });
  const hook = renderHook(() => useUndoableArchive({ archive, showToast, dismissToast }));
  return { archive, showToast, dismissToast, captured, hook };
}

describe('useUndoableArchive', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('defers the archive until the undo window elapses', () => {
    vi.useFakeTimers();
    const { archive, hook } = setup();

    act(() => hook.result.current.archiveWithUndo(['i1']));
    expect(archive).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(5000));
    expect(archive).toHaveBeenCalledWith('i1');
  });

  it('undo brings the row back and cancels the pending commit', () => {
    vi.useFakeTimers();
    const { archive, captured, hook } = setup();

    act(() => hook.result.current.archiveWithUndo(['i1']));
    act(() => vi.advanceTimersByTime(250)); // past the exit animation → removed
    expect(hook.result.current.removedIds.has('i1')).toBe(true);

    act(() => captured.onUndo?.());
    expect(hook.result.current.removedIds.has('i1')).toBe(false);

    act(() => vi.advanceTimersByTime(6000));
    expect(archive).not.toHaveBeenCalled();
  });

  it('batches a bulk archive into one toast', () => {
    vi.useFakeTimers();
    const { showToast, hook } = setup();

    act(() => hook.result.current.archiveWithUndo(['i1', 'i2', 'i3']));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]![0]).toMatchObject({ message: 'Archived 3' });
  });

  it('flushes pending commits on unmount so nothing is dropped', () => {
    vi.useFakeTimers();
    const { archive, hook } = setup();

    act(() => hook.result.current.archiveWithUndo(['i1', 'i2']));
    expect(archive).not.toHaveBeenCalled();

    act(() => hook.unmount());
    expect(archive).toHaveBeenCalledWith('i1');
    expect(archive).toHaveBeenCalledWith('i2');
  });
});
