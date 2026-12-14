"""Scheduled work. Run `python -m app.jobs [collect|extract|notify|all] [--force]` from cron,
or call POST /jobs/run. Each step is idempotent, so overlapping or repeated runs are safe."""

import argparse
import asyncio
import json
import logging
from dataclasses import asdict
from datetime import datetime, timedelta

import httpx
from sqlalchemy import and_, delete, or_, select, update

from app import notify
from app.collector.dedupe import merge_duplicates
from app.collector.pipeline import collect_all
from app.config import BANGKOK, get_settings
from app.db import SessionLocal
from app.extract.service import (
    extract_pending,
    new_budget,
    popular_tags,
    read_posters,
    tag_recent,
    upgrade_rule_results,
)
from app.line.client import get_line_client
from app.models import Announcement, Delivery, FetchRun

log = logging.getLogger(__name__)


async def collect(force: bool = False) -> list[dict]:
    async with SessionLocal() as s:
        return [asdict(r) for r in await collect_all(s, force=force)]


async def extract() -> dict:
    """New announcements first; leftover Gemini budget then upgrades older rule-based results."""
    budget = new_budget()
    total = 0
    async with SessionLocal() as s:
        budget.known_tags = await popular_tags(s)
        while n := await extract_pending(s, budget):
            total += n
        today = datetime.now(tz=BANGKOK).date()
        upgraded = await upgrade_rule_results(s, budget, today)
        posters = await read_posters(s, budget, today)
        tagged = await tag_recent(s, budget, today)
        merged = await merge_duplicates(s, today)
    return {
        "new": total,
        "upgraded": upgraded,
        "deadlines_from_posters": posters,
        "tagged": tagged,
        "merged_duplicates": merged,
        "gemini_calls": budget.used,
        "gemini_paused": budget.tripped,
    }


async def send() -> dict:
    now = datetime.now(tz=BANGKOK)
    async with SessionLocal() as s:
        reminders = await notify.plan_reminders(s, now.date())
        digests = await notify.plan_digests(s, now)
        stats = await notify.dispatch(s, get_line_client(), now)
    return {"reminders_planned": reminders, "digests_planned": digests, **stats}


async def prune_old_data() -> dict[str, int]:
    """Delete aged logs/deliveries, trim old body_text, and remove posts unseen for 1+ year."""
    now = datetime.now(tz=BANGKOK)
    cutoff_180d = now - timedelta(days=180)
    cutoff_365d = now - timedelta(days=365)
    async with SessionLocal() as s:
        runs = await s.execute(
            delete(FetchRun).where(FetchRun.started_at < now - timedelta(days=30))
        )
        deliveries = await s.execute(
            delete(Delivery).where(Delivery.created_at < now - timedelta(days=90))
        )
        stale_ids = select(Announcement.id).where(
            Announcement.last_seen_at < cutoff_365d,
            or_(
                Announcement.deadline.is_(None),
                Announcement.deadline < now.date() - timedelta(days=365),
            ),
        )
        # Clear self-referential duplicate links before deleting aged rows to avoid FK errors.
        await s.execute(
            update(Announcement)
            .where(Announcement.duplicate_of_id.in_(stale_ids))
            .values(duplicate_of_id=None)
        )
        deleted_anns = await s.execute(delete(Announcement).where(Announcement.id.in_(stale_ids)))
        bodies = await s.execute(
            update(Announcement)
            .where(
                Announcement.body_text != "",
                or_(
                    and_(
                        Announcement.deadline.is_not(None),
                        Announcement.deadline < now.date() - timedelta(days=180),
                    ),
                    and_(
                        Announcement.deadline.is_(None),
                        Announcement.first_seen_at < cutoff_180d,
                    ),
                ),
            )
            .values(body_text="")
        )
        await s.commit()
    return {
        "fetch_runs_deleted": runs.rowcount or 0,
        "deliveries_deleted": deliveries.rowcount or 0,
        "bodies_pruned": bodies.rowcount or 0,
        "announcements_deleted": deleted_anns.rowcount or 0,
    }


async def publish_snapshot() -> dict:
    """Push a compact fallback snapshot to the web webhook; fail-soft so jobs never fail."""
    settings = get_settings()
    if not settings.snapshot_webhook_url or not settings.revalidate_secret:
        return {"ok": False, "skipped": True}
    try:
        from app import main

        async with SessionLocal() as s:
            payload = await main.build_snapshot_payload(s)
        async with httpx.AsyncClient(timeout=15.0) as http:
            resp = await http.post(
                settings.snapshot_webhook_url,
                json=payload,
                headers={"Authorization": f"Bearer {settings.revalidate_secret}"},
            )
            resp.raise_for_status()
        return {"ok": True, "status": resp.status_code}
    except Exception as e:
        log.warning("publish_snapshot failed: %s", repr(e)[:200])
        return {"ok": False, "error": repr(e)[:200]}


async def run_all(force: bool = False) -> dict:
    result = {
        "collect": await collect(force),
        "extracted": await extract(),
        "notify": await send(),
    }
    result["prune"] = await prune_old_data()
    ext = result["extracted"]
    changed = force or any(
        ext.get(k, 0)
        for k in ("new", "upgraded", "deadlines_from_posters", "tagged", "merged_duplicates")
    )
    result["snapshot"] = (
        await publish_snapshot()
        if changed
        else {"ok": True, "skipped": True, "reason": "no_changes"}
    )
    return result


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    p = argparse.ArgumentParser()
    p.add_argument(
        "step", choices=["collect", "extract", "notify", "all"], default="all", nargs="?"
    )
    p.add_argument("--force", action="store_true", help="ignore the per-source fetch interval")
    a = p.parse_args()
    step = {
        "collect": lambda: collect(a.force),
        "extract": extract,
        "notify": send,
        "all": lambda: run_all(a.force),
    }[a.step]
    print(json.dumps(asyncio.run(step()), ensure_ascii=False, indent=2, default=str))


if __name__ == "__main__":
    main()
