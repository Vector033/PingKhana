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
    old_undated = await f.announcement(
        session,
        title="ข่าวเก่าไม่มีวันปิดรับ",
        category=Category.GENERAL,
        deadline=None,
    )
    old_undated.first_seen_at = now - timedelta(days=181)
    old_undated.last_seen_at = now - timedelta(days=1)

    unseen_year = await f.announcement(
        session,
        title="ข่าวหายไปเกินปี",
        deadline=now.date() - timedelta(days=400),
    )
    unseen_year.first_seen_at = now - timedelta(days=420)
    unseen_year.last_seen_at = now - timedelta(days=366)

    dup_child = await f.announcement(
        session,
        title="โพสต์ซ้ำของข่าวหายไปเกินปี",
        deadline=now.date() + timedelta(days=5),
    )
    dup_child.duplicate_of_id = unseen_year.id

    open_ann = await f.announcement(
        session,
        title="ทุนยังเปิด",
        deadline=now.date() + timedelta(days=10),
    )
    await session.commit()
    new_run_id, new_del_id = new_run.id, new_delivery.id
    old_id, recent_id, open_id = old_closed.id, recent_closed.id, open_ann.id
    old_undated_id, unseen_id, dup_child_id = old_undated.id, unseen_year.id, dup_child.id

    res = await jobs.prune_old_data()
    assert res == {
        "fetch_runs_deleted": 1,
        "deliveries_deleted": 1,
        "bodies_pruned": 2,
        "announcements_deleted": 1,
    }

    session.expire_all()
    assert [r.id for r in (await session.scalars(select(FetchRun))).all()] == [new_run_id]
    assert [d.id for d in (await session.scalars(select(Delivery))).all()] == [new_del_id]
    assert (await session.get(Announcement, old_id)).body_text == ""
    assert (await session.get(Announcement, old_undated_id)).body_text == ""
    assert (await session.get(Announcement, recent_id)).body_text != ""
    assert (await session.get(Announcement, open_id)).body_text != ""
    assert await session.get(Announcement, unseen_id) is None
    assert (await session.get(Announcement, dup_child_id)).duplicate_of_id is None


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


async def test_run_all_skips_snapshot_when_nothing_changed(monkeypatch) -> None:
    called = False

    async def fake_collect(_force=False):
        return []

    async def fake_extract():
        return {
            "new": 0,
            "upgraded": 0,
            "deadlines_from_posters": 0,
            "tagged": 0,
            "merged_duplicates": 0,
            "gemini_calls": 0,
            "gemini_paused": False,
        }

    async def fake_send():
        return {"reminders_planned": 0, "digests_planned": 0}

    async def fake_prune():
        return {"fetch_runs_deleted": 0, "deliveries_deleted": 0, "bodies_pruned": 0}

    async def fake_snapshot():
        nonlocal called
        called = True
        return {"ok": True}

    monkeypatch.setattr(jobs, "collect", fake_collect)
    monkeypatch.setattr(jobs, "extract", fake_extract)
    monkeypatch.setattr(jobs, "send", fake_send)
    monkeypatch.setattr(jobs, "prune_old_data", fake_prune)
    monkeypatch.setattr(jobs, "publish_snapshot", fake_snapshot)

    res = await jobs.run_all()
    assert not called
    assert res["snapshot"] == {"ok": True, "skipped": True, "reason": "no_changes"}

    res_forced = await jobs.run_all(force=True)
    assert called
    assert res_forced["snapshot"] == {"ok": True}


async def test_gzip_middleware_compresses_large_json(client, session) -> None:
    await f.source(session)
    for i in range(10):
        await f.announcement(session, title=f"ประกาศทุนการศึกษาประจำปีครั้งที่ {i}")
    await session.commit()
    r = await client.get("/api/announcements", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200
    assert r.headers.get("content-encoding") == "gzip"
