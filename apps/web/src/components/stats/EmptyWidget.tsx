interface Props {
  /** Short headline ("Read a few issues to unlock this"). */
  message: string;
  /** Optional "Come back in N days" hint computed by the caller. */
  comeBackIn?: string;
}

/**
 * Replaces a chart when there is too little data to draw it
 * meaningfully. Never show a one-point chart that looks like a bug —
 * show this instead.
 */
export function EmptyWidget({ message, comeBackIn }: Props) {
  return (
    <div
      data-testid="empty-widget"
      className="flex h-full w-full flex-col items-center justify-center rounded-md border border-dashed border-[color:var(--n-300)] px-4 text-center"
    >
      <p className="text-sm text-[color:var(--n-700)]">{message}</p>
      {comeBackIn ? (
        <p className="mt-1 text-xs text-[color:var(--text-muted)]">{comeBackIn}</p>
      ) : null}
    </div>
  );
}

/**
 * Helper: given an observed `daysWithData` and the threshold the
 * widget needs, returns a "Come back in N days" string, or null when
 * the threshold is met.
 */
export function comeBackInLabel(daysWithData: number, neededDays: number): string | null {
  const remaining = Math.max(0, neededDays - daysWithData);
  if (remaining === 0) return null;
  if (remaining === 1) return 'Come back tomorrow';
  return `Come back in ${remaining} days`;
}
