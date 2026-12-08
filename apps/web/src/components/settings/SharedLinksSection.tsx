import { useState } from 'react';
import type { OwnedShare } from '@nevarro/api-client';
import {
  EmptyState,
  LoadingState,
  NoDataIllustration,
  SettingsSection,
  Spinner,
} from '@nevarro/ui';
import { useMyShares, useRevokeShare } from '@nevarro/hooks';
import { useToast } from '../../lib/toast';

/**
 * Settings → Shared links. A share link is a **capability**: 144 bits of token
 * that render a full newsletter body to anyone holding it, for up to a year.
 * Until this existed there was no way to see what you had given out and no way
 * to take one back — a mis-sent link stayed live until it expired.
 *
 * Dead links are listed deliberately. Hiding them would leave no way to tell a
 * link you revoked from one that never existed, and no record that you shared
 * a given edition at all.
 */
function statusLabel(share: OwnedShare): { text: string; tone: string } {
  if (share.status === 'revoked') return { text: 'Revoked', tone: 'text-muted' };
  if (share.status === 'expired') return { text: 'Expired', tone: 'text-muted' };
  return { text: 'Active', tone: 'text-[var(--success)]' };
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function ShareRow({ share }: { share: OwnedShare }) {
  const revoke = useRevokeShare();
  const { showToast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const status = statusLabel(share);
  const live = share.status === 'active';

  const onRevoke = () => {
    revoke.mutate(share.token, {
      onSuccess: (result) =>
        showToast({
          variant: 'success',
          message:
            result.retractedCopies > 0
              ? `Link revoked, and removed from ${result.retractedCopies === 1 ? 'the inbox' : `${result.retractedCopies} inboxes`} you sent it to.`
              : 'Link revoked. Anyone holding it now sees “no longer available”.',
        }),
      onError: () =>
        showToast({ variant: 'error', message: 'Could not revoke that link. Try again.' }),
    });
  };

  return (
    <li
      className="flex flex-col gap-2 border-b border-[var(--n-200)] py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
      data-testid="shared-link-row"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{share.subject}</p>
        <p className="text-muted text-xs">
          {share.senderName} · shared {formatDate(share.createdAt)} ·{' '}
          <span className={status.tone} data-testid="shared-link-status">
            {status.text}
          </span>
          {live && ` · expires ${formatDate(share.expiresAt)}`}
          {share.viewCount > 0 && ` · ${share.viewCount} view${share.viewCount === 1 ? '' : 's'}`}
        </p>
      </div>

      {live &&
        (confirming ? (
          <div className="flex shrink-0 items-center gap-2">
            <span className="text-muted text-xs">Revoke this link?</span>
            <button
              type="button"
              onClick={onRevoke}
              disabled={revoke.isPending}
              className="rounded-lg border border-[var(--danger)] px-2 py-1 text-xs text-[var(--danger)]"
              data-testid="shared-link-revoke-confirm"
            >
              {revoke.isPending ? <Spinner /> : 'Revoke'}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="text-muted rounded-lg px-2 py-1 text-xs"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="shrink-0 self-start rounded-lg border border-[var(--n-300)] px-2 py-1 text-xs sm:self-auto"
            data-testid="shared-link-revoke"
          >
            Revoke
          </button>
        ))}
    </li>
  );
}

export function SharedLinksSection() {
  const { data, isLoading, isError } = useMyShares();
  const shares = data?.shares ?? [];

  return (
    <SettingsSection
      id="shared-links"
      title="Shared links"
      description="Editions you've shared by link. Revoking one takes it down immediately, including copies you sent to other Nevarro inboxes."
    >
      {isLoading ? (
        <LoadingState />
      ) : isError ? (
        <p className="text-muted text-sm">Could not load your shared links.</p>
      ) : shares.length === 0 ? (
        <EmptyState
          illustration={<NoDataIllustration />}
          variant="terminal"
          title="Nothing shared yet"
          description="Links you create from an edition's share button will appear here."
        />
      ) : (
        <ul className="-my-1">
          {shares.map((share) => (
            <ShareRow key={share.id} share={share} />
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
