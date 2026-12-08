/**
 * The retry affordance for an async error branch.
 *
 * `ErrorState` is documented as always pairing with a real retry CTA wired to
 * `query.refetch()` — never a one-line red error — so the button that does it
 * lives in one place rather than being re-typed per surface.
 */
export function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
    >
      Try again
    </button>
  );
}
