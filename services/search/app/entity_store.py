"""Persistence for the entity graph (creators + publications).

The catalog-derived graph is re-buildable each startup, but entities the catalog
never knew — live-discovered creators, AI-enriched records, relationships — must
survive restarts. They live in service-owned `search_entity_*` tables (same
`search_` convention as the discovered-newsletter store) in the shared Postgres.
At startup the entity graph = catalog backfill + whatever's been persisted here,
so discoveries accumulate across sessions (the seed of self-improving discovery).

Like the other stores this is an interface: an in-memory impl for tests / no-DB,
Postgres for production.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:  # types only — runtime imports stay lazy
    from .pg import Runner

import json
from typing import Protocol

from .entities import Creator, EntityGraph, Publication


class EntityStore(Protocol):
    def save_graph(self, graph: EntityGraph) -> tuple[int, int]: ...
    def load_graph(self) -> EntityGraph: ...


def _graph_from(creators: list[Creator], publications: list[Publication]) -> EntityGraph:
    graph = EntityGraph()
    for creator in creators:
        graph.add_creator(creator)
    for pub in publications:
        graph.add_publication(pub)
    return graph


class InMemoryEntityStore:
    def __init__(self) -> None:
        self._creators: dict[str, Creator] = {}
        self._publications: dict[str, Publication] = {}

    def save_graph(self, graph: EntityGraph) -> tuple[int, int]:
        new_c = sum(1 for cid in graph.creators if cid not in self._creators)
        new_p = sum(1 for pid in graph.publications if pid not in self._publications)
        self._creators.update(graph.creators)
        self._publications.update(graph.publications)
        return new_c, new_p

    def load_graph(self) -> EntityGraph:
        return _graph_from(list(self._creators.values()), list(self._publications.values()))


_SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS search_entity_creator (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    aliases     TEXT[] NOT NULL DEFAULT '{}',
    description TEXT NOT NULL DEFAULT '',
    website     TEXT NOT NULL DEFAULT '',
    image       TEXT NOT NULL DEFAULT '',
    topics      TEXT[] NOT NULL DEFAULT '{}',
    social      JSONB NOT NULL DEFAULT '[]',
    source      TEXT NOT NULL DEFAULT 'catalog',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS search_entity_publication (
    id           TEXT PRIMARY KEY,
    title        TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    creator_id   TEXT,
    creator_name TEXT NOT NULL DEFAULT '',
    domain       TEXT NOT NULL DEFAULT '',
    signup_url   TEXT NOT NULL DEFAULT '',
    platform     TEXT NOT NULL DEFAULT '',
    category     TEXT NOT NULL DEFAULT '',
    topics       TEXT[] NOT NULL DEFAULT '{}',
    subscribers  INTEGER NOT NULL DEFAULT 0,
    source       TEXT NOT NULL DEFAULT 'catalog',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS search_entity_pub_creator_idx
    ON search_entity_publication (creator_id);
"""


class PostgresEntityStore:
    """Entity persistence over a `pg.ResilientConnection`.

    Takes a connection exposing **`run(fn)`**, not one exposing `cursor()`. That
    is what `db.get_entity_store` passes, and the distinction is load-bearing:
    `run` reconnects if the cached connection has dropped and retries once on
    `OperationalError`, which is the whole reason `ResilientConnection` exists.
    Reaching for `cursor()` here would bypass that even if it resolved.

    It did not resolve. This class used to call `self._conn.cursor()` in four
    places against a connection that only has `run`, so **every** call raised
    `AttributeError` in production — swallowed by the `except Exception` in
    `main._build_entity_layer`, which logged "loading persisted entities failed;
    catalog entities only" and degraded silently. The tests missed it because
    their fake connection exposed `cursor()`: the double had a different shape
    from the real collaborator, so it verified a call that could never work.
    """

    def __init__(self, conn: Runner) -> None:
        self._conn = conn
        self._conn.run(lambda cur: cur.execute(_SCHEMA_DDL))

    def save_graph(self, graph: EntityGraph) -> tuple[int, int]:
        new_c = self._upsert_creators(list(graph.creators.values()))
        new_p = self._upsert_publications(list(graph.publications.values()))
        return new_c, new_p

    def _upsert_creators(self, creators: list[Creator]) -> int:
        return self._conn.run(lambda cur: _upsert_creators_on(cur, creators))

    def _upsert_publications(self, publications: list[Publication]) -> int:
        return self._conn.run(lambda cur: _upsert_publications_on(cur, publications))

    def load_graph(self) -> EntityGraph:
        creators, publications = self._conn.run(_load_rows_on)
        return _graph_from(creators, publications)


