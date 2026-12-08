"""Read stored issues (sender domain + sanitized HTML) to feed the crawler.

Issue metadata lives in Postgres (`newsletter_issues` joined to
`newsletter_senders`); the sanitized HTML lives in R2 keyed by
`html_storage_key`. This builds `IssueHtml` records for the crawler.

The DB query and R2 fetch are injected so the loader is unit-tested without a
database or network; `build_issue_loader` wires the real psycopg + boto3 (R2 is
S3-compatible) for production.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable

from .expander import IssueHtml

# (sender_domain, html_storage_key) rows for recent issues.
IssueRow = tuple[str, str]
RowFetcher = Callable[[int], Iterable[IssueRow]]
ObjectFetcher = Callable[[str], str]  # storage key -> HTML body


def load_issue_htmls(rows: RowFetcher, get_object: ObjectFetcher, limit: int = 500) -> list[IssueHtml]:
    """Build IssueHtml records, skipping objects that fail to fetch (a missing
    R2 object shouldn't sink the whole crawl)."""
    out: list[IssueHtml] = []
    for domain, key in rows(limit):
        try:
            html = get_object(key)
        except Exception:
            continue
        if html:
            out.append(IssueHtml(sender_domain=domain, html=html))
    return out


def build_issue_loader(database_url: str, r2: dict[str, str]) -> Callable[[], list[IssueHtml]]:
    """Production wiring: query Postgres for recent issues and fetch their HTML
    from R2. `r2` carries account_id/access_key/secret/bucket."""
    import boto3  # local import: only needed for the live crawl

    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{r2['account_id']}.r2.cloudflarestorage.com",
        aws_access_key_id=r2["access_key"],
        aws_secret_access_key=r2["secret"],
        region_name="auto",
    )
    bucket = r2["bucket"]

    def rows(limit: int) -> Iterable[IssueRow]:
        import psycopg

        with psycopg.connect(database_url, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT s.domain, i.html_storage_key "
                    "FROM newsletter_issues i "
                    "JOIN newsletter_senders s ON s.id = i.sender_id "
                    "ORDER BY i.received_at DESC LIMIT %s",
                    (limit,),
                )
                return list(cur.fetchall())

    def get_object(key: str) -> str:
        resp = s3.get_object(Bucket=bucket, Key=key)
        return resp["Body"].read().decode("utf-8", errors="replace")

    return lambda: load_issue_htmls(rows, get_object)
