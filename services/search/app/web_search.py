"""Newsletter web search — the `/search/web` leg of discovery.

`TypesenseWebSearchProvider` searches the Typesense `newsletter_issues`
collection the Node API indexes from ingested editions. Grouped by sender so a
query returns distinct newsletters, ranked by relevance with typo tolerance —
it surfaces newsletters by what their editions are *about*, complementing the
catalog `/discover`. It raises `WebSearchError` on a provider outage so the
endpoint can report `status=unavailable` rather than a silent empty list.
`NullWebSearchProvider` is used when Typesense isn't configured (and by tests).

Open-web breadth — newsletters nobody on Nevarro has ingested yet — comes from
the crawler-grown catalog (`/discover`), not a live third-party web search.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Protocol

logger = logging.getLogger("nevarro.search.web")


class WebSearchError(Exception):
    """Raised when the search provider can't be reached / queried.

    Distinct from "no results": the endpoint maps this to `status=unavailable`
    so the UI can say search couldn't be reached, instead of silently showing an
    empty list (which looks identical to a genuine no-match)."""


@dataclass(frozen=True)
class WebNewsletter:
    id: str  # stable identity (the sender's domain), for dedupe vs the catalog
    name: str
    domain: str
    description: str
    url: str


# --- name cleanup (shared with /subscribe + the subscription store) ---------

# Page titles that are chrome, not a name — "Subscribe", "Home | Foo's Letter",
# "Posts" (kit.com profile pages), "Archive".
_GENERIC_TITLES = frozenset(
    ("subscribe", "home", "newsletter", "links", "welcome", "posts", "archive", "articles")
)
# Separator characters CMSes leave at the title edges when a segment is empty.
_EDGE_SEPARATORS = "|·–—:- "
_NAME_SPLIT_RE = re.compile(r"\s[|·–—\-:]\s")


def clean_name(title: str, host: str = "") -> str:
    # Collapse whitespace, then drop separators stranded at the edges by an
    # empty title segment ("| Site Name", "Site Name |").
    title = re.sub(r"\s+", " ", title or "").strip().strip(_EDGE_SEPARATORS)
    # Trim site separators / suffixes: "Foo | Substack" -> "Foo".
    parts = [p.strip() for p in _NAME_SPLIT_RE.split(title) if p.strip()]
    # Skip leading chrome ("Subscribe | Foo's Letter" -> "Foo's Letter").
    named = [p for p in parts if p.lower() not in _GENERIC_TITLES]
    if named:
        return named[0][:80]
    # Title is all chrome — the platform subdomain ("howtorich.beehiiv.com")
    # or path segment ("buttondown.com/jane") names the newsletter better.
    label = host.split("/")[-1] if "/" in host else host.split(".")[0]
    return (label or title or host)[:80]


# --- providers --------------------------------------------------------------


class WebSearchProvider(Protocol):
    def search(
        self,
        query: str,
        limit: int = 50,
        *,
        sender_ids: list[str] | None = None,
        discoverable_only: bool = True,
    ) -> list[WebNewsletter]: ...

    def suggest(self, query: str, limit: int = 6) -> list[str]: ...


class NullWebSearchProvider:
    """Search disabled (Typesense not configured / tests) — returns nothing."""

    def search(
        self,
        query: str,
        limit: int = 50,
        *,
        sender_ids: list[str] | None = None,
        discoverable_only: bool = True,
    ) -> list[WebNewsletter]:
        return []

    def suggest(self, query: str, limit: int = 6) -> list[str]:
        return []


class TypesenseWebSearchProvider:
    """Newsletter search over the Typesense `newsletter_issues` collection.

    Editions are grouped by sender so results are distinct newsletters. Ranking
    blends Typesense keyword relevance (`_text_match`, typo-tolerant) with sender
    authority and recency. `filter_by` scopes results: `discoverable_only` for
    open discovery, or `sender_ids` to restrict to a
    user's own newsletters.
    """

    _QUERY_BY = "subject,sender_name,snippet,body,author"
    _QUERY_BY_WEIGHTS = "5,5,3,2,2"

    def __init__(
        self,
        client,
        collection: str = "newsletter_issues",
        num_typos: int = 2,
    ) -> None:
        self._client = client
        self._collection = collection
        self._num_typos = num_typos

    def _documents(self):
        return self._client.collections[self._collection].documents

    @staticmethod
    def _filter_by(sender_ids: list[str] | None, discoverable_only: bool) -> str | None:
        # A user scope wins: restrict to the sender ids the user subscribes to.
        if sender_ids is not None:
            if not sender_ids:
                return "sender_id:=__none__"  # no subscriptions → no results
            joined = ",".join(f"`{s}`" for s in sender_ids)
            return f"sender_id:[{joined}]"
        # Otherwise open discovery: only newsletters flagged discoverable.
        #
        # `discoverable_only=False` used to return None, which omits filter_by
        # entirely and matches the WHOLE collection — including WEB_CLIP and
        # SHARED documents, which are one specific user's private content, and
        # personalized editions addressed to a single reader. No caller passes
        # it today, so this was latent rather than live; it is on the public
        # Protocol, so it was one call site away from a cross-tenant leak.
        #
        # Fail closed. An unscoped query over this collection is never a thing a
        # caller should be able to ask for by accident, and "no filter" is the
        # easiest thing in the world to reach by passing a default through.
        if discoverable_only:
            return "discoverable:=true"
        return "sender_id:=__none__"

    def search(
        self,
        query: str,
        limit: int = 50,
        *,
        sender_ids: list[str] | None = None,
        discoverable_only: bool = True,
    ) -> list[WebNewsletter]:
        params: dict[str, object] = {
            "q": query,
            "query_by": self._QUERY_BY,
            "query_by_weights": self._QUERY_BY_WEIGHTS,
            "num_typos": self._num_typos,
            # One row per sender → distinct newsletters, not many editions.
            "group_by": "sender_id",
            "group_limit": 1,
            "per_page": min(max(limit, 1), 100),
            "sort_by": "_text_match:desc,sender_rank:desc,received_at:desc",
        }
        filter_by = self._filter_by(sender_ids, discoverable_only)
        if filter_by:
            params["filter_by"] = filter_by
        response = self._query(params)
        return self._to_newsletters(response, limit)

    def suggest(self, query: str, limit: int = 6) -> list[str]:
        """Autocomplete: prefix-match subjects + sender names, one per sender."""
        params: dict[str, object] = {
            "q": query,
            "query_by": "subject,sender_name",
            "prefix": True,
            "num_typos": 1,
            "group_by": "sender_id",
            "group_limit": 1,
            "filter_by": "discoverable:=true",
            "per_page": min(max(limit, 1), 20),
            "sort_by": "_text_match:desc,received_at:desc",
        }
        response = self._query(params)
        out: list[str] = []
        seen: set[str] = set()
        for group in response.get("grouped_hits", []):
            hits = group.get("hits", [])
            if not hits:
                continue
            doc = hits[0].get("document", {})
            name = clean_name(doc.get("sender_name") or "", doc.get("sender_domain") or "")
            if name and name.lower() not in seen:
                seen.add(name.lower())
                out.append(name)
            if len(out) >= limit:
                break
        return out

    def _query(self, params: dict) -> dict:
        try:
            return self._documents().search(params)
        except Exception as exc:  # collection missing / network / typesense error
            raise WebSearchError(f"typesense newsletter search failed: {exc}") from exc

    def _to_newsletters(self, response: dict, limit: int) -> list[WebNewsletter]:
        out: list[WebNewsletter] = []
        seen: set[str] = set()
        for group in response.get("grouped_hits", []):
            hits = group.get("hits", [])
            if not hits:
                continue
            doc = hits[0].get("document", {})
            domain = doc.get("sender_domain") or ""
            identity = domain or doc.get("sender_id") or ""
            if not identity or identity in seen:
                continue
            seen.add(identity)
            out.append(
                WebNewsletter(
                    id=identity,
                    name=clean_name(doc.get("sender_name") or identity, identity),
                    domain=domain or identity,
                    description=(doc.get("snippet") or doc.get("subject") or "")[:200],
                    url=f"https://{domain}/" if domain else "",
                )
            )
            if len(out) >= limit:
                break
        return out
