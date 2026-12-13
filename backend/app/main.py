import asyncio
import hmac
import json
import logging
from datetime import date, datetime, timedelta
from typing import Annotated

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import String, any_, delete, func, literal, or_, select, text
from sqlalchemy.dialects.postgresql import array as pg_array
from sqlalchemy.ext.asyncio import AsyncSession

from app import jobs
from app.catalog import MAJORS, YEARS
from app.collector.pipeline import BROKEN_AFTER
from app.config import BANGKOK, get_settings
from app.db import SessionLocal, get_session
from app.line.client import LineApiError, get_line_client, verify_liff_id_token, verify_signature
from app.line.handlers import get_or_create_user, handle_event
from app.models import CATEGORY_TH, Announcement, Category, Delivery, Reminder, Source, User
from app.queries import recent_if_undated, still_open, visible
from app.ratelimit import RateLimiter, client_ip

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("pingkhana")

_is_prod = get_settings().app_env == "production"
app = FastAPI(
    title="PingKhana API",
    version="0.1.0",
    docs_url=None if _is_prod else "/docs",
    redoc_url=None if _is_prod else "/redoc",
    openapi_url=None if _is_prod else "/openapi.json",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().cors_origins.split(",") if o.strip()],
    allow_methods=["GET", "PUT", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)
app.add_middleware(GZipMiddleware, minimum_size=500)


@app.middleware("http")
async def _security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    return resp


Session = Annotated[AsyncSession, Depends(get_session)]

from app.accounts import router as accounts_router  # noqa: E402

app.include_router(accounts_router)


def now_bkk() -> datetime:
    return datetime.now(tz=BANGKOK)


@app.get("/health")
async def health() -> dict:
    return {"ok": True}


@app.get("/health/db")
async def health_db() -> dict:
    try:
        async with SessionLocal() as session:
            await asyncio.wait_for(session.execute(text("SELECT 1")), timeout=2.0)
    except Exception as e:
        log.warning("database health check failed: %s", type(e).__name__)
        raise HTTPException(503, "database unavailable") from e
    return {"ok": True}


# ---------- LINE webhook ----------


@app.post("/webhook")
async def webhook(request: Request, background: BackgroundTasks) -> dict:
    s = get_settings()
    body = await request.body()
    signature = request.headers.get("x-line-signature", "")
    if s.line_channel_secret:
        if not verify_signature(s.line_channel_secret, body, signature):
            raise HTTPException(401, "bad signature")
    elif not s.line_dry_run:
        raise HTTPException(500, "LINE_CHANNEL_SECRET is not set")
    events = json.loads(body or b"{}").get("events", [])
    # LINE expects a fast 200; webhook redeliveries carry the same webhookEventId.
    background.add_task(_process_events, events)
    return {"ok": True}


_seen_event_ids: dict[str, None] = {}


async def _process_events(events: list[dict]) -> None:
    line = get_line_client()
    for ev in events:
        eid = ev.get("webhookEventId")
        if eid:
            if eid in _seen_event_ids:
                continue
            _seen_event_ids[eid] = None
            if len(_seen_event_ids) > 5000:
                _seen_event_ids.pop(next(iter(_seen_event_ids)))
        async with SessionLocal() as session:
            try:
                await handle_event(session, line, ev, now_bkk())
            except Exception:
                log.exception("failed to handle event %s", ev.get("type"))
                await session.rollback()


# ---------- Public API (website) ----------


class AnnouncementOut(BaseModel):
    id: int
    source_id: str
    source_name: str
    url: str
    title: str
    category: str
    category_th: str
    summary_th: str | None
    deadline: date | None
    deadline_text: str | None
    eligible_years: list[int] | None
    eligible_majors: list[str] | None
    min_gpax: float | None
    published_on: date | None
    first_seen_at: datetime
    image_url: str | None = None
    tags: list[str] | None = None
    # Category-specific facts (organization, event_date, compensation...); only those set.
    details: dict | None = None
    # facebook / instagram for posts from social feeds (shown as a small badge); else None.
    platform: str | None = None
    # Other sites that posted the same announcement (detail endpoint only).
    also_on: list[dict] | None = None


