"""Which address a live publisher signup is performed with.

Two things are load-bearing here and neither is covered anywhere else.

The address moved off `users.flimsi_address` onto the `accounts` /
`account_addresses` tables. That query is raw SQL in a different language from
the schema that defines it, so nothing typechecks it — if the column reference
rots, the only signal is a 500 in production. Hence a test that reads the SQL.

And `subscribe_email` arrives in the request body of an endpoint the browser can
also call. Honouring it unchecked would let anyone sign an arbitrary address up
to a newsletter.
"""

from __future__ import annotations

from app.main import _resolve_subscribe_email, _strip_tag
from app import db as db_module
from app import main as main_module


OWNED = "u-ab3def9z@in.nevarroapp.com"


def test_strip_tag_reduces_an_alias_to_its_owner() -> None:
    assert _strip_tag("u-ab3def9z+stratechery@in.nevarroapp.com") == OWNED
    assert _strip_tag("u-ab3def9z+a+b@in.nevarroapp.com") == OWNED
    assert _strip_tag("U-AB3DEF9Z@IN.NEVARROAPP.COM") == OWNED


def test_strip_tag_survives_junk() -> None:
    assert _strip_tag("no-at-sign") == "no-at-sign"
    assert _strip_tag("  u-ab3def9z@in.nevarroapp.com  ") == OWNED


def _with_owned(monkeypatch, owned: str | None) -> None:
    monkeypatch.setattr(main_module, "get_user_inbound_address", lambda _uid: owned)


def test_honours_an_alias_of_the_callers_own_address(monkeypatch) -> None:
    _with_owned(monkeypatch, OWNED)
    alias = "u-ab3def9z+stratechery@in.nevarroapp.com"
    assert _resolve_subscribe_email("user-1", alias) == alias


def test_falls_back_to_the_account_address_when_none_requested(monkeypatch) -> None:
    _with_owned(monkeypatch, OWNED)
    assert _resolve_subscribe_email("user-1", None) == OWNED


def test_refuses_an_address_belonging_to_someone_else(monkeypatch) -> None:
    """The abuse case: a body field must not be able to nominate any address."""
    _with_owned(monkeypatch, OWNED)
    assert _resolve_subscribe_email("user-1", "victim@example.com") == OWNED
    assert _resolve_subscribe_email("user-1", "u-other999@in.nevarroapp.com") == OWNED


def test_returns_none_when_the_user_has_no_address(monkeypatch) -> None:
    _with_owned(monkeypatch, None)
    assert _resolve_subscribe_email("user-1", "anything@example.com") is None


def test_reads_the_address_from_the_accounts_tables() -> None:
    """Pins the SQL, since no typechecker sees it and CI has no Postgres here."""
    executed: list[str] = []

    class _Cur:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def execute(self, sql, params=None):
            executed.append(sql)

        def fetchone(self):
            return (OWNED,)

    class _Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def cursor(self):
            return _Cur()

    import sys
    import types

    fake = types.ModuleType("psycopg")
    fake.connect = lambda *a, **k: _Conn()  # type: ignore[attr-defined]
    saved = sys.modules.get("psycopg")
    sys.modules["psycopg"] = fake
    try:
        settings = db_module.get_settings()
        original = settings.database_url
        object.__setattr__(settings, "database_url", "postgresql://x/y")
        try:
            assert db_module.get_user_inbound_address("user-1") == OWNED
        finally:
            object.__setattr__(settings, "database_url", original)
    finally:
        if saved is not None:
            sys.modules["psycopg"] = saved
        else:
            del sys.modules["psycopg"]

    sql = " ".join(executed)
    assert "account_addresses" in sql
    assert "is_primary" in sql
    # The column this replaced. Its return would mean the migration was reverted
    # under us, or someone restored the old query.
    assert "flimsi_address" not in sql
