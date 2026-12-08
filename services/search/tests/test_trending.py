"""The trend digest — feed parsing, term extraction, and category scoring.

Every fetch is injected, so nothing here touches the network or the clock.

The scoring tests are deliberately written as **controls**, not examples: each one
feeds headlines that are unambiguously about one thing and asserts the ranking
follows. Two earlier scoring implementations passed hand-picked examples and only
fell over on a control — see the docstring on `score_categories` for what they
were and how they failed.
"""

from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone

from app.trending import (
    DIGEST_TTL,
    MIN_NEWSLETTER_TERMS,
    TREND_SOURCES,
    SourceStatus,
    TrendDigest,
    build_corpus,
    build_digest,
    extract_terms,
    parse_headlines,
    score_categories,
)

NOW = datetime(2026, 9, 15, 12, 0, tzinfo=timezone.utc)


class _NL:
    """Minimal stand-in for a catalog Newsletter."""

    def __init__(self, name: str, category: str, description: str) -> None:
        self.name = name
        self.category = category
        self.description = description


# A miniature catalog with real-ish vocabulary in three unrelated categories.
#
# The scattered generic words ("world", "record", "season") are load-bearing, not
# filler. Without them the sports control below shares *no* vocabulary with this
# catalog and so fails closed no matter what the threshold is — passing for a
# much weaker reason than it claims to test. In the real catalog the noise came
# from exactly this kind of word ("five", "world"), so the fixture has to carry
# some.
CATALOG = [
    _NL("Volts", "climate", "Clean energy and climate policy, decarbonisation and the power grid."),
    _NL("Heatmap", "climate", "Climate change, energy transition and record carbon emissions."),
    _NL("Week in Ethereum", "crypto", "Ethereum protocol research, crypto staking and rollups."),
    _NL("Bitcoin Brief", "crypto", "Bitcoin markets, crypto mining and world stablecoin regulation."),
    _NL("Stitch", "fashion", "Runway shows, textiles and the business of clothing design."),
    _NL("Hemline", "fashion", "Fashion retail, garment supply chains and season collections."),
]


def _counts(headlines: list[str], reps: int = 3) -> Counter[str]:
    """Term counts as a real feed would produce them.

    `reps` stands in for volume: `extract_terms` drops single-mention words as
    noise from one headline, and a six-line control would otherwise be filtered
    away entirely — which reads as "fails closed" for the wrong reason.
    """
    return extract_terms(headlines * reps)


# --- feed parsing -------------------------------------------------------------


RSS = """<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Top stories - Google News</title>
  <image><title>Google News</title><url>http://x/y.png</url></image>
  <item><title>Climate summit ends without a coal deal - CBC.ca</title></item>
  <item><title><![CDATA[Solar energy installs hit a record &amp; keep climbing]]></title></item>
</channel></rss>"""

ATOM = """<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>r/all</title>
  <entry><title>Bitcoin surges past an all-time high</title></entry>
</feed>"""


def test_parses_rss_items_and_skips_channel_metadata():
    got = parse_headlines(RSS)
    # Neither the channel title nor the <image> title is a headline. Dropping only
    # the first <title>, as this once did, let "Google News" through as news.
    assert "Top stories - Google News" not in got
    assert "Google News" not in got
    assert got[0] == "Climate summit ends without a coal deal"  # outlet stripped
    assert got[1] == "Solar energy installs hit a record & keep climbing"


def test_parses_atom_entries():
    assert parse_headlines(ATOM) == ["Bitcoin surges past an all-time high"]


def test_strips_the_outlet_suffix_but_not_a_real_clause():
    # Google News appends " - Publisher". Left in, `cbc`, `ctv` and `com` were
    # among the strongest "trending terms" of the day — attribution, not subject.
    assert parse_headlines(
        "<item><title>Markets tumble - Reuters</title></item>"
    ) == ["Markets tumble"]
    # A long trailing clause is sentence, not attribution, and must survive.
    long_tail = "Fed cuts rates - and signals more easing to come before the end of the year"
    assert parse_headlines(f"<item><title>{long_tail}</title></item>") == [long_tail]