def to_out(
    a: Announcement, source_names: dict[str, str], social: dict[str, str] | None = None
) -> AnnouncementOut:
    return AnnouncementOut(
        id=a.id,
        source_id=a.source_id,
        source_name=source_names.get(a.source_id, a.source_id),
        url=a.url,
        title=a.title,
        category=a.category,
        category_th=CATEGORY_TH[Category(a.category)],
        summary_th=a.summary_th,
        deadline=a.deadline,
        deadline_text=a.deadline_text,
        eligible_years=a.eligible_years,
        eligible_majors=a.eligible_majors,
        min_gpax=float(a.min_gpax) if a.min_gpax is not None else None,
        published_on=a.published_on,
        first_seen_at=a.first_seen_at,
        image_url=a.image_url,
        tags=a.tags or None,
        details=a.details or None,
        platform=(social or {}).get(a.source_id),
    )


async def _source_names(session: AsyncSession) -> dict[str, str]:
    return dict((await session.execute(select(Source.id, Source.name))).all())


async def _social_sources(session: AsyncSession) -> dict[str, str]:
    """Source id -> platform, for sources that are social feeds."""
    rows = await session.execute(
        select(Source.id, Source.platform).where(Source.platform.in_(("facebook", "instagram")))
    )
    return dict(rows.all())


class Page(BaseModel):
    items: list[AnnouncementOut]
    total: int
    page: int
    page_size: int


async def _query_announcements(
    session: AsyncSession,
    *,
    q: str | None = None,
    category: Category | None = None,
    source: str | None = None,
    status: str = "all",
    year: int | None = None,
    major: str | None = None,
    sort: str = "new",
    kind: str = "all",
    pack: str | None = None,
    org: str | None = None,
    sources: str | None = None,
    tag: str | None = None,
    tags: str | None = None,
    page: int = 1,
    page_size: int = 20,
) -> Page:
    today = now_bkk().date()
    query = visible()
    if q:
        escaped = q.strip()[:120].replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like = f"%{escaped}%"
        query = query.where(
            or_(
                Announcement.title.ilike(like, escape="\\"),
                Announcement.summary_th.ilike(like, escape="\\"),
                Announcement.body_text.ilike(like, escape="\\"),
            )
        )
    if category:
        query = query.where(Announcement.category == category.value)
    if source:
        query = query.where(Announcement.source_id == source)
    if kind == "open":
        query = query.where(Announcement.category != Category.GENERAL.value)
    elif kind == "news":
        query = query.where(Announcement.category == Category.GENERAL.value)
    if tag:
        query = query.where(literal(tag) == any_(Announcement.tags))
    if tags:
        wanted = [t.strip() for t in tags.split(",") if t.strip()][:30]
        query = query.where(Announcement.tags.op("&&")(pg_array(wanted, type_=String)))
    if sources:
        ids = [s.strip() for s in sources.split(",") if s.strip()][:100]
        query = query.where(Announcement.source_id.in_(ids))
    if pack:
        query = query.where(
            Announcement.source_id.in_(select(Source.id).where(Source.pack == pack))
        )
    if org:
        query = query.where(Announcement.source_id.in_(select(Source.id).where(Source.org == org)))
    if status == "open":
        query = query.where(still_open(today), recent_if_undated(today))
    elif status == "closing":
        query = query.where(
            Announcement.deadline >= today, Announcement.deadline <= today + timedelta(days=14)
        )
    if year:
        query = query.where(
            or_(
                Announcement.eligible_years.is_(None),
                literal(year) == any_(Announcement.eligible_years),
            )
        )
    if major:
        query = query.where(
            or_(
                Announcement.eligible_majors.is_(None),
                literal(major) == any_(Announcement.eligible_majors),
            )
        )
    total = await session.scalar(select(func.count()).select_from(query.subquery())) or 0
    if sort == "deadline":
        query = query.order_by(Announcement.deadline.asc().nulls_last(), Announcement.id.desc())
    else:
        # Posts without a publish date (some sites show none) go after dated ones.
        query = query.order_by(
            Announcement.published_on.desc().nulls_last(),
            Announcement.first_seen_at.desc(),
            Announcement.id.desc(),
        )
    rows = (await session.scalars(query.offset((page - 1) * page_size).limit(page_size))).all()
    names = await _source_names(session)
    social = await _social_sources(session)
    return Page(
        items=[to_out(a, names, social) for a in rows], total=total, page=page, page_size=page_size
    )


