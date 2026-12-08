"""What the world is talking about today, mapped onto our own categories.

## Why this exists

The recommender (`apps/api/src/services/recommendations/hybrid-ranker.ts`) scored a
candidate from four signals — collaborative filtering, category affinity, editorial
picks, and global popularity — and **not one of them knows anything about the
outside world**. Worse, two of the four are structurally dead on a young install:
CF needs co-subscribers to find neighbours, and `popularSenders` ranks by
subscriber count. With one account, both return nothing useful, so "Discover" was
effectively the editor's picks plus whatever topics were ticked at onboarding, and
it said the same thing in September that it said in June.

This module is the missing signal. It reads a handful of public trend feeds,
reduces them to terms, and scores our **own category vocabulary** by overlap — so
a week when the news is full of elections lifts the politics newsletters we
already hold, without anybody maintaining a topic taxonomy by hand.

It works with one user, which is exactly where CF cannot help.

## Two design rules worth keeping

- **Nothing is hand-classified.** Category profiles are built from the catalog's
  own descriptions, so a category added tomorrow gets a profile for free and
  nothing here needs editing. A hand-written keyword table would be stale within
  a month and silently wrong.
- **Every fetch is injected, and a failed source is reported rather than
  absorbed.** The sibling logo sweep spent eight days in production resolving 2
  domains out of 41 while the same code managed ~40% on a laptop, and nothing
  said so because a failure and an absence looked identical. A trend digest has
  exactly that shape: "no trends today" and "we could not reach any feed" produce
  the same empty map. `TrendDigest.sources` is how they stay distinguishable.
"""

from __future__ import annotations

import logging
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

log = logging.getLogger("nevarro.search.trending")

#: Public trend feeds. No API keys, no accounts, nothing to rotate.
#:
#: Each is a fixed host, so this list is the whole reachable set — the same
#: property that keeps the logo proxy free of an SSRF surface.
TREND_SOURCES: dict[str, str] = {
    "google_news": "https://news.google.com/rss",
    "hacker_news": "https://hnrss.org/frontpage",
    "reddit": "https://www.reddit.com/r/all/top/.rss?t=day",
}

#: How long a digest is served before it is considered stale. Comfortably longer
#: than the refresh interval, so one failed refresh does not blank the signal —
#: but finite, because a month-old "trend" is not a trend.
DIGEST_TTL = timedelta(hours=12)

#: Terms below this many mentions are noise from a single headline.
MIN_TERM_MENTIONS = 2

#: Most categories to report. The tail is indistinguishable from noise and would
#: only add weight to every candidate equally, which is the same as no signal.
MAX_CATEGORIES = 12

#: Distinct trending terms a newsletter must share before it counts toward its
#: category. See the comment at the check itself — this is what makes the signal
#: go quiet instead of guessing.
MIN_NEWSLETTER_TERMS = 2


# Deliberately short. This is not a linguistics project: the terms that survive
# are the ones that repeat across many headlines, and structural words repeat
# everywhere, so they are cancelled by the IDF weighting in `score_categories`
# rather than needing an exhaustive list here.
_STOPWORDS = frozenset(
    """
    a about after all also an and any are as at be because been before being but by
    can could did do does doing down during each few for from further had has have
    having he her here hers him his how i if in into is it its just me more most my
    new news no nor not now of off on once only or other our out over own said same
    she should so some such than that the their them then there these they this
    those through to too under until up very was we were what when where which
    while who whom why will with would you your says say get gets got make makes
    made one two three first last week day today year years time best top
    """.split()
)

_WORD_RE = re.compile(r"[a-z][a-z'&-]{2,}")
# Google News appends " - Publisher Name" to every headline. Anchored to the end
# and length-capped so it can't eat a real em-dash clause mid-sentence.
_OUTLET_SUFFIX_RE = re.compile(r"\s+[-–—]\s+[^-–—]{2,40}$")
# RSS/Atom titles. Both feed dialects, and CDATA either way.
_TITLE_RE = re.compile(r"<title[^>]*>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</title>", re.IGNORECASE | re.DOTALL)
_ENTITIES = {"&amp;": "&", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">"}


@dataclass(frozen=True)
class SourceStatus:
    name: str
    ok: bool
    headlines: int = 0


