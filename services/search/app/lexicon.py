"""The query lexicon: world knowledge the ranker cannot infer.

`potion-base-8M` is a static bag-of-embeddings model, so it measures *string-shaped*
similarity. Against the real catalog, "maga" embeds at cosine 0.547 next to
*Magasin* (a fashion title) and only 0.230 from *Letters from an American*. No value
of `SEMANTIC_FLOOR` separates those, because the model does not know that MAGA is a
political movement — it knows the letters overlap.

So we supply the knowledge instead of hoping for it. A lexicon entry maps a query
the corpus has no words for onto the words the corpus *does* use:

    "maga" -> terms {trump, republican, conservative, election, politics, washington}
              categories {politics, news}

Those terms are scored on their own BM25 leg (well below a literal match) and folded
into the text handed to the embedder, so both ranking signals get the benefit.

The division of labour with `intent.py` is a type distinction, not a convention:
`_TOPIC_HINTS` is the set of words that **are** topics; the lexicon maps words that
are **not** topics onto topic words. A word cannot be both, and `load_seed_lexicon`
refuses a seed file that violates it. The dependency runs one way (lexicon imports
intent, never the reverse).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Protocol, Sequence

from .intent import topic_hints
from .pg import Runner

_SEED_PATH = Path(__file__).resolve().parent.parent / "data" / "query_lexicon.json"

# A key is a phrase of at most this many tokens. Bounds the phrase-matching scan
# and rejects a seed entry that is really a sentence.
MAX_KEY_TOKENS = 4

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def normalize_key(key: str) -> str:
    """Lowercase, single-spaced, alphanumeric tokens only — the same shape
    `search.tokenize` produces, so a key can be matched against query tokens."""
    return " ".join(_TOKEN_RE.findall((key or "").lower()))


@dataclass(frozen=True)
class LexiconEntry:
    """One piece of world knowledge.

    `terms` are corpus words, not synonyms of the key: what would appear in the
    name, description or category of a newsletter about the same subject.
    `categories` are real catalog categories, used as a ranking nudge — never a
    filter, so a wrong guess reorders rather than hides.
    """

    key: str
    meaning: str = ""
    terms: tuple[str, ...] = ()
    categories: tuple[str, ...] = ()
    # seed = shipped in the repo; ai = learned by the interpreter; manual = hand-added.
    source: str = "seed"
    confidence: float = 1.0

    @property
    def tokens(self) -> tuple[str, ...]:
        return tuple(self.key.split())

    @property
    def resolves(self) -> bool:
        """Whether this entry carries anything usable. A negative entry records
        that we looked and found nothing, so we never look again — it matches,
        but contributes no terms."""
        return bool(self.terms or self.categories)


def negative_entry(key: str) -> LexiconEntry:
    """A 'we asked and there is nothing here' marker.

    Written back after the interpreter declines a query, so the same question is
    never paid for twice. It matches like any other entry — which is the point:
    a matched key is what suppresses re-asking.
    """
    return LexiconEntry(key=normalize_key(key), source="ai", confidence=0.0)


@dataclass
class Lexicon:
    """Phrase-matchable entries, keyed by normalized phrase.

    Mutable on purpose: the interpreter writes learned entries in-place and the
    index holds a reference, so a new entry is live on the next search with no
    index rebuild. `add` is a single dict `__setitem__` (atomic under the GIL)
    because the writer runs on a background thread while the event loop reads.
    """

    _entries: dict[str, LexiconEntry] = field(default_factory=dict)
    _max_span: int = 1

    def __post_init__(self) -> None:
        self._max_span = max((len(e.tokens) for e in self._entries.values()), default=1)

    def __len__(self) -> int:
        return len(self._entries)

    def __contains__(self, key: str) -> bool:
        return normalize_key(key) in self._entries

    def add(self, entry: LexiconEntry) -> None:
        span = len(entry.tokens)
        if span > self._max_span:
            # Widen the scan window BEFORE publishing the entry, or a concurrent
            # reader can see the entry without ever scanning far enough to match it.
            self._max_span = span
        self._entries[entry.key] = entry

    def get(self, key: str) -> LexiconEntry | None:
        return self._entries.get(normalize_key(key))

    def entries(self) -> list[LexiconEntry]:
        return list(self._entries.values())

    def match(self, terms: Sequence[str]) -> list[tuple[int, int, LexiconEntry]]:
        """Non-overlapping (start, end, entry) spans over tokenized query terms.

        Longest phrase first at each position, which is what makes "supreme court"
        resolve to the court rather than to the streetwear label — both are in the
        seed, precisely so this rule is pinned by a test.
        """
        spans: list[tuple[int, int, LexiconEntry]] = []
        i = 0
        n = len(terms)
        while i < n:
            for span in range(min(self._max_span, n - i), 0, -1):
                entry = self._entries.get(" ".join(terms[i : i + span]))
                if entry is not None:
                    spans.append((i, i + span, entry))
                    i += span
                    break
            else:
                i += 1
        return spans


class LexiconStore(Protocol):
    """Persistence for learned entries. The seed file is always loaded; a store
    layers what production taught itself on top, so it survives a redeploy."""

    def load_all(self) -> list[LexiconEntry]: ...
    def upsert(self, entry: LexiconEntry) -> None: ...


class InMemoryLexiconStore:
    """The no-DB fallback — dev, CI, and any deploy without DATABASE_URL."""

    def __init__(self) -> None:
        self._rows: dict[str, LexiconEntry] = {}

    def load_all(self) -> list[LexiconEntry]:
        return list(self._rows.values())

    def upsert(self, entry: LexiconEntry) -> None:
        self._rows[entry.key] = entry


_SCHEMA_DDL = """
CREATE TABLE IF NOT EXISTS search_query_lexicon (
    key        TEXT PRIMARY KEY,
    meaning    TEXT NOT NULL DEFAULT '',
    terms      TEXT[] NOT NULL DEFAULT '{}',
    categories TEXT[] NOT NULL DEFAULT '{}',
    source     TEXT NOT NULL DEFAULT 'ai',
    confidence REAL NOT NULL DEFAULT 0.0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
"""


class PostgresLexiconStore:
    """What production taught itself, surviving a restart.

    Railway rebuilds this service on most commits and this repo commits several
    times a day, so without this the learned vocabulary is lost hourly and the
    feature pays to rediscover the same queries forever.

    Only **learned** entries live here. The 24 curated ones ship in
    `data/query_lexicon.json` and are loaded from the file, so a bad learned entry
    can be deleted with one `DELETE FROM search_query_lexicon WHERE key = '...'`
    without any risk to the hand-written set — and `source` records which is which
    for anything that reads the table directly.

    `conn` exposes **`run(fn)`** — never a bare psycopg connection. Two stores in
    this service shipped production `AttributeError`s by calling `conn.cursor()`
    on a `ResilientConnection` that has no such method; the annotation here is the
    thing that would have caught it, which is why `mypy` gates `app/`.
    """

    def __init__(self, conn: Runner) -> None:
        self._conn = conn
        self._conn.run(lambda cur: cur.execute(_SCHEMA_DDL))

    def load_all(self) -> list[LexiconEntry]:
        rows = self._conn.run(_select_all)
        return [
            LexiconEntry(
                key=key,
                meaning=meaning or "",
                terms=tuple(terms or ()),
                categories=tuple(categories or ()),
                source=source,
                confidence=float(confidence or 0.0),
            )
            for key, meaning, terms, categories, source, confidence in rows
        ]

    def upsert(self, entry: LexiconEntry) -> None:
        """Write one learned entry, replacing any earlier answer for that key.

        A negative entry is written like any other — "we asked and there was
        nothing useful here" is the single most valuable thing to persist, because
        it is what stops the same unanswerable query being paid for after every
        redeploy.
        """
        self._conn.run(
            lambda cur: cur.execute(
                "INSERT INTO search_query_lexicon "
                "  (key, meaning, terms, categories, source, confidence) "
                "VALUES (%s, %s, %s, %s, %s, %s) "
                "ON CONFLICT (key) DO UPDATE SET "
                "  meaning = EXCLUDED.meaning, "
                "  terms = EXCLUDED.terms, "
                "  categories = EXCLUDED.categories, "
                "  source = EXCLUDED.source, "
                "  confidence = EXCLUDED.confidence, "
                "  updated_at = now()",
                (
                    entry.key,
                    entry.meaning,
                    list(entry.terms),
                    list(entry.categories),
                    entry.source,
                    entry.confidence,
                ),
            )
        )


def _select_all(cur) -> list:
    cur.execute(
        "SELECT key, meaning, terms, categories, source, confidence "
        "FROM search_query_lexicon"
    )
    return cur.fetchall()


def entry_from_dict(raw: dict) -> LexiconEntry:
    key = normalize_key(raw.get("key", ""))
    if not key:
        raise ValueError(f"lexicon entry has no usable key: {raw!r}")
    if len(key.split()) > MAX_KEY_TOKENS:
        raise ValueError(f"lexicon key {key!r} is longer than {MAX_KEY_TOKENS} tokens")
    return LexiconEntry(
        key=key,
        meaning=raw.get("meaning", ""),
        terms=tuple(str(t).lower() for t in raw.get("terms", ())),
        categories=tuple(str(c).lower() for c in raw.get("categories", ())),
        source=raw.get("source", "seed"),
        confidence=float(raw.get("confidence", 1.0)),
    )


def build_lexicon(entries: Iterable[LexiconEntry]) -> Lexicon:
    lex = Lexicon()
    for entry in entries:
        lex.add(entry)
    return lex


def load_seed_lexicon(path: Path = _SEED_PATH) -> Lexicon:
    """Load and validate the shipped seed.

    Raises on a malformed entry rather than degrading quietly: a bad key would
    otherwise just never match, and a search feature that silently does nothing
    is the hardest kind of regression to notice.

    Note this validates structure and the topic-hint invariant only. Checking that
    every `categories` value is a real catalog category needs the catalog, and
    this module deliberately does not depend on it — `test_lexicon.py` makes that
    assertion instead.
    """
    raw = json.loads(path.read_text())
    entries = [entry_from_dict(item) for item in raw]

    seen: set[str] = set()
    hints = topic_hints()
    for entry in entries:
        if entry.key in seen:
            raise ValueError(f"duplicate lexicon key: {entry.key!r}")
        seen.add(entry.key)
        if entry.key in hints:
            raise ValueError(
                f"lexicon key {entry.key!r} is already a topic word in intent.py. "
                "The lexicon maps non-topics ONTO topics; a word cannot be both, "
                "or the two vocabularies drift into disagreeing about it."
            )
    return build_lexicon(entries)