@app.get("/api/announcements", response_model=Page)
async def list_announcements(
    session: Session,
    q: str | None = Query(None, max_length=120),
    category: Category | None = None,
    source: str | None = None,
    status: str = Query("all", pattern="^(all|open|closing)$"),
    year: int | None = Query(None, ge=1, le=6),
    major: str | None = None,
    sort: str = Query("new", pattern="^(new|deadline)$"),
    # open = things to apply for (every category except general news); news = general only.
    kind: str = Query("all", pattern="^(all|open|news)$"),
    pack: str | None = Query(None, pattern="^(student|teacher|career|general)$"),
    # Institution name as stored on Source.org, e.g. "มช.".
    org: str | None = Query(None, max_length=80),
    # Comma-separated source ids: what a visitor follows on the website.
    sources: str | None = Query(None, max_length=1000),
    tag: str | None = Query(None, max_length=48),
    # Comma-separated: posts with any of these tags (the tags a visitor follows).
    tags: str | None = Query(None, max_length=1000),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=50),
) -> Page:
    return await _query_announcements(
        session,
        q=q,
        category=category,
        source=source,
        status=status,
        year=year,
        major=major,
        sort=sort,
        kind=kind,
        pack=pack,
        org=org,
        sources=sources,
        tag=tag,
        tags=tags,
        page=page,
        page_size=page_size,
    )


@app.get("/api/announcements/{ann_id}", response_model=AnnouncementOut)
async def get_announcement(ann_id: int, session: Session) -> AnnouncementOut:
    a = await session.get(Announcement, ann_id)
    if a is not None and a.duplicate_of_id is not None:
        # An old link to a repost shows the announcement it was merged into.
        a = await session.get(Announcement, a.duplicate_of_id)
    # Social posts still waiting for (or refused by) the gate are not public, even by link.
    if a is None or a.moderation_status != "published":
        raise HTTPException(404)
    names = await _source_names(session)
    out = to_out(a, names, await _social_sources(session))
    copies = (
        await session.scalars(select(Announcement).where(Announcement.duplicate_of_id == a.id))
    ).all()
    out.also_on = [
        {"source_name": names.get(c.source_id, c.source_id), "url": c.url}
        for c in copies
        if c.source_id != a.source_id
    ] or None
    return out


# Keys are stored in users.packs (LINE settings), so they never change; labels are neutral.
PACKS = {
    "student": "มหาวิทยาลัย",
    "teacher": "ครู / การศึกษา",
    "career": "งาน / อาชีพ",
    "general": "ทั่วไป",
}


@app.get("/api/meta")
async def meta(session: Session) -> dict:
    sources = (
        await session.scalars(select(Source).where(Source.enabled).order_by(Source.name))
    ).all()
    return {
        "categories": [{"id": c.value, "th": CATEGORY_TH[c]} for c in Category],
        "majors": [{"id": k, "th": v["th"]} for k, v in MAJORS.items()],
        "years": YEARS,
        "sources": [
            {
                "id": s.id,
                "name": s.name,
                "url": s.url,
                "pack": s.pack,
                "org": s.org,
                "platform": s.platform,
            }
            for s in sources
        ],
        "orgs": await _orgs(session, sources),
        "packs": [
            {"id": p, "th": th} for p, th in PACKS.items() if any(s.pack == p for s in sources)
        ],
        "liff_id": get_settings().liff_id,
    }