@dataclass(frozen=True)
class TrendDigest:
    """Scored categories plus the evidence and provenance behind them.

    `categories` is `{category_slug: 0..1}`. `terms` and `headlines` are kept so a
    suggestion can say *why* it was made rather than asserting "trending", and so
    a wrong-looking result can be checked instead of argued about.
    """

    built_at: datetime
    categories: dict[str, float] = field(default_factory=dict)
    #: `{category: [terms that earned it]}` — the "why" behind each score.
    because: dict[str, list[str]] = field(default_factory=dict)
    terms: list[str] = field(default_factory=list)
    headlines: list[str] = field(default_factory=list)
    sources: list[SourceStatus] = field(default_factory=list)

    @property
    def any_source_ok(self) -> bool:
        return any(s.ok for s in self.sources)

    def is_fresh(self, now: datetime) -> bool:
        return now - self.built_at < DIGEST_TTL

    def as_dict(self) -> dict[str, object]:
        return {
            "built_at": self.built_at.isoformat(),
            # `stale` is computed by the caller against its own clock; this is the
            # raw material. The API treats a stale digest as no signal at all.
            "categories": dict(sorted(self.categories.items(), key=lambda kv: -kv[1])),
            "because": self.because,
            "terms": self.terms,
            "headlines": self.headlines[:40],
            "sources": [{"name": s.name, "ok": s.ok, "headlines": s.headlines} for s in self.sources],
        }


# --- extraction (pure) --------------------------------------------------------


def _unescape(text: str) -> str:
    for entity, char in _ENTITIES.items():
        text = text.replace(entity, char)
    return text


def parse_headlines(feed_xml: str) -> list[str]:
    """Item titles from an RSS or Atom feed, outlet attribution stripped.

    Regex rather than an XML parser on purpose: these are third-party documents
    fetched over the network, and a strict parser turns one malformed feed into a
    failed refresh. We want four words out of a `<title>`, and a broken feed
    should cost us that feed, not the pass.

    Two details that were wrong when this was measured against the live feeds:

    - **Split on item boundaries, don't just drop the first `<title>`.** A feed
      carries channel-level titles in `<channel>` and `<image>` too, so "Google
      News" was arriving as a headline and its words were being counted as news.
    - **Strip the trailing " - Outlet".** Google News appends the publisher to
      every title, so `cbc`, `ctv`, `euronews` and `com` were among the strongest
      "trending terms" of the day. They are attribution, not subject matter.
    """
    if not feed_xml:
        return []
    # Everything before the first item/entry is channel metadata.
    chunks = re.split(r"<(?:item|entry)\b", feed_xml, flags=re.IGNORECASE)[1:]
    headlines = []
    for chunk in chunks:
        match = _TITLE_RE.search(chunk)
        if not match:
            continue
        title = _unescape(match.group(1)).strip()
        title = _OUTLET_SUFFIX_RE.sub("", title).strip()
        if title:
            headlines.append(title)
    return headlines


def extract_terms(headlines: list[str]) -> Counter[str]:
    """Word counts across headlines, minus stopwords and one-offs."""
    counts: Counter[str] = Counter()
    for headline in headlines:
        # Count each word once per headline, so a single story repeated across
        # twenty outlets does not look like twenty independent signals.
        for word in set(_WORD_RE.findall(headline.lower())):
            if word not in _STOPWORDS:
                counts[word] += 1
    return Counter({term: n for term, n in counts.items() if n >= MIN_TERM_MENTIONS})


@dataclass(frozen=True)
class Corpus:
    """The catalog as a bag of words per newsletter, plus document frequencies.

    Built once per refresh. `categories[i]` and `words[i]` describe the same
    newsletter, so the two lists must stay index-aligned.
    """

    words: list[set[str]]
    categories: list[str]
    document_frequency: Counter[str]

    @property
    def size(self) -> int:
        return len(self.words)

    def idf(self, term: str) -> float:
        seen = self.document_frequency.get(term, 0)
        return math.log(self.size / seen) if seen and self.size else 0.0


def build_corpus(newsletters) -> Corpus:
    """Index the catalog's own words. No hand-written taxonomy anywhere."""
    words: list[set[str]] = []
    categories: list[str] = []
    df: Counter[str] = Counter()
    for n in newsletters:
        category = (getattr(n, "category", "") or "").strip().lower()
        if not category or category == "uncategorized":
            continue
        text = f"{getattr(n, 'name', '')} {getattr(n, 'description', '')} {category}".lower()
        bag = {w for w in _WORD_RE.findall(text) if w not in _STOPWORDS}
        if not bag:
            continue
        words.append(bag)
        categories.append(category)
        df.update(bag)
    return Corpus(words=words, categories=categories, document_frequency=df)


