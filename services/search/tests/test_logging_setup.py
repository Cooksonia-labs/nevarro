"""This service's own log lines have to actually come out.

Nothing ever configured logging here. In production that meant every
`logger.info` in the service was discarded and `logger.warning` reached stderr
only through `logging.lastResort` — a bare message with no timestamp, no level
and no logger name. The boot lines naming which index won, which interpreter was
built and how many learned lexicon entries loaded were never emitted at all,
which is the reason "lexicon_size flat at 24" had four possible meanings that
could not be told apart from outside.

Verified against a real uvicorn boot before shipping: uvicorn configures only
its own `uvicorn.*` loggers, leaves the root logger alone, and does it before
importing this module, so the handler attached here survives and the access log
is not duplicated.
"""

from __future__ import annotations

import logging

from app.main import _LOG_HANDLER_NAME, _configure_logging


def _our_handler() -> logging.Handler | None:
    return next(
        (h for h in logging.getLogger().handlers if getattr(h, "name", None) == _LOG_HANDLER_NAME),
        None,
    )


def test_the_services_own_info_lines_are_emitted(caplog) -> None:
    """The whole point. Without this, every diagnostic below WARNING is dropped.

    Deliberately NOT wrapped in `caplog.at_level(...)`: that sets the level
    itself, so the test would pass with `_configure_logging` deleted and assert
    nothing. The level has to come from the code under test.
    """
    logging.getLogger("nevarro").setLevel(logging.NOTSET)
    _configure_logging("INFO")
    logging.getLogger("nevarro.search").info("query lexicon ready")
    assert "query lexicon ready" in caplog.text


def test_a_handler_is_attached_and_never_duplicated() -> None:
    """Configuring twice must not double every line — the module is imported
    once by uvicorn, but tests and `railway run` import it again."""
    _configure_logging("INFO")
    _configure_logging("INFO")
    handlers = [
        h for h in logging.getLogger().handlers if getattr(h, "name", None) == _LOG_HANDLER_NAME
    ]
    assert len(handlers) == 1


def test_the_format_carries_what_lastresort_omits() -> None:
    """`logging.lastResort` prints the bare message. A warning with no level,
    no timestamp and no logger name is nearly useless in a Railway log."""
    _configure_logging("INFO")
    handler = _our_handler()
    assert handler is not None
    fmt = handler.formatter._fmt  # type: ignore[union-attr]
    for field in ("asctime", "levelname", "name", "message"):
        assert field in fmt, field


def test_a_chatty_dependency_is_not_turned_up_with_us() -> None:
    """The level is set on `nevarro`, not on root, on purpose: root at INFO turns
    on httpx, psycopg and the huggingface downloader too, and a log nobody reads
    is the same as no log."""
    _configure_logging("INFO")
    assert logging.getLogger("nevarro").level == logging.INFO
    assert logging.getLogger().level >= logging.WARNING


def test_an_unusable_level_falls_back_to_info_rather_than_failing_boot() -> None:
    """LOG_LEVEL is a string from the environment. A typo must not take the
    service down, and must not silently leave it at WARNING either — that would
    reproduce exactly the blindness this fixes."""
    _configure_logging("VERBOSE")
    assert logging.getLogger("nevarro").level == logging.INFO


def test_importing_the_app_configures_logging_without_being_asked() -> None:
    """The wiring, not the function.

    Every test above calls `_configure_logging` directly, so deleting the
    module-level call left them all green — verified by mutation. That is the
    same class of bug as the dead lexicon hook and the button that called
    nothing: a correct implementation nobody invokes.

    Run in a subprocess because the import has already happened in this process
    and other tests here mutate the same global logging state.
    """
    import subprocess
    import sys as _sys

    script = (
        "import logging\n"
        "import app.main\n"  # the import under test — nothing else configures logging
        "logging.getLogger('nevarro.search').info('WIRED-INFO')\n"
    )
    proc = subprocess.run(
        [_sys.executable, "-c", script], capture_output=True, text=True, timeout=180
    )
    assert proc.returncode == 0, proc.stderr[-2000:]
    assert "WIRED-INFO" in proc.stdout, (
        "importing app.main did not configure logging, so every INFO diagnostic "
        f"in this service is discarded in production. stdout={proc.stdout[-500:]!r}"
    )
    assert "nevarro.search" in proc.stdout, "the logger name must be in the line"
