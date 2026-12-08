import { useEffect, useState } from 'react';
import { HomeIcons } from '@nevarro/ui';
import { useUpdateStack } from '@nevarro/hooks';
import type { StackDetail } from '@nevarro/api-client';
import { useToast } from '../../lib/toast';

export interface ShareStackDialogProps {
  open: boolean;
  onClose: () => void;
  stack: StackDetail;
}

/**
 * Share a stack: flip it between private and "anyone with the link", and copy
 * the public URL. Toggling on sets visibility UNLISTED; off returns it PRIVATE
 * (the link stops resolving).
 */
export function ShareStackDialog({ open, onClose, stack }: ShareStackDialogProps) {
  const update = useUpdateStack(stack.id);
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);

  const isShared = stack.visibility !== 'PRIVATE';
  const isListed = stack.visibility === 'PUBLIC';
  const shareUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/stack/${stack.token}` : '';

  useEffect(() => {
    if (!open) return undefined;
    setCopied(false);
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  function setVisibility(visibility: 'PRIVATE' | 'UNLISTED' | 'PUBLIC') {
    update.mutate(
      { visibility },
      {
        onError: () =>
          showToast({ variant: 'error', message: 'Couldn’t update sharing. Please try again.' }),
      },
    );
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      showToast({ variant: 'success', message: 'Link copied' });
    } catch {
      showToast({ variant: 'error', message: 'Couldn’t copy the link.' });
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-stack-title"
      data-testid="share-stack-dialog"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <h2 id="share-stack-title" className="text-base font-semibold text-[color:var(--n-900)]">
          Share “{stack.title}”
        </h2>
        <p className="mt-1 text-sm text-[color:var(--text-muted)]">
          Anyone with the link can view the stack and subscribe to the whole set in one tap.
        </p>

        <label className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-3.5 py-3">
          <span className="text-sm font-semibold text-[color:var(--n-900)]">
            Anyone with the link
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={isShared}
            onChange={(e) => setVisibility(e.target.checked ? 'UNLISTED' : 'PRIVATE')}
            data-testid="share-stack-toggle"
            aria-label="Anyone with the link can view"
            className="h-5 w-5 accent-[color:var(--accent)]"
          />
        </label>

        {isShared ? (
          <>
            <div className="mt-3 flex items-center gap-2">
              <input
                readOnly
                value={shareUrl}
                aria-label="Share link"
                data-testid="share-stack-url"
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-2 text-xs text-[color:var(--n-700)] outline-none"
              />
              <button
                type="button"
                onClick={copyLink}
                data-testid="share-stack-copy"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[color:var(--accent)] px-3 py-2 text-sm font-semibold text-[color:var(--n-50)] hover:opacity-90"
              >
                {copied ? (
                  <HomeIcons.Check size={15} strokeWidth={2.2} />
                ) : (
                  <HomeIcons.Share2 size={15} strokeWidth={1.8} />
                )}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <label className="mt-3 flex items-start gap-2.5">
              <input
                type="checkbox"
                checked={isListed}
                onChange={(e) => setVisibility(e.target.checked ? 'PUBLIC' : 'UNLISTED')}
                data-testid="share-stack-listed"
                className="mt-0.5 h-4 w-4 accent-[color:var(--accent)]"
              />
              <span className="text-xs text-[color:var(--n-700)]">
                <span className="font-semibold">List in Explore</span> — let anyone discover this
                stack in the community, not just people with the link.
              </span>
            </label>
          </>
        ) : (
          <p className="mt-3 text-xs text-[color:var(--text-muted)]">
            Turn this on to get a shareable link. While off, the link won’t resolve.
          </p>
        )}

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
