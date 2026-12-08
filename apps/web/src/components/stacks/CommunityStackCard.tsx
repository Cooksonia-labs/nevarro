import { useState } from 'react';
import { Link } from 'react-router-dom';
import { HomeIcons } from '@nevarro/ui';
import { useSaveStack, useUnsaveStack } from '@nevarro/hooks';
import type { CommunityStack } from '@nevarro/api-client';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { useToast } from '../../lib/toast';

/** "@handle" (or the display name, or "Someone") for a stack's curator. */
function curatorLabel(curator: CommunityStack['curator']): string {
  if (curator.username) return `@${curator.username}`;
  if (curator.displayName) return curator.displayName;
  return 'Someone';
}

/**
 * A public stack as it appears in the Explore grid / Saved shelf: emoji, title,
 * curator, a stacked-favicon preview, and a save (bookmark) toggle. The card
 * links to the public stack page; the save button doesn't navigate.
 */
export function CommunityStackCard({ stack }: { stack: CommunityStack }) {
  const save = useSaveStack();
  const unsave = useUnsaveStack();
  const { showToast } = useToast();
  const [saved, setSaved] = useState(stack.saved);
  const [saveCount, setSaveCount] = useState(stack.saveCount);

  function toggleSave(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const next = !saved;
    setSaved(next);
    setSaveCount((c) => c + (next ? 1 : -1));
    const mutation = next ? save : unsave;
    mutation.mutate(stack.id, {
      onError: () => {
        setSaved(!next);
        setSaveCount((c) => c + (next ? -1 : 1));
        showToast({ variant: 'error', message: 'Couldn’t update. Please try again.' });
      },
    });
  }

  return (
    <Link
      to={`/stack/${stack.token}`}
      data-testid={`community-stack-${stack.id}`}
      className="group flex flex-col gap-3 rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4 transition-colors hover:border-[color:var(--accent)]"
    >
      <div className="flex items-start gap-3">
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[color:var(--n-200)] text-2xl"
          aria-hidden
        >
          {stack.coverEmoji || <HomeIcons.Layers size={22} aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold text-[color:var(--n-900)]">
            {stack.title}
          </h3>
          <p className="truncate text-xs text-[color:var(--text-muted)]">
            {curatorLabel(stack.curator)} · {stack.itemCount}{' '}
            {stack.itemCount === 1 ? 'newsletter' : 'newsletters'}
          </p>
        </div>
        <button
          type="button"
          onClick={toggleSave}
          aria-pressed={saved}
          aria-label={saved ? 'Unsave stack' : 'Save stack'}
          data-testid={`community-save-${stack.id}`}
          className={
            'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ' +
            (saved
              ? 'border-[color:var(--accent)] bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] text-[color:var(--accent)]'
              : 'border-[color:var(--n-300)] text-[color:var(--n-700)] hover:bg-[color:var(--n-200)]')
          }
        >
          <HomeIcons.BookOpen size={13} strokeWidth={2} />
          {saveCount}
        </button>
      </div>

      {stack.previewDomains.length > 0 ? (
        <div className="flex items-center -space-x-2" aria-hidden>
          {stack.previewDomains.map((domain) => (
            <span key={domain} className="rounded-full ring-2 ring-[color:var(--n-100)]">
              <NewsletterLogo domain={domain} name={domain} size={24} />
            </span>
          ))}
          {stack.itemCount > stack.previewDomains.length ? (
            <span className="grid h-6 min-w-6 place-items-center rounded-full bg-[color:var(--n-200)] px-1.5 text-[10px] font-bold text-[color:var(--text-muted)] ring-2 ring-[color:var(--n-100)]">
              +{stack.itemCount - stack.previewDomains.length}
            </span>
          ) : null}
        </div>
      ) : null}
    </Link>
  );
}
