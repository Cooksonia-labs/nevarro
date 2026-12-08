"""Enrich a discovered newsletter with real, searchable metadata.

The expander finds newsletter *domains*; on its own that's not enough to make a
newsletter findable by topic — a gaming newsletter at `foo.beehiiv.com` won't
match the query "gaming" from its domain alone. This module fetches a candidate's
home / signup page and pulls out a real name, description, and coarse category so
the catalog row carries the words a topic search needs.

Extraction is pure (`extract_meta(html, domain) -> EnrichedMeta`) so the whole
thing is unit-tested from fixture HTML; the network fetch is injected, and a
failed/empty fetch simply yields no enrichment (the placeholder row stays).
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from html import unescape

from ..web_search import clean_name

# --- metadata extraction -----------------------------------------------------

_META_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE)
_ATTR_RE = re.compile(r'([a-zA-Z:-]+)\s*=\s*"([^"]*)"|([a-zA-Z:-]+)\s*=\s*\'([^\']*)\'')
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
_PARA_RE = re.compile(r"<p\b[^>]*>(.*?)</p>", re.IGNORECASE | re.DOTALL)
_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")
_JSONLD_RE = re.compile(
    r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
    re.IGNORECASE | re.DOTALL,
)
_RSS_AUTHOR_RE = re.compile(
    r"<(?:dc:creator|managingEditor|author)>\s*(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?\s*"
    r"</(?:dc:creator|managingEditor|author)>",
    re.IGNORECASE | re.DOTALL,
)
_PARENS_RE = re.compile(r"\(([^)]+)\)")


@dataclass(frozen=True)
class EnrichedMeta:
    name: str
    description: str
    category: str
    # The person behind the newsletter, when the page/feed names one (OpenGraph
    # article:author, JSON-LD Person/author, RSS managingEditor, <meta author>).
    # Empty for staff-written / anonymous. Feeds the creator entity.
    author: str = ""


def _meta_map(html: str) -> dict[str, str]:
    """`{name/property (lowercased): content}` for every <meta> tag."""
    out: dict[str, str] = {}
    for tag in _META_RE.findall(html):
        attrs: dict[str, str] = {}
        for m in _ATTR_RE.finditer(tag):
            key = (m.group(1) or m.group(3) or "").lower()
            val = m.group(2) if m.group(2) is not None else (m.group(4) or "")
            if key:
                attrs[key] = val
        key = attrs.get("property") or attrs.get("name")
        if key and "content" in attrs:
            out.setdefault(key.lower(), attrs["content"])
    return out


def _clean_text(raw: str) -> str:
    # Decode HTML entities (`&#x27;` -> "'", `&amp;` -> "&") so names/descriptions
    # read cleanly and tokenize on real words.
    return _WS_RE.sub(" ", unescape(_TAG_RE.sub(" ", raw or ""))).strip()


def _first_paragraph(html: str) -> str:
    for raw in _PARA_RE.findall(html):
        text = _clean_text(raw)
        if len(text) >= 40:  # skip nav/footer scraps; want a real sentence
            return text
    return ""


def _clean_author(raw: str | None) -> str:
    """A person's name from a raw author value, or "" if it isn't one. Handles the
    RSS `email@x.com (Name)` form and rejects URLs/emails/garbage."""
    if not raw:
        return ""
    name = _clean_text(unescape(str(raw))).strip()
    if "@" in name:  # RSS managingEditor is often "email (Name)"
        m = _PARENS_RE.search(name)
        name = m.group(1).strip() if m else ""
    if not name or "http://" in name or "https://" in name:
        return ""
    return name if 2 <= len(name) <= 60 else ""


def _jsonld_author(obj) -> str:
    """An author name from a JSON-LD node (author dict/list/string, a bare Person,
    or nested under @graph)."""
    if isinstance(obj, list):
        for node in obj:
            name = _jsonld_author(node)
            if name:
                return name
        return ""
    if not isinstance(obj, dict):
        return ""
    author = obj.get("author")
    if isinstance(author, dict) and author.get("name"):
        return str(author["name"])
    if isinstance(author, list):
        for a in author:
            if isinstance(a, dict) and a.get("name"):
                return str(a["name"])
            if isinstance(a, str) and a.strip():
                return a
    if isinstance(author, str) and author.strip():
        return author
    if obj.get("@type") == "Person" and obj.get("name"):
        return str(obj["name"])
    return _jsonld_author(obj.get("@graph") or [])


def extract_author(html: str, meta: dict[str, str]) -> str:
    """The person behind a newsletter, from (in order) OpenGraph article:author,
    a <meta name=author>, JSON-LD author/Person, or an RSS author tag. "" when the
    page names no single person."""
    ld_author = ""
    for block in _JSONLD_RE.findall(html):
        try:
            ld_author = _jsonld_author(json.loads(block.strip()))
        except (json.JSONDecodeError, ValueError):
            continue
        if ld_author:
            break
    rss = _RSS_AUTHOR_RE.search(html)
    for candidate in (
        meta.get("article:author"),
        meta.get("author"),
        ld_author,
        rss.group(1) if rss else "",
    ):
        name = _clean_author(candidate)
        if name:
            return name
    return ""


def extract_meta(html: str, domain: str) -> EnrichedMeta:
    """Best-effort real metadata from a newsletter's page.

    name: og:site_name -> og:title -> <title> -> domain label (all cleaned).
    description: og:description -> meta description -> first real paragraph.
    author: og article:author -> meta author -> JSON-LD Person -> RSS author.
    category: coarse keyword match over name+description (see `classify`)."""
    meta = _meta_map(html)
    title_tag = _TITLE_RE.search(html)
    title_text = _clean_text(title_tag.group(1)) if title_tag else ""

    raw_name = (
        meta.get("og:site_name")
        or meta.get("og:title")
        or title_text
        or domain
    )
    name = clean_name(unescape(raw_name), domain)

    description = _clean_text(
        meta.get("og:description")
        or meta.get("description")
        or _first_paragraph(html)
    )[:300]

    category = classify(f"{name} {description}")
    return EnrichedMeta(
        name=name, description=description, category=category,
        author=extract_author(html, meta),
    )


# --- coarse category classification ------------------------------------------

# Keyword -> category. Deliberately small and high-precision; an unmatched page
# stays "uncategorized" rather than being force-fit. Categories mirror the seed
# catalog's vocabulary so discovered rows filter alongside curated ones.
_CATEGORY_KEYWORDS: dict[str, tuple[str, ...]] = {
    "gaming": ("gaming", "video game", "esports", "game dev"),
    "ai": ("artificial intelligence", " ai ", " ai,", " ai.", "machine learning", "llm", "genai"),
    "crypto": ("crypto", "bitcoin", "ethereum", "web3", "blockchain", "defi"),
    "finance": ("finance", "investing", "markets", "stocks", "money", "personal finance"),
    "economics": ("economics", "macro", "economy"),
    "engineering": ("engineering", "programming", "developer", "software", "devops", "coding"),
    "startups": ("startup", "founder", "venture", "vc "),
    "business": ("business", "strategy", "leadership", "management"),
    "marketing": ("marketing", "growth", "seo", "advertising", "brand"),
    "product": ("product management", "product manager", " ux ", "product design"),
    "design": ("design", "typography", "figma", "designer"),
    "tech": ("technology", "gadget", "consumer tech", "software industry"),
    "science": ("science", "research", "physics", "biology"),
    "space": ("space", "astronomy", "nasa", "rocket"),
    "climate": ("climate", "sustainability", "clean energy", "environment"),
    "health": ("health", "wellness", "medicine", "fitness", "nutrition"),
    "politics": ("politics", "policy", "election", "government"),
    "news": ("news", "current events", "headlines", "daily brief"),
    "culture": ("culture", "arts", "internet culture", "society"),
    "media": ("media", "journalism", "publishing"),
    "sports": ("sports", "football", "basketball", "soccer", "nba", "nfl"),
    "food": ("food", "cooking", "recipe", "restaurant", "culinary"),
    "travel": ("travel", "destination", "tourism"),
    "music": ("music", "album", "artist", "songs"),
    "books": ("books", "reading", "literature", "author"),
    "writing": ("writing", "newsletter about writing", "essays", "craft of writing"),
    "fashion": ("fashion", "style", "streetwear", "apparel"),
    "history": ("history", "historical"),
    "science fiction": ("science fiction", "sci-fi"),
    "parenting": ("parenting", "kids", "family life"),
    "real estate": ("real estate", "housing market", "property"),
}


def classify(text: str) -> str:
    """Coarse category for a name+description blob, or 'uncategorized'. First
    match wins; keywords are padded/specific enough to avoid obvious collisions."""
    hay = f" {text.lower()} "
    for category, keywords in _CATEGORY_KEYWORDS.items():
        if any(kw in hay for kw in keywords):
            return category
    return "uncategorized"


# --- driver ------------------------------------------------------------------

# domain -> page HTML (or ""); raises are caught by enrich_domains.
PageFetcher = Callable[[str], str]


def enrich_domains(
    domains: Iterable[str], fetch: PageFetcher, *, limit: int | None = None
) -> dict[str, EnrichedMeta]:
    """Fetch + extract metadata for each domain, skipping any that fail or return
    nothing. Bounded by `limit` (None = all). A fetch failure never sinks the run
    — the domain just keeps its placeholder row until the next crawl."""
    out: dict[str, EnrichedMeta] = {}
    for domain in domains:
        if limit is not None and len(out) >= limit:
            break
        try:
            html = fetch(domain)
        except Exception:
            continue
        if not html:
            continue
        out[domain] = extract_meta(html, domain)
    return out
