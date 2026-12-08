"""Discovery alerts + notifications — "tell me when something new matches".

A user can *follow* a discovery query + optional region (e.g. "AI" in "India").
When a newsletter matches one of their follows — today: the moment they create
the follow we surface the best current match; tomorrow: when the crawler adds a
new or newly-hot newsletter — we drop a notification in their bell.

Like the subscription store, this owns `search_`-prefixed tables in the shared
database (kept clear of Prisma's migration namespace) and is an interface so the
endpoints can be unit-tested against the in-memory impl.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Protocol

from .pg import ResilientConnection


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class AlertFollow:
    id: str
    query: str
    region: str | None
    created_at: str


@dataclass
class Notification:
    id: str
    title: str
    body: str
    newsletter_id: str | None
    read: bool
    created_at: str


class AlertStore(Protocol):
    def add_follow(self, user_id: str, query: str, region: str | None) -> AlertFollow: ...
    def list_follows(self, user_id: str) -> list[AlertFollow]: ...
    def remove_follow(self, user_id: str, follow_id: str) -> None: ...
    def add_notification(
        self, user_id: str, title: str, body: str, newsletter_id: str | None
    ) -> Notification: ...
    def list_notifications(self, user_id: str) -> list[Notification]: ...
    def unread_count(self, user_id: str) -> int: ...
    def mark_read(self, user_id: str, notification_id: str | None) -> None: ...


class InMemoryAlertStore:
    """Used by tests and as a fallback when no database is configured."""

    def __init__(self) -> None:
        self._follows: dict[str, list[AlertFollow]] = {}
        self._notifications: dict[str, list[Notification]] = {}

    def add_follow(self, user_id: str, query: str, region: str | None) -> AlertFollow:
        follow = AlertFollow(id=uuid.uuid4().hex, query=query, region=region, created_at=_now_iso())
        self._follows.setdefault(user_id, []).append(follow)
        return follow

    def list_follows(self, user_id: str) -> list[AlertFollow]:
        return list(self._follows.get(user_id, []))

    def remove_follow(self, user_id: str, follow_id: str) -> None:
        self._follows[user_id] = [
            f for f in self._follows.get(user_id, []) if f.id != follow_id
        ]

    def add_notification(
        self, user_id: str, title: str, body: str, newsletter_id: str | None
    ) -> Notification:
        n = Notification(
            id=uuid.uuid4().hex,
            title=title,
            body=body,
            newsletter_id=newsletter_id,
            read=False,
            created_at=_now_iso(),
        )
        self._notifications.setdefault(user_id, []).insert(0, n)
        return n

    def list_notifications(self, user_id: str) -> list[Notification]:
        return list(self._notifications.get(user_id, []))

    def unread_count(self, user_id: str) -> int:
        return sum(1 for n in self._notifications.get(user_id, []) if not n.read)

    def mark_read(self, user_id: str, notification_id: str | None) -> None:
        for n in self._notifications.get(user_id, []):
            if notification_id is None or n.id == notification_id:
                n.read = True


# Service-owned tables; `search_` prefix keeps them clear of Prisma's namespace.
# Idempotent so startup can run them.
_SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS search_alert_follow (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    query      TEXT NOT NULL,
    region     TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS search_alert_follow_user_idx ON search_alert_follow(user_id);

CREATE TABLE IF NOT EXISTS search_notification (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL,
    title         TEXT NOT NULL,
    body          TEXT NOT NULL,
    newsletter_id TEXT,
    read          BOOLEAN NOT NULL DEFAULT false,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS search_notification_user_idx ON search_notification(user_id);
"""


class PostgresAlertStore:
    """Postgres-backed store. `conn` is a `ResilientConnection` (autocommit) that
    reconnects if the underlying connection drops, so the long-lived service never
    wedges on a stale connection."""

    def __init__(self, conn: ResilientConnection) -> None:
        self._conn = conn
        self._conn.run(lambda cur: cur.execute(_SCHEMA_DDL))

    def add_follow(self, user_id: str, query: str, region: str | None) -> AlertFollow:
        follow_id = uuid.uuid4().hex

        def _run(cur):
            cur.execute(
                "INSERT INTO search_alert_follow (id, user_id, query, region) "
                "VALUES (%s, %s, %s, %s) RETURNING created_at",
                (follow_id, user_id, query, region),
            )
            return cur.fetchone()[0]

        created_at = self._conn.run(_run)
        return AlertFollow(id=follow_id, query=query, region=region, created_at=created_at.isoformat())

    def list_follows(self, user_id: str) -> list[AlertFollow]:
        def _run(cur) -> list[AlertFollow]:
            cur.execute(
                "SELECT id, query, region, created_at FROM search_alert_follow "
                "WHERE user_id = %s ORDER BY created_at DESC",
                (user_id,),
            )
            return [
                AlertFollow(id=r[0], query=r[1], region=r[2], created_at=r[3].isoformat())
                for r in cur.fetchall()
            ]

        return self._conn.run(_run)

    def remove_follow(self, user_id: str, follow_id: str) -> None:
        self._conn.run(
            lambda cur: cur.execute(
                "DELETE FROM search_alert_follow WHERE user_id = %s AND id = %s",
                (user_id, follow_id),
            )
        )

    def add_notification(
        self, user_id: str, title: str, body: str, newsletter_id: str | None
    ) -> Notification:
        notif_id = uuid.uuid4().hex

        def _run(cur):
            cur.execute(
                "INSERT INTO search_notification (id, user_id, title, body, newsletter_id) "
                "VALUES (%s, %s, %s, %s, %s) RETURNING created_at",
                (notif_id, user_id, title, body, newsletter_id),
            )
            return cur.fetchone()[0]

        created_at = self._conn.run(_run)
        return Notification(
            id=notif_id,
            title=title,
            body=body,
            newsletter_id=newsletter_id,
            read=False,
            created_at=created_at.isoformat(),
        )

    def list_notifications(self, user_id: str) -> list[Notification]:
        def _run(cur) -> list[Notification]:
            cur.execute(
                "SELECT id, title, body, newsletter_id, read, created_at "
                "FROM search_notification WHERE user_id = %s ORDER BY created_at DESC LIMIT 50",
                (user_id,),
            )
            return [
                Notification(
                    id=r[0],
                    title=r[1],
                    body=r[2],
                    newsletter_id=r[3],
                    read=r[4],
                    created_at=r[5].isoformat(),
                )
                for r in cur.fetchall()
            ]

        return self._conn.run(_run)

    def unread_count(self, user_id: str) -> int:
        def _run(cur) -> int:
            cur.execute(
                "SELECT count(*) FROM search_notification WHERE user_id = %s AND read = false",
                (user_id,),
            )
            return int(cur.fetchone()[0])

        return self._conn.run(_run)

    def mark_read(self, user_id: str, notification_id: str | None) -> None:
        def _run(cur) -> None:
            if notification_id is None:
                cur.execute(
                    "UPDATE search_notification SET read = true WHERE user_id = %s",
                    (user_id,),
                )
            else:
                cur.execute(
                    "UPDATE search_notification SET read = true "
                    "WHERE user_id = %s AND id = %s",
                    (user_id, notification_id),
                )

        self._conn.run(_run)
