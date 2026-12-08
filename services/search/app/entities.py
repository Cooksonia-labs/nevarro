"""Entity intelligence model — the core of discovery-as-entities.

Discovery isn't just documents (newsletters); it's ENTITIES and how they connect:
a **Creator** (person or org) creates **Publications** (newsletters/blogs/podcasts)
which publish **Content** about **Topics**, and creators relate to other creators.
This module is the pure, in-memory heart of that graph — the dataclasses plus an
`EntityGraph` with the lookups the query path needs (a creator's publications, a
publication's creator, related creators). Persistence (Postgres) and scale search
(Typesense) wrap this later; keeping the core pure keeps it fast, testable, and
dependency-free.

Content/Topic get first-class tables when the ingestion + AI passes land; for the
foundation we model Creator + Publication (the two an entity query must resolve)
and carry topics as tags on both.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from enum import Enum


class EntityType(str, Enum):
    CREATOR = "creator"
    PUBLICATION = "publication"
    CONTENT = "content"
    TOPIC = "topic"


_SLUG_RE = re.compile(r"[^a-z0-9]+")


def slugify(text: str) -> str:
    """Stable id for a creator from a display name ("Codie Sanchez" -> "codie-sanchez")."""
    return _SLUG_RE.sub("-", (text or "").strip().lower()).strip("-")


@dataclass(frozen=True)
class Creator:
    """A person or organization that produces information."""

    id: str  # stable slug of the canonical name
    name: str
    aliases: tuple[str, ...] = ()
    description: str = ""
    website: str = ""
    # (platform, url) pairs, e.g. ("twitter", "https://x.com/...").
    social: tuple[tuple[str, str], ...] = ()
    image: str = ""
    topics: tuple[str, ...] = ()
    # Where this creator came from: catalog | live | crawl.
    source: str = "catalog"

    @property
    def entity_type(self) -> EntityType:
        return EntityType.CREATOR

    @property
    def search_text(self) -> str:
        return " ".join([self.name, *self.aliases, self.description, *self.topics])


@dataclass(frozen=True)
class Publication:
    """A source of information — a newsletter, blog, podcast, or publication."""

    id: str  # the domain (unique per publication)
    title: str
    description: str = ""
    creator_id: str | None = None
    creator_name: str = ""
    domain: str = ""
    signup_url: str = ""
    platform: str = ""  # substack | beehiiv | ghost | convertkit | ...
    category: str = ""
    topics: tuple[str, ...] = ()
    subscribers: int = 0
    source: str = "catalog"

    @property
    def entity_type(self) -> EntityType:
        return EntityType.PUBLICATION

    @property
    def search_text(self) -> str:
        return " ".join(
            [self.title, self.creator_name, self.description, self.category, *self.topics]
        )


@dataclass(frozen=True)
class Content:
    """A single piece of content — a post / edition — published by a publication."""

    id: str  # the canonical URL (unique per post)
    title: str
    summary: str = ""
    url: str = ""
    publication_id: str | None = None  # the publication's domain
    creator_id: str | None = None
    topics: tuple[str, ...] = ()
    published_at: str = ""  # ISO timestamp when known
    source: str = "live"

    @property
    def entity_type(self) -> EntityType:
        return EntityType.CONTENT

    @property
    def search_text(self) -> str:
        return " ".join([self.title, self.summary, *self.topics])


@dataclass(frozen=True)
class Topic:
    """A subject a creator/publication/content is about — a first-class node, so a
    topic can be browsed (its top creators + publications) and related to."""

    id: str  # the topic slug
    name: str

    @property
    def entity_type(self) -> EntityType:
        return EntityType.TOPIC

    @property
    def search_text(self) -> str:
        return self.name


@dataclass
class EntityGraph:
    """In-memory entity graph: creators, publications, content, and topics, plus
    the edges between them (a creator *creates* publications; a publication
    *publishes* content; entities *cover* topics). Built from the catalog and, at
    query time, extended with live-discovered entities."""

    creators: dict[str, Creator] = field(default_factory=dict)
    publications: dict[str, Publication] = field(default_factory=dict)
    content: dict[str, Content] = field(default_factory=dict)
    topics: dict[str, Topic] = field(default_factory=dict)
    # creator id -> the publication ids they create.
    _pubs_by_creator: dict[str, list[str]] = field(default_factory=dict)
    # publication id -> its content ids; creator id -> their content ids.
    _content_by_publication: dict[str, list[str]] = field(default_factory=dict)
    _content_by_creator: dict[str, list[str]] = field(default_factory=dict)
    # topic id -> creator ids / publication ids that cover it.
    _creators_by_topic: dict[str, list[str]] = field(default_factory=dict)
    _pubs_by_topic: dict[str, list[str]] = field(default_factory=dict)

    def _register_topics(self, entity_id: str, topics: tuple[str, ...], index: dict) -> None:
        """Ensure a Topic node exists for each tag and record the entity under it."""
        for raw in topics:
            tid = slugify(raw)
            if not tid:
                continue
            if tid not in self.topics:
                self.topics[tid] = Topic(id=tid, name=raw)
            index.setdefault(tid, [])
            if entity_id not in index[tid]:
                index[tid].append(entity_id)

    def add_creator(self, creator: Creator) -> None:
        """Insert or enrich a creator (merges topics/description/social on repeat)."""
        existing = self.creators.get(creator.id)
        if existing is None:
            self.creators[creator.id] = creator
            self._pubs_by_creator.setdefault(creator.id, [])
        else:
            creator = _merge_creator(existing, creator)
            self.creators[creator.id] = creator
        self._register_topics(creator.id, creator.topics, self._creators_by_topic)

    def add_publication(self, pub: Publication) -> None:
        """Insert a publication and wire its creator + topic edges (first wins on id)."""
        if pub.id in self.publications:
            return
        self.publications[pub.id] = pub
        if pub.creator_id:
            self._pubs_by_creator.setdefault(pub.creator_id, [])
            if pub.id not in self._pubs_by_creator[pub.creator_id]:
                self._pubs_by_creator[pub.creator_id].append(pub.id)
        self._register_topics(pub.id, pub.topics, self._pubs_by_topic)

    def creators_for_topic(self, topic_id: str, limit: int = 12) -> list[Creator]:
        creators = [self.creators[cid] for cid in self._creators_by_topic.get(topic_id, [])]
        return sorted(creators, key=lambda c: len(c.topics), reverse=True)[:limit]

    def publications_for_topic(self, topic_id: str, limit: int = 12) -> list[Publication]:
        pubs = [self.publications[pid] for pid in self._pubs_by_topic.get(topic_id, [])]
        return sorted(pubs, key=lambda p: p.subscribers, reverse=True)[:limit]

    def topic_counts(self) -> list[tuple[Topic, int]]:
        """Every topic with how many entities cover it, busiest first."""
        out = []
        for tid, topic in self.topics.items():
            n = len(self._creators_by_topic.get(tid, [])) + len(self._pubs_by_topic.get(tid, []))
            out.append((topic, n))
        return sorted(out, key=lambda t: (-t[1], t[0].name))

    def link_creator_publication(self, creator_id: str, pub_id: str) -> None:
        """Attach an *additional* creator to a publication (a co-author).

        `Publication.creator_id` holds a single id, so it names the primary author
        only. Everything that answers "what does this person write" reads
        `_pubs_by_creator` instead, which this edge feeds. No-ops when either end is
        unknown, so callers needn't order their inserts.
        """
        if creator_id not in self.creators or pub_id not in self.publications:
            return
        self._pubs_by_creator.setdefault(creator_id, [])
        if pub_id not in self._pubs_by_creator[creator_id]:
            self._pubs_by_creator[creator_id].append(pub_id)

    def publications_for_creator(self, creator_id: str) -> list[Publication]:
        pubs = [self.publications[pid] for pid in self._pubs_by_creator.get(creator_id, [])]
        return sorted(pubs, key=lambda p: p.subscribers, reverse=True)

    def creator_reach(self, creator_id: str) -> int:
        """Combined readership of everything a creator writes — the popularity sort
        key. Reads the edge index, so a co-author is credited their full reach."""
        return sum(p.subscribers for p in self.publications_for_creator(creator_id))

    def popular_creators(self, limit: int = 24) -> list[tuple[Creator, int]]:
        """Creators by combined readership, each with its reach. Ties break on name
        so the row is stable across restarts rather than dict-ordered."""
        ranked = sorted(
            ((c, self.creator_reach(c.id)) for c in self.creators.values()),
            key=lambda pair: (-pair[1], pair[0].name),
        )
        return [pair for pair in ranked if pair[1] > 0][:limit]

    def creator_for_publication(self, pub_id: str) -> Creator | None:
        pub = self.publications.get(pub_id)
        if pub is None or not pub.creator_id:
            return None
        return self.creators.get(pub.creator_id)

    def add_content(self, item: Content) -> None:
        """Insert a piece of content and wire its publication + creator edges."""
        if item.id in self.content:
            return
        self.content[item.id] = item
        if item.publication_id:
            self._content_by_publication.setdefault(item.publication_id, [])
            if item.id not in self._content_by_publication[item.publication_id]:
                self._content_by_publication[item.publication_id].append(item.id)
        if item.creator_id:
            self._content_by_creator.setdefault(item.creator_id, [])
            if item.id not in self._content_by_creator[item.creator_id]:
                self._content_by_creator[item.creator_id].append(item.id)

    def content_for_publication(self, pub_id: str, limit: int = 6) -> list[Content]:
        items = [self.content[cid] for cid in self._content_by_publication.get(pub_id, [])]
        return sorted(items, key=lambda c: c.published_at, reverse=True)[:limit]

    def content_for_creator(self, creator_id: str, limit: int = 6) -> list[Content]:
        items = [self.content[cid] for cid in self._content_by_creator.get(creator_id, [])]
        return sorted(items, key=lambda c: c.published_at, reverse=True)[:limit]

    def related_creators(self, creator_id: str, limit: int = 6) -> list[Creator]:
        """Other creators that share the most topics with this one — the seed of
        'similar entities' before embeddings land."""
        base = self.creators.get(creator_id)
        if base is None or not base.topics:
            return []
        base_topics = set(base.topics)
        scored: list[tuple[int, Creator]] = []
        for other in self.creators.values():
            if other.id == creator_id:
                continue
            overlap = len(base_topics & set(other.topics))
            if overlap:
                scored.append((overlap, other))
        scored.sort(key=lambda s: (s[0], s[1].name), reverse=True)
        return [c for _, c in scored[:limit]]

    def merge(self, other: EntityGraph) -> None:
        """Fold another graph in (e.g. live-discovered entities into the catalog
        graph). Creators enrich; publications + content are first-wins by id."""
        for creator in other.creators.values():
            self.add_creator(creator)
        for pub in other.publications.values():
            self.add_publication(pub)
        for item in other.content.values():
            self.add_content(item)

    def __len__(self) -> int:
        return (
            len(self.creators) + len(self.publications) + len(self.content) + len(self.topics)
        )


def _merge_creator(a: Creator, b: Creator) -> Creator:
    """Combine two records of the same creator, filling gaps (a wins on conflicts)."""
    return Creator(
        id=a.id,
        name=a.name or b.name,
        aliases=tuple(dict.fromkeys([*a.aliases, *b.aliases])),
        description=a.description or b.description,
        website=a.website or b.website,
        social=tuple(dict.fromkeys([*a.social, *b.social])),
        image=a.image or b.image,
        topics=tuple(dict.fromkeys([*a.topics, *b.topics])),
        source=a.source,
    )
