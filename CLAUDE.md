# PingKhana — Engineering & AI Agent Guide

> **Live:** https://pingkhana.vercel.app · **LINE OA:** `@524osura` · **Repo:** https://github.com/Vector033/PingKhana
> **Owner:** Nawat Wattanawong (CS Student, Chiang Mai University) · Full-Stack Portfolio Project

---

## 1. Product Purpose
รวบรวมประกาศทุน สหกิจ/ฝึกงาน งาน กิจกรรม และข่าวการศึกษาจากเว็บไซต์มหาวิทยาลัยและหน่วยงานราชการ พร้อม AI สรุปสาระสำคัญและแยกวันปิดรับอัตโนมัติ ให้ค้นหา/กรองบนเว็บ และตั้งเตือนผ่าน LINE ก่อนปิดรับ 3 วันและ 1 วัน

## 2. Production Architecture (Zero-Pause & Cost-Controlled)
- **Frontend (`web/`):** Next.js 16 (App Router, `cacheComponents`, TypeScript, Tailwind CSS v4) บน **Vercel (`regions: ["sin1"]`)**
  - **CDN-Cached Public Feeds vs Filtered Routes:** หน้าสาธารณะ (`/`, `/news`, `/a/[id]`, `/sources`) เสิร์ฟผ่าน Vercel CDN cache (`stale: 300s / revalidate: 1800s / expire: 86400s`, `cacheTag("announcements")`, `DefaultFeedClient` ปรับข้อมูลตามคุกกี้ฝั่งเบราว์เซอร์) ส่วน query parameters ถูก rewrite ไป `/filter` และ `/news/filter` (dynamic + `noindex`)
  - **Bot & Cost Defense:** `web/src/app/robots.ts` บล็อก AI crawler 16 รายและเส้นทาง query/ส่วนตัว (`/*?*`, `/filter`, `/admin`, `/api/`) ร่วมกับ **Vercel Edge Firewall** บล็อกบอตที่ละเมิด (`403`) ก่อนถึง serverless
  - **Snapshot Fallback:** Public **Vercel Blob** (`snapshot/latest.json`) รับอัปเดตผ่าน `POST /api/snapshot` (`REVALIDATE_SECRET`) เพื่อเสิร์ฟข้อมูลสำรองเมื่อ API/DB ชะลอตัว ไม่ขึ้นหน้า error เปล่า
- **Backend (`backend/`):** FastAPI (Python 3.12, SQLAlchemy Async, Alembic, non-root Docker) บน **Render (Singapore)**
  - `GET /health` (liveness) และ `GET /health/db` (`SELECT 1` readiness)
  - Collector เคารพ `robots.txt`, จำกัดความถี่ต่อโฮสต์ (`min_fetch_interval_minutes=60`), กันซ้ำข้ามเว็บ (`dedupe.py`), และ Auto-prune ตาราง `fetch_runs` / `deliveries` / `body_text` เก่า
  - **AI Extraction:** Google Gemini (`GeminiBudget` จำกัดโควตาต่อรอบ + rules fallback + อ่านโปสเตอร์/PDF) และด่านคัดกรองโพสต์โซเชียล 2 ชั้น
- **Database:** PostgreSQL บน **Supabase Free (Singapore `ap-southeast-1`)**
  - ต่อผ่าน **Session Pooler (`:5432`)** พร้อม auto `?ssl=require` และ `pool_recycle=280`
  - **ปิด PostgREST Data API (OFF)** และเปิด **Row-Level Security (RLS)** ครบทุกตารางใน `public`
- **Scheduler:** `cron-job.org` รันเฉพาะช่วงใช้งาน **`06:00–23:00` (Asia/Bangkok)** (กัน Supabase 7-day pause และประหยัดชั่วโมง Render Free) + GitHub Actions `collect.yml` สำรองวันละ 2 รอบ + `source-health.yml` ตรวจแหล่งพังทุก 3 ชม.

---

## 3. Owner's Engineering Principles & Standards

### Code Quality & Communication
1. **Ponytail (Surgical Diffs):** แก้เฉพาะบรรทัดที่จำเป็น ไม่ rewrite ไฟล์ทั้งไฟล์ ไม่สร้าง wrapper/abstraction เกินความจำเป็น และไม่เพิ่ม dependency ฟุ่มเฟือย
2. **Caveman (Concise Output):** ตอบภาษาไทยกระชับ ตรงประเด็น นำด้วยคำตอบ/ผลลัพธ์ก่อนเสมอ ตัดคำเยิ่นเย้อออกแต่คง file path, คำสั่ง, ตัวเลข และ error ครบ 100%
3. **Humanizer (Natural Copy):** ข้อความ UI ภาษาไทย (error, empty state, onboarding, `/privacy`) ต้องอ่านเป็นธรรมชาติ กระชับ ตรงไปตรงมา ไม่แข็งแบบข้อความ AI ทั่วไป

