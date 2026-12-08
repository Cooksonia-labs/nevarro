import {
  useAlertFollows,
  useDeleteAlertFollow,
  useDiscoveryNotifications,
  useMarkNotificationsRead,
} from '@nevarro/hooks';

export interface DiscoverAlertsProps {
  baseUrl: string;
}

/**
 * The "Alerts" view inside the discovery panel: the notification feed (matches
 * for your standing alerts) plus the list of alerts you follow, with remove.
 */
export function DiscoverAlerts({ baseUrl }: DiscoverAlertsProps) {
  const { data: notifData } = useDiscoveryNotifications({ baseUrl });
  const { data: follows } = useAlertFollows({ baseUrl });
  const markRead = useMarkNotificationsRead({ baseUrl });
  const deleteFollow = useDeleteAlertFollow({ baseUrl });
  const notifications = notifData?.notifications ?? [];
  const hasUnread = notifications.some((n) => !n.read);

  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-3">
      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
            Notifications
          </h3>
          {hasUnread ? (
            <button
              type="button"
              onClick={() => markRead.mutate(undefined)}
              className="text-xs text-[color:var(--accent)] hover:underline"
            >
              Mark all read
            </button>
          ) : null}
        </div>
        {notifications.length === 0 ? (
          <p className="py-3 text-sm text-[color:var(--text-muted)]">
            No notifications yet. Set an alert below to get notified about new newsletters.
          </p>
        ) : (
          <ul className="space-y-2" data-testid="notifications-list">
            {notifications.map((n) => (
              <li
                key={n.id}
                onClick={() => (n.read ? undefined : markRead.mutate(n.id))}
                className={`rounded-lg border p-3 ${
                  n.read
                    ? 'border-[color:var(--n-200)]'
                    : 'cursor-pointer border-[color:var(--accent)] bg-[color:var(--n-50)]'
                }`}
              >
                <div className="flex items-start gap-2">
                  {n.read ? null : (
                    <span
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[color:var(--accent)]"
                      aria-label="Unread"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[color:var(--n-900)]">{n.title}</p>
                    <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">{n.body}</p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
          Your alerts
        </h3>
        {!follows || follows.length === 0 ? (
          <p className="py-2 text-sm text-[color:var(--text-muted)]">
            No alerts yet. Search, then tap “Alert me” to follow a topic.
          </p>
        ) : (
          <ul className="space-y-1.5" data-testid="alerts-list">
            {follows.map((f) => (
              <li
                key={f.id}
                className="flex items-center justify-between rounded-lg border border-[color:var(--n-200)] px-3 py-2"
              >
                <span className="truncate text-sm text-[color:var(--n-800)]">
                  <span className="font-medium">{f.query}</span>
                  <span className="text-[color:var(--text-muted)]">
                    {' · '}
                    {f.region ?? 'Everywhere'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => deleteFollow.mutate(f.id)}
                  className="shrink-0 text-xs text-[color:var(--text-muted)] hover:text-[color:var(--danger)]"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