def test_empty_and_malformed_feeds_yield_nothing_rather_than_raising():
    for feed in ["", "not xml at all", "<rss><channel><title>Only a channel</title></channel></rss>"]:
        assert parse_headlines(feed) == []


# --- term extraction ----------------------------------------------------------


def test_counts_a_term_once_per_headline():
    # One story syndicated across many outlets is one signal, not many. Counting
    # per-occurrence would let a single story dominate a whole refresh.
    counts = extract_terms(["Bitcoin bitcoin BITCOIN rally", "Bitcoin dips again"])
    assert counts["bitcoin"] == 2


def test_drops_stopwords_and_single_mentions():
    counts = extract_terms(["The climate summit", "A climate deal"])
    assert counts["climate"] == 2
    assert "the" not in counts
    assert "summit" not in counts  # mentioned once


# --- category scoring (controls) ----------------------------------------------


def test_climate_headlines_rank_climate_first():
    cats, because = score_categories(
        _counts(
            [
                "Record heatwave scorches Europe",
                "Climate summit ends without a coal deal",
                "Solar energy installations hit a record",
                "Carbon emissions fall in the power sector",
                "Climate policy shifts on energy subsidies",
            ]
        ),
        build_corpus(CATALOG),
    )
    assert cats, "climate headlines produced no signal at all"
    assert max(cats, key=lambda c: cats[c]) == "climate"
    assert "climate" in because["climate"] or "energy" in because["climate"]


def test_crypto_headlines_rank_crypto_first():
    cats, _ = score_categories(
        _counts(
            [
                "Bitcoin surges past an all-time high",
                "Ethereum upgrade cuts crypto fees",
                "A crypto exchange halts withdrawals",
                "Bitcoin miners report record revenue",
                "Ethereum staking yields tighten",
            ]
        ),
        build_corpus(CATALOG),
    )
    assert cats
    assert max(cats, key=lambda c: cats[c]) == "crypto"


def test_a_story_the_catalog_does_not_cover_produces_no_signal():
    """The control that killed two earlier implementations.

    This catalog has no sports vocabulary, so the honest answer is silence. A
    TF-IDF-cosine version ranked `engineering` first here, and an embedding
    version ranked `marketing`/`health` above `sports`; both were confident and
    both were wrong. Going quiet is the feature.
    """
    cats, _ = score_categories(
        _counts(
            [
                "Leafs beat Canadiens in overtime",
                "NBA basketball trade deadline nears",
                "World Cup soccer qualifier ends in a draw",
                "Quarterback out for the football season",
                "Tennis final goes to five sets",
            ]
        ),
        build_corpus(CATALOG),
    )
    assert cats == {}


def test_one_shared_word_is_not_a_trend():
    # `MIN_NEWSLETTER_TERMS` is what makes the control above fail closed: with a
    # threshold of one, a single incidental match scored a flat 1.000 for four
    # unrelated categories.
    assert MIN_NEWSLETTER_TERMS >= 2
    single = Counter({"design": 5})  # only `fashion` uses it, and only once each
    cats, _ = score_categories(single, build_corpus(CATALOG))
    assert cats == {}


def test_scores_are_normalised_to_the_leader():
    cats, _ = score_categories(
        _counts(["Climate summit on carbon and energy policy", "Energy grid and climate emissions"]),
        build_corpus(CATALOG),
    )
    assert cats
    assert max(cats.values()) == 1.0
    assert all(0 < v <= 1.0 for v in cats.values())


def test_an_empty_corpus_or_no_terms_scores_nothing():
    assert score_categories(Counter(), build_corpus(CATALOG)) == ({}, {})
    assert score_categories(_counts(["Climate and energy"]), build_corpus([])) == ({}, {})