def score_categories(term_counts: Counter[str], corpus: Corpus) -> tuple[dict[str, float], dict[str, list[str]]]:
    """Categories ranked 0..1 by today's terms, plus the terms that earned it.

    ## How, and why not the two ways that didn't work

    A term scores a **newsletter** when that newsletter's own text uses it,
    weighted by mentions × IDF over the catalog, and category scores are those
    newsletter hits aggregated. So the unit of matching is a publication, which is
    both the thing we can check by eye and the thing a reader subscribes to.

    Two earlier approaches were built, measured, and thrown away. Recording them
    because both look more sophisticated than this one:

    1. **TF-IDF cosine against per-category profiles.** The catalog's descriptions
       run about nine words, so most categories had a vocabulary too thin to match
       anything: on a day of Canadian-politics headlines it ranked `engineering`
       first and `politics` nowhere.
    2. **model2vec embeddings** (the model this service already ships), both
       per-category and per-newsletter. Better on real news — `politics` came
       first — but it **failed a negative control**: a set of pure sports
       headlines ranked `marketing`, `engineering` and `health` above `sports`,
       and per-newsletter z-scores clustered in a 0.94–0.98 band with no
       discrimination at all. Dense and confident and wrong.

    This version is sparser and sometimes says nothing, which is the property
    worth having: on the same sports control it matches 4 newsletters out of 237
    instead of ranking the wrong ones first. **A trend signal that goes quiet when
    the catalog does not cover a story is correct; one that always has an opinion
    is just noise with a number attached.**

    Normalised by the top scorer, so the result is a shape — "which categories are
    unusually live today" — not a magnitude.
    """
    if not term_counts or corpus.size == 0:
        return {}, {}

    # Only terms the catalog actually knows can match anything, and a term nearly
    # every newsletter uses ("tech", "news") discriminates nothing.
    live = {
        term: mentions * corpus.idf(term)
        for term, mentions in term_counts.items()
        if corpus.document_frequency.get(term) and corpus.idf(term) > 0
    }
    if not live:
        return {}, {}

    totals: dict[str, float] = {}
    counts: Counter[str] = Counter()
    evidence: dict[str, Counter[str]] = {}
    for bag, category in zip(corpus.words, corpus.categories):
        hits = [term for term in live if term in bag]
        # One shared word is a coincidence. Measured: a set of pure sports
        # headlines scored `culture`, `crypto`, `climate` and `ai` at a flat 1.000
        # each, every one of them on a single incidental match ("five", "world").
        # Requiring two makes that control fail closed, which is the correct
        # answer for a catalog with no sports vocabulary.
        if len(hits) < MIN_NEWSLETTER_TERMS:
            continue
        totals[category] = totals.get(category, 0.0) + sum(live[term] for term in hits)
        counts[category] += 1
        evidence.setdefault(category, Counter()).update(hits)

    if not totals:
        return {}, {}

    # Divide by sqrt(members): a category with forty publications gets forty
    # chances to match and would otherwise win on size alone, but dividing by the
    # full count over-punishes it. sqrt is the usual middle.
    raw = {c: total / math.sqrt(counts[c]) for c, total in totals.items()}
    top = max(raw.values())
    ranked = sorted(raw.items(), key=lambda kv: -kv[1])[:MAX_CATEGORIES]
    return (
        {c: round(score / top, 4) for c, score in ranked},
        {c: [t for t, _ in evidence[c].most_common(6)] for c, _ in ranked},
    )


# --- building a digest --------------------------------------------------------


def build_digest(newsletters, *, now: datetime, fetch_text) -> TrendDigest:
    """One refresh. Never raises: a failed source is recorded, not thrown."""
    headlines: list[str] = []
    sources: list[SourceStatus] = []

    for name, url in TREND_SOURCES.items():
        try:
            body = fetch_text(url)
        except Exception:
            log.debug("trend source %s raised", name, exc_info=True)
            sources.append(SourceStatus(name, ok=False))
            continue
        found = parse_headlines(body or "")
        # A reachable feed we could not parse is not a working source. Saying
        # "ok" here is how a silently-empty digest would look healthy.
        sources.append(SourceStatus(name, ok=bool(found), headlines=len(found)))
        headlines.extend(found)

    term_counts = extract_terms(headlines)
    categories, because = score_categories(term_counts, build_corpus(newsletters))
    return TrendDigest(
        built_at=now,
        categories=categories,
        because=because,
        terms=[term for term, _ in term_counts.most_common(40)],
        headlines=headlines,
        sources=sources,
    )


def build_text_fetcher(timeout: float = 15.0):
    """Plain GET returning body text, or `""`.

    Its own client rather than the crawler's polite fetcher: these are three fixed
    feed endpoints hit a few times a day, not a crawl, and the polite fetcher's
    robots handling would have us ask `news.google.com/robots.txt` whether we may
    read the feed it publishes for exactly this purpose.
    """
    import httpx

    client = httpx.Client(
        timeout=timeout,
        follow_redirects=True,
        headers={
            "User-Agent": "NevarroTrends/1.0 (+https://nevarroapp.com)",
            "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml",
        },
    )

    def fetch_text(url: str) -> str:
        res = client.get(url)
        if res.status_code != 200:
            log.info("trend source %s returned %s", url, res.status_code)
            return ""
        return res.text

    return fetch_text


def refresh_once(newsletters) -> TrendDigest:
    """Build a digest with the real fetcher. Never raises."""
    now = datetime.now(timezone.utc)
    try:
        return build_digest(newsletters, now=now, fetch_text=build_text_fetcher())
    except Exception:
        log.warning("trend refresh failed", exc_info=True)
        return TrendDigest(built_at=now)
