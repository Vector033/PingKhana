from datetime import datetime, timedelta

import httpx
import pytest
import respx
from sqlalchemy import select

from app import jobs
from app.config import BANGKOK
from app.main import app
from app.models import Announcement, Category, Delivery, FetchRun
from tests import factories as f


@pytest.fixture
async def client():
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        yield c


async def test_health_and_health_db_ok(client) -> None:
    assert (await client.get("/health")).json() == {"ok": True}
    r = await client.get("/health/db")
    assert r.status_code == 200
    assert r.json() == {"ok": True}


async def test_health_db_returns_503_on_failure(client, monkeypatch) -> None:
    from app import main

    class BrokenSession:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def execute(self, *_args, **_kwargs):
            raise TimeoutError("db stalled")

    monkeypatch.setattr(main, "SessionLocal", lambda: BrokenSession())
    r = await client.get("/health/db")
    assert r.status_code == 503


async def test_prune_old_data(session) -> None:
    now = datetime.now(tz=BANGKOK)
    await f.source(session)
    u = await f.user(session, "U-prune")

    old_run = FetchRun(
        source_id="test-src",
        started_at=now - timedelta(days=31),
        status="ok",
    )
    new_run = FetchRun(
        source_id="test-src",
        started_at=now - timedelta(days=5),
        status="ok",
    )
    old_delivery = Delivery(
        user_id=u.id,
        kind="digest",
        announcement_ids=[1],
        dedupe_key="old-del",
        created_at=now - timedelta(days=91),
    )
    new_delivery = Delivery(
        user_id=u.id,
        kind="digest",
        announcement_ids=[2],
        dedupe_key="new-del",
        created_at=now - timedelta(days=10),
    )
    session.add_all([old_run, new_run, old_delivery, new_delivery])

    old_closed = await f.announcement(
        session,
        title="ทุนเก่าปิดนาน",
        deadline=now.date() - timedelta(days=181),
    )
    recent_closed = await f.announcement(
        session,
        title="ทุนปิดไม่นาน",
        deadline=now.date() - timedelta(days=30),
    )
    open_ann = await f.announcement(
        session,
        title="ทุนยังเปิด",
        deadline=now.date() + timedelta(days=10),
    )
    await session.commit()
    new_run_id, new_del_id = new_run.id, new_delivery.id
    old_id, recent_id, open_id = old_closed.id, recent_closed.id, open_ann.id

    res = await jobs.prune_old_data()
    assert res == {"fetch_runs_deleted": 1, "deliveries_deleted": 1, "bodies_pruned": 1}

    session.expire_all()
    assert [r.id for r in (await session.scalars(select(FetchRun))).all()] == [new_run_id]
    assert [d.id for d in (await session.scalars(select(Delivery))).all()] == [new_del_id]
    assert (await session.get(Announcement, old_id)).body_text == ""
    assert (await session.get(Announcement, recent_id)).body_text != ""
    assert (await session.get(Announcement, open_id)).body_text != ""


async def test_publish_snapshot_skips_when_unconfigured(monkeypatch) -> None:
    s = jobs.get_settings()
    monkeypatch.setattr(s, "snapshot_webhook_url", "")
    monkeypatch.setattr(s, "revalidate_secret", "")
    assert await jobs.publish_snapshot() == {"ok": False, "skipped": True}


async def test_publish_snapshot_posts_compact_payload(session, monkeypatch) -> None:
    s = jobs.get_settings()
    monkeypatch.setattr(s, "snapshot_webhook_url", "https://web.example.com/api/snapshot")
    monkeypatch.setattr(s, "revalidate_secret", "top-secret-value")

    today = datetime.now(tz=BANGKOK).date()
    a = await f.announcement(
        session,
        title="ทุน snapshot",
        category=Category.SCHOLARSHIP,
        deadline=today + timedelta(days=5),
    )
    a.tags = ["ทุนเรียนดี"]
    await f.announcement(session, title="ข่าวทั่วไป", category=Category.GENERAL)
    await session.commit()

    with respx.mock(assert_all_called=True) as mock:
        route = mock.post("https://web.example.com/api/snapshot").mock(
            return_value=httpx.Response(200, json={"ok": True})
        )
        res = await jobs.publish_snapshot()

    assert res == {"ok": True, "status": 200}
    req = route.calls[0].request
    assert req.headers["authorization"] == "Bearer top-secret-value"
    import json

    body = json.loads(req.content)
    assert set(body) == {"generated_at", "open", "closing", "news", "meta", "stats", "tags"}
    assert [x["title"] for x in body["open"]["items"]] == ["ทุน snapshot"]
    assert [x["title"] for x in body["news"]["items"]] == ["ข่าวทั่วไป"]


async def test_publish_snapshot_is_fail_soft_on_webhook_error(session, monkeypatch) -> None:
    s = jobs.get_settings()
    monkeypatch.setattr(s, "snapshot_webhook_url", "https://web.example.com/api/snapshot")
    monkeypatch.setattr(s, "revalidate_secret", "top-secret-value")
    await f.announcement(session, title="ทุน fail-soft")
    await session.commit()

    with respx.mock(assert_all_called=True) as mock:
        mock.post("https://web.example.com/api/snapshot").mock(
            return_value=httpx.Response(500, text="boom")
        )
        res = await jobs.publish_snapshot()

    assert res["ok"] is False
    assert "error" in res
