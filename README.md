# PingKhana

**LINE bot and web aggregator that collects Thai university and education announcements, extracts deadlines with Gemini + rule fallback, and alerts users 3 days and 1 day before closing.**

> PingKhana รวมประกาศทุน สหกิจ งาน กิจกรรม และข่าวการศึกษาจากเว็บมหาวิทยาลัยและหน่วยงานราชการ อ่านวันปิดรับให้อัตโนมัติ และเตือนผ่าน LINE ก่อนปิดรับ 3 วันและ 1 วัน (ไม่ใช่ช่องทางทางการของคณะหรือมหาวิทยาลัย)

**Live:** https://pingkhana.vercel.app · **LINE OA:** `@524osura` · **[▶ Watch 16s Feature Showcase (1920×1080)](docs/demo/pingkhana-showcase.mp4)**

![Front page: closing-soon lead, live stats across 13 sources, and poster hero](docs/screenshots/home-light.png)

| Poster grid with 2-row filter bar & urgent count badge (dark mode) | News zone filtered to teacher/education pack (สพฐ. & ศธ. 360) |
|---|---|
| ![Poster grid](docs/screenshots/grid-dark.png) | ![Teacher news](docs/screenshots/teacher-news.png) |

| Add any public news source by pasting a URL | Quick-preview drawer with Gemini summary & LINE reminder |
|---|---|
| ![Add source](docs/screenshots/add-source.png) | ![Preview drawer](docs/screenshots/drawer-dark.png) |

| Mobile bottom sheet with 3-step LINE reminder | LINE OA: closing-soon carousel & commands |
|---|---|
| ![Mobile sheet](docs/screenshots/mobile-sheet.png) | ![LINE carousel](docs/screenshots/line-carousel.png) |

<details>
<summary>LINE bot walkthrough (10 screenshots)</summary>

Real chat with `@524osura` ([script](docs/line-demo.md)). Every command answer uses a free reply message; only reminders and one daily digest use monthly push quota.

| | |
|---|---|
| **1. Add the bot**: welcome, settings link, commands, quick replies<br>![Welcome](docs/screenshots/line-demo/01-welcome.png) | **2. `ทุนที่เปิดอยู่`**: open scholarships as a carousel with source links<br>![Scholarships](docs/screenshots/line-demo/02-scholarships.png) |
| **3. `ใกล้ปิดรับ`**: closing within 14 days, soonest first<br>![Closing soon](docs/screenshots/line-demo/03-closing-soon.png) | **4. Press เตือนฉัน**: reminders 3 days and 1 day before closing<br>![Remind](docs/screenshots/line-demo/04-remind-button.png) |
| **5. From the website**: green button opens LINE with `เตือน <id>` prefilled<br>![Remind from web](docs/screenshots/line-demo/05-remind-from-web.png) | **6. `เตือนของฉัน`**: active reminders with cancel buttons<br>![My reminders](docs/screenshots/line-demo/06-my-reminders.png) |
| **7. `กิจกรรมล่าสุด`**: latest announcements by category<br>![Categories](docs/screenshots/line-demo/07-categories.png) | **8. `ตั้งค่า`** (LIFF): packs (นักศึกษา / ครู), categories, year, major<br>![Settings](docs/screenshots/line-demo/08-settings.png) |
| **9. Link website account**: one-time code from `/account` via `ผูก <code>`<br>![Link account](docs/screenshots/line-demo/11-link-account.png) | **10. Help fallback & `ยกเลิก` instant erasure**<br>![Help](docs/screenshots/line-demo/12-help.png)<br>![Delete](docs/screenshots/line-demo/13-delete-my-data.png) |

</details>

## What it does

- **13 active public sources across packs:** Collects HTML and RSS feeds from 9 Chiang Mai University faculty/unit pages (`มหาวิทยาลัย`) and 4 education/teacher sites (`ครู / การศึกษา`, including สพฐ. and ศธ. 360 องศา), plus community-submitted sources on `/sources/new` after admin approval.
- **Polite collection & cross-site deduplication:** Respects `robots.txt`, identifies as `PingKhanaBot/0.1`, throttles per host (`60 min`), merges cross-posted announcements by content/title similarity (`also_on`), re-reads changed pages, and flags broken selectors on `/sources`.
- **Multimodal Gemini extraction + rule fallback:** Extracts Thai summaries, categories, deadlines (BE/CE, Thai digits, date ranges), eligible years/majors, min GPAX, and topic tags from text, posters, and attached PDFs within a per-run `GeminiBudget`, gated by a 2-stage social moderation filter and backed by an offline rule extractor.
- **Public web feed & zero-login personalization:** Separates actionable open calls (`/`) from general news (`/news`), supports institution/tag/major pickers, Google Calendar + `.ics` export, cookie-based source/tag following (`/follow`), and optional Google Sign-In linking to LINE (`/account`).
- **LINE OA & LIFF (`@524osura`):** Flex carousel commands (`ทุนที่เปิดอยู่`, `สหกิจล่าสุด`, `ใกล้ปิดรับ`, `เตือนของฉัน`), 3-day / 1-day deadline reminders, LIFF preference filtering (`/liff`), and instant `ยกเลิก` data deletion.

## Edge Performance, Resilience & Security

