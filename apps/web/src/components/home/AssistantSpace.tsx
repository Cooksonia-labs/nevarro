import { HomeIcons } from '@nevarro/ui';
import { useAsk } from '../ask/ask-context';
import { SpaceIntroButton } from './space-intros/SpaceIntroButton';

/**
 * The Assistant space.
 *
 * "Ask your library" is **live** — grounded, cited answers over the issues you've
 * received. This space is its front door: the ask bar and the example prompts open
 * the real Ask panel, the same one the global dock and the reader use, so there is
 * one conversation surface rather than two.
 *
 * This space is deliberately just the ask bar. It used to carry a "Coming next"
 * grid of "Soon" cards (summaries, translate, task extraction, an agent, a mentions
 * tracker) advertising work that isn't built — a roadmap promise rendered to users
 * as if it were product. Unbuilt capabilities belong in `followups/`, not in the UI.
 * Don't reintroduce a teaser card here; ship the capability instead.
 */

const EXAMPLE_PROMPTS = [
  'Summarize today in 2 minutes',
  'What did my finance newsletters say about rates?',
  'Find everything I saved on AI agents',
];

export function AssistantSpace() {
  const { openAsk } = useAsk();

  return (
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
      <header className="mb-8">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Assistant
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          Ask your library
        </h1>
        <div className="mt-3.5">
          <SpaceIntroButton label="How the Assistant works" />
        </div>
      </header>

      {/* Opens the real Ask panel — the same surface as the global dock. */}
      <div className="mb-4 rounded-3xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-5">
        <button
          type="button"
          onClick={() => openAsk({ mode: 'library' })}
          data-testid="assistant-ask-bar"
          className="flex w-full items-center gap-2.5 rounded-2xl border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-4 py-3 text-left transition-colors hover:border-[color:var(--accent)]"
        >
          <HomeIcons.Sparkles size={18} strokeWidth={1.8} className="text-[color:var(--accent)]" />
          <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--text-muted)]">
            Ask anything across everything you’ve received…
          </span>
          <span className="rounded-lg bg-[color:var(--accent)] px-3 py-1.5 text-xs font-semibold text-[color:var(--n-50)]">
            Ask
          </span>
        </button>
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLE_PROMPTS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => openAsk({ mode: 'library', question: p })}
              className="rounded-full border border-[color:var(--n-200)] px-3 py-1.5 text-xs text-[color:var(--text-muted)] transition-colors hover:border-[color:var(--accent)] hover:text-[color:var(--n-900)]"
            >
              {p}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-[color:var(--text-muted)]">
          Answers are drawn from the issues you’ve received, with the sources they came from.
        </p>
      </div>
    </div>
  );
}
