import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMasterSenders, useRegisterMasterSender } from '@nevarro/hooks';
import { ApiError, type MasterSenderItem } from '@nevarro/api-client';
import { EmptyState, LoadingState, NoDataIllustration, Skeleton } from '@nevarro/ui';
import { useToast } from '../lib/toast';

/**
 * Admin registration + roster for senders Nevarro carries via the master
 * ingest address (Phase 6 master-address routing). The backend
 * (`GET/POST /admin/senders`) existed with no UI — this is that UI.
 */
export function AdminSendersPage() {
  const sendersQuery = useMasterSenders();
  const items = sendersQuery.data ?? [];

  return (
    <main className="mx-auto max-w-3xl p-6">
      <header className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Master senders</h1>
        <nav className="flex gap-4 text-sm text-muted">
          <Link to="/admin/editorial" className="hover:underline">
            Editorial picks →
          </Link>
          <Link to="/admin/newsletter-requests" className="hover:underline">
            Requests →
          </Link>
        </nav>
      </header>

      <RegisterSenderForm />

      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-muted">
        Carried senders
      </h2>
      {sendersQuery.isLoading ? (
        <LoadingState ariaLabel="Loading senders">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} height={64} />
          ))}
        </LoadingState>
      ) : items.length === 0 ? (
        <EmptyState
          variant="terminal"
          illustration={<NoDataIllustration />}
          title="No master senders yet"
          description="Register a sender above to route its editions through the master ingest address."
        />
      ) : (
        <ul className="space-y-3" data-testid="admin-senders-list">
          {items.map((item) => (
            <SenderRow key={item.senderId} item={item} />
          ))}
        </ul>
      )}
    </main>
  );
}

function RegisterSenderForm() {
  const register = useRegisterMasterSender();
  const { showToast } = useToast();
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('');
  const [sentinelFirstName, setSentinelFirstName] = useState('');
  const [sentinelLastName, setSentinelLastName] = useState('');

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    register.mutate(
      {
        fromEmail: fromEmail.trim(),
        fromName: fromName.trim(),
        ...(sentinelFirstName.trim() ? { sentinelFirstName: sentinelFirstName.trim() } : {}),
        ...(sentinelLastName.trim() ? { sentinelLastName: sentinelLastName.trim() } : {}),
      },
      {
        onSuccess: () => {
          showToast({ variant: 'success', message: `Registered ${fromEmail}` });
          setFromEmail('');
          setFromName('');
          setSentinelFirstName('');
          setSentinelLastName('');
        },
        onError: (err) => {
          const message =
            err instanceof ApiError && err.status === 400
              ? 'A sentinel first name is required (or set SENTINEL_FIRST_NAME on the server).'
              : 'Could not register that sender.';
          showToast({ variant: 'error', message });
        },
      },
    );
  };

  return (
    <form
      onSubmit={onSubmit}
      data-testid="register-sender-form"
      className="rounded-lg border border-neutral-200 bg-neutral-50 p-4"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Sender email" required>
          <input
            type="email"
            required
            value={fromEmail}
            onChange={(e) => setFromEmail(e.target.value)}
            placeholder="hello@newsletter.com"
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Sender name" required>
          <input
            type="text"
            required
            value={fromName}
            onChange={(e) => setFromName(e.target.value)}
            placeholder="The Newsletter"
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Sentinel first name">
          <input
            type="text"
            value={sentinelFirstName}
            onChange={(e) => setSentinelFirstName(e.target.value)}
            placeholder="defaults to SENTINEL_FIRST_NAME"
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm"
          />
        </Field>
        <Field label="Sentinel last name">
          <input
            type="text"
            value={sentinelLastName}
            onChange={(e) => setSentinelLastName(e.target.value)}
            placeholder="optional"
            className="w-full rounded border border-neutral-300 bg-white px-3 py-2 text-sm"
          />
        </Field>
      </div>
      <button
        type="submit"
        disabled={register.isPending}
        className="mt-3 rounded bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:hover:bg-neutral-300"
      >
        {register.isPending ? 'Registering…' : 'Register sender'}
      </button>
    </form>
  );
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">
        {label}
        {required ? <span className="text-[color:var(--danger)]"> *</span> : null}
      </span>
      {children}
    </label>
  );
}

function SenderRow({ item }: { item: MasterSenderItem }) {
  const sentinel = [item.sentinelFirstName, item.sentinelLastName].filter(Boolean).join(' ');
  return (
    <li
      data-testid={`admin-sender-${item.senderId}`}
      className="rounded-lg border border-neutral-200 bg-neutral-50 p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-neutral-900">{item.fromName}</p>
          <p className="truncate text-xs text-muted">{item.fromEmail}</p>
          <p className="mt-1 text-xs text-muted">
            Sentinel: {sentinel || '—'} · {item.status.toLowerCase()} ·{' '}
            {new Date(item.subscribedAt).toLocaleDateString()}
          </p>
        </div>
      </div>
    </li>
  );
}