async def _orgs(session: AsyncSession, sources: list[Source]) -> list[dict]:
    """Institutions with their number of visible posts, busiest first. The name is the id."""
    q = visible().subquery()
    counts = dict(
        (
            await session.execute(
                select(Source.org, func.count())
                .join(q, q.c.source_id == Source.id)
                .where(Source.enabled, Source.org.is_not(None))
                .group_by(Source.org)
            )
        ).all()
    )
    names = {s.org for s in sources if s.org}
    rows = [{"id": n, "name": n, "count": counts.get(n, 0)} for n in names]
    return sorted(rows, key=lambda o: (-o["count"], o["name"]))


async def _guess_org(session: AsyncSession, homepage: str) -> str | None:
    """A new link on the same site as a known source belongs to the same institution
    (eng.cmu.ac.th -> มช.)."""
    from urllib.parse import urlsplit

    from app.collector.discover import site_key

    key = site_key(urlsplit(homepage).hostname or "")
    for s in (await session.scalars(select(Source).where(Source.org.is_not(None)))).all():
        if site_key(urlsplit(s.url).hostname or "") == key:
            return s.org
    return None


async def _extraction_counts(session: AsyncSession) -> dict[str, int]:
    q = visible().subquery()
    rows = (
        await session.execute(
            select(q.c.extraction_method, func.count()).group_by(q.c.extraction_method)
        )
    ).all()
    out: dict[str, int] = {}
    for method, n in rows:
        key = "gemini" if (method or "").startswith("gemini:") else (method or "unknown")
        out[key] = out.get(key, 0) + n
    return out


@app.get("/api/stats")
async def stats(session: Session) -> dict:
    sources = (
        await session.scalars(select(Source).where(Source.enabled).order_by(Source.name))
    ).all()
    follower_count = None
    try:
        follower_count = await get_line_client().followers()
    except LineApiError:
        pass
    return {
        "announcements": await session.scalar(
            select(func.count()).select_from(visible().subquery())
        ),
        "open_with_deadline": await session.scalar(
            select(func.count())
            .select_from(Announcement)
            .where(
                Announcement.deadline >= now_bkk().date(), Announcement.duplicate_of_id.is_(None)
            )
        ),
        "users": await session.scalar(select(func.count()).select_from(User)),
        "followers": follower_count,
        "reminders_set": await session.scalar(select(func.count()).select_from(Reminder)),
        "reminders_sent": await session.scalar(
            select(func.count())
            .select_from(Delivery)
            .where(Delivery.kind.like("reminder%"), Delivery.status == "sent")
        ),
        # How each visible announcement was read: "gemini" (any Gemini model), "rules",
        # "rules:gemini-error". Shows the hourly runs replacing rule results with Gemini.
        "extraction": await _extraction_counts(session),
        "sources": [
            {
                "id": s.id,
                "name": s.name,
                "url": s.url,
                "pack": PACKS.get(s.pack, s.pack),
                "last_success_at": s.last_success_at,
                "healthy": s.consecutive_failures < BROKEN_AFTER,
                "last_error": s.last_error if s.consecutive_failures else None,
            }
            for s in sources
        ],
    }


# ---------- LIFF (settings page inside LINE) ----------


async def liff_user_id(authorization: Annotated[str | None, Header()] = None) -> str:
    s = get_settings()
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "missing LIFF ID token")
    token = authorization.removeprefix("Bearer ").strip()
    if not s.line_login_channel_id:
        # Local development without LINE: "Bearer dev:<userId>" stands in for a real token.
        if s.line_dry_run and token.startswith("dev:"):
            return token.removeprefix("dev:")
        raise HTTPException(503, "LIFF is not configured")
    try:
        return await verify_liff_id_token(token, s.line_login_channel_id)
    except LineApiError as e:
        raise HTTPException(401, "invalid LIFF ID token") from e


