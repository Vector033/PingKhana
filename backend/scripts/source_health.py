"""Exit 1 when a source has not been read for 10 hours, or has failed 3 runs in a row.

    python -m scripts.source_health https://pingkhana-api.onrender.com   (from backend/)
    DATABASE_URL=... python -m scripts.source_health                    (direct Postgres check)

Run twice daily by .github/workflows/source-health.yml; a failed run makes GitHub email the
repo owner. Reads directly from Postgres when DATABASE_URL is set, else falls back to /api/stats.
"""

import asyncio
import json
import os
import sys
import urllib.request
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

MAX_AGE = timedelta(hours=10)
BROKEN_AFTER = 3


def row_to_source(row: dict) -> dict:
    last_ok = row.get("last_success_at")
    failures = int(row.get("consecutive_failures") or 0)
    last_error = row.get("last_error")
    return {
        "id": row["id"],
        "last_success_at": last_ok.isoformat() if isinstance(last_ok, datetime) else last_ok,
        "healthy": failures < BROKEN_AFTER,
        "last_error": last_error if failures else None,
    }


def _asyncpg_connect_args(database_url: str) -> tuple[str, dict]:
    parts = urlsplit(database_url.strip())
    scheme = "postgresql" if parts.scheme == "postgresql+asyncpg" else parts.scheme
    ssl_arg: str | None = None
    query = []
    for key, value in parse_qsl(parts.query):
        if key in ("sslmode", "ssl"):
            if value and value != "disable":
                ssl_arg = value
        elif key != "channel_binding":
            query.append((key, value))
    host = (parts.hostname or "").lower()
    if ssl_arg is None and host.endswith((".supabase.com", ".supabase.co")):
        ssl_arg = "require"
    clean_url = urlunsplit((scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
    return clean_url, ({"ssl": ssl_arg} if ssl_arg else {})


async def sources_from_db(database_url: str) -> list[dict]:
    import asyncpg

    dsn, kwargs = _asyncpg_connect_args(database_url)
    conn = await asyncpg.connect(dsn, timeout=15, **kwargs)
    try:
        rows = await conn.fetch(
            "SELECT id, last_success_at, consecutive_failures, last_error "
            "FROM sources WHERE enabled = TRUE ORDER BY name"
        )
        return [row_to_source(dict(r)) for r in rows]
    finally:
        await conn.close()


def stale_sources(sources: list[dict], now: datetime) -> list[str]:
    """One line per source that needs a look. A new source that has never run is not stale
    until it fails three times (then `healthy` turns false)."""
    out = []
    for s in sources:
        last = s.get("last_success_at")
        too_old = last is not None and now - datetime.fromisoformat(last) > MAX_AGE
        if not s.get("healthy", True) or too_old:
            out.append(f"{s['id']}\tlast ok: {last or 'never'}\t{s.get('last_error') or ''}")
    return out


def main(api: str | None = None) -> int:
    db_url = os.environ.get("DATABASE_URL", "").strip()
    if db_url:
        sources = asyncio.run(sources_from_db(db_url))
    elif api:
        with urllib.request.urlopen(f"{api.rstrip('/')}/api/stats", timeout=120) as r:
            sources = json.load(r)["sources"]
    else:
        print("DATABASE_URL or API URL is required", file=sys.stderr)
        return 2
    bad = stale_sources(sources, datetime.now(UTC))
    if bad:
        print("Sources not read in 10 hours or failing:")
        print("\n".join(bad))
        return 1
    print(f"all {len(sources)} sources read in the last 10 hours")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else None))
