import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  useCreateEditorialPick,
  useDeleteEditorialPick,
  useEditorialPicks,
  useUpdateEditorialPick,
} from '@nevarro/hooks';
import type { EditorialPick } from '@nevarro/api-client';
import { EmptyState, LoadingState, NoSendersIllustration, Skeleton } from '@nevarro/ui';

export function AdminEditorialPage() {
  const picksQuery = useEditorialPicks();
  const createPick = useCreateEditorialPick();
  const updatePick = useUpdateEditorialPick();
  const deletePick = useDeleteEditorialPick();

  const [senderId, setSenderId] = useState('');
  const [blurb, setBlurb] = useState('');
  const [position, setPosition] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await createPick.mutateAsync({ senderId, blurb, position });
      setSenderId('');
      setBlurb('');
      setPosition(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create pick');
    }
  };

  return (
    <main className="mx-auto max-w-3xl p-6">
      <header className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Editorial picks</h1>
        <div className="flex items-center gap-4">
          <Link to="/admin/feedback" className="text-sm text-muted hover:underline">
            Product feedback →
          </Link>
          <Link to="/admin/newsletter-requests" className="text-sm text-muted hover:underline">
            Requests →
          </Link>
          <Link to="/admin/senders" className="text-sm text-muted hover:underline">
            Senders →
          </Link>
          <Link to="/home" className="text-sm text-muted hover:underline">
            Back to Home
          </Link>
        </div>
      </header>

      <form
        onSubmit={handleCreate}
        className="mb-8 rounded-lg border border-neutral-200 bg-neutral-50 p-4"
      >
        <h2 className="mb-3 text-sm font-medium">Add a pick</h2>
        <div className="space-y-3">
          <label className="block">
            <span className="text-xs text-muted">Sender ID</span>
            <input
              required
              value={senderId}
              onChange={(e) => setSenderId(e.target.value)}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-xs text-muted">Blurb (max 280)</span>
            <textarea
              required
              maxLength={280}
              value={blurb}
              onChange={(e) => setBlurb(e.target.value)}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
              rows={2}
            />
          </label>
          <label className="block w-32">
            <span className="text-xs text-muted">Position</span>
            <input
              type="number"
              min={0}
              value={position}
              onChange={(e) => setPosition(Number(e.target.value))}
              className="mt-1 w-full rounded border border-neutral-300 px-2 py-1 text-sm"
            />
          </label>
          {error && (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={createPick.isPending}
            className="rounded bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {createPick.isPending ? 'Adding…' : 'Add pick'}
          </button>
        </div>
      </form>

      {picksQuery.isLoading ? (
        <LoadingState ariaLabel="Loading editorial picks">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} height={56} />
          ))}
        </LoadingState>
      ) : (picksQuery.data?.items ?? []).length === 0 ? (
        <EmptyState
          variant="first-run"
          illustration={<NoSendersIllustration />}
          title="No editorial picks yet."
          description="Add your first pick using the form above."
        />
      ) : (
        <ul className="space-y-3">
          {picksQuery.data!.items.map((pick) => (
            <PickRow
              key={pick.id}
              pick={pick}
              onToggle={(isActive) => updatePick.mutate({ id: pick.id, input: { isActive } })}
              onDelete={() => deletePick.mutate(pick.id)}
              pending={updatePick.isPending || deletePick.isPending}
            />
          ))}
        </ul>
      )}
    </main>
  );
}

interface RowProps {
  pick: EditorialPick;
  onToggle: (isActive: boolean) => void;
  onDelete: () => void;
  pending: boolean;
}

function PickRow({ pick, onToggle, onDelete, pending }: RowProps) {
  return (
    <li className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-medium">{pick.sender.fromName}</h3>
          <p className="truncate text-sm text-muted">{pick.sender.fromEmail}</p>
          <p className="mt-2 text-sm text-neutral-700">{pick.blurb}</p>
          <p className="mt-1 text-xs text-muted">Position {pick.position}</p>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => onToggle(!pick.isActive)}
            className="rounded border border-neutral-200 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
          >
            {pick.isActive ? 'Deactivate' : 'Activate'}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onDelete}
            className="rounded border border-red-200 px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950"
          >
            Delete
          </button>
        </div>
      </div>
    </li>
  );
}
