import { Link } from 'react-router-dom';
import { useAdminNewsletterRequests, useSetNewsletterRequestHandled } from '@nevarro/hooks';
import type { NewsletterRequestItem } from '@nevarro/api-client';
import { EmptyState, LoadingState, NoDataIllustration, Skeleton } from '@nevarro/ui';

/**
 * Admin review of the "please carry this newsletter" queue. Users submit
 * requests from discovery (`useRequestNewsletter`); this is where an admin
 * sees them and marks them handled once the newsletter is onboarded.
 */
export function AdminNewsletterRequestsPage() {
  const requestsQuery = useAdminNewsletterRequests();
  const setHandled = useSetNewsletterRequestHandled();
  const items = requestsQuery.data ?? [];

  return (
    <main className="mx-auto max-w-3xl p-6">
      <header className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Newsletter requests</h1>
        <nav className="flex gap-4 text-sm text-muted">
          <Link to="/admin/editorial" className="hover:underline">
            Editorial picks →
          </Link>
          <Link to="/admin/feedback" className="hover:underline">
            Feedback →
          </Link>
          <Link to="/admin/senders" className="hover:underline">
            Senders →
          </Link>
        </nav>
      </header>

      {requestsQuery.isLoading ? (
        <LoadingState ariaLabel="Loading requests">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} height={72} />
          ))}
        </LoadingState>
      ) : items.length === 0 ? (
        <EmptyState
          variant="terminal"
          illustration={<NoDataIllustration />}
          title="No requests yet"
          description="When someone asks for a newsletter Nevarro doesn't carry, it shows up here."
        />
      ) : (
        <ul className="space-y-3" data-testid="admin-requests-list">
          {items.map((item) => (
            <RequestRow
              key={item.id}
              item={item}
              pending={setHandled.isPending}
              onToggle={() => setHandled.mutate({ id: item.id, handled: !item.handled })}
            />
          ))}
        </ul>
      )}
    </main>
  );
}

function RequestRow({
  item,
  onToggle,
  pending,
}: {
  item: NewsletterRequestItem;
  onToggle: () => void;
  pending: boolean;
}) {
  return (
    <li
      data-testid={`admin-request-${item.id}`}
      className={
        'rounded-lg border border-neutral-200 p-4 ' +
        (item.handled ? 'bg-neutral-100 opacity-70' : 'bg-neutral-50')
      }
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold text-neutral-900">{item.query}</span>
            {item.handled ? (
              <span className="text-[10px] font-medium uppercase tracking-wide text-muted">
                Handled
              </span>
            ) : null}
          </div>
          {item.note ? (
            <p className="mt-2 whitespace-pre-wrap text-sm text-neutral-800">{item.note}</p>
          ) : null}
          <p className="mt-2 text-xs text-muted">
            {item.user.email} · {new Date(item.createdAt).toLocaleString()}
          </p>
        </div>
        <button
          type="button"
          disabled={pending}
          onClick={onToggle}
          data-testid={`admin-request-toggle-${item.id}`}
          className="shrink-0 rounded border border-neutral-200 px-2 py-1 text-xs hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
        >
          {item.handled ? 'Reopen' : 'Mark handled'}
        </button>
      </div>
    </li>
  );
}