LiffUser = Annotated[str, Depends(liff_user_id)]


class Prefs(BaseModel):
    year: int | None = Field(None, ge=1, le=6)
    major: str | None = None
    categories: list[Category] = Field(default_factory=list)
    notify_new: bool = True
    packs: list[str] = Field(default_factory=lambda: ["student"])


class PrefsOut(Prefs):
    reminders: list[AnnouncementOut] = []


@app.get("/api/liff/me", response_model=PrefsOut)
async def get_me(line_user_id: LiffUser, session: Session) -> PrefsOut:
    user = await session.scalar(select(User).where(User.line_user_id == line_user_id))
    if user is None:
        return PrefsOut(categories=[c for c in Category if c != Category.GENERAL])
    anns = (
        await session.scalars(
            select(Announcement)
            .join(Reminder, Reminder.announcement_id == Announcement.id)
            .where(Reminder.user_id == user.id)
            .order_by(Announcement.deadline)
        )
    ).all()
    names = await _source_names(session)
    return PrefsOut(
        year=user.year,
        major=user.major,
        categories=[Category(c) for c in user.categories],
        notify_new=user.notify_new,
        packs=user.packs or ["student"],
        reminders=[to_out(a, names) for a in anns],
    )


@app.put("/api/liff/me", response_model=Prefs)
async def put_me(prefs: Prefs, line_user_id: LiffUser, session: Session) -> Prefs:
    if prefs.major is not None and prefs.major not in MAJORS:
        raise HTTPException(422, "unknown major")
    if not prefs.packs or any(p not in PACKS for p in prefs.packs):
        raise HTTPException(422, "unknown pack")
    user = await get_or_create_user(session, line_user_id)
    user.year, user.major = prefs.year, prefs.major
    user.categories = [c.value for c in prefs.categories]
    user.notify_new = prefs.notify_new
    user.packs = list(dict.fromkeys(prefs.packs))
    await session.commit()
    return prefs


@app.delete("/api/liff/me", status_code=204)
async def delete_me(line_user_id: LiffUser, session: Session) -> None:
    await session.execute(delete(User).where(User.line_user_id == line_user_id))
    await session.commit()


@app.post("/api/liff/reminders/{ann_id}", status_code=204)
async def add_reminder(ann_id: int, line_user_id: LiffUser, session: Session) -> None:
    ann = await session.get(Announcement, ann_id)
    if (
        ann is None
        or ann.moderation_status != "published"
        or ann.deadline is None
        or ann.deadline < now_bkk().date()
    ):
        raise HTTPException(409, "announcement has no open deadline")
    user = await get_or_create_user(session, line_user_id)
    exists = await session.scalar(
        select(Reminder.id).where(Reminder.user_id == user.id, Reminder.announcement_id == ann_id)
    )
    if exists is None:
        session.add(Reminder(user_id=user.id, announcement_id=ann_id))
    await session.commit()


@app.delete("/api/liff/reminders/{ann_id}", status_code=204)
async def remove_reminder(ann_id: int, line_user_id: LiffUser, session: Session) -> None:
    user = await session.scalar(select(User).where(User.line_user_id == line_user_id))
    if user:
        await session.execute(
            delete(Reminder).where(Reminder.user_id == user.id, Reminder.announcement_id == ann_id)
        )
        await session.commit()


# ---------- Scheduler entry points ----------


_admin_rate = RateLimiter(60, 60, "เรียกใช้งานแอดมินถี่เกินไป รอสักครู่")
_admin_fails = RateLimiter(5, 900, "เดารหัสแอดมินผิดหลายครั้ง กรุณารอ 15 นาที")
_warned_admin_fallback = False


