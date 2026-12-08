"""Semantic embeddings — the meaning-aware half of relevance.

Uses model2vec static embeddings (pure-numpy inference, ~30MB model, no torch),
so the service stays lean while genuinely understanding that a query for "AI"
relates to a "machine learning" newsletter even with no shared keyword.

The `Embedder` protocol keeps this injectable: the search blend is unit-tested
with a deterministic fake, and the real model is loaded lazily in production
(gated by `SEMANTIC_ENABLED` so dev/CI never download model weights).
"""

from __future__ import annotations

import math
from typing import TYPE_CHECKING, Protocol

if TYPE_CHECKING:  # model2vec is an optional runtime dep — never imported at runtime here
    import numpy as np
    from model2vec import StaticModel


class Embedder(Protocol):
    def embed(self, texts: list[str]) -> list[list[float]]:
        """Return one L2-normalized vector per input text."""
        ...


def cosine(a: list[float], b: list[float]) -> float:
    """Cosine similarity. Inputs are expected normalized, but we guard anyway.

    Kept as the reference definition. It is correct and readable, and it is what
    `cosine_all` is tested against — but at 256 dimensions in pure Python it is
    ~800 float operations per *pair*, so anything scoring a whole corpus with it
    should use `cosine_all` instead. See that function.
    """
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)


def unit_matrix(vectors: list[list[float]]) -> "np.ndarray":
    """Stack vectors into an `(N, D)` array with every row L2-normalized.

    Normalizing once at build time is what lets `cosine_all` be a single matrix
    product: with unit rows and a unit query, the dot product *is* the cosine.
    The per-pair norms in `cosine` above then have nothing left to compute.

    A zero-length row is left as zeros rather than divided by its norm, so it
    scores 0.0 against everything — matching `cosine`'s explicit `na == 0` guard
    instead of producing a NaN that would silently poison a sort.

    **float64, not float32.** The memory saved is real but trivial (~1.3MB
    against the live catalog); the precision is not. Agreement with `cosine`
    is ~1e-17 at float64 and ~1e-8 at float32, and the gap decides how often a
    near-tie sorts differently than it did before this rewrite. Exact ties can
    still flip either way — see `test_related_ranks_as_the_reference_cosine_would`
    — but float64 keeps that confined to genuinely equal scores.
    """
    import numpy as np

    if not vectors:
        return np.zeros((0, 0), dtype=np.float64)
    m = np.asarray(vectors, dtype=np.float64)
    norms = np.linalg.norm(m, axis=1, keepdims=True)
    return np.divide(m, norms, out=np.zeros_like(m), where=norms != 0)


def cosine_all(matrix: "np.ndarray", vector: list[float]) -> "np.ndarray":
    """Cosine of `vector` against every row of a `unit_matrix`, as an array.

    The scoring paths used to do `[cosine(q, v) for v in embeddings]`, which for
    the entity index meant a full-corpus pure-Python sweep per query *and*
    another one per hit inside `related()` — tens of millions of interpreter-level
    float operations on a single request, under one GIL, in a single-worker
    process. This is the same arithmetic in one BLAS call.

    Agreement with `cosine` is pinned by test, because "faster ranking" that
    quietly reorders results is a regression wearing a performance badge.
    """
    import numpy as np

    if matrix.size == 0:
        return np.zeros(matrix.shape[0] if matrix.ndim else 0, dtype=np.float64)
    q = np.asarray(vector, dtype=np.float64)
    norm = float(np.linalg.norm(q))
    if norm == 0:
        return np.zeros(matrix.shape[0], dtype=np.float64)
    return matrix @ (q / norm)


class Model2VecEmbedder:
    """Lazy wrapper over a model2vec StaticModel. Imported + downloaded only on
    first use, so importing this module never pulls the model."""

    def __init__(self, model_name: str = "minishlab/potion-base-8M") -> None:
        self._model_name = model_name
        # Annotated because it is assigned a StaticModel in `_ensure`; without
        # this mypy infers `None` from the initializer and rejects the assignment.
        self._model: StaticModel | None = None

    def _ensure(self) -> None:
        if self._model is None:
            from model2vec import StaticModel  # local import: optional dep

            self._model = StaticModel.from_pretrained(self._model_name)

    def embed(self, texts: list[str]) -> list[list[float]]:
        self._ensure()
        assert self._model is not None
        # `encode` already returns a numpy array; normalizing it row-by-row in
        # Python undid that. At 256 dimensions the old loop was ~750k
        # interpreter-level operations to embed a 1000-entity graph, which the
        # entity index did on every request. Same arithmetic, one vectorised
        # pass — including the `or 1.0` guard, as a where= on the divide.
        import numpy as np

        vectors = np.asarray(self._model.encode(texts), dtype=np.float64)
        norms = np.linalg.norm(vectors, axis=1, keepdims=True)
        unit = np.divide(vectors, norms, out=vectors.copy(), where=norms != 0)
        return [row.tolist() for row in unit]
