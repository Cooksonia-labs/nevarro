"""The newsletter catalog: the set of newsletters we can search over.

v1 loads a curated seed shipped with the repo. Later phases fold in senders Nevarro
has already seen (from Postgres) and newsletters discovered by the crawler.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from pathlib import Path

from .crawl.providers import detect_provider_by_domain

_SEED_PATH = Path(__file__).resolve().parent.parent / "data" / "seed_newsletters.json"

# `provider` on a seed row is hand-typed, and `expand_catalog.py` defaults it to
# "custom" — so a publication whose domain *is* a platform host
# (`whyisthisinteresting.substack.com`) still says "custom", and `attempt_signup`
# reads that as "no handler" and hands the user off for a subscribe it could have
# completed. The domain is the one signal that needs no fetch and cannot be wrong,
# so derive from it whenever the row didn't state a real provider. An explicitly
# stated provider always wins: it may record something the domain can't show
# (`passport`, `bloomberg`, a custom-domain Substack).
_UNSTATED_PROVIDERS = {"", "custom", "unknown"}

# Region tag used when an entry isn't tied to a country (worldwide audience) or
# when a crawled/seen entry arrives without region metadata.
DEFAULT_REGION = "Global"

# A newsletter is "hot" (read by a lot of people) once its estimated
# real-world readership crosses this line. Absolute so the flame means the same
# thing regardless of how the catalog is filtered.
HOT_SUBSCRIBERS = 250_000


@dataclass(frozen=True)
class NewsletterPlan:
    """A paid plan a newsletter offers. Nevarro never charges — it surfaces the
    plan and hands off to the provider's own checkout (`url`)."""

    label: str  # "Monthly", "Annual", "Founding member"
    price_cents: int
    period: str = "month"  # "month" | "year" | "one-time"
    url: str = ""  # provider checkout for this plan; falls back to signup_url


@dataclass(frozen=True)
class Newsletter:
    name: str
    domain: str
    signup_url: str
    provider: str
    category: str
    description: str
    # Where in the world this newsletter is rooted ("Global" for worldwide ones).
    region: str = DEFAULT_REGION
    # Estimated real-world readership — drives popularity ranking + the flame.
    subscribers: int = 0
    # Authority score from PageRank (Phase 5); 0.0 until computed.
    pagerank: float = 0.0
    # Year the newsletter launched (its first issue), e.g. "2013". Empty when
    # unknown. Surfaced in the discovery hover-card; never used for ranking.
    founded: str = ""
    # The writer(s) behind the newsletter, e.g. "Matt Levine". Empty when the
    # publication has no single public author (staff-written) or it's unknown.
    # Searchable: typing "alex" surfaces newsletters written by an Alex.
    author: str = ""
    # Extra search terms the name/description don't carry — aliases, signature
    # topics ("system design"), former names. Never shown in the UI.
    keywords: tuple[str, ...] = ()
    # Where this entry came from: seed | seen | crawled.
    source: str = "seed"
    # The publisher's own logo, when the platform hands us one (Substack returns
    # a 600px `logo_url` per publication). Worth carrying because the favicon
    # services the API's /logo proxy queries are caches of a site's *favicon* —
    # they have nothing at all for most Substack-hosted titles, so without this
    # those newsletters fall back to an initials chip. Empty when unknown.
    logo_url: str = ""
    # Paid newsletters: `paid` opens the payment portal on subscribe; `plans` are
    # the price options shown there (empty for free newsletters).
    paid: bool = False
    plans: tuple[NewsletterPlan, ...] = ()

    @property
    def id(self) -> str:
        """Stable id derived from the domain (unique per newsletter)."""
        return self.domain

    @property
    def popularity(self) -> float:
        """Readership on a log scale in [0, 1] (10M+ ≈ 1.0). Log because audience
        sizes span orders of magnitude — a nudge for ranking, not a hammer."""
        if self.subscribers <= 0:
            return 0.0
        return min(1.0, math.log10(self.subscribers + 1) / 7.0)

    @property
    def hot(self) -> bool:
        """Whether to show the popular flag — a genuinely widely-read newsletter."""
        return self.subscribers >= HOT_SUBSCRIBERS

    @property
    def search_text(self) -> str:
        """The text BM25 tokenizes — name carries the most signal, then category
        and description, then the bare domain label, then author + keywords.
        (Region is intentionally excluded: it's a facet handled by the region
        filter, and injecting a token shared by every newsletter degrades BM25's
        IDF on small corpora.) Author tokens additionally earn an exact-match
        bonus in the scorer so a name query ranks the actual author first."""
        label = self.domain.split(".")[0]
        extras = " ".join((self.author, *self.keywords)).strip()
        return f"{self.name} {self.category} {self.description} {label} {extras}".rstrip()


@dataclass
class Catalog:
    newsletters: list[Newsletter] = field(default_factory=list)

    def by_id(self, newsletter_id: str) -> Newsletter | None:
        return next((n for n in self.newsletters if n.id == newsletter_id), None)

    def regions(self) -> list[tuple[str, int]]:
        """Distinct regions with their newsletter counts, busiest first (ties
        alphabetical). Powers the discovery region chips."""
        counts: dict[str, int] = {}
        for n in self.newsletters:
            counts[n.region] = counts.get(n.region, 0) + 1
        return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))

    def __len__(self) -> int:
        return len(self.newsletters)


def load_seed_catalog(path: Path = _SEED_PATH) -> Catalog:
    raw = json.loads(path.read_text(encoding="utf-8"))
    newsletters = [_newsletter_from_seed(entry) for entry in raw]
    return Catalog(newsletters=newsletters)


def provider_for_seed(entry: dict) -> str:
    """The provider to trust for a catalog row: the stated one, or the one its
    domain proves. Never downgrades a stated provider to "custom"."""
    stated = str(entry.get("provider") or "").strip()
    if stated.lower() not in _UNSTATED_PROVIDERS:
        return stated
    return detect_provider_by_domain(str(entry.get("domain") or "")) or (stated or "custom")


def _newsletter_from_seed(entry: dict) -> Newsletter:
    signup_url = entry["signup_url"]
    plans = tuple(
        NewsletterPlan(
            label=p["label"],
            price_cents=int(p["price_cents"]),
            period=p.get("period", "month"),
            url=p.get("url") or signup_url,
        )
        for p in entry.get("plans", [])
    )
    # A newsletter is paid if explicitly flagged or if it lists any plan.
    paid = bool(entry.get("paid", False)) or len(plans) > 0
    return Newsletter(
        name=entry["name"],
        domain=entry["domain"],
        signup_url=signup_url,
        provider=provider_for_seed(entry),
        category=entry["category"],
        description=entry["description"],
        region=entry.get("region", DEFAULT_REGION),
        subscribers=int(entry.get("subscribers", 0)),
        founded=str(entry.get("founded", "")),
        author=str(entry.get("author", "")),
        keywords=tuple(entry.get("keywords", [])),
        logo_url=str(entry.get("logoUrl", "")),
        source="seed",
        paid=paid,
        plans=plans,
    )