### UI/UX Pro Max & Mobile-First Discipline
- **Anti-AI-Slop & Visual System:** ใช้ระบบสี 60-30-10 (`--bg`, `--surface`, `--brand`, `--danger`, `--line-green`), คอนทราสต์ผ่าน WCAG AA ทั้ง light/dark, `tabular-nums` สำหรับตัวเลข/วันที่, และเคารพ `prefers-reduced-motion`
- **Mobile Native Feel:**
  - `font-size >= 16px` บนฟอร์มมือถือกัน iOS auto-zoom
  - `-webkit-tap-highlight-color: transparent` และ `touch-action: manipulation` กันดีเลย์ 300ms
  - ครอบ custom `:hover` ด้วย `@media (hover: hover)` กัน sticky hover บนจอสัมผัส
  - `overscroll-behavior: contain` ใน drawer/modal กัน background scroll chaining
  - `text-decoration-skip-ink: auto` + `text-underline-offset: 4px` ไม่ให้ขีดเส้นใต้บาดสระล่างภาษาไทย
  - Ghost Bold Layer บนแท็บหมวดหมู่เพื่อกัน Layout Shift (CLS)
  - รองรับทุก viewport (`360 / 375 / 768 / 1280px`) โดยต้อง `scrollWidth == clientWidth`

### Security & Compliance Baseline
- **SSRF Defense:** ปิด auto-redirect และตรวจ `ensure_public()` ทุก redirect hop (สูงสุด 5 hop) ทั้งตอนค้นหาแหล่ง, ดึงหน้าเว็บ และโหลดโปสเตอร์/PDF
- **Prompt Injection Defense:** แยกคำสั่งใน Gemini `systemInstruction` และห่อเนื้อหา untrusted จากเว็บ/โซเชียลด้วย XML delimiter ที่สุ่ม nonce
- **Auth & Rate Limiting:**
  - Admin (`/admin`) ผ่าน Next.js `HttpOnly; Secure; SameSite=Strict` cookie BFF + แยก `ADMIN_TOKEN` จาก `JOBS_TOKEN` + `hmac.compare_digest` + lockout เมื่อใส่ผิดซ้ำ
  - User Google Sign-in ตรวจ `email_verified`, รองรับการเพิกถอน session (`session_version`), และตั้ง `Secure` cookie
  - Rate limiter อ่าน IP แบบปลอดภัย (ไม่เชื่อ `X-Forwarded-For` ตัวแรก) พร้อมจำกัดขนาดหน่วยความจำ (bounded TTL)
- **Web & Data Hardening:**
  - Strict Security Headers ใน `web/next.config.ts` (`CSP` + `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `productionBrowserSourceMaps: false`)
  - ปิด Swagger `/docs` & `/openapi.json` บน production, escape `LIKE` wildcards ในช่องค้นหา, กรอง `safeHttpUrl()` และตัด `\r\n` ใน `.ics`
  - มีหน้า `/privacy` เปิดเผยข้อมูลที่เก็บ, วิธีลบข้อมูล, การใช้ Google Gemini AI และรายชื่อ Subprocessors

---

## 4. Non-Negotiable Rules & Verification
- **Scraping Ethics:** ดึงเฉพาะหน้าสาธารณะ เคารพ `robots.txt` ห้ามดึงหน้าที่ต้องล็อกอิน ระบุลิงก์ต้นทางและข้อความว่าไม่ใช่ช่องทางทางการทุกประกาศ
- **LINE Quota & Privacy:** เน้น reply message (ฟรี) สงวน push message ตามโควตาฟรี ห้าม broadcast ถึงทุกคน และผู้ใช้พิมพ์ `"ยกเลิก"` เพื่อลบข้อมูลได้ทันที
- **Secrets & Release Safety:** ห้ามนำ secret/token ลงโค้ดหรือแชท · ถามก่อน `git push`, deploy หรือดำเนินการที่กระทบ production เสมอ
- **Verification Before Push:**
  ```powershell
  # Backend
  cd backend
  ruff check app tests eval scripts
  ruff format --check app tests eval scripts
  alembic upgrade head
  pytest -q

  # Frontend
  cd web
  npx eslint .
  npx next typegen
  npx tsc --noEmit
  npm run build
  npx playwright test
  ```