def check_jobs_token(authorization: Annotated[str | None, Header()] = None) -> None:
    token = get_settings().jobs_token
    if not token or not authorization or not hmac.compare_digest(authorization, f"Bearer {token}"):
        raise HTTPException(401)


def check_admin_token(
    request: Request, authorization: Annotated[str | None, Header()] = None
) -> None:
    global _warned_admin_fallback
    ip = client_ip(request)
    _admin_rate.check(ip)
    if _admin_fails.hit_count(ip) >= 5:
        raise HTTPException(429, "เดารหัสแอดมินผิดหลายครั้ง กรุณารอ 15 นาที")
    s = get_settings()
    token = s.admin_token
    if not token and s.app_env != "production":
        token = s.jobs_token
        if token and not _warned_admin_fallback:
            _warned_admin_fallback = True
            log.warning("ADMIN_TOKEN is unset; falling back to JOBS_TOKEN in non-production")
    if not token:
        raise HTTPException(401)
    if not authorization or not hmac.compare_digest(authorization, f"Bearer {token}"):
        _admin_fails.record(ip)
        raise HTTPException(401)
    _admin_fails.clear(ip)


# One run at a time: GitHub Actions and cron-job.org may both call in the same hour.
_job_lock = asyncio.Lock()
_last_run: dict = {}


async def _run_locked() -> dict:
    async with _job_lock:
        started = datetime.now(tz=BANGKOK)
        try:
            result = await jobs.run_all()
        except Exception as e:
            log.exception("scheduled run failed")
            _last_run.update(started=started.isoformat(), ok=False, error=repr(e)[:200])
            raise
        _last_run.update(started=started.isoformat(), ok=True, result=result, error=None)
        return result


@app.post("/jobs/run", dependencies=[Depends(check_jobs_token)])
async def run_jobs(tasks: BackgroundTasks, background: Annotated[bool, Query()] = False) -> dict:
    """Collect, extract and notify.

    `?background=1` answers right away and runs after the response, for schedulers with a short
    HTTP timeout (cron-job.org allows 30 s). Without it the caller waits for the result.
    """
    if _job_lock.locked():
        return {"status": "already running", "last_run": _last_run}
    if background:
        tasks.add_task(_run_locked)
        return {"status": "started", "last_run": _last_run}
    return await _run_locked()


@app.get("/jobs/last", dependencies=[Depends(check_jobs_token)])
async def last_job() -> dict:
    return _last_run


# ---------- Sources people add on the website ----------

_discover_limiter = RateLimiter(10, 3600, "ลองค้นหาเว็บบ่อยเกินไป รออีกสักพักแล้วลองใหม่")


def _rate_limit(request: Request) -> None:
    """A few discoveries per visitor per hour: each one fetches a site and may call Gemini."""
    _discover_limiter.check(client_ip(request))


class DiscoverIn(BaseModel):
    url: str = Field(min_length=4, max_length=500)


@app.post("/api/sources/discover")
async def discover_source(body: DiscoverIn, request: Request, session: Session) -> dict:
    from dataclasses import asdict

    from app.collector.discover import DiscoveryError, discover

    _rate_limit(request)
    try:
        d = await discover(body.url)
    except DiscoveryError as e:
        raise HTTPException(422, str(e)) from e
    existing = await _find_source(session, d.homepage, d.url)
    return {**asdict(d), "org": await _guess_org(session, d.homepage), "existing": existing}


async def _find_source(session: AsyncSession, homepage: str, url: str) -> dict | None:
    rows = (await session.scalars(select(Source))).all()
    for s in rows:
        cfg_url = (s.config or {}).get("url")
        if s.url.rstrip("/") == homepage.rstrip("/") or cfg_url == url:
            return {"id": s.id, "name": s.name, "status": s.status, "enabled": s.enabled}
    return None


