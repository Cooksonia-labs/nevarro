"""Publisher logos handed to the Node API's /logo proxy — no network, no DB."""

from app.catalog import Newsletter
from app.logo_store import InMemoryLogoStore, logos_from


def _nl(domain: str, logo: str = "") -> Newsletter:
    return Newsletter(
        name=domain,
        domain=domain,
        signup_url=f"https://{domain}/",
        provider="substack",
        category="tech",
        description="",
        logo_url=logo,
    )


def test_logos_from_skips_newsletters_without_one():
    got = logos_from(
        [
            _nl("a.com", "https://substackcdn.com/a.png"),
            _nl("b.com"),
            _nl("c.com", "https://substackcdn.com/c.png"),
        ]
    )
    assert got == {
        "a.com": "https://substackcdn.com/a.png",
        "c.com": "https://substackcdn.com/c.png",
    }


def test_upsert_counts_only_real_changes():
    store = InMemoryLogoStore()
    assert store.upsert_many({"a.com": "https://substackcdn.com/a.png"}) == 1
    # Re-running a search must not look like new work every time.
    assert store.upsert_many({"a.com": "https://substackcdn.com/a.png"}) == 0
    assert store.upsert_many({"a.com": "https://substackcdn.com/a2.png"}) == 1


def test_upsert_ignores_blank_entries():
    store = InMemoryLogoStore()
    assert store.upsert_many({"a.com": "", "": "https://substackcdn.com/x.png"}) == 0
    assert store.logos == {}