def test_uncategorised_newsletters_are_excluded_from_the_corpus():
    # `uncategorized` is the catalog saying it does not know; it is the largest
    # bucket and would otherwise be the loudest "trend" every single day.
    corpus = build_corpus([_NL("Mystery", "uncategorized", "climate energy carbon power grid")])
    assert corpus.size == 0


# --- building a digest --------------------------------------------------------


def test_a_failed_source_is_recorded_not_absorbed():
    """`sources` is the difference between a flat news day and a dead feed.

    The sibling logo sweep failed silently in production for eight days because a
    counter could not tell those apart. A digest has the same shape.
    """

    def fetch(url: str) -> str:
        if "google" in url:
            return RSS
        raise RuntimeError("blocked from this network")

    digest = build_digest(CATALOG, now=NOW, fetch_text=fetch)

    by_name = {s.name: s for s in digest.sources}
    assert set(by_name) == set(TREND_SOURCES)
    assert by_name["google_news"].ok is True
    assert by_name["hacker_news"].ok is False
    assert digest.any_source_ok is True


def test_a_reachable_but_unparseable_source_is_not_ok():
    # Returning a 200 of junk must not read as a working source, or a feed that
    # changes format silently becomes "no trends today".
    digest = build_digest(CATALOG, now=NOW, fetch_text=lambda _u: "<html>nope</html>")
    assert all(s.ok is False for s in digest.sources)
    assert digest.any_source_ok is False


def test_freshness_is_measured_against_the_ttl():
    digest = TrendDigest(built_at=NOW, sources=[SourceStatus("google_news", ok=True, headlines=3)])
    assert digest.is_fresh(NOW + DIGEST_TTL - timedelta(minutes=1)) is True
    assert digest.is_fresh(NOW + DIGEST_TTL + timedelta(minutes=1)) is False


def test_as_dict_is_serialisable_and_ordered_by_score():
    digest = build_digest(CATALOG, now=NOW, fetch_text=lambda _u: RSS)
    payload = digest.as_dict()
    assert payload["built_at"] == NOW.isoformat()
    scores = list(payload["categories"].values())
    assert scores == sorted(scores, reverse=True)
    assert isinstance(payload["sources"], list)


# --- the endpoint contract ----------------------------------------------------


def test_the_endpoint_reports_ok_stale_and_unavailable_distinctly():
    """`status` is the whole point of the endpoint, not decoration.

    The API discards anything other than `ok`, so these three strings are what
    stand between "no trend contribution" and silently scoring last week's news as
    this week's. An empty `categories` map looks identical in all three cases,
    which is exactly why the status field has to carry the difference.
    """
    from fastapi.testclient import TestClient

    import app.main as main_module

    with TestClient(main_module.app) as client:
        main_module._trends = None
        body = client.get("/trending").json()
        assert body["status"] == "unavailable"
        assert body["categories"] == {}

        # A digest whose every source failed is not a digest.
        main_module._trends = TrendDigest(
            built_at=NOW,
            categories={"climate": 1.0},
            sources=[SourceStatus("google_news", ok=False)],
        )
        assert client.get("/trending").json()["status"] == "unavailable"

        fresh = datetime.now(timezone.utc)
        ok_sources = [SourceStatus("google_news", ok=True, headlines=30)]
        main_module._trends = TrendDigest(
            built_at=fresh,
            categories={"climate": 1.0},
            because={"climate": ["climate", "energy"]},
            sources=ok_sources,
        )
        body = client.get("/trending").json()
        assert body["status"] == "ok"
        assert body["categories"] == {"climate": 1.0}
        assert body["because"] == {"climate": ["climate", "energy"]}

        main_module._trends = TrendDigest(
            built_at=fresh - DIGEST_TTL - timedelta(hours=1),
            categories={"climate": 1.0},
            sources=ok_sources,
        )
        assert client.get("/trending").json()["status"] == "stale"

        main_module._trends = None