class SubmitIn(BaseModel):
    kind: str = Field(pattern="^(rss|html)$")
    url: str = Field(max_length=500)
    homepage: str = Field(max_length=500)
    name: str = Field(min_length=2, max_length=120)
    pack: str
    org: str | None = Field(None, max_length=80)
    listing: dict | None = None
    preview: list[dict] = []
    note: str | None = Field(None, max_length=500)


@app.post("/api/sources", status_code=201)
async def submit_source(body: SubmitIn, request: Request, session: Session) -> dict:
    """Queue a discovered source for an admin. Hidden from everyone until approved."""
    import hashlib
    import re as _re
    from urllib.parse import urlsplit

    from app.collector.discover import DiscoveryError, ensure_public, to_config

    _rate_limit(request)
    if body.pack not in PACKS:
        raise HTTPException(422, "unknown pack")
    try:
        await ensure_public(body.url)
    except DiscoveryError as e:
        raise HTTPException(422, str(e)) from e
    if existing := await _find_source(session, body.homepage, body.url):
        return {"status": "exists", "source": existing}
    host = urlsplit(body.homepage).hostname or "site"
    slug = _re.sub(r"[^a-z0-9]+", "-", host.removeprefix("www.").lower()).strip("-")[:40]
    sid = f"u-{slug}-{hashlib.sha1(body.url.encode()).hexdigest()[:4]}"
    session.add(
        Source(
            id=sid,
            name=body.name.strip(),
            url=body.homepage,
            enabled=False,
            pack=body.pack,
            org=(body.org or "").strip() or None,
            platform="rss" if body.kind == "rss" else "web",
            status="pending",
            config=to_config(body.model_dump(), sid),
            submitted_at=now_bkk(),
            note=(body.note or "").strip() or None,
        )
    )
    await session.commit()
    return {"status": "pending", "id": sid}


@app.get("/api/admin/sources", dependencies=[Depends(check_admin_token)])
async def admin_sources(session: Session) -> list[dict]:
    rows = (
        await session.scalars(
            select(Source).order_by(Source.submitted_at.desc().nulls_last(), Source.name)
        )
    ).all()
    return [
        {
            "id": s.id,
            "name": s.name,
            "url": s.url,
            "pack": s.pack,
            "org": s.org,
            "enabled": s.enabled,
            "status": s.status,
            "user_added": s.config is not None,
            "config": s.config,
            "submitted_at": s.submitted_at,
            "note": s.note,
            "last_success_at": s.last_success_at,
            "last_error": s.last_error if s.consecutive_failures else None,
            "healthy": s.consecutive_failures < BROKEN_AFTER,
        }
        for s in rows
    ]


class Decision(BaseModel):
    pack: str | None = None
    org: str | None = Field(None, max_length=80)
    name: str | None = Field(None, min_length=2, max_length=120)


@app.post("/api/admin/sources/{sid}/{action}", dependencies=[Depends(check_admin_token)])
async def admin_decide(sid: str, action: str, body: Decision, session: Session) -> dict:
    s = await session.get(Source, sid)
    if s is None or s.config is None:
        raise HTTPException(404, "not a user-added source")
    if action not in ("approve", "reject"):
        raise HTTPException(422, "approve or reject")
    if body.pack:
        if body.pack not in PACKS:
            raise HTTPException(422, "unknown pack")
        s.pack = body.pack
    if body.name:
        s.name = body.name
    if body.org is not None:
        s.org = body.org.strip() or None
    s.status = "approved" if action == "approve" else "rejected"
    s.enabled = action == "approve"
    await session.commit()
    return {"id": s.id, "status": s.status}


