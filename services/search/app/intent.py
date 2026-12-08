"""Query intent classification for entity search.

Before searching, guess what the user is after so the entity path can prioritise
the right entity type: a CREATOR (a person/org), a PUBLICATION (a named
newsletter/blog/podcast), or a TOPIC (a subject area). Deterministic and
dependency-free — capitalised multi-word queries lean person, an explicit
"newsletter/blog/podcast" leans publication, known subject words lean topic.

Intent only re-orders which entity type ranks first; every type is still searched,
so a wrong guess never *hides* results — it just changes what leads.
"""

from __future__ import annotations

import re
from enum import Enum
from typing import TYPE_CHECKING

if TYPE_CHECKING:  # import only for types — lexicon.py imports this module.
    from .lexicon import Lexicon


class Intent(str, Enum):
    CREATOR = "creator"
    PUBLICATION = "publication"
    TOPIC = "topic"
    GENERIC = "generic"


# Words that signal the user typed the name of a publication/format, not a person.
_PUBLICATION_HINTS = frozenset(
    {
        "newsletter", "newsletters", "blog", "blogs", "podcast", "podcasts",
        "publication", "substack", "beehiiv", "weekly", "daily", "digest",
        "report", "dispatch", "brief", "briefing", "bulletin",
    }
)

# A small seed topic vocabulary of words that ARE topics. Kept lowercase.
# This list is deliberately NOT where new vocabulary lands: words that merely
# *point at* a topic ("jordans" -> fashion, "maga" -> politics) go in the query
# lexicon (`lexicon.py`), which maps them onto these words. See `topic_hints`.
_TOPIC_HINTS = frozenset(
    {
        "ai", "ml", "technology", "tech", "finance", "fintech", "crypto", "web3",
        "science", "politics", "geopolitics", "business", "economics", "marketing",
        "design", "health", "fitness", "climate", "energy", "startups", "investing",
        "stocks", "robotics", "space", "aerospace", "aviation", "biotech", "gaming",
        "esports", "sports", "football", "music", "art", "film", "food", "cooking",
        "travel", "fashion", "productivity", "leadership", "philosophy", "history",
        "writing", "photography", "cybersecurity", "wine", "coffee", "chess",
    }
)

_WORD_RE = re.compile(r"[A-Za-z0-9']+")


def topic_hints() -> frozenset[str]:
    """The words that *are* topics.

    Exposed so `lexicon.py` can enforce the invariant that no lexicon key
    duplicates one — the lexicon maps non-topic words ONTO topic words, so a word
    appearing in both vocabularies would mean the two disagree about what it is.
    One accessor rather than a copied list, so there is no second source of truth.
    """
    return _TOPIC_HINTS


def classify_intent(query: str, lexicon: "Lexicon | None" = None) -> Intent:
    q = query.strip()
    if not q:
        return Intent.GENERIC
    words = _WORD_RE.findall(q)
    low = [w.lower() for w in words]

    # Explicit format word → they're naming a publication.
    if any(w in _PUBLICATION_HINTS for w in low):
        return Intent.PUBLICATION

    # A query the lexicon resolves to categories is a subject browse, even though
    # none of its words are topic words — "jordans" is a topic query that happens
    # to be spelled as a brand. This is the growth path the seed vocabulary above
    # anticipates: it lands in the lexicon, not by hand-editing a frozenset.
    if lexicon is not None:
        for _, _, entry in lexicon.match(low):
            if entry.categories:
                return Intent.TOPIC

    # All (or the lone) word is a known subject → topic browse.
    if low and all(w in _TOPIC_HINTS for w in low):
        return Intent.TOPIC

    # 2–3 words, at least two capitalised, none a topic word → a person/org name.
    caps = [w for w in words if w[:1].isupper()]
    if 2 <= len(words) <= 3 and len(caps) >= 2 and not any(w in _TOPIC_HINTS for w in low):
        return Intent.CREATOR

    return Intent.GENERIC
