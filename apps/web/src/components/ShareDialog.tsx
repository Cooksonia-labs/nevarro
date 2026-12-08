import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Mail, Share2, X } from 'lucide-react';
import { useCreateShare, useSendShare } from '@nevarro/hooks';
import { ApiError, type CreateShareResponse } from '@nevarro/api-client';
import { useToast } from '../lib/toast';
import { buildSharePreviewUrl } from '../lib/share-preview-url';
import { API_BASE } from '../lib/config';

// The link we hand out points at the API's OG-preview endpoint, not the SPA,
// so Slack / iMessage / Twitter can read the meta tags. It meta-refreshes real
// browsers on to the SPA reader at /s/:token. See buildSharePreviewUrl.
const EXPIRY_OPTIONS = [
  { label: '7 days', value: 7 },
  { label: '30 days', value: 30 },
  { label: '90 days', value: 90 },
];

export interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  issueId: string;
  issueSubject: string;
  /**
   * Existing share for this issue, if the sharer has already created one.
   * When present we surface its URL + view count instead of forcing a new
   * one — keeps the link stable for recipients who already opened it.
   */
  existingShare?: { token: string; url: string; viewCount: number; expiresAt: string } | null;
}

interface ActiveShare {
  token: string;
  expiresAt: string;
  viewCount: number;
}

export function ShareDialog(props: ShareDialogProps) {
  const { showToast } = useToast();
  const createShare = useCreateShare(props.issueId);
  const sendShare = useSendShare();

  const [expiryDays, setExpiryDays] = useState(30);
  const [recipient, setRecipient] = useState('');
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const [active, setActive] = useState<ActiveShare | null>(
    props.existingShare
      ? {
          token: props.existingShare.token,
          expiresAt: props.existingShare.expiresAt,
          viewCount: props.existingShare.viewCount,
        }
      : null,
  );

  // Crawler-friendly OG-preview URL for the active share; null until one exists.
  const shareUrl = active ? buildSharePreviewUrl(API_BASE, active.token) : null;

  useEffect(() => {
    if (props.open) {
      closeButtonRef.current?.focus();
    } else {
      setCopied(false);
    }
  }, [props.open]);

  if (!props.open) return null;

  const handleCreate = async () => {
    try {
      const res: CreateShareResponse = await createShare.mutateAsync({
        issueId: props.issueId,
        expiryDays,
      });
      setActive({
        token: res.token,
        expiresAt: res.expiresAt,
        viewCount: res.viewCount,
      });
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 429
          ? "You've hit today's share limit. Try again tomorrow."
          : 'Could not create share link.';
      showToast({ variant: 'error', message });
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      showToast({ variant: 'error', message: 'Copy failed — select and copy manually.' });
    }
  };

  const handleNativeShare = async () => {
    if (!shareUrl || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({
        title: props.issueSubject,
        text: `Read "${props.issueSubject}" on Nevarro`,
        url: shareUrl,
      });
    } catch {
      // user cancelled — no-op
    }
  };

  const handleSendToFriend = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!active || !recipient) return;
    try {
      await sendShare.mutateAsync({
        token: active.token,
        recipientEmail: recipient,
        ...(note ? { personalNote: note } : {}),
      });
      // Delivery is deliberately opaque: Nevarro users get it in their inbox,
      // everyone else gets the share email — and we don't reveal which.
      showToast({ variant: 'success', message: `Sent to ${recipient}` });
      setRecipient('');
      setNote('');
    } catch {
      showToast({ variant: 'error', message: 'Could not send.' });
    }
  };

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const expiryLabel = active ? formatExpiry(active.expiresAt) : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-dialog-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={props.onClose}
    >
      <div
        className="material-strong w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 id="share-dialog-title" className="text-lg font-semibold">
              Share this issue
            </h2>
            <p className="mt-1 truncate text-sm text-muted">{props.issueSubject}</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={props.onClose}
            aria-label="Close"
            className="rounded p-1 text-muted hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X size={16} />
          </button>
        </div>

        {!active ? (
          <div className="space-y-4">
            <div>
              <label htmlFor="share-expiry" className="block text-sm font-medium">
                Link expires after
              </label>
              <select
                id="share-expiry"
                value={expiryDays}
                onChange={(e) => setExpiryDays(Number(e.target.value))}
                className="mt-1 w-full rounded border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm"
              >
                {EXPIRY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleCreate}
              disabled={createShare.isPending}
              className="inline-flex w-full items-center justify-center gap-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:hover:bg-neutral-300"
            >
              <Share2 size={14} />
              {createShare.isPending ? 'Creating link…' : 'Create share link'}
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <div>
              <label htmlFor="share-url" className="block text-sm font-medium">
                Link
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id="share-url"
                  readOnly
                  value={shareUrl ?? ''}
                  className="flex-1 rounded border border-neutral-300 bg-neutral-50 px-3 py-2 font-mono text-xs text-neutral-700"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  aria-label={copied ? 'Copied' : 'Copy link'}
                  className="inline-flex items-center gap-1 rounded border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="mt-2 text-xs text-muted">
                {`${active.viewCount} view${active.viewCount === 1 ? '' : 's'}`}
                {expiryLabel ? ` · expires ${expiryLabel}` : ''}
              </p>
            </div>

            {canNativeShare ? (
              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex w-full items-center justify-center gap-2 rounded border border-neutral-300 px-4 py-2 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <Share2 size={14} />
                Share via…
              </button>
            ) : null}

            <form
              onSubmit={handleSendToFriend}
              className="space-y-2 border-t border-neutral-200 pt-4"
            >
              <label htmlFor="share-email" className="block text-sm font-medium">
                Or send to a friend
              </label>
              <p className="text-xs text-muted">
                Friends on Nevarro get it right in their inbox; everyone else gets an email.
              </p>
              <input
                id="share-email"
                type="email"
                required
                placeholder="friend@example.com"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                className="w-full rounded border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm"
              />
              <textarea
                placeholder="Add a personal note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                className="w-full rounded border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={sendShare.isPending || !recipient}
                className="inline-flex w-full items-center justify-center gap-2 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:hover:bg-neutral-300"
              >
                <Mail size={14} />
                {sendShare.isPending ? 'Sending…' : 'Send'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

function formatExpiry(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
