"""Citation graph → PageRank authority applied to the catalog.

Loads the curated seed citation edges, runs normalized PageRank over the catalog
domains, and returns a new catalog with each newsletter's `pagerank` populated so
the search ranker's authority term has real signal.

Phase 6's crawler will add edges extracted from links inside stored issues; this
module already takes an `extra_edges` argument so that path plugs in without
changing the wiring.
"""

from __future__ import annotations

import dataclasses
import json
from collections.abc import Iterable
from pathlib import Path

from .catalog import Catalog
from .pagerank import Edge, normalized_pagerank

_SEED_CITATIONS_PATH = Path(__file__).resolve().parent.parent / "data" / "seed_citations.json"


def load_seed_edges(path: Path = _SEED_CITATIONS_PATH) -> list[Edge]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    edges: list[Edge] = []
    for citer, cited_list in raw.items():
        if citer.startswith("_"):  # skip _comment and other metadata keys
            continue
        for cited in cited_list:
            edges.append((citer, cited))
    return edges


def apply_pagerank(catalog: Catalog, extra_edges: Iterable[Edge] | None = None) -> Catalog:
    """Return a copy of `catalog` with `pagerank` set on every newsletter."""
    nodes = [n.id for n in catalog.newsletters]
    edges = load_seed_edges()
    if extra_edges:
        edges.extend(extra_edges)

    scores = normalized_pagerank(nodes, edges)
    ranked = [
        dataclasses.replace(n, pagerank=scores.get(n.id, 0.0)) for n in catalog.newsletters
    ]
    return Catalog(newsletters=ranked)