- **Singapore-pinned CDN caching (`web/`):** Next.js 16 (App Router, `cacheComponents`, Tailwind CSS v4) deployed on Vercel `sin1`. Public routes (`/`, `/news`, `/a/[id]`, `/sources`) serve from Vercel CDN (`X-Vercel-Cache: HIT`, `stale: 300s / revalidate: 1800s / expire: 86400s`) while `DefaultFeedClient` personalizes followed sources/tags client-side. Query parameters rewrite via `beforeFiles` to dynamic `noindex` routes (`/filter`, `/news/filter`).
- **Vercel Blob snapshot fallback:** Backend jobs push `snapshot/latest.json` to `POST /api/snapshot` (`REVALIDATE_SECRET`) and trigger `revalidateTag("announcements")`. When Render or DB cold-starts/degrades, pages render the cached Blob snapshot with a subtle banner instead of a blank error.
- **Bot & cost defense:** `robots.ts` blocks 16 AI crawlers (`meta-externalagent`, `GPTBot`, `ClaudeBot`, `Bytespider`, `CCBot`, etc.) plus parameterized/private paths (`/*?*`, `/filter`, `/admin`, `/api/`), paired with **Vercel Edge Firewall** blocking abusive scrapers (`403`) before serverless execution.
- **Backend & database hardening:** FastAPI (Python 3.12, async SQLAlchemy, Alembic, non-root Docker) on Render Singapore talks to **Supabase Free** (`ap-southeast-1`) over Session Pooler (`:5432`) with PostgREST Data API off, RLS enabled on all `public` tables, and automatic pruning of old `fetch_runs`, `deliveries`, and stale `body_text`.
- **Security & privacy baseline:** Hop-by-hop SSRF validation (`ensure_public()` up to 5 redirects) on discovery, scraping, and media fetches; Gemini `systemInstruction` + randomized XML nonce prompt-injection fencing; `HttpOnly; Secure; SameSite=Strict` Admin BFF separated from `JOBS_TOKEN`; `session_version` revocation; strict CSP (`frame-ancestors 'none'`) and `/privacy` AI/subprocessor disclosure.

## LINE Free-Quota Engineering

Thailand's free LINE Official Account plan caps push messages at **300/month** per recipient while replies are unlimited. PingKhana stays inside that cap by design:

- **Zero broadcasts:** Users only receive items matching their packs, categories, year, and major.
- **Digest batching:** Queued items pack into a single push request (up to 5 message objects), capped at one digest per user per day.
- **Reminder reserve:** At least half the monthly quota (or more if reminders are scheduled) is reserved for 3-day/1-day deadline alerts; digests send only from surplus.
- **Free-reply outbox & idempotency:** When push budget runs low, queued items ride along on the user's next free reply. Every delivery uses a unique `dedupe_key` and `X-Line-Retry-Key`; duplicate webhooks are dropped by `webhookEventId`.

## Deadline Extraction Eval

Run via `python -m eval.run_deadline_eval [--set holdout]`. Exact date match (or matching "no deadline" on ~45% of cases containing event/interview dates only):

| Extractor | Dev (48) | Held-out (34) | Notes |
|---|---|---|---|
| Rule-based | 100% (tuned on dev) | **94.1%** (32/34 blind first run) | Instant, zero API cost; both misses fixed post-eval |
| Gemini (`gemini-flash-lite-latest` fallback) | 97.9% (47/48) | 91.2% (31/34) | 3 held-out false positives on "no deadline" posts |
| Typhoon 2.5 30B A3B instruct | 77.1% | 52.9% | 25/27 misses treated event/interview dates as deadlines |

## Architecture

```text
cron-job.org (06:00–23:00 ICT) ──┐
GitHub Actions (2x/day backup) ──┴─ POST /jobs/run ─▶ FastAPI (backend/, Render Singapore)
                                                        ├─ collector: 13+ sources (HTML/RSS, SSRF check, dedupe)
                                                        ├─ extract: Gemini (text/poster/PDF, XML nonce, budget) + rules
                                                        ├─ notify: LINE quota-aware reminders & daily digests
                                                        └─ POST /api/snapshot ─▶ Vercel Blob + revalidateTag
                                                              │
LINE ──webhook──▶ /webhook ──free reply──▶ user               ▼
LIFF (/liff) ──ID token──▶ /api/liff/*            Supabase Free Postgres (ap-southeast-1, Pooler :5432, RLS)
                                                              ▲
Browser ──▶ Vercel Edge Firewall ─▶ Next.js 16 (sin1) ────────┘
              ├─ robots.ts (blocks 16 AI bots + /*?*)
              ├─ CDN HIT: /, /news, /a/[id], /sources (+ DefaultFeedClient cookie personalization)
              └─ Dynamic (noindex): /filter, /news/filter, /admin (HttpOnly BFF)
```

## Run locally

Requirements: Docker, Python 3.12, Node 24+.

```bash
docker compose up -d                       # Postgres on :54532 (+ test DB)
cd backend
python -m venv .venv && .venv/Scripts/pip install -e ".[dev]"   # .venv/bin/ on macOS/Linux
cp .env.example .env
.venv/Scripts/alembic upgrade head
.venv/Scripts/python -m app.jobs all       # polite collection from public sites
.venv/Scripts/uvicorn app.main:app --port 8100
```

```bash
cd web
cp .env.example .env.local
npm install && npm run dev                 # http://localhost:3000 (/liff for local LIFF)
```

Without LINE credentials, messages log locally instead of sending and `/liff` uses a mock local user. Run tests with `pytest` in `backend/` and `npx playwright test` in `web/` (seed demo data first via `python -m scripts.seed_demo`). Deployment guide: [docs/line-setup.md](docs/line-setup.md).
