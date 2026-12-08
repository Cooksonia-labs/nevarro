import { Mark, Wordmark, neutralSteps, tokens } from '@nevarro/ui';

const semanticRows = [
  { label: 'Accent', light: tokens.accent.light, dark: tokens.accent.dark },
  { label: 'Spend', light: tokens.spend.light, dark: tokens.spend.dark },
  { label: 'Success', light: tokens.success.light, dark: tokens.success.dark },
  { label: 'Danger', light: tokens.danger.light, dark: tokens.danger.dark },
];

const logoFixtures = [16, 32, 96, 256] as const;

function Swatch({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded border border-neutral-300 px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        <span
          className="inline-block h-4 w-4 rounded-sm border border-black/10"
          style={{ background: value }}
        />
        <span className="font-medium">{name}</span>
      </div>
      <code className="font-mono text-neutral-600">{value}</code>
    </div>
  );
}

function ModePreview({ mode, children }: { mode: 'light' | 'dark'; children: React.ReactNode }) {
  const isDark = mode === 'dark';
  return (
    <div
      className={`${isDark ? 'dark' : ''} rounded-lg border p-5`}
      style={{
        background: isDark ? tokens.neutral.dark[50] : tokens.neutral.light[50],
        color: isDark ? tokens.neutral.dark[900] : tokens.neutral.light[900],
        borderColor: isDark ? tokens.neutral.dark[200] : tokens.neutral.light[200],
      }}
    >
      {children}
    </div>
  );
}

export function DevComponentsPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-8 p-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Brand components</h1>
        <p className="text-sm text-neutral-600">
          Direction: Financial leaning Editorial. Warm neutrals, a single brand accent, a single
          spend color. Rendered in light and dark side-by-side.
        </p>
      </header>

      <section className="grid gap-4 md:grid-cols-2">
        {(['light', 'dark'] as const).map((mode) => (
          <ModePreview key={mode} mode={mode}>
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide opacity-70">
              Logo fixtures · {mode}
            </h2>
            <div className="space-y-4">
              {logoFixtures.map((size) => (
                <div key={size} className="flex items-center gap-4">
                  <Mark size={size} />
                  <Wordmark size={size} />
                  <span className="text-xs opacity-60">{size}px</span>
                </div>
              ))}
            </div>
          </ModePreview>
        ))}
      </section>

      <section className="rounded-lg border border-neutral-300 bg-neutral-50 p-5">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-neutral-600">
          Semantic colors
        </h2>
        <div className="space-y-2">
          {semanticRows.map((row) => (
            <div key={row.label} className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <Swatch name={`${row.label} · light`} value={row.light} />
              <Swatch name={`${row.label} · dark`} value={row.dark} />
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-lg border border-neutral-300 bg-neutral-50 p-5">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-neutral-600">
          Neutral ramp (12-step)
        </h2>
        <div className="grid gap-2 md:grid-cols-2">
          {neutralSteps.map((step) => (
            <div key={step} className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <Swatch name={`n-${step} · light`} value={tokens.neutral.light[step]} />
              <Swatch name={`n-${step} · dark`} value={tokens.neutral.dark[step]} />
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
