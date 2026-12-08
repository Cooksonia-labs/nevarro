import { Link } from 'react-router-dom';
import { HomeIcons } from '@nevarro/ui';
import { usePinnedStack, useSetPinnedStack } from '@nevarro/hooks';
import { NewsletterLogo } from '../inbox/NewsletterLogo';

/**
 * The stack the reader pinned, sitting above everything else on Home.
 *
 * Renders nothing at all when nothing is pinned — no empty slot, no "pin a
 * stack" prompt. Home's first screen belongs to reading; an unpinned reader
 * should see exactly what they saw before this feature existed, and the pin
 * affordance lives where stacks already are.
 *
 * Deliberately a strip rather than a full card: it sits above the "start here"
 * hero, so anything taller would push the actual reading below the fold and
 * invert the priority the page is built around.
 *
 * The **whole strip** opens the stack. Only the title text used to, which left
 * the emoji, the count, the preview logos and every gap between them inert —
 * most of the row looked clickable and was not.
 */
export function PinnedStackCard() {
  const pinnedQuery = usePinnedStack();
  const setPinned = useSetPinnedStack();
  const stack = pinnedQuery.data?.stack ?? null;

  if (!stack) return null;

  return (
    <section
      data-testid="pinned-stack"
      aria-labelledby="pinned-stack-title"
      className="relative mb-7"
    >
      {/* The whole strip is the target. It used to be the title text alone —
          a short run of text inside a full-width row, so a click on the emoji,
          the count, the logos or any of the gap between them did nothing, which
          is most of what there is to aim at.

          `Unpin` stays a **sibling** of the link, never a child: a <button>
          inside an <a> is invalid HTML and browsers disagree about which one a
          click reaches. Same rule `StackCard`'s pin follows. */}
      <Link
        to={`/stacks/${stack.id}`}
        data-testid="pinned-stack-open"
        // Without this the link's accessible name is every scrap of text inside
        // it run together — "Pinned <title> N newsletters" — which reads badly
        // and buries the one word that matters.
        aria-label={`Open ${stack.title}`}
        className="flex items-center gap-3.5 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] py-3.5 pl-4 pr-24 transition-colors hover:border-[color:var(--accent)]"
      >
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[color:var(--n-200)] text-2xl"
          aria-hidden
        >
          {stack.coverEmoji || <HomeIcons.Layers size={21} strokeWidth={1.8} />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[color:var(--accent)]">
            <HomeIcons.Pin size={12} strokeWidth={2.2} aria-hidden />
            Pinned
          </div>
          <h2
            id="pinned-stack-title"
            className="mt-0.5 truncate text-[15px] font-semibold text-[color:var(--n-900)]"
          >
            {stack.title}
          </h2>
          <p className="text-xs text-[color:var(--text-muted)]">
            {stack.itemCount} {stack.itemCount === 1 ? 'newsletter' : 'newsletters'}
          </p>
        </div>

        {stack.previewDomains.length > 0 ? (
          <div className="hidden items-center -space-x-2 sm:flex" aria-hidden>
            {stack.previewDomains.map((domain) => (
              <span key={domain} className="rounded-full ring-2 ring-[color:var(--n-100)]">
                <NewsletterLogo domain={domain} name={domain} size={24} />
              </span>
            ))}
          </div>
        ) : null}
      </Link>

      <button
        type="button"
        onClick={() => setPinned.mutate(null)}
        disabled={setPinned.isPending}
        data-testid="unpin-stack"
        className="absolute right-4 top-1/2 shrink-0 -translate-y-1/2 rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)] disabled:opacity-50"
      >
        Unpin
      </button>
    </section>
  );
}
