"""Bootstrap the entity graph from the newsletter catalog.

Every catalog newsletter becomes a **Publication**; when it names an author, that
author becomes a **Creator** linked to it. This seeds the entity graph from the
data we already have (seed + crawled catalog), so entity search works on day one —
before the live and AI passes add creators the catalog never knew. Pure: catalog
in, graph out, no I/O.
"""

from __future__ import annotations

import re

from .catalog import Catalog, Newsletter
from .entities import Creator, EntityGraph, Publication, slugify

# Catalog `author` is a free-text credit line, so co-written publications arrive as
# one string: "Adam Stacoviak, Jerod Santo". Slugifying that whole string minted a
# single creator named after both people — a name no reader would search for, and
# one that split their combined readership off from each author's real entry.
_AUTHOR_SEPARATORS = re.compile(r"\s*(?:,|\band\b|&)\s*")


def split_authors(author: str | None) -> list[str]:
    """A credit line → the individual people in it, order preserved.

    Deliberately conservative: it splits only on separators that a credit line uses
    between whole names. Anything that survives as a single token is left alone, so
    a staff byline like "The Economist" stays one creator.
    """
    if not author:
        return []
    seen: dict[str, None] = {}
    for part in _AUTHOR_SEPARATORS.split(author):
        name = part.strip()
        if name and slugify(name):
            seen.setdefault(name, None)
    return list(seen)


def _topics(n: Newsletter) -> tuple[str, ...]:
    """Coarse topics for a newsletter: its category (unless unset) plus keywords,
    lowercased + deduped. The AI/topic pass will enrich these later."""
    raw: list[str] = []
    if n.category and n.category != "uncategorized":
        raw.append(n.category)
    raw.extend(n.keywords)
    return tuple(dict.fromkeys(t.lower() for t in raw if t))


def publication_from_newsletter(n: Newsletter) -> Publication:
    # The *primary* author only. Co-authors are attached as extra graph edges by
    # `build_entity_graph`; this field holds one id by construction.
    authors = split_authors(n.author)
    creator_id = slugify(authors[0]) if authors else None
    source = n.source if n.source in ("seed", "crawled", "live") else "catalog"
    return Publication(
        id=n.domain,
        title=n.name,
        description=n.description,
        creator_id=creator_id,
        creator_name=n.author,
        domain=n.domain,
        signup_url=n.signup_url,
        platform=n.provider,
        category=n.category,
        topics=_topics(n),
        subscribers=n.subscribers,
        source=source,
    )


def creators_from_newsletter(n: Newsletter) -> list[Creator]:
    """Every person credited on a newsletter, as Creators. Usually one; a co-written
    publication yields one per author rather than a single joined-name creator."""
    return [
        Creator(id=slugify(name), name=name, topics=_topics(n), source="catalog")
        for name in split_authors(n.author)
    ]


def build_entity_graph(catalog: Catalog) -> EntityGraph:
    """One Publication per newsletter, one Creator per credited author, linked.

    A co-written publication links to *every* author. `Publication.creator_id` can
    only name one, so it names the first and the rest are attached as additional
    edges — otherwise a co-author's page would be empty and popularity ranking,
    which reads those edges, would credit their readership to nobody.
    """
    graph = EntityGraph()
    for n in catalog.newsletters:
        creators = creators_from_newsletter(n)
        for creator in creators:
            graph.add_creator(creator)
        pub = publication_from_newsletter(n)
        graph.add_publication(pub)
        for creator in creators[1:]:
            graph.link_creator_publication(creator.id, pub.id)
    return graph
