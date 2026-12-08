"""PageRank — the authority half of the search engine.

Pure power-iteration PageRank over a directed citation graph (newsletter A links
to newsletter B). A newsletter cited by many others — especially by other
high-authority newsletters — scores higher. This is Google's original insight,
computed over a graph we can actually build (Phase 6's crawler enriches it from
links inside stored issues; the seed graph in `data/seed_citations.json` gives
it real signal today).

No third-party graph library — the algorithm is small and worth keeping
dependency-free and transparent.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable

# (from_node, to_node) directed edge: `from` cites/links `to`.
Edge = tuple[str, str]


def pagerank(
    nodes: Iterable[str],
    edges: Iterable[Edge],
    *,
    damping: float = 0.85,
    max_iterations: int = 100,
    tolerance: float = 1e-9,
) -> dict[str, float]:
    """Return a PageRank score per node (scores sum to ~1).

    Standard formulation with damping `d`:
        PR(n) = (1 - d)/N + d * Σ_{m → n} PR(m) / outdeg(m)
    Dangling nodes (no outbound edges) redistribute their mass uniformly so the
    total stays conserved.
    """
    node_list = list(dict.fromkeys(nodes))  # de-dupe, keep order
    n = len(node_list)
    if n == 0:
        return {}

    index = {node: i for i, node in enumerate(node_list)}
    out_links: dict[str, list[str]] = defaultdict(list)
    out_degree: dict[str, int] = defaultdict(int)
    for src, dst in edges:
        # Ignore edges to/from nodes outside the catalog, and self-loops.
        if src in index and dst in index and src != dst:
            out_links[src].append(dst)
            out_degree[src] += 1

    rank = {node: 1.0 / n for node in node_list}
    base = (1.0 - damping) / n

    for _ in range(max_iterations):
        dangling_mass = damping * sum(rank[node] for node in node_list if out_degree[node] == 0) / n
        next_rank = {node: base + dangling_mass for node in node_list}
        for src in node_list:
            deg = out_degree[src]
            if deg == 0:
                continue
            share = damping * rank[src] / deg
            for dst in out_links[src]:
                next_rank[dst] += share

        delta = sum(abs(next_rank[node] - rank[node]) for node in node_list)
        rank = next_rank
        if delta < tolerance:
            break

    return rank


def normalized_pagerank(
    nodes: Iterable[str],
    edges: Iterable[Edge],
    **kwargs: object,
) -> dict[str, float]:
    """PageRank scaled to [0, 1] by the max score, so it blends cleanly with the
    [0, 1] relevance term in the search ranker. Empty / no-edge graphs → all 0."""
    raw = pagerank(nodes, edges, **kwargs)  # type: ignore[arg-type]
    if not raw:
        return {}
    top = max(raw.values())
    if top <= 0:
        return {node: 0.0 for node in raw}
    return {node: score / top for node, score in raw.items()}
