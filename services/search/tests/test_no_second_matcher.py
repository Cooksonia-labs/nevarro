"""Guard: there must be exactly one implementation of "this term might match".

The bug this service shipped was not a hard one to fix. It was hard to *finish*:
`grep -rn startswith app/` found seven implementations of prefix matching, and
each fix landed on one file while the reported symptom stayed live on the others.
`app/matching.py` now owns the operation; this test stops a second copy appearing.

Two things make it non-vacuous:

* It parses the **AST**, so a docstring or comment mentioning `startswith` — and
  this codebase now has several, explaining exactly this rule — cannot satisfy or
  trip it. Only real attribute access counts.
* The allow-list is **explicit and reasoned**, and anything not on it is a
  failure. A brand-new module is therefore covered on the day it is added, which
  is the case a hand-maintained "modules to check" list would miss.
"""

from __future__ import annotations

import ast
from pathlib import Path

_APP = Path(__file__).resolve().parent.parent / "app"

# module → why a bare `startswith` there is not a matcher.
_ALLOWED: dict[str, str] = {
    "matching.py": "owns the operation; this is the one implementation",
    "rewrite.py": "sentinel check for the lexicon position mask, not term matching",
    "citations.py": "skips '_comment' metadata keys in the citation graph JSON",
    "coverage.py": "detects a placeholder description prefix",
    "logo_resolve.py": "checks a Content-Type response header",
}

# Not ranking code — the crawler classifies and stores, it does not score queries.
_SKIP_DIRS = {"crawl"}


def _modules() -> list[Path]:
    return sorted(
        p
        for p in _APP.rglob("*.py")
        if not (set(p.relative_to(_APP).parts) & _SKIP_DIRS)
    )


def _startswith_lines(path: Path) -> list[int]:
    """Lines with a real `.startswith(` call. AST-based, so prose is invisible."""
    tree = ast.parse(path.read_text())
    return sorted(
        node.func.attr and node.lineno
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == "startswith"
    )


def test_no_module_grows_its_own_prefix_matcher() -> None:
    offenders: list[str] = []
    for path in _modules():
        name = path.relative_to(_APP).as_posix()
        if name in _ALLOWED:
            continue
        lines = _startswith_lines(path)
        if lines:
            offenders.append(f"{name}:{','.join(str(n) for n in lines)}")
    assert not offenders, (
        "these modules call startswith directly instead of using app/matching.py: "
        + "; ".join(offenders)
        + ". Prefix matching lives in one place so a fix cannot land on one ranker "
        "and miss the others — which is exactly how 'maga' stayed broken after it "
        "was fixed. If this really is not term matching, add it to _ALLOWED with a "
        "reason."
    )


def test_the_guard_can_actually_see_a_violation() -> None:
    """The guard is worthless if the AST walk silently finds nothing. Prove it
    detects a real call, and prove prose does not."""
    real = ast.parse("def f(a, b):\n    return a.startswith(b)\n")
    found = [
        n
        for n in ast.walk(real)
        if isinstance(n, ast.Call)
        and isinstance(n.func, ast.Attribute)
        and n.func.attr == "startswith"
    ]
    assert len(found) == 1

    prose = ast.parse('"""We used to call startswith here. # startswith"""\n')
    assert not [
        n
        for n in ast.walk(prose)
        if isinstance(n, ast.Call)
        and isinstance(n.func, ast.Attribute)
        and n.func.attr == "startswith"
    ]


def test_the_allow_list_is_honest() -> None:
    """Every allow-listed module must exist and must actually contain a
    `startswith`. A stale entry is a hole nobody would notice."""
    for name, reason in _ALLOWED.items():
        path = _APP / name
        assert path.exists(), f"{name} is allow-listed but does not exist"
        assert reason.strip(), f"{name} needs a reason"
        assert _startswith_lines(path), (
            f"{name} is allow-listed but no longer calls startswith — drop the entry, "
            "or the exemption silently widens to cover a future one"
        )


def test_the_rankers_are_actually_being_scanned() -> None:
    """Positive control on the file discovery. If `_modules()` returned nothing —
    a bad path, a renamed directory — the main test would pass vacuously."""
    names = {p.relative_to(_APP).as_posix() for p in _modules()}
    assert {"search.py", "entity_index.py", "typesense_index.py"} <= names
    assert len(names) > 20
