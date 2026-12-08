"""Harvest sources: grow the catalog with newsletters from platform discovery
pages + directories, beyond what the citation graph reaches."""

from .base import Candidate, extract_newsletter_domains, parse_listing
from .fetcher import PoliteFetcher, build_polite_fetcher
from .registry import (
    HARVEST_TOPICS,
    SOURCES,
    SourceConfig,
    harvest_all,
    harvest_everything,
    harvest_source,
    harvest_topic_searches,
)
from .render import RenderFetcher, build_render_fetcher
from .weblists import WEB_LIST_URLS, harvest_web_lists

__all__ = [
    "Candidate",
    "extract_newsletter_domains",
    "parse_listing",
    "PoliteFetcher",
    "build_polite_fetcher",
    "RenderFetcher",
    "build_render_fetcher",
    "SOURCES",
    "SourceConfig",
    "HARVEST_TOPICS",
    "harvest_all",
    "harvest_source",
    "harvest_topic_searches",
    "harvest_everything",
    "WEB_LIST_URLS",
    "harvest_web_lists",
]