@app.get("/api/admin/moderation", dependencies=[Depends(check_admin_token)])
async def admin_moderation(
    session: Session,
    status: str = Query("pending_review", pattern="^(pending_review|filtered_out)$"),
) -> list[dict]:
    """Social posts the gate held back (pending_review) or dropped (filtered_out)."""
    rows = (
        await session.scalars(
            select(Announcement)
            .where(Announcement.moderation_status == status)
            .order_by(Announcement.first_seen_at.desc())
            .limit(100)
        )
    ).all()
    names = await _source_names(session)
    return [
        {
            "id": a.id,
            "title": a.title,
            "url": a.url,
            "image_url": a.image_url,
            "source_name": names.get(a.source_id, a.source_id),
            "summary_th": a.summary_th,
            "body": (a.body_text or "")[:500],
            "post_intent": a.post_intent,
            "rejection_reason": a.rejection_reason,
            "first_seen_at": a.first_seen_at,
        }
        for a in rows
    ]


@app.post("/api/admin/moderation/{ann_id}/{action}", dependencies=[Depends(check_admin_token)])
async def admin_moderate(ann_id: int, action: str, session: Session) -> dict:
    a = await session.get(Announcement, ann_id)
    if a is None:
        raise HTTPException(404)
    if action == "approve":
        a.moderation_status = "published"
        a.rejection_reason = None
        # Stage 1 drops skip Gemini; an approved one still needs its summary and fields.
        if a.extraction_method is None:
            a.needs_extraction = True
    elif action == "reject":
        a.moderation_status = "filtered_out"
        a.rejection_reason = a.rejection_reason or "แอดมินปฏิเสธ"
    else:
        raise HTTPException(422, "approve or reject")
    await session.commit()
    return {"id": a.id, "moderation_status": a.moderation_status}


@app.get("/api/admin/overview", dependencies=[Depends(check_admin_token)])
async def admin_overview(session: Session) -> dict:
    from app import notify

    today = now_bkk().date()
    pending = await session.scalar(
        select(func.count()).select_from(Source).where(Source.status == "pending")
    )
    return {
        "pending_sources": pending,
        "pending_posts": await session.scalar(
            select(func.count())
            .select_from(Announcement)
            .where(Announcement.moderation_status == "pending_review")
        ),
        "announcements": await session.scalar(
            select(func.count()).select_from(visible().subquery())
        ),
        "extraction": await _extraction_counts(session),
        "users": await session.scalar(select(func.count()).select_from(User)),
        "reminders_set": await session.scalar(select(func.count()).select_from(Reminder)),
        "pushes_this_month": await notify.pushes_this_month(session, today),
        "push_monthly_limit": get_settings().push_monthly_limit,
        "last_run": _last_run,
    }


@app.get("/api/tags")
async def tags(session: Session, limit: int = Query(30, ge=1, le=100)) -> list[dict]:
    """Popular tags on posts from the last four months, for chips and the follow page."""
    since = now_bkk() - timedelta(days=120)
    tag = func.unnest(Announcement.tags).label("tag")
    sub = visible().with_only_columns(tag).where(Announcement.first_seen_at >= since).subquery()
    rows = await session.execute(
        select(sub.c.tag, func.count())
        .group_by(sub.c.tag)
        .order_by(func.count().desc(), sub.c.tag)
        .limit(limit)
    )
    return [{"tag": t, "count": n} for t, n in rows.all()]


async def build_snapshot_payload(session: AsyncSession) -> dict:
    """Build a compact JSON snapshot for the web fallback store."""
    open_page = await _query_announcements(
        session, status="open", kind="open", sort="new", page_size=50
    )
    closing_page = await _query_announcements(
        session, status="closing", kind="open", sort="deadline", page_size=4
    )
    news_page = await _query_announcements(
        session, status="all", kind="news", sort="new", page_size=21
    )
    return jsonable_encoder(
        {
            "generated_at": now_bkk().isoformat(),
            "open": open_page,
            "closing": closing_page,
            "news": news_page,
            "meta": await meta(session),
            "stats": await stats(session),
            "tags": await tags(session, limit=40),
        }
    )