# The SQL bodies live at module level as plain `fn(cur, …)` callables because
# `ResilientConnection.run` owns the cursor: it may open a *second* one after a
# reconnect, so nothing here may capture a cursor across calls.


def _upsert_creators_on(cur, creators: list[Creator]) -> int:
    added = 0
    for c in creators:
        cur.execute(
            "INSERT INTO search_entity_creator "
            "  (id, name, aliases, description, website, image, topics, social, source) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) "
            "ON CONFLICT (id) DO UPDATE SET "
            "  name = EXCLUDED.name, aliases = EXCLUDED.aliases, "
            "  description = EXCLUDED.description, website = EXCLUDED.website, "
            "  image = EXCLUDED.image, topics = EXCLUDED.topics, "
            "  social = EXCLUDED.social, updated_at = now() "
            "RETURNING (xmax = 0) AS inserted",
            (
                c.id, c.name, list(c.aliases), c.description, c.website, c.image,
                list(c.topics), json.dumps([list(s) for s in c.social]), c.source,
            ),
        )
        row = cur.fetchone()
        if row and row[0]:
            added += 1
    return added


def _upsert_publications_on(cur, publications: list[Publication]) -> int:
    added = 0
    for p in publications:
        cur.execute(
            "INSERT INTO search_entity_publication "
            "  (id, title, description, creator_id, creator_name, domain, "
            "   signup_url, platform, category, topics, subscribers, source) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) "
            "ON CONFLICT (id) DO UPDATE SET "
            "  title = EXCLUDED.title, description = EXCLUDED.description, "
            "  creator_id = EXCLUDED.creator_id, creator_name = EXCLUDED.creator_name, "
            "  platform = EXCLUDED.platform, category = EXCLUDED.category, "
            "  topics = EXCLUDED.topics, subscribers = EXCLUDED.subscribers, "
            "  updated_at = now() "
            "RETURNING (xmax = 0) AS inserted",
            (
                p.id, p.title, p.description, p.creator_id, p.creator_name, p.domain,
                p.signup_url, p.platform, p.category, list(p.topics), p.subscribers,
                p.source,
            ),
        )
        row = cur.fetchone()
        if row and row[0]:
            added += 1
    return added


def _load_rows_on(cur):
    cur.execute(
        "SELECT id, name, aliases, description, website, image, topics, social, source "
        "FROM search_entity_creator"
    )
    creators = [_creator_from_row(r) for r in cur.fetchall()]
    cur.execute(
        "SELECT id, title, description, creator_id, creator_name, domain, signup_url, "
        "  platform, category, topics, subscribers, source "
        "FROM search_entity_publication"
    )
    publications = [_publication_from_row(r) for r in cur.fetchall()]
    return creators, publications


def _tuple(value) -> tuple[str, ...]:
    return tuple(value or ())


def _creator_from_row(row) -> Creator:
    id_, name, aliases, description, website, image, topics, social, source = row
    social_raw = social if isinstance(social, list) else (json.loads(social) if social else [])
    return Creator(
        id=id_, name=name, aliases=_tuple(aliases), description=description or "",
        website=website or "", image=image or "", topics=_tuple(topics),
        social=tuple((s[0], s[1]) for s in social_raw if len(s) >= 2), source=source or "catalog",
    )


def _publication_from_row(row) -> Publication:
    (id_, title, description, creator_id, creator_name, domain, signup_url, platform,
     category, topics, subscribers, source) = row
    return Publication(
        id=id_, title=title, description=description or "", creator_id=creator_id,
        creator_name=creator_name or "", domain=domain or "", signup_url=signup_url or "",
        platform=platform or "", category=category or "", topics=_tuple(topics),
        subscribers=int(subscribers or 0), source=source or "catalog",
    )
