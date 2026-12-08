import { useSecurityCheck } from '../lib/security/security-check';

/**
 * Dev-only harness for the security-check gate (the pixel-art space battle).
 * Visit /dev/security-check to watch the loop → victory beat on demand without
 * having to clear your session. The gate itself is mounted globally in main.tsx.
 */
export function DevSecurityCheckPage() {
  const { run, begin, complete, phase } = useSecurityCheck();

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-6 p-8">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-[color:var(--n-900)]">Security check gate</h1>
        <p className="text-sm text-[color:var(--text-muted)]">
          Current phase: <code className="font-mono">{phase}</code>. Trigger a check to watch the
          space battle loop, then play the victory beat when it resolves.
        </p>
      </header>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => run(wait(3500), { force: true })}
          className="rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
        >
          Run a 3.5s check (battle → victory)
        </button>
        <button
          type="button"
          onClick={() => run(wait(1200), { victory: false, force: true })}
          className="rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
        >
          Run a failed check (no victory)
        </button>
        <button
          type="button"
          onClick={() => begin({ force: true })}
          className="rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
        >
          Begin (hold open)
        </button>
        <button
          type="button"
          onClick={() => complete()}
          className="rounded-md border border-[color:var(--n-300)] px-4 py-2 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
        >
          Complete
        </button>
      </div>

      <p className="text-xs text-[color:var(--text-muted)]">
        With “Reduce motion &amp; effects” on (or OS reduced-motion), the gate shows a calm static
        card and clears the moment the check resolves — no battle, no synthetic delay.
      </p>
    </main>
  );
}
