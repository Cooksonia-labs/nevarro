import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '@nevarro/api-client';
import { useDeleteAccount } from '@nevarro/hooks';
import { useToast } from '../../lib/toast';

export interface DeleteAccountDialogProps {
  open: boolean;
  onClose: () => void;
  /** Password accounts confirm with their password; OAuth-only accounts type their email. */
  hasPassword: boolean;
  email: string;
}

/**
 * Irreversible account-deletion confirmation. Re-verifies control before firing
 * `DELETE /auth/me`: the current password for password accounts, an exact email
 * match for OAuth-only accounts. On success the session is already cleared, so
 * we drop cached state and land the user back on the marketing home.
 */
export function DeleteAccountDialog({
  open,
  onClose,
  hasPassword,
  email,
}: DeleteAccountDialogProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const deleteAccount = useDeleteAccount();
  const navigate = useNavigate();
  const { showToast } = useToast();

  useEffect(() => {
    if (open) {
      setValue('');
      setError(null);
      inputRef.current?.focus();
    }
  }, [open]);

  if (!open) return null;

  // For OAuth-only accounts, require the typed email to match exactly before the
  // button arms — a small guard against an accidental irreversible click.
  const emailMatches = value.trim().toLowerCase() === email.toLowerCase();
  const canSubmit = hasPassword ? value.length > 0 : emailMatches;

  async function handleDelete() {
    setError(null);
    try {
      await deleteAccount.mutateAsync(
        hasPassword ? { password: value } : { confirmEmail: value.trim() },
      );
      showToast({ variant: 'success', message: 'Your account has been deleted.' });
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setError(hasPassword ? 'Password is incorrect.' : 'That email doesn’t match.');
      } else {
        setError('Something went wrong. Please try again.');
      }
      inputRef.current?.focus();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-title"
      data-testid="delete-account-dialog"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <h2
          id="delete-account-title"
          className="text-base font-semibold text-[color:var(--danger)]"
        >
          Delete your account
        </h2>
        <p className="mt-2 text-sm text-muted">
          This permanently removes your account, subscriptions, reading history, and saved editions.
          It can’t be undone.
        </p>

        <label htmlFor="delete-account-confirm" className="mt-4 block text-sm font-medium">
          {hasPassword ? 'Enter your password to confirm' : 'Type your email to confirm'}
        </label>
        <input
          ref={inputRef}
          id="delete-account-confirm"
          type={hasPassword ? 'password' : 'email'}
          autoComplete={hasPassword ? 'current-password' : 'email'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit && !deleteAccount.isPending) void handleDelete();
          }}
          placeholder={hasPassword ? '••••••••' : email}
          className="mt-1 w-full rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-2 text-sm"
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-[color:var(--danger)]">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={!canSubmit || deleteAccount.isPending}
            className="rounded-md bg-[color:var(--danger)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {deleteAccount.isPending ? 'Deleting…' : 'Delete account'}
          </button>
        </div>
      </div>
    </div>
  );
}
